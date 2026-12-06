// Phone notifications, kept rare so they matter: reminders and deadlines (scheduled on the phone,
// fire offline) and an ongoing "timer running" notification with the timer. Nothing for your own actions.
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { logEvent, running, upcomingDeadlines, upcomingReminders } from './db';
import { parseLocal, when } from './time';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

export async function setupNotifications() {
  if (Platform.OS === 'android') {
    // eslint-disable-next-line import/namespace -- AndroidImportance is exported (tsc confirms)
    const imp = Notifications.AndroidImportance;
    await Notifications.setNotificationChannelAsync('reminders', { name: 'Reminders', importance: imp.HIGH });
    await Notifications.setNotificationChannelAsync('timer', { name: 'Running timer', importance: imp.LOW });
    await Notifications.deleteNotificationChannelAsync('assistant').catch(() => {}); // old: answers no longer notify
  }
  await Notifications.requestPermissionsAsync();
}

let lastKey = '';
// Only things worth interrupting you for: reminders you set and deadlines. Never "task added" etc.
const DEADLINE_LEAD_MIN = 30;   // due at a time: alert this long before
const DEADLINE_DAY_ALERT = '09:00'; // due on a date only: alert that morning

type Alert = { id: string; date: Date; title: string; body: string };

function alerts(): Alert[] {
  const out: Alert[] = upcomingReminders().map(r => ({
    id: `rem-${r.uid}`, date: parseLocal(r.remind_at),
    title: `⏰ ${r.title}`, body: [r.kind, when(r.start || r.due)].filter(Boolean).join(' · '),
  }));
  for (const d of upcomingDeadlines()) {
    const timed = d.due!.length > 10;
    out.push(timed
      ? { id: `due-${d.uid}`, date: new Date(parseLocal(d.due).getTime() - DEADLINE_LEAD_MIN * 60000),
          title: `⏳ Due in ${DEADLINE_LEAD_MIN} min: ${d.title}`, body: `Deadline ${when(d.due)}` }
      : { id: `due-${d.uid}`, date: parseLocal(`${d.due}T${DEADLINE_DAY_ALERT}`),
          title: `📅 Due today: ${d.title}`, body: 'Deadline today' });
  }
  return out.filter(a => !isNaN(a.date.getTime()) && a.date.getTime() > Date.now());
}

export async function refreshNotifications() {
  // Reminders + deadlines: reschedule only when the set changed.
  const list = alerts();
  const key = list.map(a => a.id + a.date.getTime() + a.title).join('|');
  if (key !== lastKey) {
    lastKey = key;
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(scheduled.filter(n => n.identifier.startsWith('rem-') || n.identifier.startsWith('due-'))
      .map(n => Notifications.cancelScheduledNotificationAsync(n.identifier)));
    let failed = false;
    for (const a of list) {
      try {
        await Notifications.scheduleNotificationAsync({
          identifier: a.id, content: { title: a.title, body: a.body },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: a.date, channelId: 'reminders' },
        });
      } catch (e: any) {
        failed = true; // one bad alert must not block the others
        logEvent('notify_error', { id: a.id, error: e?.message });
      }
    }
    if (failed) lastKey = ''; // retry on the next refresh
  }
  // Ongoing timer notification.
  const t = running();
  const timerKey = t ? t.uid : '';
  if (timerKey !== lastTimer) {
    lastTimer = timerKey;
    if (t) {
      await Notifications.scheduleNotificationAsync({
        identifier: 'timer',
        content: { title: `⏱ ${t.title}`, body: `Tracking since ${t.start!.slice(11)}. Open Tracker to stop.`, sticky: true, autoDismiss: false },
        trigger: { channelId: 'timer' },
      });
    } else {
      await Notifications.dismissNotificationAsync('timer').catch(() => {});
    }
  }
}
let lastTimer = '-';
