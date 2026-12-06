// Two-way sync with the laptop server (POST /api/tools/sync). Phone works offline; this runs whenever possible.
import { AppState } from 'react-native';
import { bump, db, dropLogs, getItem, Item, kvGet, kvSet, logEvent, onLocalWrite, pendingLogs, upsertRaw } from './db';
import { notifyAnswer, refreshNotifications } from './notify';

export type SyncState = { status: 'idle' | 'syncing' | 'ok' | 'offline' | 'nourl'; at: number | null; error?: string };
let state: SyncState = { status: kvGet('server') ? 'idle' : 'nourl', at: Number(kvGet('lastSyncAt')) || null };
const listeners = new Set<() => void>();
export const syncState = () => state;
export const subscribeSync = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const setState = (s: SyncState) => { state = s; listeners.forEach(l => l()); };

export const getServer = () => kvGet('server') || '';
export function setServer(url: string) {
  let u = url.trim().replace(/\/+$/, '');
  if (u && !/^https?:\/\//.test(u)) u = 'http://' + u;
  kvSet('server', u);
  setState({ ...state, status: u ? 'idle' : 'nourl' });
  return u;
}

export async function call<T = any>(name: string, args: object = {}, timeoutMs = 15000): Promise<T> {
  const base = getServer();
  if (!base) throw new Error('No server set');
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(`${base}/api/tools/${name}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args), signal: ctl.signal,
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.detail || `HTTP ${r.status}`);
    return j as T;
  } catch (e: any) {
    throw new Error(e?.name === 'AbortError' ? 'Laptop not reachable' : e?.message || String(e));
  } finally {
    clearTimeout(t);
  }
}

let running: Promise<void> | null = null;
export function syncNow(): Promise<void> {
  if (!running) running = doSync().finally(() => { running = null; });
  return running;
}

async function doSync() {
  if (!getServer()) { setState({ status: 'nourl', at: state.at }); return; }
  setState({ ...state, status: 'syncing' });
  try {
    let since = Number(kvGet('seq') || 0);
    const dirty = db.getAllSync<Item>('SELECT * FROM items WHERE dirty=1');
    const wire = dirty.map(({ dirty: _d, ...r }) => ({ ...r, meta: safeJson(r.meta) }));
    const answered: Item[] = [];
    if (state.status === 'offline') logEvent('sync_recovering', { pending: dirty.length });
    const logs = pendingLogs();
    for (let first = true; ; first = false) {
      const res = await call<{ changes: any[]; seq: number }>('sync', { changes: first ? wire : [], since, logs: first ? logs : [] }, 30000);
      if (first) dropLogs(logs.length);
      db.withTransactionSync(() => {
        for (const c of res.changes) {
          const local = getItem(c.uid);
          if (local && local.mtime >= c.mtime) continue;
          if (c.kind === 'ask' && c.status === 'done' && local && local.status !== 'done') answered.push(c);
          upsertRaw({ ...c, meta: typeof c.meta === 'string' ? c.meta : JSON.stringify(c.meta ?? {}), dirty: 0 });
        }
        if (first) for (const d of dirty) db.runSync('UPDATE items SET dirty=0 WHERE uid=? AND mtime=?', d.uid, d.mtime);
      });
      since = res.seq;
      kvSet('seq', String(since));
      if (res.changes.length < 2000) break;
    }
    const at = Date.now();
    kvSet('lastSyncAt', String(at));
    setState({ status: 'ok', at });
    bump(false);
    answered.forEach(notifyAnswer);
  } catch (e: any) {
    if (state.status !== 'offline' || state.error !== e.message) logEvent('sync_error', { error: e.message, server: getServer() });
    setState({ status: 'offline', at: state.at, error: e.message });
  }
  refreshNotifications().catch(() => {});
}

const safeJson = (s: string) => { try { return JSON.parse(s || '{}'); } catch { return {}; } };

/** Sync on start, when the app comes to the foreground, every 5s while open, and shortly after local edits. */
export function startAutoSync() {
  let debounce: ReturnType<typeof setTimeout> | undefined;
  onLocalWrite(() => {
    refreshNotifications().catch(() => {});
    clearTimeout(debounce);
    debounce = setTimeout(syncNow, 800);
  });
  logEvent('app_start', { server: getServer() });
  syncNow();
  const timer = setInterval(() => AppState.currentState === 'active' && syncNow(), 5000);
  const sub = AppState.addEventListener('change', s => s === 'active' && syncNow());
  return () => { clearInterval(timer); sub.remove(); };
}
