import React, { useEffect, useMemo, useRef, useState } from 'react';
import Papa from 'papaparse';
import logo from './assets/phyzx-icon.png';
import { WORKOUT_DATA_KEY, UNITS_KEY } from './lib/core.js';
import { buildModel, profileFixes, liftoffRowsToRaw, mergeRows, replaceByDate, fixRaw, normalizeRows, snapKg } from './lib/stats.js';
import { makeT } from './lib/i18n.js';
import { Icon, DockIcon, Label } from './ui/kit.jsx';
import { ProfileButton, ProfileSheet } from './ui/Profiles.jsx';
import { keyFor, loadProfiles, saveProfiles, loadActive, saveActive, newProfile, cleanName, wipeProfileData } from './lib/profiles.js';
import { readKeyFromUrl, storedKey, storeKey, clearKey, verifyKey, resetLocal, syncNow, touch, addDeleted, setSyncListener } from './lib/sync.js';
import { NotFound, Offline } from './ui/NotFound.jsx';
import { notifyOthers, autoEnablePush } from './lib/push.js';
import Recent from './screens/Recent.jsx';
import Analysis from './screens/Analysis.jsx';
import Progress from './screens/Progress.jsx';

const MIGRATION_KEY = 'phyzx-data-v2';

const read = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* storage non disponibile */ } };

// Carica i dati salvati; la prima volta riporta i pesi dei vecchi import (arrotondati a 0,1 kg) alle libbre esatte.
function loadRaw(id = 'main') {
  const key = keyFor(WORKOUT_DATA_KEY, id);
  const saved = read(key);
  if (!saved) return [];
  try {
    let rows = JSON.parse(saved);
    if (!Array.isArray(rows)) return [];
    rows = normalizeRows(rows);
    if (id === 'main' && !read(MIGRATION_KEY)) {
      rows = rows.map(r => [r[0], r[1], r[2], snapKg(r[3]), r[4]]);
      write(key, JSON.stringify(rows));
      write(MIGRATION_KEY, '1');
    }
    return rows;
  } catch (e) { return []; }
}

function parseCsv(file) {
  return new Promise((resolve, reject) => {
    Papa.parse(file, { header: true, skipEmptyLines: true, transformHeader: h => String(h).replace(/^\uFEFF/, '').replace(/[\u2018\u2019`]/g, "'").trim().toLowerCase(), complete: r => resolve({ data: r.data, cols: r.meta.fields || [] }), error: reject });
  });
}

function Main({ syncKey, onInvalid }) {
  const [profiles, setProfiles] = useState(loadProfiles);
  const [activeId, setActiveId] = useState(() => loadActive(loadProfiles()));
  const [raw, setRaw] = useState(() => loadRaw(loadActive(loadProfiles())));
  const [profOpen, setProfOpen] = useState(false);
  const [rev, setRev] = useState(0);
  const [syncState, setSyncState] = useState('syncing');
  const activeRef = useRef(activeId);
  activeRef.current = activeId;
  const profile = profiles.find(p => p.id === activeId) || profiles[0];
  const lang = 'it';
  const exLang = 'en';
  const [unit] = useState(() => read(UNITS_KEY) || 'kg');
  const [tab, setTab] = useState('progress');
  const [importing, setImporting] = useState(false);
  const [msg, setMsg] = useState(null);

  const t = makeT(lang);
  const model = useMemo(() => buildModel(fixRaw(activeId, raw)), [raw, activeId]);

  
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => { const f = () => setScrolled(window.scrollY > 90); f(); window.addEventListener('scroll', f, { passive: true }); return () => window.removeEventListener('scroll', f); }, []);
  const go = next => { try { navigator.vibrate && navigator.vibrate(8); } catch (e) { /* noop */ } setTab(next); setMsg(null); try { window.scrollTo(0, 0); } catch (e) { /* noop */ } };

  // ricarica lo stato dopo che la sincronizzazione ha cambiato i dati locali
  const reload = () => {
    const list = loadProfiles();
    const id = list.some(p => p.id === activeRef.current) ? activeRef.current : list[0].id;
    saveActive(id); setProfiles(list); setActiveId(id); setRaw(loadRaw(id)); setRev(r => r + 1);
  };
  const runSync = async () => {
    setSyncState('syncing');
    const r = await syncNow(syncKey);
    if (r.status === 'invalid') { onInvalid(); return; }
    setSyncState(r.status === 'ok' ? 'ok' : 'offline');
    if (r.changed) reload();
  };
  useEffect(() => {
    setSyncListener(ev => {
      if (ev.state === 'invalid') { onInvalid(); return; }
      setSyncState(ev.state);
      if (ev.changed) reload();
    });
    runSync();
    autoEnablePush();
    const vis = () => { if (document.visibilityState === 'visible') runSync(); };
    document.addEventListener('visibilitychange', vis);
    return () => { document.removeEventListener('visibilitychange', vis); setSyncListener(null); };
  }, []);

  // File arrivato dal menu "Condividi" di Android (Liftoff → Phyzx): si importa dopo la prima sincronizzazione
  const sharedRef = useRef(new URLSearchParams(window.location.search).get('shared'));
  useEffect(() => { if (sharedRef.current !== null) { try { history.replaceState(null, '', window.location.pathname + window.location.hash); } catch (e) { /* noop */ } } }, []);
  useEffect(() => {
    if (sharedRef.current === null || syncState === 'syncing') return;
    const flag = sharedRef.current; sharedRef.current = null;
    (async () => {
      try {
        const cache = await caches.open('phyzx-share');
        const res = flag === '1' ? await cache.match('/__phyzx_shared__') : null;
        if (!res) { setMsg({ ok: false, text: 'Nessun file ricevuto.' }); return; }
        const text = await res.text();
        await cache.delete('/__phyzx_shared__');
        await onFile(new File([text], 'liftoff.csv', { type: 'text/csv' }), true);
      } catch (e) { setMsg({ ok: false, text: t('importError') }); }
    })();
  }, [syncState]);

  const switchTo = (id, list = profiles) => {
    saveActive(id); setActiveId(id); setRaw(loadRaw(id)); setTab('progress'); setMsg(null);
    try { window.scrollTo(0, 0); } catch (e) { /* noop */ }
    return list;
  };
  const addProfile = name => {
    const p = newProfile(profiles, name);
    const next = [...profiles, p];
    saveProfiles(next); setProfiles(next); switchTo(p.id); touch();
  };
  const renameProfile = (id, name) => {
    const next = profiles.map(p => (p.id === id ? { ...p, name: cleanName(name, p.name), u: Date.now() } : p));
    saveProfiles(next); setProfiles(next); touch();
  };
  const deleteProfile = id => {
    wipeProfileData(id);
    addDeleted(id);                                   // lapide: così la cancellazione arriva anche agli altri dispositivi
    if (profiles.length === 1) {                      // l'ultimo profilo resta, ma vuoto (nuovo id)
      const fresh = { ...newProfile([], profile.name), color: profile.color };
      saveProfiles([fresh]); setProfiles([fresh]); switchTo(fresh.id); touch(); return;
    }
    const next = profiles.filter(p => p.id !== id);
    saveProfiles(next); setProfiles(next);
    if (id === activeId) switchTo(next[0].id);
    touch();
  };

  async function onFile(file, shared = false) {
    setImporting(true); setMsg(null);
    try {
      const parsed = await parseCsv(file);
      const rows = liftoffRowsToRaw(parsed.data);
      if (!rows.length) { setMsg({ ok: false, text: t('importNone') + (parsed.cols.length ? ` (${parsed.data.length} righe; colonne: ${parsed.cols.slice(0, 8).join(', ')})` : '') }); return; }
      const { merged, added, read: n } = replaceByDate(raw, rows);
      // da ora i dati di questo profilo sono quelli del file: gli altri dispositivi devono adottarli, non unirli ai vecchi
      const now = Date.now();
      const list = loadProfiles().map(p => (p.id === activeId ? { ...p, u: now, re: now } : p));
      saveProfiles(list); setProfiles(list);
      write(keyFor(WORKOUT_DATA_KEY, activeId), JSON.stringify(merged));
      write(MIGRATION_KEY, '1');
      setRaw(merged);
      setMsg({ ok: true, text: t('imported')(added, n) + (shared && profile ? ` (${profile.name})` : '') });
      touch();
      if (added > 0) setTimeout(() => notifyOthers(profile.name, added), 2500);   // dopo la sincronizzazione, così chi apre trova già i dati
    } catch (e) {
      setMsg({ ok: false, text: t('importError') });
    } finally { setImporting(false); }
  }

  const sheet = profOpen && (
    <ProfileSheet profiles={profiles} activeId={activeId} onSwitch={id => switchTo(id)} onAdd={addProfile}
      onRename={renameProfile} onDelete={deleteProfile} sync={syncState} onClose={() => setProfOpen(false)} />
  );

  const props = { model, lang, exLang, unit, onFile, importing, msg, profile, profileId: activeId, onProfiles: () => setProfOpen(true) };
  const items = [
    { key: 'progress', label: t('navProgress'), icon: 'progress' },
    { key: 'recent', label: t('navRecent'), icon: 'recent' },
    { key: 'analysis', label: 'Analisi', icon: 'analysis' },
  ];

  return (
    <>
      <div className={`topbar ${scrolled ? 'on' : ''}`} aria-hidden="true">{items.find(i => i.key === tab).label}</div>
      <div className="app">
        {tab === 'recent' && <Recent key={`recent-${activeId}-${rev}`} {...props} />}
        {tab === 'progress' && <Progress key={`progress-${activeId}-${rev}`} {...props} />}
        {tab === 'analysis' && <Analysis key={`analysis-${activeId}-${rev}`} {...props} />}
      </div>
      <nav className="dock" aria-label="Navigazione">
        <div className="dock-in">
          {items.map(i => (
            <button key={i.key} className={tab === i.key ? 'on' : ''} aria-label={i.label} aria-current={tab === i.key ? 'page' : undefined} onClick={() => go(i.key)}>
              <DockIcon name={i.icon} active={tab === i.key} />
              <span className="lbl"><span>{i.label}</span></span>
            </button>
          ))}
        </div>
      </nav>
      {sheet}
    </>
  );
}

// Accesso: senza una chiave valida l'app mostra una normale pagina 404.
export default function App() {
  const [gate, setGate] = useState(() => {
    const urlKey = readKeyFromUrl();
    const stored = storedKey();
    // stessa chiave già salvata su questo dispositivo: si apre subito, la verifica non blocca niente
    if (urlKey && urlKey === stored) return { state: 'ok', key: stored };
    if (urlKey) return { state: 'checking', key: urlKey, prev: stored };
    if (stored) return { state: 'ok', key: stored };
    return { state: 'denied' };
  });
  // verifica della chiave del link; se manca la rete riprova da sola ogni 4 secondi
  useEffect(() => {
    if (gate.state !== 'checking' && gate.state !== 'offline') return;
    let stop = false, timer = null;
    const run = async () => {
      const v = await verifyKey(gate.key);
      if (stop) return;
      if (v === 'ok') {
        if (gate.prev && gate.prev !== gate.key) resetLocal();   // altra chiave su questo browser: niente mescolanze
        storeKey(gate.key);
        setGate({ state: 'ok', key: gate.key });
      } else if (v === 'offline') {
        if (gate.state !== 'offline') setGate(g => ({ ...g, state: 'offline' }));
        timer = setTimeout(run, 4000);
      } else setGate({ state: 'denied' });
    };
    run();
    return () => { stop = true; clearTimeout(timer); };
  }, []);
  useEffect(() => { document.title = gate.state === 'denied' ? '404 · Pagina non trovata' : 'Phyzx'; }, [gate.state]);

  if (gate.state === 'denied') return <NotFound />;
  if (gate.state === 'offline') return <Offline />;
  if (gate.state === 'checking') return <div style={{ minHeight: '100dvh', background: '#000' }} />;
  return <Main syncKey={gate.key} onInvalid={() => { clearKey(); setGate({ state: 'denied' }); }} />;
}
