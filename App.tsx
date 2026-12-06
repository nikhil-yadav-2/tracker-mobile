import { useEffect, useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Chat } from './src/Chat';
import { CrashBoundary, installCrashHandler } from './src/crash';
import { Toast } from './src/components';
import { setupNotifications } from './src/notify';
import { Settings, Tasks, Time, Today } from './src/screens';
import { getServer, startAutoSync, subscribeSync, syncState } from './src/sync';
import { useTheme } from './src/theme';

const TABS = [
  ['Today', 'sunny-outline', 'sunny'],
  ['Tasks', 'checkbox-outline', 'checkbox'],
  ['Time', 'time-outline', 'time'],
  ['Chat', 'chatbubbles-outline', 'chatbubbles'],
  ['Settings', 'settings-outline', 'settings'],
] as const;
type Tab = (typeof TABS)[number][0];

installCrashHandler();

export default function App() {
  return <SafeAreaProvider><CrashBoundary><Shell /></CrashBoundary></SafeAreaProvider>;
}

function Shell() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<Tab>(getServer() ? 'Today' : 'Settings');
  const [listenToken, setListenToken] = useState(0);
  const [typeToken, setTypeToken] = useState(0);
  const openChat = (voice: boolean) => { setTab('Chat'); (voice ? setListenToken : setTypeToken)(n => n + 1); };
  const sync = useSyncExternalStore(subscribeSync, syncState);

  useEffect(() => {
    setupNotifications().catch(() => {});
    return startAutoSync();
  }, []);

  const dot = { ok: t.ok, syncing: t.acc, offline: t.warn, idle: t.faint, nourl: t.bad }[sync.status];

  return (
    <View style={[s.root, { backgroundColor: t.bg, paddingTop: insets.top }]}>
      <StatusBar style="auto" />
      <View style={s.header}>
        <Text style={[s.title, { color: t.fg }]}>{tab}</Text>
        <Pressable onPress={() => setTab('Settings')} style={s.syncPill}>
          <View style={[s.dot, { backgroundColor: dot }]} />
          <Text style={{ color: t.mut, fontSize: 12 }}>
            {{ ok: 'synced', syncing: 'syncing', offline: 'offline', idle: 'local', nourl: 'set server' }[sync.status]}
          </Text>
        </Pressable>
      </View>

      <View style={{ flex: 1 }}>
        {tab === 'Today' && <Today />}
        {tab === 'Tasks' && <Tasks />}
        {tab === 'Time' && <Time />}
        {tab === 'Chat' && <Chat listenToken={listenToken} typeToken={typeToken} />}
        {tab === 'Settings' && <Settings />}
      </View>

      {tab !== 'Chat' && tab !== 'Settings' && (
        <View style={[s.fabs, { bottom: 76 + insets.bottom }]}>
          <Pressable onPress={() => openChat(false)} style={[s.fabSmall, { backgroundColor: t.raised, borderColor: t.line }]}>
            <Ionicons name="add" size={26} color={t.fg} />
          </Pressable>
          <Pressable onPress={() => openChat(true)} style={[s.fab, { backgroundColor: t.acc }]}>
            <Ionicons name="mic" size={28} color={t.onAcc} />
          </Pressable>
        </View>
      )}

      <View style={[s.tabs, { backgroundColor: t.card, borderColor: t.line, paddingBottom: Math.max(insets.bottom, 8) }]}>
        {TABS.map(([name, icon, iconOn]) => (
          <Pressable key={name} onPress={() => setTab(name)} style={s.tab}>
            <Ionicons name={tab === name ? iconOn : icon} size={23} color={tab === name ? t.acc : t.mut} />
            <Text style={{ fontSize: 11, color: tab === name ? t.acc : t.mut, fontWeight: tab === name ? '600' : '400' }}>{name}</Text>
          </Pressable>
        ))}
      </View>

      <Toast />
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, paddingTop: 8, paddingBottom: 4 },
  title: { fontSize: 15, fontWeight: '600', opacity: 0.6 },
  syncPill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4, paddingHorizontal: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  fabs: { position: 'absolute', right: 18, alignItems: 'center', gap: 12 },
  fab: { width: 62, height: 62, borderRadius: 31, alignItems: 'center', justifyContent: 'center', elevation: 6,
    shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 8, shadowOffset: { width: 0, height: 4 } },
  fabSmall: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, elevation: 3 },
  tabs: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8 },
  tab: { flex: 1, alignItems: 'center', gap: 2 },
});
