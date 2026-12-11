import React, { useMemo, useState } from 'react';
import { ComposedChart, Area, Customized, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceArea } from 'recharts';
import { translateExercise, translateGroup, GROUP_COLOR, unitFor } from '../lib/core.js';
import { exerciseSummary, primeEstimate, calibrateDecay, trainingPeriods, todayStr, addDays, daysBetween } from '../lib/stats.js';
import { topSetText, makeT, dateShort, dateDay, dateMonthYear, dateMedium, agoLong, durLong, wu, wv, unitLabelFor, num } from '../lib/i18n.js';
import { Card, Label, Stat, Delta, DeltaPill, Hero, CardTitle, CountUp, Segmented, Sparkline, PRBadge, Icon, COLORS } from '../ui/kit.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import { keyFor, FAV_BASE } from '../lib/profiles.js';
import { trendsFor, slopeClass } from '../lib/trend.js';
import { touch } from '../lib/sync.js';

// Pausa tra due sessioni: settimane fino a 2 mesi, poi mesi/anni
function pauseText(lang, n) {
  const it = lang !== 'en';
  if (n < 60) { const w = Math.round(n / 7); return it ? `${w} settimane di pausa` : `${w} weeks off`; }
  return it ? `${durLong(lang, n)} di pausa` : `${durLong(lang, n)} off`;
}

// Sotto la scheda dell'esercizio: quando è stato fatto l'ultimo record e con quale serie
function RecordLine({ sum, unit, lang, t }) {
  const b = sum.best;
  const kgTxt = `${num(wv(b.topKg, unit), wv(b.topKg, unit) % 1 ? 1 : 0)} ${unitLabelFor(undefined, unit)}`;
  return (
    <div className="rec-line">
      <div className="rec-main">
        <span className="rec-eyebrow">Ultimo record · {agoLong(lang, b.date)}</span>
        <span className="rec-set">{b.bw ? `${b.topReps} ${t('reps')}` : `${kgTxt} × ${b.topReps}`}</span>
        <span className="rec-date">{dateMedium(lang, b.date)}</span>
      </div>
      {!b.bw && (
        <div className="rec-est">
          <span className="rec-eyebrow">1RM stimato</span>
          <span className="rec-set">{num(wv(b.e1rm, unit), 1)} {unitLabelFor(undefined, unit)}</span>
        </div>
      )}
    </div>
  );
}

// Verso il prime: per ogni esercizio selezionato, stima di quando tornerai al tuo massimo
function PrimeCard({ names, model, colorOf, exLang, lang, unit, decayScale }) {
  const today = todayStr();
  const rows = names.map(n => ({ n, est: primeEstimate(model.history[n], today, decayScale) })).filter(r => r.est);
  if (!rows.length) return null;
  return (
    <Card>
      <CardTitle icon="target" tone="#1FD17A">Verso il prime</CardTitle>
      <div className="prime-list">
        {rows.map(({ n, est }) => (
          <div key={n} className={`prime-row ${est.prime ? 'ok' : ''}`}>
            <div className="row between" style={{ gap: 10 }}>
              <span className="prime-name"><span className="dot" style={{ background: colorOf(n) }} />{translateExercise(n, exLang)}</span>
              {est.prime
                ? <span className="prime-badge"><svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M12.4 2.2c.3 2.6-.9 4.2-2.3 5.8C8.5 9.8 7 11.6 7 14.4A5 5 0 0 0 12 19.4a5 5 0 0 0 5-5c0-2-.9-3.5-1.9-4.6-.2 1-.7 1.8-1.5 2.3.5-3.2-.1-6.9-1.2-9.9z" fill="currentColor" /><path d="M12 21.8a7.2 7.2 0 0 1-7.2-7.2c0-3 1.7-5.1 3.3-6.9C9.600 6 10.600 4.800 10.600 3c.2 0 4.700 2.600 4.700 7.600 1.700-.7 2.200-2.600 2.200-2.600 1.600 1.800 2.900 4.200 2.900 6.600A7.200 7.200 0 0 1 12 21.800z" fill="currentColor" opacity=".35" /></svg>Nel prime</span>
                : <span className="prime-pct">{Math.round(est.ratio * 100)}% del record</span>}
            </div>
            <div className="prime-bar"><i style={{ width: `${Math.max(4, Math.round(est.ratio * 100))}%`, background: est.prime ? 'linear-gradient(90deg,#FF3D2E,#FF8A1F 55%,#FFC83A)' : colorOf(n) }} /></div>
            {est.decay.expected && (
              <p className="prime-txt">
                Fermo da {est.decay.idle} giorni: oggi stimo {est.decay.expected.bw ? `${est.decay.expected.reps} ${lang === 'en' ? 'reps' : 'rip.'}` : `${wu(est.decay.expected.kg, unit, n)} × ${est.decay.expected.reps}`} ({Math.round(est.decay.loss * 1000) / 10}% in meno{est.last.topReps ? `, ultima ${est.last.bw ? `${est.last.topReps} ${lang === 'en' ? 'reps' : 'rip.'}` : `${wu(est.last.topKg, unit, n)} × ${est.last.topReps}`}` : ''}).
              </p>
            )}
            {est.prime && !est.decay.expected && <p className="prime-txt fire-txt">{est.ratio >= 0.9999 ? 'Sei al massimo su questo esercizio.' : 'Sei a meno di una ripetizione dal tuo record.'}</p>}
            {est.prime && est.decay.expected && <p className="prime-txt fire-txt">Anche col calo resti nel prime.</p>}
            {!est.prime && (
              <>
                <div className="prime-eta"><b>~ {est.sessions} {est.sessions === 1 ? 'seduta' : 'sedute'}</b><span>per tornare al prime</span></div>
                {est.kind === 'layoff' ? (
                  <p className="prime-txt">Dopo {est.n === 1 ? 'una pausa simile' : `${est.n} pause simili`} sei rientrato nel prime in {est.sessions} {est.sessions === 1 ? 'seduta' : 'sedute'}.</p>
                ) : est.kind === 'reattain' ? (
                  <p className="prime-txt">
                    {est.n === 1
                      ? <>Partendo da una prestazione come questa ({est.exact ? 'identica, ' : ''}dal {dateMedium(lang, est.from.date)}) sei rientrato nel prime in {est.sessions} {est.sessions === 1 ? 'seduta' : 'sedute'}.</>
                      : <>Le ultime {est.n} volte che sei partito da una prestazione come questa sei rientrato nel prime in genere in {est.sessions} {est.sessions === 1 ? 'seduta' : 'sedute'} (tra queste, quella dal {dateMedium(lang, est.from.date)}).</>}
                  </p>
                ) : (
                  <p className="prime-txt">Non hai un precedente da questo livello: stimo dal tuo ritmo medio di progressione ({Math.round(est.step * 1000) / 10}% a seduta).</p>
                )}
              </>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}

// Unità di ogni esercizio sul grafico: se se ne mescolano due, tutto in kg (libbre convertite)
const unitsFor = (names, unit) => {
  const set = new Set(names.map(n => unitFor(n, unit)));
  return n => (set.size > 1 ? 'kg' : unitFor(n, unit));
};

const RANGES = { '1m': 30, '3m': 91, '6m': 182, '1y': 365, all: null };
const dayMs = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const STOP_FILL = { yellow: 'rgba(255,200,45,0.26)', orange: 'rgba(255,128,50,0.30)', red: 'rgba(255,70,90,0.34)' };

function ChartTip({ active, payload, label, series, unit, lang }) {
  if (!active || !payload || !payload.length) return null;
  const date = new Date(label).toISOString().slice(0, 10);
  return (
    <div className="tip">
      <div className="t-date">{dateShort(lang, date)}</div>
      {series.map(s => {
        const row = payload.find(p => p.dataKey === s.name);
        if (!row || row.value == null) return null;
        return (
          <React.Fragment key={s.name}>
          <div className="t-row">
            <span className="dot" style={{ background: s.color }} />
            <span className="row" style={{ gap: 8 }}>
              <b>{num(row.value, 1)}{s.bw ? '' : s.u}</b>
              {row.payload[`${s.name}__delta`] != null && <Delta v={row.payload[`${s.name}__delta`]} digits={1} />}
            </span>
          </div>
          {row.payload[`${s.name}__tw`] != null && (
            <div className={`t-trend ${row.payload[`${s.name}__tc`]}`}>Trend {row.payload[`${s.name}__tw`] >= 0 ? '+' : '−'}{num(Math.abs(row.payload[`${s.name}__tw`]), s.bw || Math.abs(row.payload[`${s.name}__tw`]) >= 1 ? 1 : 2)} {s.bw ? 'rip.' : s.u}/sett.</div>
          )}
          </React.Fragment>
        );
      })}
      {series.length === 1 && payload[0] && payload[0].payload[`${series[0].name}__d`] ? <div className="muted mono" style={{ fontSize: 10.5, marginTop: 4 }}>{payload[0].payload[`${series[0].name}__d`]}</div> : null}
    </div>
  );
}

// Mirino: linea verticale tratteggiata + una orizzontale per ogni serie all'altezza del suo valore
function Crosshair({ points, top, height, left, width, payload, domain }) {
  if (!points || !points.length) return null;
  const x = points[0].x;
  const [d0, d1] = domain;
  const stroke = 'rgba(255,255,255,0.35)';
  return (
    <g pointerEvents="none">
      <line x1={x} x2={x} y1={top} y2={top + height} stroke={stroke} strokeDasharray="3 3" />
      {(payload || []).filter(p => p.value != null && d1 > d0).map(p => {
        const y = top + height * (1 - (p.value - d0) / (d1 - d0));
        return <line key={p.dataKey} x1={left} x2={left + width} y1={y} y2={y} stroke={stroke} strokeDasharray="3 3" />;
      })}
    </g>
  );
}

// Curve di tendenza (vedi lib/trend.js), colorate per pendenza locale: verde sale, rosso scende, bianco stabile
const DAY_MS = 86400000;
const TREND_COLOR = { up: '#1FD17A', down: '#FF4F5E', flat: '#FFFFFF' };
function TrendCurves({ runs, single, xAxisMap, yAxisMap, offset }) {
  if (!xAxisMap || !yAxisMap || !runs.length) return null;
  const xs = Object.values(xAxisMap)[0].scale, ys = Object.values(yAxisMap)[0].scale;
  const path = pts => pts.map((p, i) => `${i ? 'L' : 'M'}${xs(p.ts).toFixed(1)},${ys(p.y).toFixed(1)}`).join('');
  return (
    <g pointerEvents="none">
      <defs><clipPath id="trend-clip"><rect x={offset.left} y={offset.top - 2} width={offset.width} height={offset.height + 4} /></clipPath></defs>
      <g clipPath="url(#trend-clip)" fill="none" strokeLinecap="round" strokeLinejoin="round">
        {runs.map(r => <path key={`h${r.key}`} d={path(r.pts)} stroke={single ? '#000' : r.color} strokeOpacity={single ? 0.35 : 0.55} strokeWidth={single ? 4 : 4.6} />)}
        {runs.map(r => <path key={r.key} d={path(r.pts)} stroke={TREND_COLOR[r.cls]} strokeOpacity="0.95" strokeWidth="2" strokeDasharray="7 5" />)}
      </g>
    </g>
  );
}

function ProgressChart({ model, selected, lang, exLang, unit, range, bands, t, shift = 0, setShift, decayScale }) {
  const today = todayStr();
  const dragRef = React.useRef(null);
  const [dragging, setDragging] = useState(false);
  const uOf = unitsFor(selected, unit);
  const series = selected.map((name, i) => ({ u: uOf(name), name, label: translateExercise(name, exLang), color: COLORS.series[i % COLORS.series.length], bw: model.history[name][0].bw && model.history[name].every(s => s.bw) }));

  // Punto "ultima volta a questo livello" di ogni esercizio (lo stesso usato dalla stima del prime)
  const levelTs = useMemo(() => Object.fromEntries(selected.map(n => [n, primeEstimate(model.history[n], today, decayScale)?.from?.ts ?? null])), [selected, model, today, decayScale]);

  const firstDate = useMemo(() => selected.reduce((m, n) => { const d = model.history[n][0].date; return !m || d < m ? d : m; }, null), [selected, model]);
  const W = RANGES[range];
  // Si può scorrere indietro nel tempo finché la finestra resta dentro la storia disponibile
  const maxShift = W ? Math.max(0, daysBetween(firstDate, today) - W) : 0;
  const sh = Math.max(0, Math.min(shift, maxShift));
  const endStr = addDays(today, -sh);
  const startDate = W == null ? firstDate : (addDays(endStr, -W) < firstDate ? firstDate : addDays(endStr, -W));
  const d0 = dayMs(startDate), d1 = dayMs(endStr);

  const trend = useMemo(() => Object.fromEntries(series.map(s => [s.name, trendsFor(model.history[s.name], p => (s.bw ? p.e1rm : wv(p.e1rm, s.u)))])), [selected, model, unit]);

  const { data, lo, hi } = useMemo(() => {
    const byTs = new Map();
    let lo = Infinity, hi = -Infinity;
    series.forEach(s => {
      model.history[s.name].forEach(p => {
        if (p.ts < d0 - 86400000 || p.ts > d1) return;
        const v = s.bw ? p.e1rm : wv(p.e1rm, s.u);
        if (!byTs.has(p.ts)) byTs.set(p.ts, { ts: p.ts });
        const row = byTs.get(p.ts);
        row[s.name] = v;
        row[`${s.name}__pr`] = p.isPR;
        row[`${s.name}__lvl`] = levelTs[s.name] != null && p.ts === levelTs[s.name];
        row[`${s.name}__delta`] = p.deltaPct;
        const tw = trend[s.name].slopeAt[p.ts];
        row[`${s.name}__tw`] = tw ? tw.wk : null;
        row[`${s.name}__tc`] = tw ? slopeClass(tw.wk, tw.ref) : null;
        row[`${s.name}__d`] = p.bw ? `${p.topReps} ${t('reps')}` : `${wu(p.topKg, s.u)} × ${p.topReps}`;
        lo = Math.min(lo, v); hi = Math.max(hi, v);
      });
    });
    return { data: [...byTs.values()].sort((a, b) => a.ts - b.ts), lo, hi };
  }, [selected, model, unit, d0, d1, levelTs, trend]);

  // tratti della curva visibili nella finestra, spezzati dove cambia la direzione
  const runs = useMemo(() => {
    const out = [];
    series.forEach(s => trend[s.name].periods.forEach((pd, pi) => {
      if (pd.t1 < d0 || pd.t0 > d1) return;
      let cur = null;
      pd.pts.forEach((p, k) => {
        if (p.ts < d0 - DAY_MS || p.ts > d1 + DAY_MS) return;
        const cls = slopeClass(p.wk, p.y);
        if (!cur || cur.cls !== cls) {
          const prev = cur && cur.pts[cur.pts.length - 1];
          cur = { key: `${s.name}-${pi}-${k}`, color: s.color, cls, pts: prev ? [prev] : [] };
          out.push(cur);
        }
        cur.pts.push(p);
      });
    }));
    return out.filter(r => r.pts.length > 1);
  }, [trend, d0, d1]);

  const periods = useMemo(() => (bands ? trainingPeriods(model.raw) : []), [bands, model]);
  const span = hi - lo || hi * 0.1 || 1;
  // scala verticale ampia: i salti di carico restano proporzionati e la curva non diventa una parete
  const rawLo = Math.max(0, lo - Math.max(span, hi * 0.4)), rawHi = hi + Math.max(span * 0.6, hi * 0.1);
  // estremi e tacche su numeri tondi (5, 10, 20 …) invece di valori casuali
  const yStep = (() => { const r = (rawHi - rawLo) / 4 || 1, mag = 10 ** Math.floor(Math.log10(r)); return ([1, 2, 2.5, 5, 10].find(m => m * mag >= r) || 10) * mag; })();
  const yDomain = data.length ? [Math.floor(rawLo / yStep) * yStep, Math.ceil(rawHi / yStep) * yStep] : [0, 100];
  const yTicks = data.length ? Array.from({ length: Math.round((yDomain[1] - yDomain[0]) / yStep) + 1 }, (_, i) => yDomain[0] + i * yStep) : undefined;
  const single = series.length === 1;
  // unità sull'asse: solo se tutte le serie con carico usano la stessa unità
  const axisUnits = [...new Set(series.filter(s => !s.bw).map(s => s.u))];
  const axisUnit = axisUnits.length === 1 && series.every(s => !s.bw) ? axisUnits[0] : '';

  if (!data.length) return <div className="muted" style={{ padding: '60px 0', textAlign: 'center' }}>{t('empty')}</div>;

  // Tratti "spenti": più di 14 giorni tra due sessioni e prestazione peggiorata → linea quasi trasparente.
  const strokes = Object.fromEntries(series.map(s => {
    const pts = data.filter(r => r[s.name] != null);
    const t0 = pts.length ? pts[0].ts : 0, t1 = pts.length ? pts[pts.length - 1].ts : 0;
    const bad = [];
    for (let i = 1; i < pts.length; i++) {
      if ((pts[i].ts - pts[i - 1].ts) / 86400000 > 14 && pts[i][s.name] < pts[i - 1][s.name]) bad.push([pts[i - 1].ts, pts[i].ts]);
    }
    const stops = [];
    if (bad.length && t1 > t0) {
      stops.push([0, 1]);
      bad.forEach(([a, b]) => { const oa = (a - t0) / (t1 - t0), ob = (b - t0) / (t1 - t0); stops.push([oa, 1], [oa, 0.2], [ob, 0.2], [ob, 1]); });
      stops.push([1, 1]);
    }
    return [s.name, { id: `ln-${s.color.slice(1)}`, stops }];
  }));

  const step = Math.max(7, Math.round((W || 0) / 2));
  const onDown = e => { if (!W || !maxShift) return; dragRef.current = { x: e.clientX, s0: sh, moved: false, w: e.currentTarget.getBoundingClientRect().width }; };
  const onMove = e => {
    const d = dragRef.current; if (!d) return;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) < 8) return;
    if (!d.moved) { d.moved = true; setDragging(true); try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* noop */ } }
    setShift(Math.max(0, Math.min(maxShift, d.s0 + Math.round((dx / d.w) * W))));
  };
  const onUp = () => { dragRef.current = null; setDragging(false); };

  return (
    <>
    {W != null && maxShift > 0 && (
      <div className="chart-nav">
        <button className="nav-btn back" aria-label="Indietro nel tempo" disabled={sh >= maxShift} onClick={() => setShift(Math.min(maxShift, sh + step))}><Icon name="chevron" size={16} stroke={2.4} /></button>
        <span className="nav-label">{dateMedium(lang, startDate)} – {dateMedium(lang, endStr)}</span>
        {sh > 0 && <button className="nav-today" onClick={() => setShift(0)}>Oggi</button>}
        <button className="nav-btn" aria-label="Avanti nel tempo" disabled={sh <= 0} onClick={() => setShift(Math.max(0, sh - step))}><Icon name="chevron" size={16} stroke={2.4} /></button>
      </div>
    )}
    <div className="chart-glow" style={{ width: '100%', height: 220, marginLeft: -10, '--glow': `${series[0].color}99`, touchAction: W && maxShift ? 'pan-y' : undefined, cursor: dragging ? 'grabbing' : undefined }}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="bandGood" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#1FD17A" stopOpacity="0" /><stop offset="12%" stopColor="#1FD17A" stopOpacity="0.36" />
              <stop offset="88%" stopColor="#1FD17A" stopOpacity="0.36" /><stop offset="100%" stopColor="#1FD17A" stopOpacity="0" />
            </linearGradient>
            {series.filter(s => strokes[s.name].stops.length).map(s => (
              <linearGradient key={`ln-${s.name}`} id={strokes[s.name].id} x1="0" y1="0" x2="1" y2="0">
                {strokes[s.name].stops.map(([o, a], i) => <stop key={i} offset={o} stopColor={s.color} stopOpacity={a} />)}
              </linearGradient>
            ))}
            {series.map(s => (
              <linearGradient key={s.name} id={`ar-${s.color.slice(1)}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={s.color} stopOpacity={single ? 0.32 : 0.08} /><stop offset="100%" stopColor={s.color} stopOpacity="0" />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid stroke="rgba(255,255,255,0.07)" strokeDasharray="1 5" vertical={false} />
          {bands && periods.filter(p => p.endTs >= d0 && p.startTs <= d1).map((p, i) => {
            const fill = p.type === 'stop' ? STOP_FILL[p.stopColor] : (p.quality === 'positive' ? 'url(#bandGood)' : null);
            if (!fill) return null;
            return <ReferenceArea key={i} x1={Math.max(p.startTs, d0)} x2={Math.min(p.endTs, d1)} fill={fill} stroke="none" ifOverflow="hidden" />;
          })}
          <XAxis dataKey="ts" type="number" scale="time" domain={[d0, d1]} tickCount={range === 'all' || range === '1y' ? 4 : 5} minTickGap={34} tickFormatter={ts => (range === '1m' || range === '3m' ? dateDay(lang, new Date(ts).toISOString().slice(0, 10)) : range === '6m' ? dateMonthYear(lang, ts).split(' ')[0] : dateMonthYear(lang, ts))}
            axisLine={false} tickLine={false} tickMargin={8} allowDataOverflow />
          <YAxis domain={yDomain} ticks={yTicks} width={axisUnit ? 58 : 44} tickFormatter={v => (axisUnit ? `${v} ${axisUnit}` : v)} axisLine={false} tickLine={false} allowDataOverflow />
          <Tooltip active={dragging ? false : undefined} cursor={<Crosshair domain={yDomain} />} content={<ChartTip series={series} unit={unit} lang={lang} />} />
          {series.map(s => (
            <Area key={s.name} type="monotone" dataKey={s.name} stroke={strokes[s.name].stops.length ? `url(#${strokes[s.name].id})` : s.color} strokeWidth={2.6} fill={`url(#ar-${s.color.slice(1)})`}
              connectNulls isAnimationActive={sh === 0 && !dragging} animationDuration={900} animationEasing="ease-out"
              dot={p => (p.payload[`${s.name}__lvl`]
                ? <g key={`${s.name}-${p.index}`}><circle cx={p.cx} cy={p.cy} r="11" fill="#FFFFFF" fillOpacity="0.16" /><circle cx={p.cx} cy={p.cy} r="5.5" fill={s.color} stroke="#FFFFFF" strokeWidth="2.4" /></g>
                : p.payload[`${s.name}__pr`]
                ? <circle key={`${s.name}-${p.index}`} cx={p.cx} cy={p.cy} r="4" fill="#FFC439" stroke="#000000" strokeWidth="1.5" />
                : <circle key={`${s.name}-${p.index}`} cx={p.cx} cy={p.cy} r="2" fill={s.color} />)}
              activeDot={{ r: 5, stroke: '#000000', strokeWidth: 2, fill: s.color }} />
          ))}
          <Customized component={<TrendCurves runs={runs} single={single} />} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
    </>
  );
}

function SummaryCard({ name, color, model, lang, exLang, unit, t }) {
  const sum = exerciseSummary(model.history[name]);
  if (!sum) return null;
  const spark = model.history[name].slice(-14).map(s => s.e1rm);
  const val = e => (sum.bw ? `${Math.round(e.e1rm)} ${t('reps')}` : wu(e.e1rm, unit, name));
  return (
    <Card>
      <div className="row between" style={{ marginBottom: 10 }}>
        <span className="row" style={{ gap: 8 }}><span className="dot" style={{ background: color }} /><span className="ex-name">{translateExercise(name, exLang)}</span></span>
        <span className="label">{translateGroup(model.groupOf[name], lang)}</span>
      </div>
      <div className="grid2" style={{ gap: 8 }}>
        <Stat value={val(sum.last)} label={t('current')} />
        <Stat value={val(sum.best)} label={t('best')} sub={dateShort(lang, sum.best.date)} />
        <Stat value={<Delta v={sum.delta30} digits={1} />} label={t('change30')} />
        <Stat value={<Delta v={sum.delta90} digits={1} />} label={t('change90')} />
      </div>
      <div style={{ marginTop: 12 }}><Sparkline values={spark} color={color} height={38} area={false} /></div>
      <div className="row between muted mono" style={{ fontSize: 11, marginTop: 8 }}>
        <span>{sum.sessions} {t('sessions').toLowerCase()}</span><span>{num(sum.perWeek, 1)} {t('perWeek')}</span>
      </div>
    </Card>
  );
}

function loadFavs(id) { try { const v = JSON.parse(localStorage.getItem(keyFor(FAV_BASE, id)) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } }

function ExercisePicker({ list, groups, group, setGroup, query, setQuery, selected, colorOf, toggle, favs, toggleFav, exLang, lang, t, onClose }) {
  React.useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, []);
  return (
    <div className="sheet-wrap" role="dialog" aria-modal="true" aria-label={t('exercisesTitle')}>
      <div className="sheet-back" onClick={onClose} />
      <div className="sheet">
        <div className="sheet-grab" />
        <div className="row between" style={{ marginBottom: 12 }}>
          <div><h2 className="sheet-title">{t('exercisesTitle')}</h2><div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{t('max4')}</div></div>
          <button className="pill sheet-done" onClick={onClose}>{t('done')}</button>
        </div>
        <div className="search" style={{ marginBottom: 6 }}>
          <Icon name="search" size={18} />
          <input className="field" autoFocus value={query} onChange={e => setQuery(e.target.value)} placeholder={t('search')} inputMode="search" />
        </div>
        {groups.length > 1 && (
          <div className="chips in-sheet" role="group" aria-label="Muscolo">
            <button className={`chip ${group === null ? 'on' : ''}`} onClick={() => setGroup(null)}>Tutti</button>
            {groups.map(g => (
              <button key={g} className={`chip ${group === g ? 'on' : ''}`} aria-pressed={group === g} onClick={() => setGroup(group === g ? null : g)}>
                <span className="dot" style={{ background: GROUP_COLOR[g] || GROUP_COLOR.Altro }} />{translateGroup(g, lang)}
              </button>
            ))}
          </div>
        )}
        <div className="sheet-list">
          {list.length === 0 && <div className="muted" style={{ padding: '28px 0', textAlign: 'center' }}>{t('noMatch')}</div>}
          {list.map(e => {
            const on = selected.includes(e.name), fav = favs.includes(e.name);
            return (
              <div key={e.name} className="ex-row">
                <button className="ex-row-main" onClick={() => toggle(e.name)} aria-pressed={on}>
                  <span className="ex-check" style={on ? { background: colorOf(e.name), borderColor: colorOf(e.name) } : undefined}>{on && <Icon name="check" size={14} stroke={3} />}</span>
                  <span style={{ minWidth: 0 }}>
                    <span className="ex-row-name">{translateExercise(e.name, exLang)}</span>
                    <span className="ex-row-sub">{translateGroup(e.group, 'it')} · {t('times')(e.sessions)}</span>
                  </span>
                </button>
                <button className={`star ${fav ? 'on' : ''}`} onClick={() => toggleFav(e.name)} aria-pressed={fav} aria-label={fav ? t('favRemove') : t('favAdd')}>
                  <Icon name="star" size={22} stroke={1.8} />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default function Progress({ model, lang, exLang, unit, onFile, importing, msg, profile, profileId = 'main', onProfiles }) {
  const t = makeT(lang);
  const [favs, setFavs] = useState(() => loadFavs(profileId));
  // all'apertura: il primo esercizio della scrollina (primo preferito nell'ordine dei chip), altrimenti il primo in assoluto
  const [selected, setSelected] = useState(() => {
    const byRecency = (x, y) => y.last.localeCompare(x.last) || x.lastPos - y.lastPos || y.sessions - x.sessions || x.name.localeCompare(y.name);
    const first = model.exerciseList.filter(e => favs.includes(e.name)).sort(byRecency)[0] || model.exerciseList[0];
    return first ? [first.name] : [];
  });
  const [query, setQuery] = useState('');
  const [picker, setPicker] = useState(false);
  const [range, setRangeRaw] = useState('6m');
  const [shift, setShift] = useState(0);
  const decayScale = useMemo(() => calibrateDecay(model).scale, [model]);
  const setRange = r => { setRangeRaw(r); setShift(0); };
  const [bands, setBands] = useState(true);

  const [group, setGroup] = useState(null);
  const groups = useMemo(() => {
    const n = new Map();
    model.exerciseList.forEach(e => n.set(e.group, (n.get(e.group) || 0) + 1));
    return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([g]) => g);
  }, [model]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return model.exerciseList.filter(e => (!group || e.group === group) && (!q || e.name.toLowerCase().includes(q) || translateExercise(e.name, exLang).toLowerCase().includes(q)));
  }, [model, query, exLang, group]);

  const toggleFav = name => {
    const removing = favs.includes(name);
    const next = removing ? favs.filter(n => n !== name) : [...favs, name];
    setFavs(next);
    try { localStorage.setItem(keyFor(FAV_BASE, profileId), JSON.stringify(next)); } catch (e) { /* noop */ }
    setTimeout(touch, 0);
    // Tolta la stellina, l'esercizio sparisce anche dalla riga dei chip: quindi va deselezionato.
    // Se era l'ultimo selezionato, si passa al primo preferito rimasto.
    if (removing && selected.includes(name)) {
      const rest = selected.filter(n => n !== name);
      const fallback = rest.length ? rest : (model.exerciseList.find(e => next.includes(e.name)) ? [model.exerciseList.find(e => next.includes(e.name)).name] : []);
      setSelected(fallback);
    }
  };
  // scrollina: preferiti (ordine per frequenza/recenza) + eventuali esercizi selezionati non preferiti
  const chipList = useMemo(() => {
    const byName = new Map(model.exerciseList.map(e => [e.name, e]));
    // scrollina: recenza → svolto prima nell'ultimo giorno → frequenza → alfabetico
    const byRecency = (x, y) => y.last.localeCompare(x.last) || x.lastPos - y.lastPos || y.sessions - x.sessions || x.name.localeCompare(y.name);
    const fav = model.exerciseList.filter(e => favs.includes(e.name));
    const extra = selected.filter(n => !favs.includes(n) && byName.has(n)).map(n => byName.get(n));
    return [...fav, ...extra].sort(byRecency);
  }, [model, favs, selected]);

  const toggle = name => setSelected(prev => (prev.includes(name) ? prev.filter(n => n !== name) : prev.length >= 4 ? [...prev.slice(1), name] : [...prev, name]));
  const colorOf = name => COLORS.series[Math.max(0, selected.indexOf(name)) % COLORS.series.length];
  const primary = selected[0];
  const hist = primary ? model.history[primary] : [];
  const heroSum = primary ? exerciseSummary(model.history[primary]) : null;
  const heroU = primary ? unitFor(primary, unit) : unit;
  // Periodi di allenamento continuo (separati da pause > 14 gg) con la media dei miglioramenti sessione dopo sessione
  const sessRows = useMemo(() => {
    const periodOf = new Array(hist.length);
    const periods = [];
    hist.forEach((s, i) => {
      if (i === 0 || daysBetween(hist[i - 1].date, s.date) > 14) periods.push({ idx: [] });
      periods[periods.length - 1].idx.push(i);
      periodOf[i] = periods.length - 1;
    });
    periods.forEach(pd => {
      const ds = pd.idx.slice(1).map(i => hist[i].deltaPct).filter(v => v != null);
      pd.avg = ds.length ? ds.reduce((a, v) => a + v, 0) / ds.length : null;
    });
    const out = [];
    const start = Math.max(0, hist.length - 10);
    for (let i = hist.length - 1; i >= start; i--) {
      const pd = periods[periodOf[i]];
      const prevInList = out[out.length - 1];
      const first = !prevInList || prevInList.pi !== periodOf[i];
      const gap = i > 0 ? daysBetween(hist[i - 1].date, hist[i].date) : 0;
      const avg = pd.avg;
      const tone = avg == null ? 'flat' : Math.abs(avg) < 0.0005 ? 'flat' : avg > 0 ? 'up' : 'down';
      const avgTxt = avg == null ? '' : `${avg > 0.0005 ? '+' : avg < -0.0005 ? '−' : ''}${num(Math.abs(avg) * 100, 1)}% / sess.`;
      out.push({ s: hist[i], pi: periodOf[i], first, span: 1, avg, tone, avgTxt, gap, paused: gap > 14 });
    }
    // rowSpan = righe visibili dello stesso periodo
    for (let k = 0; k < out.length; k++) {
      if (!out[k].first) continue;
      let n = 1; while (k + n < out.length && out[k + n].pi === out[k].pi) n++;
      out[k].span = n;
    }
    return out;
  }, [hist]);

  return (
    <div className="screen">
      <PageHeader title={t('progress')} t={t} onFile={onFile} importing={importing} msg={msg} profile={profile} onProfiles={onProfiles} />

      <div style={{ display: 'grid', gap: 8 }}>
        <button className="search search-btn" onClick={() => setPicker(true)} aria-haspopup="dialog">
          <Icon name="search" size={18} />
          <span className="field">{t('search')}</span>
        </button>
        <div className="chips">
          {chipList.length === 0 && <span className="muted" style={{ fontSize: 13, padding: '8px 0' }}>{t('noFavs')}</span>}
          {chipList.map(e => {
            const on = selected.includes(e.name);
            const c = on ? colorOf(e.name) : null;
            return (
              <button key={e.name} className={`chip ${on ? 'on' : ''}`} style={on ? { borderColor: c } : undefined} onClick={() => toggle(e.name)}>
                {on && <span className="dot" style={{ background: c }} />}
                {translateExercise(e.name, exLang)}
              </button>
            );
          })}
        </div>
      </div>

      {picker && (
        <ExercisePicker list={list} groups={groups} group={group} setGroup={setGroup} query={query} setQuery={setQuery} selected={selected} colorOf={colorOf} toggle={toggle}
          favs={favs} toggleFav={toggleFav} exLang={exLang} lang={lang} t={t} onClose={() => { setPicker(false); setQuery(''); setGroup(null); }} />
      )}

      {primary && heroSum && (
        <Hero tone="blue" eyebrow={translateExercise(primary, exLang)} tag={`${translateGroup(model.groupOf[primary], lang)} · 1RM stimato`}
          value={heroSum.bw ? <CountUp to={Math.round(heroSum.last.e1rm)} /> : <CountUp to={wv(heroSum.last.e1rm, heroU)} decimals={1} />} unit={heroSum.bw ? t('reps') : heroU}
          pills={<><DeltaPill v={heroSum.delta30} label="30 gg" /><DeltaPill v={heroSum.delta90} label="90 gg" /></>}
          foot={<RecordLine sum={heroSum} unit={heroU} lang={lang} t={t} />}>
        </Hero>
      )}

      {selected.length > 0 && <PrimeCard names={selected} model={model} colorOf={colorOf} exLang={exLang} lang={lang} unit={unit} decayScale={decayScale} />}

      {selected.length > 0 && (
        <Card>
          <div className="row between" style={{ marginBottom: 12 }}>
            <span className="ct">{t('trend')}</span>
            <Segmented small value={range} onChange={setRange} options={[
              { value: '1m', label: t('range1m') }, { value: '3m', label: t('range3m') }, { value: '6m', label: t('range6m') },
              { value: '1y', label: t('range1y') }, { value: 'all', label: t('rangeAll') },
            ]} />
          </div>
          <ProgressChart model={model} selected={selected} lang={lang} exLang={exLang} unit={unit} range={range} bands={bands} t={t} shift={shift} setShift={setShift} decayScale={decayScale} />
          <div className="hr" />
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="pill" onClick={() => setBands(b => !b)} style={{ color: bands ? COLORS.accent : undefined, background: bands ? 'rgba(47,140,255,.16)' : undefined }}>{bands ? t('bandsOn') : t('bandsOff')}</button>
          </div>
        </Card>
      )}

      {selected.slice(1).map(n => <SummaryCard key={n} name={n} color={colorOf(n)} model={model} lang={lang} exLang={exLang} unit={unit} t={t} />)}

      {primary && (
        <Card>
          <CardTitle icon="clock" tone="#A78BFA" sub={translateExercise(primary, exLang)}>{t('recentSessions')}</CardTitle>
          <table className="table sess">
            <thead><tr><th className="br-h" /><th>{t('date')}</th><th>{t('topSet')}</th><th>{t('est1rm')}</th></tr></thead>
            <tbody>
              {sessRows.map(r => {
                const s = r.s;
                return (
                  <React.Fragment key={s.date}>
                    <tr>
                      {r.first && (
                        <td className="br-cell" rowSpan={r.span}>
                          <span className={`br ${r.tone}`}>{r.avg != null && <em>{r.avgTxt}</em>}</span>
                        </td>
                      )}
                      <td className="d-cell">{dateShort(lang, s.date)}</td>
                      <td style={{ color: 'var(--text)', textAlign: 'left' }}>{topSetText({ name: primary, bw: s.bw, topKg: s.topKg, topReps: s.topReps }, unit, t)} {s.isPR && <PRBadge label={t('pr')} />}</td>
                      <td><span style={{ marginRight: 8 }}>{s.bw ? '' : wu(s.e1rm, unit, primary)}</span><span style={r.paused ? { opacity: 0.45 } : undefined}><Delta v={s.deltaPct} digits={1} compact /></span></td>
                    </tr>
                    {r.paused && (
                      <tr className="gap-row"><td colSpan={4}><span>{pauseText(lang, r.gap)}</span></td></tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
