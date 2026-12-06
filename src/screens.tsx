import { useState, useSyncExternalStore } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { startTracking } from './actions';
import { Btn, Card, Chip, Empty, H, ItemRow, T, TagBar, toast, useDb, useNow } from './components';
import { agenda, db, listItems, nextTasks, running, stopTimer, timeReport } from './db';
import { guessTags } from './parse';
import { getServer, setServer, subscribeSync, syncNow, syncState } from './sync';
import { dayLabel, duration, isoDate, minutesBetween, isoNow, parseLocal } from './time';
import { tagColor, useTheme } from './theme';

const QUICK: [string, string, keyof typeof import('@expo/vector-icons').Ionicons.glyphMap][] = [
  ['Commute', 'commute', 'car-outline'], ['Office', 'work', 'briefcase-outline'], ['Deep work', 'work', 'code-slash-outline'],
  ['Gym', 'health', 'barbell-outline'], ['Break', 'break', 'cafe-outline'], ['Home', 'home', 'home-outline'],
];

function Screen({ children, onRefresh }: { children: React.ReactNode; onRefresh?: () => void }) {
  const sync = useSyncExternalStore(subscribeSync, syncState);
  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 140 }} keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={sync.status === 'syncing'} onRefresh={onRefresh ?? syncNow} />}>
      {children}
    </ScrollView>
  );
}

// ---------------------------------------------------------------- running timer

export function TimerCard() {
  const t = useTheme();
  const now = useNow(15000);
  const r = useDb(running);
  if (!r) return null;
  const mins = Math.max(0, Math.round((now - parseLocal(r.start!).getTime()) / 60000));
  const color = tagColor(t, (r.tags || 'other').split(',')[0]);
  return (
    <View style={[s.timer, { backgroundColor: t.card, borderColor: color }]}>
      <View style={[s.timerDot, { backgroundColor: color }]} />
      <View style={{ flex: 1 }}>
        <T bold style={{ fontSize: 17 }} numberOfLines={1}>{r.title}</T>
        <T mut small>since {r.start!.slice(11)} · {duration(mins)}</T>
      </View>
      <Btn icon="stop" label="Stop" kind="primary" onPress={() => { const x = stopTimer(); if (x) toast(`Stopped ${x.title} · ${duration(x.minutes)}`); }} />
    </View>
  );
}

function QuickStart() {
  return (
    <View style={s.wrap}>
      {QUICK.map(([name, tag]) => <Chip key={name} label={name} onPress={() => toast(startTracking(name, tag))} />)}
    </View>
  );
}

// ---------------------------------------------------------------- Today

export function Today() {
  const t = useTheme();
  const today = isoDate();
  const next = useDb(() => nextTasks(3));
  const a = useDb(() => agenda(today));
  const rep = useDb(() => timeReport(today));
  const isRunning = useDb(() => !!running());
  const h = new Date().getHours();
  const greet = h < 5 ? 'Late night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const upcoming = a.schedule.filter(i => i.status !== 'done');

  return (
    <Screen>
      <Text style={[s.big, { color: t.fg }]}>{greet}</Text>
      <T mut style={{ marginBottom: 16 }}>
        {new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}
        {'  ·  '}{next.length ? `${listItems({ kinds: ['task'], status: ['todo', 'doing'] }).length} open tasks` : 'all clear'}
      </T>
      <TimerCard />
      {!isRunning && <><H>Track</H><QuickStart /><View style={{ height: 14 }} /></>}

      <H>Next up</H>
      <Card>{next.length ? next.map(i => <ItemRow key={i.uid} item={i} />) : <Empty icon="sparkles-outline" text="Nothing pending. Tap the mic to add." />}</Card>

      {!!a.overdue.length && <><H>Overdue</H><Card>{a.overdue.map(i => <ItemRow key={i.uid} item={i} />)}</Card></>}

      <H>Schedule</H>
      <Card>
        {upcoming.length ? upcoming.map(i => <ItemRow key={i.uid} item={i} />) : <Empty icon="calendar-clear-outline" text="No events today." />}
        {a.due.filter(i => !next.some(n => n.uid === i.uid)).map(i => <ItemRow key={i.uid} item={i} />)}
      </Card>

      <H right={<T mut small>{duration(rep.total)}</T>}>Time today</H>
      <Card>
        {rep.total ? <TagBar data={rep.byTag} total={rep.total} /> : <Empty icon="time-outline" text="No time tracked yet." />}
      </Card>
    </Screen>
  );
}

// ---------------------------------------------------------------- Tasks

export function Tasks() {
  const t = useTheme();
  const [filter, setFilter] = useState<'open' | 'blocked' | 'done' | 'notes'>('open');
  const [q, setQ] = useState('');
  const status = { open: ['todo', 'doing'], blocked: ['blocked'], done: ['done', 'skipped'], notes: undefined }[filter];
  const items = useDb(() => listItems({ status, query: q || undefined, kinds: filter === 'notes' ? ['note'] : ['task', 'event', 'reminder'] }));
  const groups = filter === 'open' ? [1, 2, 3, 4].map(p => [p, items.filter(i => i.priority === p)] as const).filter(([, l]) => l.length) : [[0, items] as const];
  const label = ['', 'Urgent', 'High', 'Normal', 'Low'];

  return (
    <Screen>
      <View style={[s.search, { backgroundColor: t.card, borderColor: t.line }]}>
        <Ionicons name="search" size={18} color={t.mut} />
        <TextInput value={q} onChangeText={setQ} placeholder="Search" placeholderTextColor={t.mut} style={{ flex: 1, color: t.fg, fontSize: 15 }} />
      </View>
      <View style={[s.wrap, { marginBottom: 14 }]}>
        {(['open', 'blocked', 'done', 'notes'] as const).map(f => <Chip key={f} label={f[0].toUpperCase() + f.slice(1)} active={filter === f} onPress={() => setFilter(f)} />)}
      </View>
      {!items.length && <Card><Empty icon="checkmark-done-outline" text={q ? 'No matches.' : 'Nothing here.'} /></Card>}
      {groups.map(([p, list]) => (
        <View key={p}>
          {p > 0 && <H>{label[p]}</H>}
          <Card>{list.map(i => <ItemRow key={i.uid} item={i} />)}</Card>
        </View>
      ))}
    </Screen>
  );
}

// ---------------------------------------------------------------- Time

export function Time() {
  const t = useTheme();
  const [day, setDay] = useState(isoDate());
  const [custom, setCustom] = useState('');
  const rep = useDb(() => timeReport(day));
  const week = useDb(() => { const d = parseLocal(day); d.setDate(d.getDate() - 6); return timeReport(isoDate(d), day); });
  const shift = (n: number) => { const d = parseLocal(day); d.setDate(d.getDate() + n); setDay(isoDate(d)); };

  return (
    <Screen>
      <TimerCard />
      <H>Start tracking</H>
      <View style={s.wrap}>{QUICK.map(([name, tag]) => <Chip key={name} label={name} color={tagColor(t, tag)} onPress={() => toast(startTracking(name, tag))} />)}</View>
      <View style={[s.search, { backgroundColor: t.card, borderColor: t.line, marginTop: 10 }]}>
        <TextInput value={custom} onChangeText={setCustom} placeholder="Something else…" placeholderTextColor={t.mut}
          style={{ flex: 1, color: t.fg, fontSize: 15 }} onSubmitEditing={() => { if (custom.trim()) { toast(startTracking(custom.trim(), guessTags(custom))); setCustom(''); } }} />
        <Ionicons name="play-circle" size={26} color={t.acc} onPress={() => { if (custom.trim()) { toast(startTracking(custom.trim(), guessTags(custom))); setCustom(''); } }} />
      </View>

      <View style={[s.dayNav, { marginTop: 18 }]}>
        <Ionicons name="chevron-back" size={22} color={t.fg} onPress={() => shift(-1)} />
        <T bold style={{ fontSize: 16 }}>{dayLabel(day)} · {duration(rep.total)}</T>
        <Ionicons name="chevron-forward" size={22} color={day >= isoDate() ? t.faint : t.fg} onPress={() => day < isoDate() && shift(1)} />
      </View>
      <Card>
        {rep.total ? <TagBar data={rep.byTag} total={rep.total} /> : null}
        {rep.logs.length ? [...rep.logs].reverse().map(l => <ItemRow key={l.uid} item={l} />) : <Empty icon="time-outline" text="Nothing tracked." />}
      </Card>
      <H right={<T mut small>{duration(week.total)}</T>}>Last 7 days</H>
      <Card>{week.total ? <TagBar data={week.byTag} total={week.total} /> : <Empty icon="bar-chart-outline" text="No data yet." />}</Card>
    </Screen>
  );
}

// ---------------------------------------------------------------- Settings

export function Settings() {
  const t = useTheme();
  const [url, setUrl] = useState(getServer());
  const sync = useSyncExternalStore(subscribeSync, syncState);
  const counts = useDb(() => ({
    items: db.getFirstSync<{ n: number }>('SELECT count(*) n FROM items WHERE deleted=0')?.n ?? 0,
    pending: db.getFirstSync<{ n: number }>('SELECT count(*) n FROM items WHERE dirty=1')?.n ?? 0,
  }));
  const status = { idle: 'Not synced yet', syncing: 'Syncing…', ok: 'Synced', offline: 'Laptop not reachable', nourl: 'No server set' }[sync.status];
  const ago = sync.at ? `${minutesBetween(isoNow(new Date(sync.at)), isoNow())} min ago` : 'never';

  return (
    <Screen>
      <H>Laptop server</H>
      <Card>
        <T mut small style={{ marginBottom: 8 }}>
          The phone works offline and syncs with your laptop when it can reach it. Home Wi-Fi: http://192.168.1.20:8765 · Tailscale: http://100.x.y.z:8765
        </T>
        <TextInput value={url} onChangeText={setUrl} placeholder="http://192.168.1.20:8765" placeholderTextColor={t.mut} autoCapitalize="none"
          autoCorrect={false} keyboardType="url" style={[s.field, { color: t.fg, borderColor: t.line, backgroundColor: t.bg }]} />
        <Btn label="Save & sync" kind="primary" onPress={() => { setUrl(setServer(url)); syncNow(); }} />
      </Card>
      <H>Sync</H>
      <Card>
        <View style={s.kv}><T mut>Status</T><T style={{ color: sync.status === 'ok' ? t.ok : sync.status === 'offline' ? t.warn : t.fg }}>{status}</T></View>
        <View style={s.kv}><T mut>Last sync</T><T>{ago}</T></View>
        <View style={s.kv}><T mut>Items on phone</T><T>{counts.items}</T></View>
        <View style={s.kv}><T mut>Waiting to upload</T><T>{counts.pending}</T></View>
        {sync.status === 'offline' && !!sync.error && <T mut small style={{ marginTop: 6 }}>{sync.error}</T>}
        <Btn label="Sync now" icon="sync" onPress={syncNow} style={{ marginTop: 10 }} />
      </Card>
      <T mut small style={{ textAlign: 'center', marginTop: 8 }}>Tracker 2.0 · voice runs on the phone, AI on your laptop</T>
    </Screen>
  );
}

const s = StyleSheet.create({
  big: { fontSize: 28, fontWeight: '700', letterSpacing: -0.5 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  timer: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1.5, borderRadius: 16, padding: 14, marginBottom: 16 },
  timerDot: { width: 10, height: 10, borderRadius: 5 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 12 },
  dayNav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  bubble: { padding: 12, borderRadius: 16, maxWidth: '88%', marginBottom: 6 },
  me: { alignSelf: 'flex-end' },
  askBar: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', gap: 10, padding: 12, borderTopWidth: StyleSheet.hairlineWidth },
  askInput: { flex: 1, borderWidth: StyleSheet.hairlineWidth, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 10, fontSize: 15 },
  askBtn: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  field: { borderWidth: 1, borderRadius: 10, padding: 12, fontSize: 15, marginBottom: 10 },
  kv: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6 },
});
