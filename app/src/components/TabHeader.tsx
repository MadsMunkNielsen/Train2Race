import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { IconButton } from '@/components/ui';
import { C, F, S, themed } from '@/theme';

// TRAIN2RACE icon, white version (assets/brand/train2race-icon-white.svg), drawn in a 200×200 box.
const BARS = [
  { x: 44, y: 110, h: 40, colors: ['#4ADE80', '#16A34A'] },
  { x: 76, y: 88, h: 62, colors: ['#FB923C', '#EA580C'] },
  { x: 108, y: 66, h: 84, colors: ['#F87171', '#DC2626'] },
  { x: 140, y: 44, h: 106, colors: ['#A78BFA', '#7C3AED'] },
] as const;

export function AppMark({ size = 44 }: { size?: number }) {
  const k = size / 200;
  return (
    <View
      accessibilityRole="image"
      accessibilityLabel="TRAIN2RACE"
      style={[styles.mark, { width: size, height: size, borderRadius: 44 * k }]}
    >
      {BARS.map((b) => (
        <LinearGradient
          key={b.x}
          colors={b.colors}
          style={{ position: 'absolute', left: b.x * k, top: b.y * k, width: 22 * k, height: b.h * k, borderRadius: 6 * k }}
        />
      ))}
    </View>
  );
}

/** Top bar shared by the three tabs: logo left, tab name centred, settings right. */
export function TabHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  const router = useRouter();
  return (
    <View style={styles.bar}>
      <AppMark />
      <View style={styles.center} pointerEvents="none">
        <Text style={styles.title} accessibilityRole="header" numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={styles.subtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      <IconButton icon="cog-outline" label="Settings" onPress={() => router.push('/settings')} />
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: S.lg,
    paddingTop: S.sm,
    paddingBottom: S.md,
    backgroundColor: C.page,
  },
  mark: {
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  center: { position: 'absolute', left: 76, right: 76, top: S.sm, bottom: S.md, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: F.display, fontSize: 26, lineHeight: 30, color: C.ink },
  subtitle: { fontFamily: F.medium, fontSize: 12, lineHeight: 16, color: C.ink2, marginTop: 1 },
}));
