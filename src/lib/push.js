// Le notifiche sono state tolte: questo toglie l'iscrizione rimasta sui dispositivi che le avevano attivate.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { storedKey } from './sync.js';

export async function dropPush() {
  try {
    ['phyzx-push-asked', 'phyzx-push-optout'].forEach(k => localStorage.removeItem(k));
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    const key = storedKey();
    if (key) {
      const h = { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` };
      try { await fetch(`${SUPABASE_URL}/rest/v1/rpc/phyzx_unsub`, { method: 'POST', headers: h, body: JSON.stringify({ p_key: key, p_endpoint: sub.endpoint }) }); } catch (e) { /* offline */ }
    }
    await sub.unsubscribe();
  } catch (e) { /* noop */ }
}
