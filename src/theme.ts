import { useColorScheme } from 'react-native';

const light = {
  bg: '#F5F4F1', card: '#FFFFFF', raised: '#FFFFFF', fg: '#1A1918', mut: '#7D7872', faint: '#B5B0A9', line: '#E9E6E1',
  acc: '#4F46E5', accSoft: '#EEF0FF', onAcc: '#FFFFFF',
  ok: '#15803D', okSoft: '#E7F6EC', warn: '#C2410C', warnSoft: '#FFF1E8', bad: '#DC2626', badSoft: '#FDECEC',
  tags: ['#4F46E5', '#0EA5E9', '#16A34A', '#F59E0B', '#EC4899', '#8B5CF6', '#64748B'],
};
const dark: typeof light = {
  bg: '#0D0D0F', card: '#17171A', raised: '#1F1F23', fg: '#F2F2F3', mut: '#A1A1AA', faint: '#5B5B63', line: '#27272B',
  acc: '#8B8DF8', accSoft: '#22223A', onAcc: '#0D0D0F',
  ok: '#4ADE80', okSoft: '#14271B', warn: '#FB923C', warnSoft: '#2B1B10', bad: '#F87171', badSoft: '#2C1515',
  tags: ['#8B8DF8', '#38BDF8', '#4ADE80', '#FBBF24', '#F472B6', '#A78BFA', '#94A3B8'],
};
export type Theme = typeof light;

export const useTheme = () => (useColorScheme() === 'dark' ? dark : light);

export const priorityColor = (t: Theme, p: number) => [t.bad, t.bad, t.warn, t.faint, t.line][p] ?? t.faint;

const tagIndex: Record<string, number> = { work: 0, commute: 1, health: 2, break: 3, home: 4, learning: 5 };
export const tagColor = (t: Theme, tag: string) =>
  t.tags[tagIndex[tag] ?? [...tag].reduce((a, c) => a + c.charCodeAt(0), 0) % t.tags.length];
