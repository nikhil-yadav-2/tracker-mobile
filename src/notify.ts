// Phone notifications: reminders (scheduled on the phone, fire offline), an ongoing "timer running"
// notification, and "answer ready" when the laptop agent replies.
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { Item, logEvent, onUnlock, running, upcomingReminders } from './db';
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
    await Notifications.setNotificationChannelAsync('assistant', { name: 'Assistant answers', importance: imp.DEFAULT });
  }
  await Notifications.requestPermissionsAsync();
}

// Finishing a step of a chain announces the next one.
onUnlock(items => {
  for (const i of items) {
    Notifications.scheduleNotificationAsync({
      content: { title: `➡️ Next in chain: ${i.title}`, body: 'The previous step is done.' },
      trigger: { channelId: 'reminders' },
    }).catch(() => {});
  }
});

let lastKey = '';
export async function refreshNotifications() {
  // Reminders: reschedule only when the set changed.
  const rem = upcomingReminders();
  const key = rem.map(r => r.uid + r.remind_at + r.title).join('|');
  if (key !== lastKey) {
    lastKey = key;
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(scheduled.filter(n => n.identifier.startsWith('rem-'))
      .map(n => Notifications.cancelScheduledNotificationAsync(n.identifier)));
    let failed = false;
    for (const r of rem) {
      const date = parseLocal(r.remind_at);
      if (isNaN(date.getTime()) || date.getTime() <= Date.now()) continue; // bad or just-passed time
      try {
        await Notifications.scheduleNotificationAsync({
          identifier: `rem-${r.uid}`,
          content: { title: `⏰ ${r.title}`, body: [r.kind, when(r.start || r.due)].filter(Boolean).join(' · ') },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date, channelId: 'reminders' },
        });
      } catch (e: any) {
        failed = true; // one bad reminder must not block the others
        logEvent('notify_error', { uid: r.uid, remind_at: r.remind_at, error: e?.message });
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

export function notifyAnswer(ask: Item) {
  Notifications.scheduleNotificationAsync({
    content: { title: `💬 ${ask.title}`, body: ask.body.slice(0, 300) },
    trigger: { channelId: 'assistant' },
  }).catch(() => {});
}
