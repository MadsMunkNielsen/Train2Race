import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { amountOf, exerciseGroups, setText } from '@/components/Gym';
import { Button, Card, Icon, Txt, tick } from '@/components/ui';
import { formatClock } from '@/engine';
import type { GymLog, StepDuration } from '@/engine';
import { useAppStore, usePlanView } from '@/store/appStore';
import { C, F, R, S, themed } from '@/theme';
import { useScheme } from '@/theme/scheme';

// A gym session while it is done: every set with the reps (or time, or metres) and load filled in from the
// plan. Change them to what was lifted, tick each set off, then finish: the session is marked as done and
// "Your session" shows the plan next to what was lifted.

interface Row {
  amount: string;
  kg: string;
  done: boolean;
}

const UNIT: Record<StepDuration['kind'], string> = { reps: 'reps', time: 's', distance: 'm' };
/** "72,5" or "72.5" → 72.5; empty or not a number → undefined. */
const num = (v: string) => {
  const n = Number(v.replace(',', '.'));
  return v.trim() && Number.isFinite(n) && n >= 0 ? n : undefined;
};

export default function LiftScreen() {
  useScheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const view = usePlanView();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const saved = useAppStore((s) => (id ? s.gymLog[id] : undefined));
  const finishGym = useAppStore((s) => s.finishGym);
  const workout = view?.plan.workouts.find((w) => w.id === id);
  const groups = workout ? exerciseGroups(workout.blocks) : [];
  const [rows, setRows] = useState<Record<number, Row>>(() => {
    const out: Record<number, Row> = {};
    for (const { i, step } of groups.flatMap((g) => g.sets)) {
      const l = saved?.[i];
      out[i] = l
        ? { amount: String(l.amount), kg: l.kg !== undefined ? String(l.kg) : '', done: true }
        : { amount: String(amountOf(step.duration)), kg: step.weightKg !== undefined ? String(step.weightKg) : '', done: false };
    }
    return out;
  });
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  if (!workout) {
    return (
      <View style={[styles.empty, { paddingTop: insets.top }]}>
        <Txt v="h2">Session not found</Txt>
        <Button title="Back" onPress={back} style={{ marginTop: S.xl }} />
      </View>
    );
  }

  const set = (i: number, patch: Partial<Row>) => setRows((r) => ({ ...r, [i]: { ...r[i], ...patch } }));
  const total = Object.keys(rows).length;
  const done = Object.values(rows).filter((r) => r.done && num(r.amount)).length;
  const finish = () => {
    const log: GymLog = {};
    for (const [i, r] of Object.entries(rows)) {
      const amount = num(r.amount);
      if (r.done && amount) log[Number(i)] = { amount, ...(num(r.kg) !== undefined && { kg: num(r.kg) }) };
    }
    tick();
    finishGym(workout.id, log);
    back();
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.top}>
        <Pressable onPress={back} hitSlop={12} accessibilityLabel="Back">
          <Icon name="chevron-left" size={28} color={C.ink} />
        </Pressable>
        <Text style={styles.topTitle} numberOfLines={1}>
          {workout.title}
        </Text>
        <View style={{ width: 28 }} />
      </View>

      <ScrollView
        contentContainerStyle={{ padding: S.lg, paddingBottom: insets.bottom + 120, gap: S.md }}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        <Txt v="small">Fill in what you lifted and tick off each set. The plan&apos;s numbers are filled in already.</Txt>
        {groups.map((g) => {
          const first = g.sets[0].step;
          const kind = first.duration.kind;
          return (
            <Card key={g.name}>
              <Txt v="title">{g.name}</Txt>
              <Txt v="small">
                {g.sets.length} × {setText(first.duration, first.weightKg)}
                {g.restSec ? ` · rest ${formatClock(g.restSec)}` : ''}
              </Txt>
              <View style={styles.head}>
                <Text style={[styles.th, { width: 40 }]}>Set</Text>
                <Text style={[styles.th, styles.col]}>{UNIT[kind]}</Text>
                {kind === 'reps' ? <Text style={[styles.th, styles.col]}>kg</Text> : null}
                <View style={{ width: 44 }} />
              </View>
              {g.sets.map(({ i }, n) => {
                const r = rows[i];
                return (
                  <View key={i} style={styles.row}>
                    <Text style={[styles.setNo, { width: 40 }]}>{n + 1}</Text>
                    <TextInput
                      value={r.amount}
                      onChangeText={(amount) => set(i, { amount })}
                      keyboardType="number-pad"
                      selectTextOnFocus
                      style={[styles.input, r.done && styles.inputDone]}
                      accessibilityLabel={`${g.name}, set ${n + 1}, ${UNIT[kind]}`}
                    />
                    {kind === 'reps' ? (
                      <TextInput
                        value={r.kg}
                        onChangeText={(kg) => set(i, { kg })}
                        keyboardType="decimal-pad"
                        selectTextOnFocus
                        placeholder="–"
                        placeholderTextColor={C.faint}
                        style={[styles.input, r.done && styles.inputDone]}
                        accessibilityLabel={`${g.name}, set ${n + 1}, kg`}
                      />
                    ) : null}
                    <Pressable
                      onPress={() => {
                        tick();
                        set(i, { done: !r.done });
                      }}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: r.done }}
                      accessibilityLabel={`${g.name}, set ${n + 1} done`}
                      hitSlop={6}
                      style={[styles.check, r.done && styles.checkOn]}
                    >
                      <Icon name="check-bold" size={20} color={r.done ? '#fff' : C.ink3} />
                    </Pressable>
                  </View>
                );
              })}
            </Card>
          );
        })}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + S.md }]}>
        <Txt v="small" style={{ marginBottom: S.sm, textAlign: 'center' }}>
          {done} of {total} sets done
        </Txt>
        <Button title="Finish workout" icon="check" onPress={finish} disabled={!done} />
      </View>
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: C.page },
    empty: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.page, padding: S.xl },
    top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: S.md, paddingHorizontal: S.lg, paddingVertical: S.sm },
    topTitle: { flex: 1, textAlign: 'center', fontFamily: F.bold, fontSize: 18, color: C.ink },
    head: { flexDirection: 'row', alignItems: 'center', gap: S.sm, marginTop: S.md, paddingBottom: 4 },
    th: { fontFamily: F.semibold, fontSize: 12, color: C.ink3 },
    col: { flex: 1, flexBasis: 0, paddingLeft: S.md },
    row: { flexDirection: 'row', alignItems: 'center', gap: S.sm, paddingVertical: 5 },
    setNo: { fontFamily: F.bold, fontSize: 16, color: C.ink2 },
    input: {
      // Grow from nothing, so a text field's own width (wide on the web) can't push the row out of the card.
      flex: 1,
      flexBasis: 0,
      minWidth: 0,
      height: 44,
      borderRadius: R.tile,
      borderWidth: 1,
      borderColor: C.line,
      backgroundColor: C.fill,
      paddingHorizontal: S.md,
      fontFamily: F.bold,
      fontSize: 17,
      color: C.ink,
    },
    inputDone: { borderColor: C.success, backgroundColor: C.successSoft },
    check: { width: 44, height: 44, borderRadius: 22, borderWidth: 1.5, borderColor: C.rule, alignItems: 'center', justifyContent: 'center' },
    checkOn: { backgroundColor: C.success, borderColor: C.success },
    footer: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: S.lg, backgroundColor: C.page, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  }),
);
