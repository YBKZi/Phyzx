// Analisi dei workout: tutto ciò che le schermate mostrano deriva da qui.
// Riga grezza = [data 'YYYY-MM-DD', esercizio, gruppo, kg, reps]; kg = 0 → corpo libero.
import { estimateOneRm, toTs, analyzeTrainingPeriods, LB_TO_KG, KG_TO_LB, guessGroup, exerciseToEnglish } from './core.js';

const DAY = 86400000;

// ── Normalizzazione e migrazione ───────────────────────────────────────────────

// Il vecchio import arrotondava i kg a 0,1: 135 lb diventavano 61,2 kg e tornavano come 134,9 lb.
// Qui riportiamo ogni peso alla libbra "pulita" (multipli di 0,25 lb) e lo riconvertiamo senza perdite.
export function snapKg(kg) {
  if (!kg) return 0;
  const lb = Math.round((kg / LB_TO_KG) * 4) / 4;
  return Math.round(lb * LB_TO_KG * 1000) / 1000;
}

export function normalizeRows(raw) {
  return raw
    .filter(r => Array.isArray(r) && r.length >= 5 && r[0] && r[1])
    .map(r => [String(r[0]).slice(0, 10), r[1], guessGroup(r[1]) !== 'Altro' ? guessGroup(r[1]) : (r[2] || 'Altro'), Number(r[3]) || 0, Number(r[4]) || 0]);
}

// Import Liftoff: il peso nel CSV è sempre in libbre; nessun arrotondamento a 0,1 kg.
const num = v => parseFloat(String(v ?? '').trim().replace(',', '.'));
const pick = (r, ...names) => { for (const n of names) if (r[n] !== undefined && String(r[n]).trim() !== '') return r[n]; return undefined; };
export function liftoffRowsToRaw(rows) {
  const sessions = new Map();                        // data+ora → righe: serve per scartare allenamenti salvati due volte
  for (const r of rows) {
    const dateRaw = pick(r, 'date', 'data');
    const nameRaw = pick(r, 'exercise name', "nome dell'esercizio", 'exercise');
    const reps = parseInt(String(pick(r, 'reps', 'ripetizioni', 'rep') ?? '').trim(), 10);
    let lb = num(pick(r, 'weight', 'peso', 'weight (lb)', 'weight (lbs)'));
    if (isNaN(lb)) lb = 0;                           // esercizi a corpo libero: peso vuoto → 0
    if (!dateRaw || !nameRaw || isNaN(reps) || reps <= 0) continue;
    const exercise = exerciseToEnglish(nameRaw);
    const row = [String(dateRaw).trim().slice(0, 10), exercise, guessGroup(exercise), Math.round(lb * LB_TO_KG * 1000) / 1000, reps];
    const sk = String(dateRaw).trim();
    if (!sessions.has(sk)) sessions.set(sk, []);
    sessions.get(sk).push(row);
  }
  const seen = new Set(), out = [];
  for (const list of sessions.values()) {
    const sig = list[0][0] + '#' + list.map(rowKeyLoose).sort().join(';');
    if (seen.has(sig)) continue;                     // stesso giorno, stesso identico contenuto: duplicato
    seen.add(sig); out.push(...list);
  }
  return out;
}
const rowKeyLoose = r => `${r[1]}|${r[3].toFixed(3)}|${r[4]}`;

const rowKey = r => `${r[0]}|${r[1]}|${(r[3] || 0).toFixed(3)}|${r[4]}`;

// Unisce nuove righe ai dati esistenti. Serie identiche nello stesso giorno (3×8 a 60 kg) sono
// legittime: aggiungiamo solo la differenza di conteggio per ciascuna chiave.
export function mergeRows(existing, incoming) {
  const have = new Map();
  existing.forEach(r => have.set(rowKey(r), (have.get(rowKey(r)) || 0) + 1));
  const inc = new Map();
  incoming.forEach(r => { const k = rowKey(r); if (!inc.has(k)) inc.set(k, []); inc.get(k).push(r); });
  const merged = [...existing];
  let added = 0;
  inc.forEach((list, k) => {
    const missing = list.length - (have.get(k) || 0);
    for (let i = 0; i < missing; i++) { merged.push(list[i]); added++; }
  });
  return { merged, added, read: incoming.length };
}

// Eccezione per il profilo principale (Emanuele): sul cavo dei Cable Lateral Raise alcune sedute sono state
// registrate in Liftoff in libbre, ma il numero scritto è quello del cavo in kg. Le correggo in lettura,
// senza toccare i dati salvati: 4,5 kg → 10, 5,7 → 12,5, 6,8 → 15, 3,4/3,5 → 7,5.
const CABLE_LATERAL_FIX = [[4.536, 10], [5.67, 12.5], [6.804, 15], [3.402, 7.5], [3.515, 7.5]];
export function fixRaw(profileId, raw) {
  if (profileId !== 'main') return raw;
  return raw.map(r => {
    if (r[1] !== 'Cable Lateral Raise') return r;
    const hit = CABLE_LATERAL_FIX.find(([from]) => Math.abs(r[3] - from) < 0.03);
    return hit ? [r[0], r[1], r[2], hit[1], r[4]] : r;
  });
}

// Correzioni fisse per un profilo: i carichi del cavo (Cable Lateral Raise) di Emanuele sono stati
// registrati in libbre ma sono i numeri del cavo, cioè kg. Si applica solo quando il modello viene
// costruito: i dati salvati restano quelli del CSV, quindi un nuovo import non le disfa.
const CABLE_FIX = [[3.402, 7.5], [3.515, 7.5], [4.536, 10], [5.67, 12.5], [6.804, 15]];
export function profileFixes(profileId, rows) {
  if (profileId !== 'main') return rows;
  return rows.map(r => {
    if (r[1] !== 'Cable Lateral Raise') return r;
    const hit = CABLE_FIX.find(([from]) => Math.abs(r[3] - from) <= 0.06);
    return hit ? [r[0], r[1], r[2], hit[1], r[4]] : r;
  });
}

// Import che sostituisce: il CSV di Liftoff è lo storico completo, quindi per ogni giorno presente nel file
// le righe già salvate vengono rimpiazzate (così modifiche ai carichi, serie cancellate e CSV con
// precisioni diverse non lasciano righe doppie o vecchie). I giorni assenti dal file restano intatti.
// `added` conta le serie davvero nuove, ignorando differenze di arrotondamento sotto 0,25 kg.
const looseKey = r => `${r[0]}|${r[1]}|${Math.round((r[3] || 0) / 0.25)}|${r[4]}`;
export function replaceByDate(existing, incoming) {
  const dates = new Set(incoming.map(r => r[0]));
  const have = new Map();
  existing.forEach(r => have.set(looseKey(r), (have.get(looseKey(r)) || 0) + 1));
  let added = 0;
  incoming.forEach(r => { const k = looseKey(r); const n = have.get(k) || 0; if (n > 0) have.set(k, n - 1); else added++; });
  const kept = existing.filter(r => !dates.has(r[0]));
  return { merged: [...kept, ...incoming], added, read: incoming.length, dropped: existing.length - kept.length };
}

// ── Date ──────────────────────────────────────────────────────────────────────

export const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dayTs = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
export const daysBetween = (a, b) => Math.round((dayTs(b) - dayTs(a)) / DAY);
export const addDays = (s, n) => new Date(dayTs(s) + n * DAY).toISOString().slice(0, 10);
// Lunedì della settimana che contiene la data
export const weekStart = s => { const t = new Date(dayTs(s)); const dow = (t.getUTCDay() + 6) % 7; return addDays(s, -dow); };

// ── Modello ───────────────────────────────────────────────────────────────────

function sessionMetric(sets) {
  // serie top del giorno: con carico vince il massimo 1RM stimato, altrimenti le reps
  const loaded = sets.filter(s => s.kg > 0);
  if (loaded.length) {
    let best = null;
    loaded.forEach(s => { const e = estimateOneRm(s.kg, s.reps) || 0; if (!best || e > best.e) best = { e, kg: s.kg, reps: s.reps }; });
    return { bw: false, e1rm: best.e, topKg: best.kg, topReps: best.reps };
  }
  const bestReps = Math.max(0, ...sets.map(s => s.reps));
  return { bw: true, e1rm: bestReps, topKg: 0, topReps: bestReps };
}

export function buildModel(rawIn) {
  const raw = normalizeRows(rawIn);
  // sessioni per esercizio
  const byEx = new Map();   // nome → Map(data → sets)
  const order = new Map();  // data → [nomi in ordine di comparsa]
  const groupOf = {};
  raw.forEach(([date, ex, grp, kg, reps]) => {
    groupOf[ex] = grp;
    if (!byEx.has(ex)) byEx.set(ex, new Map());
    const m = byEx.get(ex);
    if (!m.has(date)) m.set(date, []);
    m.get(date).push({ kg, reps });
    if (!order.has(date)) order.set(date, []);
    if (!order.get(date).includes(ex)) order.get(date).push(ex);
  });

  // storico per esercizio con PR e variazione rispetto alla volta prima
  const history = {};
  byEx.forEach((dates, ex) => {
    const rows = [...dates.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, sets]) => ({ date, ts: dayTs(date), sets, ...sessionMetric(sets) }));
    let best = -Infinity;
    rows.forEach((s, i) => {
      s.prev = i > 0 ? rows[i - 1] : null;
      s.deltaPct = s.prev && s.prev.e1rm > 0 && s.prev.bw === s.bw ? (s.e1rm - s.prev.e1rm) / s.prev.e1rm : null;
      s.isPR = i > 0 && s.e1rm > best + 1e-9;
      if (s.e1rm > best) best = s.e1rm;
    });
    history[ex] = rows;
  });

  // workout = tutti gli esercizi di un giorno
  const workouts = [...order.entries()].map(([date, names]) => {
    const exercises = names.map(name => {
      const h = history[name].find(s => s.date === date);
      return { name, group: groupOf[name], ...h };
    });
    const groupSets = {};
    exercises.forEach(e => { groupSets[e.group] = (groupSets[e.group] || 0) + e.sets.length; });
    return {
      date, ts: dayTs(date), exercises, groupSets,
      totalSets: exercises.reduce((s, e) => s + e.sets.length, 0),
      prCount: exercises.filter(e => e.isPR).length,
    };
  }).sort((a, b) => b.date.localeCompare(a.date));

  // Ordine: più frequente → più recente → svolto prima nell'ultimo giorno → alfabetico
  const exerciseList = Object.keys(history).map(name => {
    const last = history[name][history[name].length - 1].date;
    return { name, group: groupOf[name], sessions: history[name].length, last, lastPos: order.get(last).indexOf(name) };
  }).sort((a, b) => b.last.localeCompare(a.last) || a.lastPos - b.lastPos || b.sessions - a.sessions || a.name.localeCompare(b.name));   // dal più recente

  return { raw, workouts, history, exerciseList, groupOf, totalSets: raw.length };
}

// ── Aggregati ─────────────────────────────────────────────────────────────────

export function weeklyCounts(workouts, nWeeks = 12, today = todayStr()) {
  const thisWeek = weekStart(today);
  const weeks = [];
  for (let i = nWeeks - 1; i >= 0; i--) weeks.push({ start: addDays(thisWeek, -7 * i), workouts: 0, sets: 0 });
  const idx = new Map(weeks.map((w, i) => [w.start, i]));
  workouts.forEach(w => {
    const i = idx.get(weekStart(w.date));
    if (i != null) { weeks[i].workouts += 1; weeks[i].sets += w.totalSets; }
  });
  return weeks;
}

// Griglia calendario (colonne = settimane, righe = lun…dom) con le serie di ogni giorno
export function heatmap(workouts, nWeeks = 16, today = todayStr()) {
  const bySet = new Map(workouts.map(w => [w.date, w.totalSets]));
  const first = addDays(weekStart(today), -7 * (nWeeks - 1));
  const cols = [];
  for (let c = 0; c < nWeeks; c++) {
    const col = [];
    for (let r = 0; r < 7; r++) {
      const d = addDays(first, c * 7 + r);
      col.push({ date: d, sets: bySet.get(d) || 0, future: d > today });
    }
    cols.push(col);
  }
  return cols;
}

// Settimane consecutive con almeno un allenamento (la settimana in corso non spezza la serie)
export function weekStreak(workouts, today = todayStr()) {
  const weeks = new Set(workouts.map(w => weekStart(w.date)));
  let cur = weekStart(today);
  if (!weeks.has(cur)) cur = addDays(cur, -7);
  let n = 0;
  while (weeks.has(cur)) { n++; cur = addDays(cur, -7); }
  return n;
}

// Serie per gruppo muscolare in una finestra [da, a)
export function groupSetsBetween(workouts, fromStr, toStr) {
  const out = {};
  workouts.forEach(w => {
    if (w.date >= fromStr && w.date < toStr) Object.entries(w.groupSets).forEach(([g, n]) => { out[g] = (out[g] || 0) + n; });
  });
  return out;
}

export function exerciseSummary(hist, today = todayStr()) {
  if (!hist || !hist.length) return null;
  const last = hist[hist.length - 1];
  let best = hist[0];
  hist.forEach(s => { if (s.e1rm > best.e1rm) best = s; });
  const ref = days => {
    const limit = addDays(today, -days);
    const past = hist.filter(s => s.date <= limit);
    return past.length ? past[past.length - 1] : null;
  };
  const pct = r => (r && r.e1rm > 0 && r.bw === last.bw ? (last.e1rm - r.e1rm) / r.e1rm : null);
  const span = Math.max(1, daysBetween(hist[0].date, today) / 7);
  const recent = hist.filter(s => s.date >= addDays(today, -90)).length;
  return {
    last, best, sessions: hist.length,
    delta30: pct(ref(30)), delta90: pct(ref(90)),
    perWeek: recent / Math.min(13, span),
    bw: last.bw,
  };
}

// ── Verso il prime ───────────────────────────────────────────────────────────
// "Nel prime" = prestazione entro una ripetizione dal record (≈3,5% di 1RM stimato; a corpo libero 10% delle reps,
// minimo 1). 135×8 di record e 135×7 oggi è prime, non "mancano 4 sedute".
// Se sei sotto, la stima conta le sedute che servono per rientrare nella fascia del prime (non per battere il record):
//  1) precedenti reali: ogni volta che in passato partivi da una prestazione equivalente a quella di oggi e sei
//     rientrato nella fascia, si contano le sedute impiegate (mediana delle ultime 3);
//  2) senza precedenti: dal tuo ritmo medio di progressione per seduta e dalla distanza che resta.

const PRIME_TOL = 0.035;         // frazione di 1RM stimato (≈ una ripetizione)
const LEVEL_TOL = 0.035;
const HALF_REP = 0.013;          // mezza ripetizione ≈ 1,3% di 1RM stimato         // tolleranza per dire che due prestazioni sono "lo stesso livello"

// Giorni "di allenamento" tra due sedute: ogni pausa più lunga di 3 settimane conta come 21 giorni,
// così un periodo di stop non gonfia il tempo che serve per risalire.
const GAP_CAP = 21;
function activeDays(hist, i, j) {
  let d = 0;
  for (let k = i + 1; k <= j; k++) d += Math.min(GAP_CAP, Math.max(0, daysBetween(hist[k - 1].date, hist[k].date)));
  return Math.max(1, d);
}

const median = a => { const v = [...a].sort((x, y) => x - y), m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };

const tolOf = (ref, bw) => (bw ? Math.max(1, Math.round(ref * 0.1)) : ref * PRIME_TOL);
const levelTolOf = (ref, bw) => (bw ? Math.max(1, Math.round(ref * 0.1)) : ref * LEVEL_TOL);
const samePerf = (a, b) => (a.bw ? a.topReps === b.topReps : a.topReps === b.topReps && Math.abs(a.topKg - b.topKg) <= Math.max(0.6, a.topKg * 0.012));

// Fra le sedute candidate sceglie la stessa prestazione di oggi (stessi kg e reps), altrimenti la più vicina per 1RM;
// a parità la più lontana nel tempo (è da lì che è partita la risalita).
function pickLevel(hist, cand, last) {
  let c = -1, score = Infinity;
  for (const k of cand) {
    const d = samePerf(last, hist[k]) ? -1 : Math.abs(hist[k].e1rm - last.e1rm);
    if (d < score - 1e-9) { score = d; c = k; }
  }
  return c;
}

// Ritmo tipico: aumento relativo mediano tra due sedute consecutive quando si sale
function typicalStep(hist) {
  const up = [];
  for (let i = 1; i < hist.length; i++) {
    const a = hist[i - 1], b = hist[i];
    if (a.bw === b.bw && a.e1rm > 0 && b.e1rm > a.e1rm) up.push((b.e1rm - a.e1rm) / a.e1rm);
  }
  return up.length >= 3 ? Math.min(0.06, Math.max(0.01, median(up))) : 0.02;
}

// Rientri nella fascia del prime: seduta j sopra soglia dopo una o più sotto; la seduta di partenza è quella,
// tra le precedenti consecutive sotto soglia (e non troppo in basso), che somiglia di più alla prestazione di oggi.
function entries(hist, target, last) {
  const out = [];
  const lt = levelTolOf(last.e1rm, last.bw);
  const floor = last.e1rm - lt * 3;
  for (let j = 1; j < hist.length - 1; j++) {
    if (hist[j].e1rm < target || hist[j - 1].e1rm >= target) continue;
    const cand = [];
    for (let k = j - 1; k >= 0 && hist[k].e1rm < target && hist[k].e1rm >= floor; k--) cand.push(k);
    cand.reverse();
    const i = pickLevel(hist, cand, last);
    if (i < 0 || Math.abs(hist[i].e1rm - last.e1rm) > lt + 1e-9) continue; // la risalita è partita da un livello diverso
    out.push({ i, j, from: hist[i], sessions: j - i, days: activeDays(hist, i, j), exact: samePerf(last, hist[i]) });
  }
  return out;
}

// ── Decadimento da stop (detraining) ─────────────────────────────────────────
// Dopo una pausa la forza cala piano all'inizio e poi sempre più: nulla fino a ~8 giorni, ~2% a 2 settimane,
// ~5% a 3 settimane, ~11% a 6 settimane, fino a un massimo del 22% (×scala personale, tetto 35%).
// La scala personale si ricava dalle pause passate di tutti gli esercizi (calo reale alla prima seduta dopo il rientro).
const DECAY_GRACE = 8, DECAY_MAX = 0.22, DECAY_TAU = 45, DECAY_CAP = 0.35;
export function decayLoss(idle, scale = 1) {
  if (!(idle > DECAY_GRACE)) return 0;
  return Math.min(DECAY_CAP, scale * DECAY_MAX * (1 - Math.exp(-(idle - DECAY_GRACE) / DECAY_TAU)));
}

export function calibrateDecay(model) {
  const obs = [], pri = [];
  for (const name of Object.keys((model && model.history) || {})) {
    const h = model.history[name];
    for (let i = 1; i < h.length; i++) {
      const idle = daysBetween(h[i - 1].date, h[i].date);
      if (idle < 12 || idle > 150 || h[i - 1].bw !== h[i].bw || !(h[i - 1].e1rm > 0)) continue;
      obs.push((h[i - 1].e1rm - h[i].e1rm) / h[i - 1].e1rm);
      pri.push(decayLoss(idle, 1));
    }
  }
  if (obs.length < 3) return { scale: 1, n: obs.length };
  const raw = Math.min(2.2, Math.max(0.2, median(obs) / Math.max(0.01, median(pri))));
  const w = obs.length / (obs.length + 25);                      // pochi dati → si resta sul valore di riferimento
  // i dati personali spostano la curva ma non la azzerano: il rientro dopo una pausa è rumoroso (si progredisce comunque)
  return { scale: Math.min(1.5, Math.max(0.7, 1 + (raw - 1) * w)), n: obs.length };
}

// Prestazione "equivalente" dopo il calo: stesso carico, ripetizioni ridotte (corpo libero: reps ridotte)
function decayed(last, e1rm) {
  if (last.bw) return { ...last, e1rm, topReps: Math.max(1, Math.round(e1rm)) };
  if (!(last.topKg > 0)) return { ...last, e1rm };
  const reps = Math.round((e1rm / last.topKg - 1) * 30);
  if (reps >= 3) return { ...last, e1rm, topReps: reps };
  // calo molto grande: lo stesso carico non è più realistico, si scende di carico a ripetizioni simili
  const r = Math.max(3, Math.min(last.topReps, 6));
  return { ...last, e1rm, topReps: r, topKg: Math.max(0.5, Math.round(e1rm / (1 + r / 30) * 2) / 2) };
}

// Pause passate di durata simile a quella attuale: dopo quante sedute sei rientrato nel prime precedente alla pausa.
function layoffs(hist, idle) {
  const out = [];
  let runBest = hist[0].e1rm;
  for (let g = 1; g < hist.length; g++) {
    const pre = hist[g - 1];
    runBest = Math.max(runBest, pre.e1rm);
    const gap = daysBetween(pre.date, hist[g].date);
    if (gap < Math.max(12, idle * 0.5) || gap > idle * 2) continue;
    if (pre.e1rm < runBest - 1e-9) continue;                       // prima della pausa non eri al record
    const need = pre.bw ? pre.e1rm - 1e-9 : pre.e1rm * (1 - HALF_REP);   // stessa prestazione, a meno dell'arrotondamento
    let m = -1;
    for (let k = g; k < hist.length && k < g + 12; k++) if (hist[k].e1rm >= need) { m = k; break; }
    if (m < 0) { if (hist.length - g >= 12) out.push({ sessions: 12, days: activeDays(hist, g, g + 11) }); continue; }
    out.push({ sessions: m - g + 1, days: m > g ? activeDays(hist, g, m) : 1 });
  }
  return out.slice(-3);
}

export function primeEstimate(hist, today = todayStr(), decayScale = 1) {
  // Serie con zavorra e a corpo libero non sono confrontabili: si usano solo le sedute dello stesso tipo dell'ultima
  if (hist && hist.length) { const bw = hist[hist.length - 1].bw; hist = hist.filter(s => s.bw === bw); }
  if (!hist || hist.length < 2) return null;
  const last = hist[hist.length - 1];
  let bi = 0;
  hist.forEach((s, i) => { if (s.e1rm > hist[bi].e1rm) bi = i; });
  const best = hist[bi];
  if (!(best.e1rm > 0)) return null;
  const idle = Math.max(0, daysBetween(last.date, today));
  const loss = decayLoss(idle, decayScale);
  const eff = loss > 0 ? decayed(last, last.e1rm * (1 - loss)) : last;   // livello atteso se ti alleni oggi
  const ratio = eff.e1rm / best.e1rm, ratioLast = last.e1rm / best.e1rm;
  const band = best.e1rm - tolOf(best.e1rm, last.bw);                   // "quasi al record" (≈ una ripetizione)
  const decay = { idle, loss, expected: loss > 0 ? { kg: eff.topKg, reps: eff.topReps, bw: last.bw } : null };
  // prestazione attesa oggi (carico × ripetizioni) e prestazione da raggiungere: quella del record
  const perf = { kg: eff.topKg, reps: eff.topReps, bw: last.bw };
  const need = { kg: best.topKg, reps: best.topReps, bw: best.bw };
  // Prime = hai dimostrato in palestra una prestazione ≥ al record, e il calo da pausa non te la toglie ancora
  const wasRecord = last.e1rm >= best.e1rm - 1e-9;
  if (wasRecord && eff.topKg === last.topKg && eff.topReps >= last.topReps) return { prime: true, last, best, ratio: Math.min(1, ratio), ratioLast: Math.min(1, ratioLast), decay, perf, need };
  const near = eff.e1rm >= band - 1e-9;
  const base = { prime: false, near, last, best, ratio, ratioLast, decay, perf, need };

  // 0) il prime c'era, l'ha tolto la pausa: guarda come sei rientrato dalle pause simili
  if (wasRecord) {
    const lo = layoffs(hist, idle);
    if (lo.length) return { ...base, kind: 'layoff', n: lo.length, from: null,
      sessions: Math.max(1, Math.round(median(lo.map(x => x.sessions)))), days: Math.max(1, Math.round(median(lo.map(x => x.days)))) };
  }

  // 1) precedenti reali dal livello atteso oggi (rientro nella fascia del record, +1 seduta per arrivare al record)
  const eps = near ? [] : entries(hist, band, eff).slice(-3);
  if (eps.length) {
    const ref = eps[eps.length - 1];
    return { ...base, kind: 'reattain', n: eps.length, from: ref.from, exact: ref.exact,
      days: Math.max(1, Math.round(median(eps.map(e => e.days)))), sessions: Math.max(1, Math.round(median(eps.map(e => e.sessions)))) + 1 };
  }

  // 2) ritmo medio di progressione; la parte persa per la pausa si recupera più in fretta (memoria muscolare)
  const step = typicalStep(hist);
  const rel = x => (last.bw ? x : x / last.e1rm);
  const stepAbs = last.bw ? Math.max(1, Math.round(last.e1rm * step)) : step;
  const gapAbs = best.e1rm - eff.e1rm;
  const gapDec = Math.min(gapAbs, Math.max(0, last.e1rm - eff.e1rm));
  const sessions = Math.max(1, Math.min(12, Math.ceil(rel(gapDec) / (stepAbs * 2.5) + rel(gapAbs - gapDec) / stepAbs)));
  const gaps = []; for (let i = 1; i < hist.length; i++) gaps.push(Math.min(GAP_CAP, daysBetween(hist[i - 1].date, hist[i].date)));
  return { ...base, kind: 'model', from: null, step, sessions, days: Math.max(1, Math.round(sessions * median(gaps))) };
}

export const trainingPeriods = raw => analyzeTrainingPeriods(raw);
export { KG_TO_LB };
