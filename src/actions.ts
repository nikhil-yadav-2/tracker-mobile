// Runs a parsed command against the local DB. Everything here works offline.
import * as Location from 'expo-location';
import { addItem, findOpen, logEvent, setStatus, startTimer, stopTimer, updateItem } from './db';
import { Command } from './parse';
import { syncNow } from './sync';
import { duration } from './time';

export function askAssistant(text: string) {
  const a = addItem({ kind: 'ask', title: text.trim() });
  logEvent('ask_created', { uid: a.uid, q: a.title });
  syncNow();
  return 'Sent to assistant. Answer arrives when your laptop is reachable.';
}

export function startTracking(title: string, tags: string, parentUid: string | null = null) {
  const log = startTimer(title, tags, {}, parentUid);
  // Attach location in the background (never blocks the timer).
  (async () => {
    const { granted } = await Location.requestForegroundPermissionsAsync();
    if (!granted) return;
    const p = await Location.getLastKnownPositionAsync() ?? await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    updateItem(log.uid, { meta: JSON.stringify({ location: { lat: +p.coords.latitude.toFixed(5), lon: +p.coords.longitude.toFixed(5) } }) });
  })().catch(() => {});
  return `Tracking ${title}`;
}

/** Execute a command; returns a short message for a toast. */
export function run(c: Command, text = ''): string {
  let msg = '';
  try { msg = runInner(c); } catch (e: any) { msg = 'Error: ' + e.message; }
  logEvent('command', { text, type: c.type, result: msg });
  return msg;
}

function runInner(c: Command): string {
  switch (c.type) {
    case 'stop': {
      const r = stopTimer();
      return r ? `Stopped ${r.title} · ${duration(r.minutes)}` : 'No timer running';
    }
    case 'start':
      return startTracking(c.title, c.tags);
    case 'status': {
      const item = findOpen(c.name);
      if (!item) return `No open item matching "${c.name}"`;
      setStatus(item.uid, c.status);
      return `${item.title} → ${c.status}`;
    }
    case 'ask':
      return askAssistant(c.text);
    case 'add': {
      const at = c.date ? (c.time ? `${c.date}T${c.time}` : c.date) : null;
      const timed = c.kind === 'event' || c.kind === 'reminder';
      addItem({
        title: c.title, kind: c.kind, priority: c.priority, tags: c.tags,
        due: timed ? null : at, start: timed ? at : null, durationMin: c.durationMin,
        remindBeforeMin: c.time ? c.remindBeforeMin : null,
      });
      return `Added ${c.kind}: ${c.title}`;
    }
  }
}
