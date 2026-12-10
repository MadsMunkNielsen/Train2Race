import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Sheet } from '@/components/Sheet';
import { Divider, Icon, IconButton, Txt, tick } from '@/components/ui';
import { refreshCoach, selectClient } from '@/services/account';
import type { Client } from '@/services/account';
import { useAppStore } from '@/store/appStore';
import { C, F, R, S, themed } from '@/theme';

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

/** Top bar shared by the tabs: logo left, tab name centred, settings right; for a coach, the athlete switcher under it. */
export function TabHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  const router = useRouter();
  const coach = useAppStore((s) => !!s.account?.username);
  return (
    <>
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
    {coach ? <ClientSwitcher /> : null}
    </>
  );
}

export const clientLabel = (c: Client) => c.name ?? c.email ?? 'Athlete';

/** The athlete the app shows; tap to switch to another. */
export function ClientSwitcher() {
  const clients = useAppStore((s) => s.clients);
  const client = useAppStore((s) => s.client);
  const username = useAppStore((s) => s.account?.username);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const current = clients.find((c) => c.id === client);

  const pick = async (id: string) => {
    if (id === client) return setOpen(false);
    setBusy(id);
    setError(undefined);
    try {
      await selectClient(id);
      tick();
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <>
      <Pressable
        onPress={() => {
          tick();
          setError(undefined);
          setOpen(true);
          // Athletes who added this coach since the app opened show up too.
          refreshCoach().catch(() => undefined);
        }}
        style={styles.switcher}
        accessibilityRole="button"
        accessibilityLabel={`Athlete: ${current ? clientLabel(current) : 'none'}. Switch athlete`}
      >
        <Icon name="account-switch-outline" size={20} color={C.ink} />
        <Txt v="label" numberOfLines={1} style={{ flex: 1 }}>
          {current ? clientLabel(current) : clients.length ? 'Pick an athlete' : 'No athletes yet'}
        </Txt>
        <Icon name="chevron-down" size={22} color={C.ink2} />
      </Pressable>
      <Sheet open={open} onClose={() => setOpen(false)} title="Your athletes">
        <ScrollView style={{ maxHeight: 420 }}>
          {clients.map((c, i) => (
            <View key={c.id}>
              {i ? <Divider /> : null}
              <Pressable onPress={() => pick(c.id)} style={styles.row} accessibilityRole="button" accessibilityState={{ selected: c.id === client }}>
                <Txt v="body" numberOfLines={1} style={{ flex: 1 }}>
                  {clientLabel(c)}
                </Txt>
                {busy === c.id ? <ActivityIndicator color={C.ink} /> : c.id === client ? <Icon name="check" size={22} color={C.ink} /> : null}
              </Pressable>
            </View>
          ))}
        </ScrollView>
        {error ? (
          <Txt v="small" color={C.danger} style={{ marginTop: S.md }}>
            {error}
          </Txt>
        ) : null}
        <Txt v="small" style={{ marginTop: S.lg }}>
          {`Athletes add you in their app under Settings → Coach with your username, @${username}. You don't need to accept.`}
        </Txt>
      </Sheet>
    </>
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
  switcher: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.sm,
    marginHorizontal: S.lg,
    marginBottom: S.md,
    paddingHorizontal: S.lg,
    height: 44,
    borderRadius: R.pill,
    backgroundColor: C.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: S.md, paddingVertical: 14, minHeight: 48 },
}));
