import { useEffect, useState, useSyncExternalStore } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, TextStyle, View, ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { addItem, chainOf, getVersion, Item, onUnlock, parseMeta, removeItem, setStatus, startTimer, subscribe, trackedMin, updateItem, waitingOn } from './db';
import { duration, minutesBetween, isoNow, when } from './time';
import { priorityColor, tagColor, useTheme } from './theme';

// ---------------------------------------------------------------- hooks

/** Re-run a DB query on every render, and re-render whenever the local DB changes (queries are tiny and sync). */
export function useDb<T>(fn: () => T): T {
  useSyncExternalStore(subscribe, getVersion);
  return fn();
}

/** Current time, refreshed every `ms` (for elapsed timers). */
export function useNow(ms = 30000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(i); }, [ms]);
  return now;
}

// ---------------------------------------------------------------- toast

let toastFn: (msg: string) => void = () => {};
export const toast = (msg: string) => toastFn(msg);
// Finishing a chain step: a quiet in-app hint, not a notification.
onUnlock(items => toast(`Next up: ${items.map(i => i.title).join(', ')}`));

export function Toast() {
  const t = useTheme();
  const [msg, setMsg] = useState('');
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    toastFn = m => { setMsg(m); clearTimeout(timer); timer = setTimeout(() => setMsg(''), 2600); };
    return () => clearTimeout(timer);
  }, []);
  if (!msg) return null;
  return (
    <View pointerEvents="none" style={[st.toast, { backgroundColor: t.fg }]}>
      <Text style={{ color: t.bg, fontSize: 14, fontWeight: '500' }}>{msg}</Text>
    </View>
  );
}

// ---------------------------------------------------------------- primitives

export function Card({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  const t = useTheme();
  return <View style={[st.card, { backgroundColor: t.card, borderColor: t.line }, style]}>{children}</View>;
}

export function H({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  const t = useTheme();
  return (
    <View style={st.hRow}>
      <Text style={[st.h, { color: t.mut }]}>{children}</Text>
      {right}
    </View>
  );
}

export function T({ children, style, mut, small, bold, numberOfLines }: {
  children: React.ReactNode; style?: TextStyle | TextStyle[]; mut?: boolean; small?: boolean; bold?: boolean; numberOfLines?: number;
}) {
  const t = useTheme();
  return (
    <Text numberOfLines={numberOfLines}
      style={[{ color: mut ? t.mut : t.fg, fontSize: small ? 13 : 15, fontWeight: bold ? '600' : '400' }, style as TextStyle]}>
      {children}
    </Text>
  );
}

export function Btn({ label, icon, onPress, kind = 'plain', disabled, style }: {
  label?: string; icon?: keyof typeof Ionicons.glyphMap; onPress: () => void; kind?: 'primary' | 'plain' | 'soft' | 'danger';
  disabled?: boolean; style?: ViewStyle;
}) {
  const t = useTheme();
  const bg = { primary: t.acc, plain: 'transparent', soft: t.accSoft, danger: t.badSoft }[kind];
  const fg = { primary: t.onAcc, plain: t.fg, soft: t.acc, danger: t.bad }[kind];
  return (
    <Pressable onPress={onPress} disabled={disabled} hitSlop={6}
      style={({ pressed }) => [st.btn, { backgroundColor: bg, borderColor: kind === 'plain' ? t.line : bg, opacity: pressed || disabled ? 0.6 : 1 }, style]}>
      {icon && <Ionicons name={icon} size={17} color={fg} />}
      {label && <Text style={{ color: fg, fontWeight: '600', fontSize: 14 }}>{label}</Text>}
    </Pressable>
  );
}

export function Chip({ label, active, onPress, color }: { label: string; active?: boolean; onPress?: () => void; color?: string }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [st.chip, {
      backgroundColor: active ? t.acc : t.card, borderColor: active ? t.acc : t.line, opacity: pressed ? 0.7 : 1 }]}>
      {color && <View style={[st.dot, { backgroundColor: color }]} />}
      <Text style={{ color: active ? t.onAcc : t.fg, fontSize: 14, fontWeight: '500' }}>{label}</Text>
    </Pressable>
  );
}

export function Empty({ icon, text }: { icon: keyof typeof Ionicons.glyphMap; text: string }) {
  const t = useTheme();
  return (
    <View style={st.empty}>
      <Ionicons name={icon} size={22} color={t.faint} />
      <Text style={{ color: t.mut, fontSize: 14 }}>{text}</Text>
    </View>
  );
}

export function TagBar({ data, total }: { data: [string, number][]; total: number }) {
  const t = useTheme();
  if (!total) return null;
  return (
    <View>
      <View style={[st.bar, { backgroundColor: t.line }]}>
        {data.map(([tag, m]) => <View key={tag} style={{ flex: m, backgroundColor: tagColor(t, tag) }} />)}
      </View>
      <View style={st.legend}>
        {data.map(([tag, m]) => (
          <View key={tag} style={st.legendItem}>
            <View style={[st.dot, { backgroundColor: tagColor(t, tag) }]} />
            <Text style={{ color: t.mut, fontSize: 13 }}>{tag} {duration(m)}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- item row

const KIND_ICON: Record<string, keyof typeof Ionicons.glyphMap> = {
  task: 'ellipse-outline', event: 'calendar-outline', reminder: 'alarm-outline', note: 'document-text-outline', log: 'time-outline',
};

export function ItemRow({ item, showWhen = true }: { item: Item; showWhen?: boolean }) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const [stepText, setStepText] = useState<string | null>(null); // "Next step" input, when open
  const done = item.status === 'done' || item.status === 'skipped';
  const wait = item.kind !== 'log' && !done ? waitingOn(item) : null;
  const blocked = item.status === 'blocked';
  const isLog = item.kind === 'log';
  const whenText = isLog
    ? `${item.start?.slice(11)}${item.end ? '–' + item.end.slice(11) : ' · running'} · ${duration(minutesBetween(item.start!, item.end || isoNow()))}`
    : item.start ? when(item.start) + (item.end ? '–' + item.end.slice(11) : '') : item.due ? 'due ' + when(item.due) : item.remind_at ? when(item.remind_at) : '';
  const meta = [wait && `🔒 after ${wait.title}`, showWhen && whenText, item.tags && item.tags.split(',').map(x => '#' + x.trim()).join(' '), blocked && 'blocked']
    .filter(Boolean).join('  ·  ');

  const toggleDone = () => (isLog ? setOpen(o => !o) : setStatus(item.uid, done ? 'todo' : 'done'));
  const addStep = () => {
    const title = (stepText || '').trim();
    if (!title) return;
    addItem({ title, kind: 'task', afterUid: item.uid, priority: item.priority, tags: item.tags });
    setStepText(null);
    toast(`Next step added: ${title}`);
  };
  const chain = open && !isLog ? chainOf(item.uid) : [];
  const del = () => Alert.alert('Delete?', item.title, [{ text: 'Cancel' }, { text: 'Delete', style: 'destructive', onPress: () => removeItem(item.uid) }]);

  return (
    <View style={[st.row, { borderColor: t.line }]}>
      <Pressable style={st.rowMain} onPress={() => setOpen(o => !o)} onLongPress={del}>
        <Pressable hitSlop={10} onPress={toggleDone} style={st.check}>
          {isLog ? <Ionicons name="time-outline" size={22} color={tagColor(t, (item.tags || 'other').split(',')[0])} />
            : item.kind === 'task'
              ? <Ionicons name={done ? 'checkmark-circle' : blocked ? 'remove-circle-outline' : 'ellipse-outline'} size={24}
                  color={done ? t.ok : blocked ? t.faint : priorityColor(t, item.priority)} />
              : <Ionicons name={KIND_ICON[item.kind] ?? 'ellipse-outline'} size={22} color={done ? t.ok : priorityColor(t, item.priority)} />}
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text numberOfLines={2} style={{ color: done || blocked ? t.mut : t.fg, fontSize: 15.5, fontWeight: '500',
            textDecorationLine: done ? 'line-through' : 'none' }}>
            {item.priority <= 2 && !done && !isLog ? <Text style={{ color: priorityColor(t, item.priority) }}>{'!'.repeat(3 - item.priority)} </Text> : null}
            {item.title}
          </Text>
          {!!meta && <Text style={{ color: t.mut, fontSize: 13, marginTop: 2 }} numberOfLines={1}>{meta}</Text>}
        </View>
      </Pressable>
      {open && (
        <View style={st.actions}>
          {!isLog && <Btn icon={done ? 'arrow-undo' : 'checkmark'} label={done ? 'Reopen' : 'Done'} kind="soft"
            onPress={() => setStatus(item.uid, done ? 'todo' : 'done')} />}
          {!isLog && !done && <Btn icon={blocked ? 'play' : 'pause'} label={blocked ? 'Unblock' : 'Block'}
            onPress={() => setStatus(item.uid, blocked ? 'todo' : 'blocked')} />}
          {item.kind === 'task' && !done && <Btn icon="stopwatch-outline" label="Track"
            onPress={() => { startTimer(item.title, item.tags, {}, item.uid); toast(`Tracking ${item.title}`); }} />}
          {!isLog && <Btn icon="flag-outline" label={`P${item.priority}`}
            onPress={() => updateItem(item.uid, { priority: item.priority >= 4 ? 1 : item.priority + 1 })} />}
          {!isLog && <Btn icon="git-commit-outline" label="Next step" onPress={() => setStepText(stepText === null ? '' : null)} />}
          <Btn icon="trash-outline" kind="danger" onPress={del} />
        </View>
      )}
      {open && stepText !== null && (
        <View style={[st.stepRow, { borderColor: t.line }]}>
          <TextInput autoFocus value={stepText} onChangeText={setStepText} onSubmitEditing={addStep} returnKeyType="done"
            placeholder={`After "${item.title}", do…`} placeholderTextColor={t.mut}
            style={{ flex: 1, color: t.fg, fontSize: 15, paddingVertical: 6 }} />
          <Btn icon="add" label="Add" kind="primary" onPress={addStep} />
        </View>
      )}
      {open && chain.length > 1 && <Timeline chain={chain} current={item.uid} />}
    </View>
  );
}

/** A chain of tasks as a vertical timeline: done ✓, in progress ●, waiting ○. */
export function Timeline({ chain, current }: { chain: Item[]; current: string }) {
  const t = useTheme();
  return (
    <View style={st.timeline}>
      <Text style={[st.h, { color: t.mut, marginBottom: 8 }]}>Chain · {chain.filter(i => i.status === 'done').length}/{chain.length} done</Text>
      {chain.map((i, n) => {
        const done = i.status === 'done' || i.status === 'skipped';
        const waiting = !done && !!waitingOn(i);
        const mins = trackedMin(i.uid);
        const doneAt = parseMeta(i.meta).done_at as string | undefined;
        const color = done ? t.ok : waiting ? t.faint : t.acc;
        const info = done ? [doneAt && `done ${when(doneAt)}`, mins && `${duration(mins)} tracked`]
          : waiting ? ['waiting'] : [i.status === 'doing' ? 'in progress' : 'up next', mins && `${duration(mins)} so far`];
        return (
          <View key={i.uid} style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ alignItems: 'center', width: 20 }}>
              <Ionicons name={done ? 'checkmark-circle' : waiting ? 'ellipse-outline' : 'radio-button-on'} size={20} color={color} />
              {n < chain.length - 1 && <View style={{ width: 2, flex: 1, minHeight: 14, backgroundColor: t.line }} />}
            </View>
            <View style={{ flex: 1, paddingBottom: 10 }}>
              <Text style={{ color: done ? t.mut : t.fg, fontWeight: i.uid === current ? '700' : '500', fontSize: 14.5 }}>{i.title}</Text>
              <Text style={{ color: t.mut, fontSize: 12.5 }}>{info.filter(Boolean).join(' · ')}</Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}

export const st = StyleSheet.create({
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8, paddingBottom: 6 },
  timeline: { paddingTop: 6, paddingBottom: 4, paddingLeft: 4 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10, marginBottom: 14 },
  hRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4, marginBottom: 6 },
  h: { fontSize: 12.5, fontWeight: '700', letterSpacing: 0.8, textTransform: 'uppercase' },
  btn: { flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 20, paddingVertical: 8, paddingHorizontal: 14 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  empty: { flexDirection: 'row', gap: 8, alignItems: 'center', paddingVertical: 12 },
  bar: { flexDirection: 'row', height: 10, borderRadius: 5, overflow: 'hidden', marginTop: 4 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 8 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  row: { borderBottomWidth: StyleSheet.hairlineWidth },
  rowMain: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11 },
  check: { width: 26, alignItems: 'center' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingBottom: 12, paddingLeft: 38 },
  toast: { position: 'absolute', bottom: 150, alignSelf: 'center', paddingVertical: 10, paddingHorizontal: 16, borderRadius: 20, maxWidth: '85%' },
});
