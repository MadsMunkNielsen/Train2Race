import { StyleSheet, Text, View } from 'react-native';
import { Icon, Metric, Txt } from '@/components/ui';
import { flattenBlocks, formatClock, isSet, loggedDuration } from '@/engine';
import type { GymLog, StepDuration, WorkoutBlock, WorkoutStep } from '@/engine';
import { C, F, S, themed } from '@/theme';

// Gym sessions as they were done: the sets the athlete logged against the ones the plan suggested.

/** "8 × 70 kg", "8 reps", "1:00" or "500 m". */
export function setText(d: StepDuration, kg?: number): string {
  if (d.kind === 'reps') return kg ? `${d.reps} × ${kg} kg` : `${d.reps} reps`;
  return d.kind === 'time' ? formatClock(d.seconds) : `${d.meters} m`;
}

export const amountOf = (d: StepDuration) => (d.kind === 'reps' ? d.reps : d.kind === 'time' ? d.seconds : d.meters);

/** The session's sets by exercise, in the order each exercise first comes up; `i` is the set's place in flattenBlocks. */
export function exerciseGroups(blocks: WorkoutBlock[]): { name: string; sets: { i: number; step: WorkoutStep }[]; restSec?: number }[] {
  const flat = flattenBlocks(blocks);
  const groups = new Map<string, { name: string; sets: { i: number; step: WorkoutStep }[]; restSec?: number }>();
  flat.forEach((step, i) => {
    if (!isSet(step)) return;
    const g = groups.get(step.label) ?? { name: step.label, sets: [] };
    g.sets.push({ i, step });
    const next = flat[i + 1];
    if (next?.zone === 'rest' && next.duration.kind === 'time') g.restSec = next.duration.seconds;
    groups.set(step.label, g);
  });
  return [...groups.values()];
}

/** Volume (kg lifted: reps × load) of sets. */
const volume = (sets: { d: StepDuration; kg?: number }[]) => sets.reduce((t, s) => t + (s.d.kind === 'reps' && s.kg ? s.d.reps * s.kg : 0), 0);

/** "Your session" for a logged gym session: per exercise, each set planned and as lifted. */
export function GymResult({ blocks, log }: { blocks: WorkoutBlock[]; log: GymLog }) {
  const groups = exerciseGroups(blocks);
  const all = groups.flatMap((g) => g.sets);
  const done = all.filter((s) => log[s.i]);
  const planned = volume(all.map((s) => ({ d: s.step.duration, kg: s.step.weightKg })));
  const lifted = volume(done.map((s) => ({ d: loggedDuration(s.step.duration, log[s.i]), kg: log[s.i].kg })));
  return (
    <View>
      <View style={styles.stats}>
        <Metric value={`${done.length}/${all.length}`} label="Sets done" />
        {planned || lifted ? <Metric value={Math.round(lifted).toLocaleString()} unit="kg" label={`Volume (plan ${Math.round(planned).toLocaleString()})`} /> : null}
      </View>
      <View style={styles.head}>
        <Text style={[styles.th, { width: 44 }]}>Set</Text>
        <Text style={[styles.th, { flex: 1 }]}>Plan</Text>
        <Text style={[styles.th, { flex: 1, textAlign: 'right' }]}>Done</Text>
      </View>
      {groups.map((g) => (
        <View key={g.name} style={styles.group}>
          <Txt v="label">{g.name}</Txt>
          {g.sets.map(({ i, step }, n) => {
            const l = log[i];
            const plan = amountOf(step.duration);
            const more = l && (l.amount > plan || (l.kg ?? 0) > (step.weightKg ?? 0));
            const less = l && (l.amount < plan || (l.kg ?? 0) < (step.weightKg ?? 0));
            const color = !l ? C.ink3 : less ? C.warn : C.success;
            const icon = !l ? undefined : less ? 'arrow-down' : more ? 'arrow-up' : 'check';
            return (
              <View key={i} style={styles.tr}>
                <Text style={[styles.td, { width: 44, color: C.ink2 }]}>{n + 1}</Text>
                <Text style={[styles.td, { flex: 1, color: C.ink2 }]}>{setText(step.duration, step.weightKg)}</Text>
                <View style={styles.doneCell}>
                  <Text style={[styles.td, { color, fontFamily: l ? F.bold : F.medium }]}>{l ? setText(loggedDuration(step.duration, l), l.kg) : 'Not done'}</Text>
                  {icon ? <Icon name={icon} size={16} color={color} style={{ marginLeft: 3 }} /> : null}
                </View>
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    stats: { flexDirection: 'row', gap: S.xxl, marginBottom: S.md },
    head: { flexDirection: 'row', paddingVertical: S.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
    group: { paddingTop: S.sm, paddingBottom: S.xs },
    tr: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6 },
    th: { fontFamily: F.semibold, fontSize: 13, color: C.ink3 },
    td: { fontFamily: F.medium, fontSize: 15, color: C.ink },
    doneCell: { flex: 1, flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center' },
  }),
);
