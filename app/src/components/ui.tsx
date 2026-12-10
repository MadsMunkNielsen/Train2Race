import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import type { ComponentProps, ReactNode } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import type { StyleProp, TextStyle, ViewStyle } from 'react-native';
import type { Sport, WorkoutStatus, WorkoutType } from '@/engine';
import { C, EXTRA_GRAD, F, GRAD, HERO_GRAD, R, S, SPORT_ICON, TS, TYPE_ICON, themed } from '@/theme';

export type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];
export const Icon = MaterialCommunityIcons;

/** Light haptic tick for selections (no-op on web). */
export function tick() {
  if (Platform.OS !== 'web') Haptics.selectionAsync().catch(() => undefined);
}

// ---------------------------------------------------------------------------
// Text

const VARIANTS = themed(() => StyleSheet.create({
  hero: { fontFamily: F.display, fontSize: TS.hero, lineHeight: TS.hero * 1.02, color: C.ink },
  h1: { fontFamily: F.display, fontSize: TS.h1 + 4, lineHeight: TS.h1 + 6, color: C.ink },
  h2: { fontFamily: F.display, fontSize: TS.h2 + 2, lineHeight: TS.h2 + 4, color: C.ink },
  num: { fontFamily: F.display, fontSize: 28, lineHeight: 30, color: C.ink },
  title: { fontFamily: F.bold, fontSize: TS.lead, lineHeight: 22, color: C.ink },
  body: { fontFamily: F.medium, fontSize: TS.body, lineHeight: 22, color: C.ink },
  bodyReg: { fontFamily: F.regular, fontSize: TS.body, lineHeight: 22, color: C.ink2 },
  label: { fontFamily: F.semibold, fontSize: 15, lineHeight: 20, color: C.ink },
  small: { fontFamily: F.medium, fontSize: TS.small, lineHeight: 19, color: C.ink2 },
  caption: { fontFamily: F.semibold, fontSize: TS.caption, lineHeight: 16, color: C.ink3 },
}));

export type TxtVariant = keyof typeof VARIANTS;

export function Txt({
  v = 'body',
  color,
  style,
  children,
  numberOfLines,
  center,
}: {
  v?: TxtVariant;
  color?: string;
  style?: StyleProp<TextStyle>;
  children: ReactNode;
  numberOfLines?: number;
  center?: boolean;
}) {
  return (
    <Text
      numberOfLines={numberOfLines}
      style={[VARIANTS[v], color ? { color } : null, center ? { textAlign: 'center' } : null, style]}
    >
      {children}
    </Text>
  );
}

// ---------------------------------------------------------------------------
// Surfaces

export function Card({ children, style, pad = true }: { children: ReactNode; style?: StyleProp<ViewStyle>; pad?: boolean }) {
  return <View style={[styles.card, pad && { padding: S.xl }, style]}>{children}</View>;
}

export function Section({ title, right, children, first }: { title: string; right?: ReactNode; children: ReactNode; first?: boolean }) {
  return (
    <View style={{ marginTop: first ? S.lg : S.xxl }}>
      <View style={styles.sectionHead}>
        <Txt v="h2">{title}</Txt>
        {right}
      </View>
      {children}
    </View>
  );
}

export function Grad({
  colors,
  style,
  children,
  horizontal,
}: {
  colors: [string, string];
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  horizontal?: boolean;
}) {
  return (
    <LinearGradient
      colors={colors}
      start={{ x: 0, y: 0 }}
      end={horizontal ? { x: 1, y: 0 } : { x: 0.35, y: 1 }}
      style={style}
    >
      {children}
    </LinearGradient>
  );
}

export function Divider({ inset = 0 }: { inset?: number }) {
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginLeft: inset }} />;
}

// ---------------------------------------------------------------------------
// Workout type marks

export function TypeBadge({ type, size = 40 }: { type: WorkoutType; size?: number }) {
  return (
    <Grad
      colors={HERO_GRAD[type]}
      style={{ width: size, height: size, borderRadius: size * 0.32, alignItems: 'center', justifyContent: 'center' }}
    >
      <Icon name={TYPE_ICON[type]} size={size * 0.56} color="#fff" />
    </Grad>
  );
}

/** An activity that was not part of the plan: grey, with its sport's icon. */
export function ActivityBadge({ sport = 'run', size = 40 }: { sport?: Sport; size?: number }) {
  return (
    <Grad colors={EXTRA_GRAD} style={{ width: size, height: size, borderRadius: size * 0.32, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={SPORT_ICON[sport]} size={size * 0.56} color="#fff" />
    </Grad>
  );
}

/** Runna-style status square: filled with a tick when done, outlined when planned. */
export function CheckSquare({ type, status, size = 26 }: { type: WorkoutType; status: WorkoutStatus; size?: number }) {
  const radius = size * 0.3;
  if (status === 'completed') {
    return (
      <Grad colors={GRAD[type]} style={{ width: size, height: size, borderRadius: radius, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="check-bold" size={size * 0.62} color="#fff" />
      </Grad>
    );
  }
  if (status === 'missed' || status === 'skipped') {
    return (
      <View style={{ width: size, height: size, borderRadius: radius, backgroundColor: C.fill, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={status === 'missed' ? 'close-thick' : 'minus'} size={size * 0.56} color={C.ink3} />
      </View>
    );
  }
  return (
    <View style={{ width: size, height: size, borderRadius: radius, padding: 2.5 }}>
      <Grad colors={GRAD[type]} style={[StyleSheet.absoluteFill, { borderRadius: radius }]} />
      <View style={{ flex: 1, borderRadius: radius - 2.5, backgroundColor: C.card }} />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Controls

export function Pill({
  label,
  selected,
  onPress,
  type,
  icon,
}: {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  type?: WorkoutType;
  icon?: IconName;
}) {
  return (
    <Pressable
      onPress={() => {
        tick();
        onPress?.();
      }}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      style={({ pressed }) => [styles.pill, selected && styles.pillOn, pressed && { opacity: 0.7 }]}
    >
      {type ? <TypeBadge type={type} size={22} /> : icon ? <Icon name={icon} size={18} color={C.ink} /> : null}
      <Text style={[styles.pillText, (type || icon) && { marginLeft: 8 }]}>{label}</Text>
    </Pressable>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View style={styles.segTrack}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => {
              tick();
              onChange(o.value);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            style={[styles.segItem, on && styles.segOn]}
          >
            <Text style={[styles.segText, on && { color: C.ink, fontFamily: F.bold }]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Button({
  title,
  onPress,
  variant = 'primary',
  icon,
  loading,
  disabled,
  style,
  small,
}: {
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'light';
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  small?: boolean;
}) {
  const palette = {
    primary: { bg: C.ink, fg: C.onInk, border: C.ink },
    secondary: { bg: C.card, fg: C.ink, border: C.line },
    ghost: { bg: 'transparent', fg: C.ink, border: 'transparent' },
    danger: { bg: C.dangerSoft, fg: C.danger, border: C.dangerSoft },
    light: { bg: 'rgba(255,255,255,0.22)', fg: '#fff', border: 'transparent' },
  }[variant];
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.button,
        small && { height: 40, paddingHorizontal: 16 },
        { backgroundColor: palette.bg, borderColor: palette.border, opacity: disabled ? 0.35 : pressed ? 0.8 : 1 },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={palette.fg} />
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          {icon ? <Icon name={icon} size={small ? 18 : 20} color={palette.fg} style={{ marginRight: 8 }} /> : null}
          <Text style={[styles.buttonText, small && { fontSize: 15 }, { color: palette.fg }]}>{title}</Text>
        </View>
      )}
    </Pressable>
  );
}

export function IconButton({
  icon,
  onPress,
  label,
  light,
}: {
  icon: IconName;
  onPress: () => void;
  label: string;
  light?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => [
        styles.iconButton,
        light && { backgroundColor: 'rgba(255,255,255,0.22)' },
        pressed && { opacity: 0.6 },
      ]}
    >
      <Icon name={icon} size={22} color={light ? '#fff' : C.ink} />
    </Pressable>
  );
}

/** Big number with a small unit, e.g. 9.1 km */
export function Metric({
  value,
  unit,
  label,
  light,
  size = 'md',
}: {
  value: string;
  unit?: string;
  label?: string;
  light?: boolean;
  size?: 'md' | 'lg';
}) {
  const color = light ? '#fff' : C.ink;
  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
        <Text style={{ fontFamily: F.display, fontSize: size === 'lg' ? 40 : 28, lineHeight: size === 'lg' ? 42 : 30, color }}>
          {value}
        </Text>
        {unit ? (
          <Text style={{ fontFamily: F.semibold, fontSize: size === 'lg' ? 17 : 14, color, marginLeft: 3, opacity: 0.85 }}>{unit}</Text>
        ) : null}
      </View>
      {label ? (
        <Text style={{ fontFamily: F.medium, fontSize: 13, color: light ? 'rgba(255,255,255,0.8)' : C.ink2, marginTop: 2 }}>{label}</Text>
      ) : null}
    </View>
  );
}

export const styles = themed(() => StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: R.card },
  sectionHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: S.md },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 42,
    paddingHorizontal: 16,
    borderRadius: R.pill,
    borderWidth: 1.5,
    borderColor: C.line,
    backgroundColor: C.card,
  },
  pillOn: { borderColor: C.ink },
  pillText: { fontFamily: F.semibold, fontSize: 15, color: C.ink },
  segTrack: { flexDirection: 'row', backgroundColor: C.track, borderRadius: R.pill, padding: 4 },
  segItem: { flex: 1, height: 40, borderRadius: R.pill, alignItems: 'center', justifyContent: 'center' },
  segOn: { backgroundColor: C.card },
  segText: { fontFamily: F.semibold, fontSize: 16, color: C.ink2 },
  button: {
    height: 54,
    borderRadius: R.pill,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: S.xl,
  },
  buttonText: { fontFamily: F.bold, fontSize: 17 },
  iconButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: C.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
