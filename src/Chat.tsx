// Chat with your tracker, like ChatGPT: speak or type, it acts, it answers.
// Simple commands run instantly on the phone; questions go to the AI on your laptop and the answer appears here.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Animated, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { ScrollViewInstance, TextInputInstance } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { askAssistant, run } from './actions';
import { useDb } from './components';
import { addItem, asks, db, getItem, Item, removeItem, updateItem } from './db';
import { parseCommand } from './parse';
import { subscribeSync, syncNow, syncState } from './sync';
import { isoNow, minutesBetween } from './time';
import { useTheme } from './theme';
import { useVoice } from './voice';

const SUGGEST = ['Plan my day', "What's next?", 'Remind me to drink water in 30 minutes', 'Start gym', 'What did I do today?'];

/** Send a message: commands run now (reply is immediate), questions queue for the laptop agent. */
export function send(text: string) {
  const cmd = parseCommand(text);
  if (cmd.type === 'ask') { askAssistant(text); return; }
  const before = Date.now();
  const reply = run(cmd, text);
  // Remember what the command created so the reply can offer Undo.
  const created = cmd.type === 'add' ? asksCreatedSince(before) : null;
  addItem({ kind: 'ask', title: text, status: 'done', body: reply, meta: { local: true, created } });
}
function asksCreatedSince(ms: number): string | null {
  return db.getFirstSync<{ uid: string }>("SELECT uid FROM items WHERE kind != 'ask' AND mtime >= ? ORDER BY mtime DESC", ms)?.uid ?? null;
}

const meta = (a: Item): { step?: string; started?: string; local?: boolean; created?: string; undone?: boolean } => {
  try { return JSON.parse(a.meta || '{}'); } catch { return {}; }
};

function Typing() {
  const t = useTheme();
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(v, { toValue: 1, duration: 600, useNativeDriver: true }),
      Animated.timing(v, { toValue: 0, duration: 600, useNativeDriver: true })]));
    loop.start();
    return () => loop.stop();
  }, [v]);
  return (
    <View style={{ flexDirection: 'row', gap: 5, paddingVertical: 4 }}>
      {[0, 1, 2].map(i => (
        <Animated.View key={i} style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: t.mut,
          opacity: v.interpolate({ inputRange: [0, 1], outputRange: i === 1 ? [1, 0.3] : [0.3, 1] }) }} />
      ))}
    </View>
  );
}

function status(a: Item, all: Item[], online: boolean): string {
  if (a.dirty) return online ? 'Sending to your laptop…' : 'Laptop offline · will answer when it is reachable';
  const m = meta(a);
  if (a.status === 'doing') {
    const mins = m.started ? minutesBetween(m.started, isoNow()) : 0;
    return `${m.step ? m.step[0].toUpperCase() + m.step.slice(1) : 'Thinking'}…${mins ? ` · ${mins} min` : ''}`;
  }
  const ahead = all.filter(x => (x.status === 'todo' || x.status === 'doing') && !x.dirty && x.created < a.created && !meta(x).local).length;
  return ahead ? `Queued · ${ahead} ahead` : 'Starting…';
}

function Bubbles({ a, all, online }: { a: Item; all: Item[]; online: boolean }) {
  const t = useTheme();
  const m = meta(a);
  const pending = a.status === 'todo' || a.status === 'doing';
  const failed = a.status === 'blocked';
  const createdStillThere = m.created && !m.undone && getItem(m.created)?.deleted === 0;
  return (
    <View style={{ marginBottom: 14 }}>
      <Pressable onLongPress={() => removeItem(a.uid)} style={[s.bubble, s.me, { backgroundColor: t.acc }]}>
        <Text style={{ color: t.onAcc, fontSize: 15.5 }}>{a.title}</Text>
      </Pressable>
      <View style={[s.bubble, s.them, { backgroundColor: t.card, borderColor: failed ? t.bad : t.line }]}>
        {pending ? (
          <>
            <Typing />
            <Text style={{ color: t.mut, fontSize: 13, marginTop: 2 }}>{status(a, all, online)}</Text>
          </>
        ) : (
          <>
            <Text style={{ color: failed ? t.bad : t.fg, fontSize: 15.5, lineHeight: 22 }}>
              {m.local ? '✓ ' : ''}{a.body || (failed ? 'Something went wrong.' : '')}
            </Text>
            <View style={s.bubbleFoot}>
              <Text style={{ color: t.faint, fontSize: 11 }}>{m.local ? 'done on phone' : 'AI · laptop'} · {a.updated.slice(11)}</Text>
              {createdStillThere && (
                <Pressable hitSlop={8} onPress={() => { removeItem(m.created!); updateItem(a.uid, { body: a.body + ' (undone)', meta: JSON.stringify({ ...m, undone: true }) }); }}>
                  <Text style={{ color: t.acc, fontSize: 13, fontWeight: '600' }}>Undo</Text>
                </Pressable>
              )}
              {failed && (
                <Pressable hitSlop={8} onPress={() => updateItem(a.uid, { status: 'todo', body: '', meta: '{}' })}>
                  <Text style={{ color: t.acc, fontSize: 13, fontWeight: '600' }}>Retry</Text>
                </Pressable>
              )}
            </View>
          </>
        )}
      </View>
    </View>
  );
}

export function Chat({ listenToken, typeToken }: { listenToken: number; typeToken: number }) {
  const t = useTheme();
  const [text, setText] = useState('');
  const list = useDb(() => [...asks()].reverse());
  const sync = useSyncExternalStore(subscribeSync, syncState);
  const scroll = useRef<ScrollViewInstance>(null);
  const input = useRef<TextInputInstance>(null);
  const submit = (q: string) => { if (!q.trim()) return; send(q.trim()); setText(''); syncNow(); };
  // Voice fills the message box (live); you review it and press send.
  const voice = useVoice(setText);

  // Mic/+ buttons on other tabs open the chat and start listening / typing.
  useEffect(() => { if (listenToken) voice.start(text); }, [listenToken]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (typeToken) setTimeout(() => input.current?.focus(), 200); }, [typeToken]);

  const online = sync.status === 'ok' || sync.status === 'syncing';
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView ref={scroll} contentContainerStyle={{ padding: 16, paddingBottom: 24 }} keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}>
        {!list.length && (
          <View style={{ paddingVertical: 24 }}>
            <Text style={[s.hello, { color: t.fg }]}>What should we do?</Text>
            <Text style={{ color: t.mut, fontSize: 14, marginBottom: 16 }}>
              Speak or type. Reminders, tasks, timers happen instantly. Questions go to the AI on your laptop.
            </Text>
          </View>
        )}
        {list.map(a => <Bubbles key={a.uid} a={a} all={list} online={online} />)}
        {!list.length && (
          <View style={s.suggest}>
            {SUGGEST.map(q => (
              <Pressable key={q} onPress={() => submit(q)} style={[s.chip, { borderColor: t.line, backgroundColor: t.card }]}>
                <Text style={{ color: t.fg, fontSize: 14 }}>{q}</Text>
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>

      {(voice.listening || !!voice.error) && (
        <View style={[s.listen, { backgroundColor: t.accSoft }]}>
          {voice.listening ? (
            <>
              <View style={[s.recDot, { backgroundColor: t.bad }]} />
              <Text style={{ color: t.fg, flex: 1, fontSize: 15 }}>Listening… tap stop when you finish</Text>
              <Pressable onPress={voice.cancel} hitSlop={10}><Text style={{ color: t.mut }}>Cancel</Text></Pressable>
            </>
          ) : (
            <>
              <Text style={{ color: t.bad, flex: 1 }}>{voice.error}</Text>
              <Pressable onPress={() => voice.setError('')} hitSlop={10}><Ionicons name="close" size={18} color={t.mut} /></Pressable>
            </>
          )}
        </View>
      )}

      <View style={[s.bar, { borderColor: t.line, backgroundColor: t.bg }]}>
        <TextInput ref={input} value={text} onChangeText={setText} placeholder="Message" placeholderTextColor={t.mut}
          onSubmitEditing={() => submit(text)} returnKeyType="send" multiline blurOnSubmit
          style={[s.input, { backgroundColor: t.card, borderColor: t.line, color: t.fg }]} />
        {!voice.listening && !!text.trim() && (
          <Pressable onPress={() => voice.start(text)} style={[s.btn, { backgroundColor: t.card, borderColor: t.line, borderWidth: StyleSheet.hairlineWidth }]}>
            <Ionicons name="mic" size={22} color={t.fg} />
          </Pressable>
        )}
        <Pressable onPress={voice.listening ? voice.stop : text.trim() ? () => submit(text) : () => voice.start(text)}
          style={[s.btn, { backgroundColor: voice.listening ? t.bad : t.acc }]}>
          <Ionicons name={voice.listening ? 'stop' : text.trim() ? 'arrow-up' : 'mic'} size={22} color={t.onAcc} />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  hello: { fontSize: 26, fontWeight: '700', letterSpacing: -0.4, marginBottom: 6 },
  bubble: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 18, maxWidth: '86%' },
  me: { alignSelf: 'flex-end', borderBottomRightRadius: 6, marginBottom: 6 },
  them: { alignSelf: 'flex-start', borderBottomLeftRadius: 6, borderWidth: StyleSheet.hairlineWidth },
  bubbleFoot: { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 6 },
  suggest: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, paddingVertical: 8, paddingHorizontal: 14 },
  listen: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 12, marginBottom: 6, padding: 12, borderRadius: 14 },
  recDot: { width: 10, height: 10, borderRadius: 5 },
  bar: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, padding: 10, borderTopWidth: StyleSheet.hairlineWidth },
  input: { flex: 1, borderWidth: StyleSheet.hairlineWidth, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 10, fontSize: 15.5, maxHeight: 120 },
  btn: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
});
