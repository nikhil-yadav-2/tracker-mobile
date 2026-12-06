// Offline command parser for voice/typed input. Handles the common commands instantly with no LLM;
// anything it doesn't understand becomes an 'ask' for the laptop agent.
import { isoDate, isoNow } from './time';

export type Command =
  | { type: 'add'; kind: 'task' | 'event' | 'reminder' | 'note'; title: string; priority: number; tags: string;
      date: string | null; time: string | null; durationMin: number | null; remindBeforeMin: number | null }
  | { type: 'start'; title: string; tags: string }
  | { type: 'stop' }
  | { type: 'status'; name: string; status: 'done' | 'blocked' | 'todo' | 'skipped' }
  | { type: 'ask'; text: string };

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const NUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty-five': 45, fortyfive: 45, half: 0.5 };
const num = (s: string) => (s in NUM ? NUM[s] : parseFloat(s));

export const TAG_WORDS: [RegExp, string][] = [
  [/\b(commut\w*|drive|driving|travel\w*|metro|bus|cab)\b/, 'commute'],
  [/\b(gym|workout|exercise|run|running|walk|yoga)\b/, 'health'],
  [/\b(office|work|meeting|call|standup|stand-up|code|coding|deep work)\b/, 'work'],
  [/\b(lunch|dinner|breakfast|break)\b/, 'break'],
  [/\b(home|family|chores|groceries|shopping)\b/, 'home'],
  [/\b(study|read|reading|learn\w*|course)\b/, 'learning'],
];
export const guessTags = (s: string) => TAG_WORDS.filter(([re]) => re.test(s.toLowerCase())).map(([, t]) => t).slice(0, 2).join(',');

function clean(s: string) {
  return s.replace(/\s+/g, ' ').replace(/^(to|a|an|the|about|for|that)\s+/i, '').replace(/\s+(for|at|on|by|to|and)$/i, '')
    .replace(/[.,!?]+$/, '').trim();
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Pull date/time/duration/priority phrases out of text. Returns what it found and the leftover text. */
export function extractWhen(input: string, now = new Date()) {
  // Match case-insensitively but keep the original casing of whatever is left (names, places).
  let s = ' ' + input.replace(/\b([ap])\.\s?m\.?/gi, '$1m').replace(/\s+/g, ' ') + ' ';
  let date = null as string | null, time = null as string | null, durationMin = null as number | null;
  let priority = 3, remindBeforeMin = null as number | null;
  const take = (re: RegExp, fn: (m: string[]) => void) => {
    const m = s.match(new RegExp(re.source, re.flags.includes('i') ? re.flags : re.flags + 'i'));
    if (m) { fn(Array.from(m, x => (x ?? '').toLowerCase())); s = s.replace(m[0], ' '); }
  };

  take(/\b(remind me|with a reminder|reminder)?\s*(\d+|\w+) (min|mins|minutes|hour|hours|hr|hrs) (before|earlier|prior)\b/, m => {
    const n = num(m[2]); remindBeforeMin = Math.round(/^h/.test(m[3]) ? n * 60 : n);
  });
  take(/\bfor (\d+(?:\.\d+)?|an?|one|two|three|half an?|half) (hours?|hrs?|minutes?|mins?)\b/, m => {
    const n = m[1].startsWith('half') ? 0.5 : num(m[1]); durationMin = Math.round(/^h/.test(m[2]) ? n * 60 : n);
  });
  take(/\bfor (\d+(?:\.\d+)?) ?(h|m)\b/, m => { durationMin = Math.round(m[2] === 'h' ? +m[1] * 60 : +m[1]); });
  take(/\b(urgent(ly)?|asap|top priority|p1)\b/, () => { priority = 1; });
  take(/\b(high priority|important|p2)\b/, () => { priority = 2; });
  take(/\b(low priority|whenever|someday|p4)\b/, () => { priority = 4; });

  take(/\b(?:in|after) (\d+|an?|one|two|three|half an?) (minutes?|mins?|hours?|hrs?)\b/, m => {
    const n = m[1].startsWith('half') ? 0.5 : num(m[1]);
    const d = new Date(now.getTime() + (/^h/.test(m[2]) ? n * 60 : n) * 60000);
    date = isoDate(d); time = isoNow(d).slice(11);
  });
  take(/\b(day after tomorrow)\b/, () => { const d = new Date(now); d.setDate(d.getDate() + 2); date = isoDate(d); });
  take(/\b(tomorrow|tmrw|tmr)\b/, () => { const d = new Date(now); d.setDate(d.getDate() + 1); date = isoDate(d); });
  take(/\b(today|tonight|this evening|this morning|this afternoon)\b/, m => {
    date = isoDate(now);
    if (!time && m[1] === 'tonight') time = '21:00';
  });
  take(new RegExp(`\\b(on |next |this )?(${WEEKDAYS.join('|')})\\b`), m => {
    const target = WEEKDAYS.indexOf(m[2]);
    const d = new Date(now);
    let add = (target - d.getDay() + 7) % 7;
    if (add === 0 || m[1]?.trim() === 'next') add += add === 0 ? 7 : 0;
    d.setDate(d.getDate() + add); date = isoDate(d);
  });

  const setTime = (h: number, min: number, ampm?: string) => {
    if (ampm === 'pm' && h < 12) h += 12;
    if (ampm === 'am' && h === 12) h = 0;
    if (!ampm && h < 12) {
      // No am/pm: pick the next sensible occurrence (7 -> 19:00 if it's already past 7am today).
      const isToday = !date || date === isoDate(now);
      if (h < 7 || (isToday && h * 60 + min <= now.getHours() * 60 + now.getMinutes())) h += 12;
    }
    time = `${String(h % 24).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  };
  take(/\b(at |by |around |@)?(\d{1,2})[:.](\d{2}) ?(am|pm)?\b/, m => setTime(+m[2], +m[3], m[4]));
  take(/\b(at |by |around |@)?(\d{1,2}) ?(am|pm)\b/, m => setTime(+m[2], 0, m[3]));
  take(/\b(at|by|around|@) (\d{1,2})\b(?! (min|hour|hr))/, m => setTime(+m[2], 0));
  take(/\b(at |by )?(noon|midday)\b/, () => { time = '12:00'; });
  if (!time) take(/\b(in the |this )?(morning|afternoon|evening|night)\b/, m => {
    time = { morning: '09:00', afternoon: '14:00', evening: '18:00', night: '21:00' }[m[2] as 'morning'];
  });
  if (time && !date) {
    date = isoDate(now);
    if (time <= isoNow(now).slice(11)) { const d = new Date(now); d.setDate(d.getDate() + 1); date = isoDate(d); }
  }
  return { rest: s.trim(), date, time, durationMin, priority, remindBeforeMin } as {
    rest: string; date: string | null; time: string | null; durationMin: number | null; priority: number; remindBeforeMin: number | null;
  };
}

export function parseCommand(raw: string, now = new Date()): Command {
  const text = raw.trim().replace(/^(hey|ok|okay|please|can you|could you|i want to|i need to|i have to|i've got to)\s+/i, '').trim();
  const t = text.toLowerCase().replace(/[.!?]+$/, '');
  if (!t) return { type: 'ask', text: raw };

  // Stop timer
  if (/^(stop|end|finish|pause)( (the|my))?( (timer|tracking|clock|it|session))?$/.test(t) || /^i('m| am) (done|back|finished)$/.test(t)) {
    return { type: 'stop' };
  }
  // Start timer
  let m = t.match(/^(start|begin|track|starting|log time for|start tracking|start timer for|i'm starting|i am starting|going to the|heading to|leaving for)\s+(?:the\s+|my\s+|a\s+)?(?:timer for\s+|tracking\s+)?(.+)$/);
  if (m && !/\b(at|tomorrow|today|on \w+day)\b/.test(m[2])) {
    const title = cap(clean(m[2]));
    return { type: 'start', title, tags: guessTags(title) };
  }
  // Status changes (not "do B after A is done": that is a chained task, not a status change)
  const chained = /\s(?:after|once|when)\s/.test(t) && !/^(?:mark|set)\s/.test(t);
  if (!chained) m = t.match(/^(?:mark |set )?(.+?) (?:as |is )?(done|complete|completed|finished)$/) || t.match(/^(?:i )?(?:done|finished|completed|complete)(?: with)? (.+)$/);
  if (m && !chained) return { type: 'status', name: clean(m[1]), status: 'done' };
  m = t.match(/^(?:block|blocked|pause) (.+)$/) || t.match(/^(.+?) (?:is )?blocked$/);
  if (m) return { type: 'status', name: clean(m[1]), status: 'blocked' };
  m = t.match(/^(?:unblock|resume|reopen) (.+)$/);
  if (m) return { type: 'status', name: clean(m[1]), status: 'todo' };
  m = t.match(/^(?:skip|cancel|drop) (.+)$/);
  if (m) return { type: 'status', name: clean(m[1]), status: 'skipped' };

  // Add task / reminder / event / note
  let kind: 'task' | 'event' | 'reminder' | 'note' | null = null;
  let body = text;
  m = text.match(/^remind me (?:to |about )?(.+)$/i) || text.match(/^(?:set |add |create )?(?:a )?reminder (?:to |for |about )?(.+)$/i);
  if (m) { kind = 'reminder'; body = m[1]; }
  if (!kind) {
    m = text.match(/^(?:add|create|new|make|schedule|put|book)\s+(?:a |an )?((?:urgent|important|high priority|low priority) )?(task|todo|to-do|event|meeting|call|appointment|note)?\s*(?:to |for |called |named |:)?\s*(.+)$/i);
    if (m) {
      const k = (m[2] || '').toLowerCase();
      kind = k === 'note' ? 'note' : /event|meeting|call|appointment/.test(k) ? 'event' : 'task';
      body = (m[1] || '') + (k === 'meeting' || k === 'call' ? k + ' ' : '') + m[3];
    }
  }
  if (!kind) {
    m = text.match(/^(?:note|note down|write down|jot down)[: ]+(.+)$/i);
    if (m) { kind = 'note'; body = m[1]; }
  }
  if (!kind) {
    m = text.match(/^(?:i have|i've got|there's|i got) (?:a |an )?(meeting|call|appointment|event)\s*(.*)$/i);
    if (m) { kind = 'event'; body = `${m[1]} ${m[2]}`; }
  }
  if (!kind) return { type: 'ask', text: raw.trim() };

  const w = extractWhen(body, now);
  let title = cap(clean(w.rest)) || 'Untitled';
  if (kind === 'task' && w.time && (w.durationMin || /\b(meeting|appointment|interview|dentist|doctor|call with)\b/i.test(title))) kind = 'event';
  const remindBeforeMin = w.remindBeforeMin ?? (w.time ? (kind === 'event' ? 10 : 0) : null);
  title = title.replace(/^Me /, '');
  return { type: 'add', kind, title, priority: w.priority, tags: guessTags(title), date: w.date, time: w.time,
           durationMin: w.durationMin, remindBeforeMin };
}

/** Human summary for the preview card. */
export function describe(c: Command): string {
  switch (c.type) {
    case 'stop': return 'Stop the running timer';
    case 'start': return `Start timer: ${c.title}${c.tags ? ` · #${c.tags.replace(',', ' #')}` : ''}`;
    case 'status': return `Mark "${c.name}" ${c.status}`;
    case 'ask': return 'Ask the assistant (answered by your laptop)';
    case 'add': {
      const bits = [c.date && c.date !== isoDate() ? c.date : c.date ? 'today' : '', c.time, c.durationMin ? `${c.durationMin} min` : '',
        c.priority !== 3 ? `P${c.priority}` : '', c.remindBeforeMin != null && c.time ? `remind ${c.remindBeforeMin ? c.remindBeforeMin + 'm before' : 'on time'}` : ''];
      return `New ${c.kind}: ${c.title}${bits.some(Boolean) ? ' · ' + bits.filter(Boolean).join(' · ') : ''}`;
    }
  }
}
