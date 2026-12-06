// Local database on the phone. Same item model as the server; works fully offline.
// Every write marks the row dirty and bumps the store so screens re-render; sync.ts pushes dirty rows.
import * as SQLite from 'expo-sqlite';
import { randomUUID } from 'expo-crypto';
import { addMinutes, isoDate, isoNow, minutesBetween } from './time';

export type Item = {
  uid: string; kind: string; title: string; body: string; status: string; priority: number; tags: string;
  due: string | null; start: string | null; end: string | null; remind_at: string | null; reminded: number;
  parent_uid: string | null; after_uid: string | null; meta: string; created: string; updated: string; mtime: number;
  deleted: number; dirty: number;
};

export const db = SQLite.openDatabaseSync('tracker.db');
db.execSync(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS items (
    uid TEXT PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'task', title TEXT NOT NULL, body TEXT DEFAULT '',
    status TEXT DEFAULT 'todo', priority INTEGER DEFAULT 3, tags TEXT DEFAULT '', due TEXT, start TEXT, "end" TEXT,
    remind_at TEXT, reminded INTEGER DEFAULT 0, parent_uid TEXT, after_uid TEXT, meta TEXT DEFAULT '{}',
    created TEXT, updated TEXT, mtime INTEGER, deleted INTEGER DEFAULT 0, dirty INTEGER DEFAULT 1);
  CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT);
`);
// Columns added after the first release (old phones upgrade in place).
for (const col of ['after_uid TEXT']) {
  try { db.execSync(`ALTER TABLE items ADD COLUMN ${col}`); } catch { /* already there */ }
}

// ---------------------------------------------------------------- tiny reactive store

let version = 0;
const listeners = new Set<() => void>();
export const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const getVersion = () => version;
const afterWriteHooks: (() => void)[] = [];
export const onLocalWrite = (fn: () => void) => afterWriteHooks.push(fn);
export function bump(local = true) {
  version++;
  listeners.forEach(l => l());
  if (local) afterWriteHooks.forEach(h => h());
}

// ---------------------------------------------------------------- kv

export const kvGet = (key: string) => db.getFirstSync<{ value: string }>('SELECT value FROM kv WHERE key=?', key)?.value ?? null;
export const kvSet = (key: string, value: string) => db.runSync('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', key, value);

// ---------------------------------------------------------------- debug log (uploaded with each sync to data/events.log)

export function logEvent(event: string, data: Record<string, unknown> = {}) {
  try {
    const buf = JSON.parse(kvGet('logs') || '[]');
    buf.push({ event, at: isoNow() + ':' + String(new Date().getSeconds()).padStart(2, '0'), ...data });
    kvSet('logs', JSON.stringify(buf.slice(-300)));
  } catch {}
}
export const pendingLogs = (): Record<string, unknown>[] => { try { return JSON.parse(kvGet('logs') || '[]'); } catch { return []; } };
export const dropLogs = (n: number) => kvSet('logs', JSON.stringify(pendingLogs().slice(n)));

// ---------------------------------------------------------------- writes

const COLS = ['uid', 'kind', 'title', 'body', 'status', 'priority', 'tags', 'due', 'start', 'end', 'remind_at', 'reminded',
  'parent_uid', 'after_uid', 'meta', 'created', 'updated', 'mtime', 'deleted', 'dirty'] as const;
const q = (c: string) => `"${c}"`;

export function upsertRaw(row: Partial<Item> & { uid: string }) {
  const keys = COLS.filter(k => k in row);
  db.runSync(
    `INSERT INTO items (${keys.map(q).join(',')}) VALUES (${keys.map(() => '?').join(',')})
     ON CONFLICT(uid) DO UPDATE SET ${keys.filter(k => k !== 'uid').map(k => `${q(k)}=excluded.${q(k)}`).join(',')}`,
    keys.map(k => (row as any)[k] ?? null),
  );
}

export type NewItem = {
  title: string; kind?: string; body?: string; priority?: number; tags?: string; status?: string;
  due?: string | null; start?: string | null; end?: string | null; durationMin?: number | null;
  remindAt?: string | null; remindBeforeMin?: number | null; parentUid?: string | null; meta?: object;
  afterUid?: string | null; // chain: this comes after that item
};

export function addItem(a: NewItem): Item {
  const kind = a.kind || 'task';
  let end = a.end ?? null;
  if (a.start && a.durationMin && !end) end = addMinutes(a.start, a.durationMin);
  const anchor = a.start || a.due;
  let remind = a.remindAt ?? null;
  if (a.remindBeforeMin != null && anchor && anchor.length > 10) remind = addMinutes(anchor, -a.remindBeforeMin);
  if (kind === 'reminder' && !remind && anchor && anchor.length > 10) remind = anchor;
  const now = isoNow();
  const row: Item = {
    uid: randomUUID().replace(/-/g, ''), kind, title: a.title.trim(), body: a.body || '', priority: a.priority ?? 3,
    status: a.status || (kind === 'log' ? (end ? 'done' : 'doing') : 'todo'), tags: a.tags || '',
    due: a.due ?? null, start: a.start ?? null, end, remind_at: remind, reminded: 0, parent_uid: a.parentUid ?? null,
    after_uid: a.afterUid ?? null,
    meta: JSON.stringify(a.meta || {}), created: now, updated: now, mtime: Date.now(), deleted: 0, dirty: 1,
  };
  upsertRaw(row);
  bump();
  return row;
}

const unlockHooks: ((items: Item[]) => void)[] = [];
/** Called with the next steps of a chain that just became available (their previous step was finished). */
export const onUnlock = (fn: (items: Item[]) => void) => unlockHooks.push(fn);

export function updateItem(uid: string, fields: Partial<Item>) {
  const cur = getItem(uid);
  if (!cur) return;
  const next = { ...fields, updated: isoNow(), mtime: Math.max(Date.now(), cur.mtime + 1), dirty: 1 } as Partial<Item>;
  if ('remind_at' in fields) next.reminded = 0;
  const finished = fields.status === 'done' && cur.status !== 'done';
  if (finished) next.meta = JSON.stringify({ ...parseMeta(fields.meta ?? cur.meta), done_at: isoNow() });
  // Write the full row: SQLite checks NOT NULL columns (title) on the INSERT part of an upsert.
  upsertRaw({ ...cur, ...next, uid });
  bump();
  if (finished) {
    const unlocked = nextSteps(uid).filter(i => i.status !== 'done' && i.status !== 'skipped');
    if (unlocked.length) unlockHooks.forEach(h => h(unlocked));
  }
}

export const parseMeta = (m: string | null | undefined): Record<string, any> => { try { return JSON.parse(m || '{}'); } catch { return {}; } };

export const setStatus = (uid: string, status: string) => updateItem(uid, { status });
export const removeItem = (uid: string) => updateItem(uid, { deleted: 1 });

// ---------------------------------------------------------------- reads

const LIVE = 'deleted=0';
export const getItem = (uid: string) => db.getFirstSync<Item>('SELECT * FROM items WHERE uid=?', uid);

export function listItems(opts: { status?: string[]; kinds?: string[]; query?: string; limit?: number } = {}): Item[] {
  const where = [LIVE, "kind NOT IN ('log','ask')"], args: any[] = [];
  if (opts.kinds) { where.push(`kind IN (${opts.kinds.map(() => '?').join(',')})`); args.push(...opts.kinds); }
  if (opts.status) { where.push(`status IN (${opts.status.map(() => '?').join(',')})`); args.push(...opts.status); }
  if (opts.query) { where.push('(title LIKE ? OR body LIKE ? OR tags LIKE ?)'); args.push(...Array(3).fill(`%${opts.query}%`)); }
  return db.getAllSync<Item>(
    `SELECT * FROM items WHERE ${where.join(' AND ')}
     ORDER BY priority, due IS NULL, due, start IS NULL, start, created DESC LIMIT ?`, ...args, opts.limit ?? 300);
}

export function nextTasks(n = 3, skip: string[] = []): Item[] {
  const today = isoDate();
  return listItems({ kinds: ['task'], status: ['todo', 'doing'] })
    .filter(t => !skip.includes(t.uid) && !waitingOn(t))
    .sort((a, b) => a.priority - b.priority
      || Number((a.due ?? '9999').slice(0, 10) > today) - Number((b.due ?? '9999').slice(0, 10) > today)
      || Number(a.status !== 'doing') - Number(b.status !== 'doing')
      || (a.due ?? '9999').localeCompare(b.due ?? '9999'))
    .slice(0, n);
}

export function agenda(date = isoDate()) {
  const day = db.getAllSync<Item>(
    `SELECT * FROM items WHERE ${LIVE} AND kind != 'ask' AND (substr(start,1,10)=? OR substr(due,1,10)=? OR substr(remind_at,1,10)=?)
     ORDER BY coalesce(start, remind_at, due)`, date, date, date);
  const overdue = db.getAllSync<Item>(
    `SELECT * FROM items WHERE ${LIVE} AND kind IN ('task','note') AND due < ? AND status NOT IN ('done','skipped') ORDER BY due`, date);
  return {
    schedule: day.filter(i => i.kind === 'event' || i.kind === 'reminder'),
    due: day.filter(i => i.kind === 'task' || i.kind === 'note'),
    logged: day.filter(i => i.kind === 'log'),
    overdue,
  };
}

export const running = () =>
  db.getFirstSync<Item>(`SELECT * FROM items WHERE ${LIVE} AND kind='log' AND "end" IS NULL ORDER BY start DESC`);

export function startTimer(title: string, tags = '', meta: object = {}, parentUid: string | null = null) {
  stopTimer();
  if (parentUid) setStatus(parentUid, 'doing');
  return addItem({ title, kind: 'log', start: isoNow(), tags, meta, parentUid, status: 'doing' });
}

export function stopTimer(): { title: string; minutes: number } | null {
  const r = running();
  if (!r) return null;
  const end = isoNow();
  updateItem(r.uid, { end, status: 'done' });
  return { title: r.title, minutes: minutesBetween(r.start!, end) };
}

export function timeReport(from: string, to = from) {
  const logs = db.getAllSync<Item>(
    `SELECT * FROM items WHERE ${LIVE} AND kind='log' AND substr(start,1,10) BETWEEN ? AND ? ORDER BY start`, from, to);
  const byTag: Record<string, number> = {};
  let total = 0;
  for (const l of logs) {
    const m = minutesBetween(l.start!, l.end || isoNow());
    total += m;
    for (const t of (l.tags || 'other').split(',').map(x => x.trim()).filter(Boolean)) byTag[t] = (byTag[t] || 0) + m;
  }
  return { total, byTag: Object.entries(byTag).sort((a, b) => b[1] - a[1]), logs };
}

export const asks = () => db.getAllSync<Item>(`SELECT * FROM items WHERE ${LIVE} AND kind='ask' ORDER BY created DESC, mtime DESC LIMIT 30`);

export const upcomingReminders = () => db.getAllSync<Item>(
  `SELECT * FROM items WHERE ${LIVE} AND remind_at > ? AND reminded=0 AND status NOT IN ('done','skipped') ORDER BY remind_at LIMIT 60`, isoNow());

/** Open tasks with a deadline and no reminder of their own (they get a deadline alert). */
export const upcomingDeadlines = () => db.getAllSync<Item>(
  `SELECT * FROM items WHERE ${LIVE} AND kind IN ('task','note') AND due IS NOT NULL AND remind_at IS NULL
   AND status NOT IN ('done','skipped') AND substr(due,1,10) >= ? ORDER BY due LIMIT 60`, isoDate());

/** Find an open item by spoken name ("done call mom"). Best effort: all words must match. */
export function findOpen(name: string): Item | null {
  const words = name.toLowerCase().split(/\s+/).filter(w => w.length > 1);
  const items = listItems({ status: ['todo', 'doing', 'blocked'] });
  return items.find(i => i.title.toLowerCase() === name.toLowerCase())
    ?? items.find(i => words.every(w => i.title.toLowerCase().includes(w)))
    ?? items.find(i => words.some(w => w.length > 3 && i.title.toLowerCase().includes(w)))
    ?? null;
}

// ---------------------------------------------------------------- chains (A -> B -> C)

/** The unfinished previous step this item waits for, or null. */
export function waitingOn(item: Item): Item | null {
  if (!item.after_uid) return null;
  const prev = getItem(item.after_uid);
  return prev && !prev.deleted && prev.status !== 'done' && prev.status !== 'skipped' ? prev : null;
}

export const nextSteps = (uid: string) =>
  db.getAllSync<Item>(`SELECT * FROM items WHERE ${LIVE} AND after_uid=? ORDER BY created`, uid);

/** Minutes of time tracked on an item (timers started from it). */
export function trackedMin(uid: string): number {
  const logs = db.getAllSync<Item>(`SELECT * FROM items WHERE ${LIVE} AND kind='log' AND parent_uid=?`, uid);
  return logs.reduce((sum, l) => sum + minutesBetween(l.start, l.end || isoNow()), 0);
}

/** Whole chain the item belongs to, first step to last. A single item returns [item]. */
export function chainOf(uid: string): Item[] {
  let first = getItem(uid);
  const seen = new Set<string>();
  while (first?.after_uid && !seen.has(first.uid)) {
    seen.add(first.uid);
    const prev = getItem(first.after_uid);
    if (!prev || prev.deleted) break;
    first = prev;
  }
  if (!first) return [];
  const out: Item[] = [], queue = [first], done = new Set<string>();
  while (queue.length) {
    const cur = queue.shift()!;
    if (done.has(cur.uid)) continue;
    done.add(cur.uid);
    out.push(cur);
    queue.push(...nextSteps(cur.uid));
  }
  return out;
}
