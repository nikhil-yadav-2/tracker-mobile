// Local-time helpers. Same format as the server: "YYYY-MM-DDTHH:MM" or "YYYY-MM-DD".
const pad = (n: number) => String(n).padStart(2, '0');

export const isoDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const isoTime = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const isoNow = (d = new Date()) => `${isoDate(d)}T${isoTime(d)}`;

export function parseLocal(s: string | null | undefined): Date {
  if (!s) return new Date(NaN);
  const [d, t = '00:00'] = s.split('T');
  const [y, m, day] = d.split('-').map(Number);
  const [h, min] = t.split(':').map(Number);
  return new Date(y, m - 1, day, h, min);
}

export const addMinutes = (s: string, min: number) => isoNow(new Date(parseLocal(s).getTime() + min * 60000));
export const minutesBetween = (a: string | null | undefined, b: string | null | undefined) =>
  Math.max(0, Math.round((parseLocal(b).getTime() - parseLocal(a).getTime()) / 60000)) || 0;

export function dayLabel(date: string): string {
  const today = isoDate();
  const d = new Date(); d.setDate(d.getDate() + 1);
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (date === today) return 'Today';
  if (date === isoDate(d)) return 'Tomorrow';
  if (date === isoDate(y)) return 'Yesterday';
  return parseLocal(date).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
}

/** "19:00" for today, "Tomorrow 19:00", "Fri 5 Dec" … */
export function when(s: string | null | undefined): string {
  if (!s) return '';
  const day = s.slice(0, 10), time = s.slice(11);
  const label = dayLabel(day);
  if (label === 'Today') return time || 'Today';
  return time ? `${label} ${time}` : label;
}

export const duration = (min: number) => (min >= 60 ? `${Math.floor(min / 60)}h ${min % 60 ? `${min % 60}m` : ''}`.trim() : `${min}m`);
