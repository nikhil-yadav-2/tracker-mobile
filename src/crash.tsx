// Crash guard: instead of the app closing, show the error with a "Reload" button,
// and save it to the debug log (uploaded on the next sync to the laptop's data/events.log).
import { Component, ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { logEvent } from './db';

type Listener = (e: Error) => void;
let showError: Listener = () => {};

function record(where: string, e: unknown, fatal?: boolean) {
  const err = e instanceof Error ? e : new Error(String(e));
  logEvent('crash', { where, fatal: !!fatal, message: err.message, stack: (err.stack || '').split('\n').slice(0, 12).join('\n') });
  return err;
}

/** Catch errors thrown outside rendering (button handlers, timers). Call once at startup. */
export function installCrashHandler() {
  const g = globalThis as any;
  const prev = g.ErrorUtils?.getGlobalHandler?.();
  g.ErrorUtils?.setGlobalHandler?.((e: unknown, isFatal?: boolean) => {
    const err = record('global', e, isFatal);
    if (isFatal) showError(err); // keep the app open; the boundary shows the error
    else prev?.(e, isFatal);
  });
}

export class CrashBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  componentDidMount() { showError = error => this.setState({ error }); }
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { record('render', error, true); }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <View style={{ flex: 1, padding: 24, paddingTop: 80, backgroundColor: '#111' }}>
        <Text style={{ color: '#fff', fontSize: 22, fontWeight: '700', marginBottom: 8 }}>Something went wrong</Text>
        <Text style={{ color: '#aaa', marginBottom: 16 }}>Your data is safe. The error was saved for debugging.</Text>
        <ScrollView style={{ maxHeight: 260, marginBottom: 20 }}>
          <Text style={{ color: '#ff8080', fontFamily: 'monospace', fontSize: 12 }}>{error.message}{'\n\n'}{error.stack}</Text>
        </ScrollView>
        <Pressable onPress={() => this.setState({ error: null })}
          style={{ backgroundColor: '#2f6fed', padding: 14, borderRadius: 12, alignItems: 'center' }}>
          <Text style={{ color: '#fff', fontWeight: '600', fontSize: 16 }}>Reload</Text>
        </Pressable>
      </View>
    );
  }
}
