import { useEffect, useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type { ScrollViewInstance } from 'react-native';
import { addDays, formatDayMonth, isRunSession, sportKm } from '@/engine';
import type { PlannedWorkout, Sport, TrainingPlan, WorkoutStatus, WorkoutType } from '@/engine';
import { C, F, GRAD, PHASE_LABEL, R, S, STACK_ORDER, themed } from '@/theme';
import { Card, Grad, Icon, Txt } from './ui';
import type { IconName } from './ui';
import { amountOf, amountUnit, isTriPlan } from './measure';

const COL = 21;
const GAP = 7;
const CHART_H = 210;
const BLOCK_GAP = 3;

export type TypeFilter = WorkoutType | 'all';

function niceMax(v: number, hours: boolean): number {
  const step = hours ? (v > 10 ? 5 : 2) : v > 60 ? 20 : 10;
  return Math.max(step, Math.ceil(v / step) * step);
}

const SPORTS: { sport: Sport; icon: IconName; label: string }[] = [
  { sport: 'swim', icon: 'swim', label: 'Swim' },
  { sport: 'bike', icon: 'bike', label: 'Bike' },
  { sport: 'run', icon: 'run', label: 'Run' },
];

const hoursText = (h: number, oneDecimal: boolean) => (oneDecimal ? (Math.round(h * 10) / 10).toString() : Math.round(h).toString());

const sportNumber = (km: number) => (km < 10 ? (Math.round(km * 10) / 10).toString() : Math.round(km).toString());

/**
 * Plan at a glance: one stacked column per week, one gradient block per run,
 * long runs at the bottom and easy runs on top. Tap a week to see its totals (and open it
 * below); tap it again for the whole plan.
 */
export function PlanOverview({
  plan,
  statusOf,
  doneKmOf,
  doneSportKmOf,
  filter,
  currentWeek,
  focusWeek,
  onSelectWeek,
  onClearFocus,
}: {
  plan: TrainingPlan;
  statusOf: (w: PlannedWorkout) => WorkoutStatus;
  /** Done amount of a session: km for running plans, hours for Ironman plans. */
  doneKmOf: (w: PlannedWorkout) => number;
  /** Done km per sport (Ironman plans). */
  doneSportKmOf?: (w: PlannedWorkout) => Record<Sport, number>;
  filter: TypeFilter;
  currentWeek?: number;
  /** The week whose totals are shown; none for the whole plan. */
  focusWeek?: number;
  onSelectWeek?: (week: number) => void;
  onClearFocus?: () => void;
}) {
  const scroller = useRef<ScrollViewInstance>(null);
  // Small phones (iPhone SE): shorter labels and units so five columns fit.
  const narrow = useWindowDimensions().width < 360;
  const byWeek = plan.weeks.map((wk) =>
    plan.workouts
      .filter((w) => w.week === wk.week)
      .sort((a, b) => STACK_ORDER.indexOf(a.type) - STACK_ORDER.indexOf(b.type)),
  );
  // Running plans stack km; Ironman plans stack hours (swim, bike and run km don't add up).
  const tri = isTriPlan(plan);
  const unit = amountUnit(plan);
  const amount = (w: PlannedWorkout) => amountOf(plan, w);
  const maxKm = niceMax(Math.max(...byWeek.map((ws) => ws.reduce((s, w) => s + amount(w), 0))), tri);
  const usable = CHART_H - 26; // room for the tick above the stack
  const scale = (km: number) => (km / maxKm) * usable;

  const matches = (w: PlannedWorkout) => filter === 'all' || w.type === filter;
  // Totals for the focused week, or for the whole plan.
  const counted = plan.workouts.filter((w) => matches(w) && (focusWeek === undefined || w.week === focusWeek));
  const totalKm = counted.reduce((s, w) => s + amount(w), 0);
  const doneKm = counted.reduce((s, w) => s + doneKmOf(w), 0);
  const doneRuns = counted.filter((w) => statusOf(w) === 'completed').length;
  const perSport = (pick: (w: PlannedWorkout) => Record<Sport, number>) =>
    counted.reduce(
      (acc, w) => {
        const k = pick(w);
        return { swim: acc.swim + k.swim, bike: acc.bike + k.bike, run: acc.run + k.run, gym: acc.gym + k.gym };
      },
      { swim: 0, bike: 0, run: 0, gym: 0 } as Record<Sport, number>,
    );
  const plannedSport = tri ? perSport(sportKm) : undefined;
  const doneSport = tri && doneSportKmOf ? perSport(doneSportKmOf) : undefined;

  useEffect(() => {
    const target = Math.max(0, ((focusWeek ?? currentWeek ?? 1) - 5) * (COL + GAP));
    const t = setTimeout(() => scroller.current?.scrollTo({ x: target, animated: false }), 0);
    return () => clearTimeout(t);
  }, [currentWeek, focusWeek]);

  const first = plan.weeks[0];
  const last = plan.weeks[plan.weeks.length - 1];
  const focus = focusWeek !== undefined ? plan.weeks[focusWeek - 1] : undefined;
  const from = (d: string) => formatDayMonth(plan.startDate > d ? plan.startDate : d);
  const to = (d: string) => formatDayMonth(plan.raceDate < d ? plan.raceDate : d);

  return (
    <Card>
      <View style={styles.head}>
        <View style={{ flexShrink: 1 }}>
          <Txt v="h1" style={{ fontSize: 34, lineHeight: 36 }}>
            {focus ? `Week ${focus.week}` : `Weeks 1 – ${plan.weeks.length}`}
          </Txt>
          <Txt v="bodyReg" style={{ marginTop: 2 }}>
            {focus
              ? `${from(focus.startDate)} – ${to(addDays(focus.startDate, 6))} · ${PHASE_LABEL[focus.phase]}${focus.cutback ? ', lighter week' : ''}`
              : `${from(first.startDate)} – ${to(addDays(last.startDate, 6))}`}
          </Txt>
        </View>
        {focus ? (
          <Pressable onPress={onClearFocus} style={styles.wholePlan} accessibilityRole="button" accessibilityLabel="Show the whole plan">
            <Text style={styles.wholePlanText}>Whole plan</Text>
            <Icon name="close" size={14} color={C.ink} />
          </Pressable>
        ) : null}
      </View>

      <View style={styles.chartRow}>
        <View style={styles.chartFrame}>
          <ScrollView
            ref={scroller}
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 8 }}
          >
            {plan.weeks.map((wk, i) => {
              const ws = byWeek[i];
              const allDone = ws.length > 0 && ws.every((w) => statusOf(w) === 'completed');
              const isCurrent = wk.week === currentWeek;
              const isSelected = wk.week === focusWeek;
              return (
                <Pressable
                  key={wk.week}
                  onPress={() => onSelectWeek?.(wk.week)}
                  accessibilityLabel={`Week ${wk.week}`}
                  accessibilityState={{ selected: isSelected }}
                  style={[styles.col, isSelected && styles.colSelected]}
                >
                  <View style={{ height: CHART_H, justifyContent: 'flex-end', alignItems: 'center' }}>
                    {allDone ? <Icon name="check-circle-outline" size={22} color={C.success} style={{ marginBottom: 4 }} /> : null}
                    {[...ws].reverse().map((w) => {
                      const h = Math.max(7, scale(amount(w)) - BLOCK_GAP);
                      const on = matches(w);
                      return on ? (
                        <Grad
                          key={w.id}
                          colors={GRAD[w.type]}
                          style={[styles.block, { height: h, opacity: statusOf(w) === 'missed' || statusOf(w) === 'skipped' ? 0.3 : 1 }]}
                        />
                      ) : (
                        <View key={w.id} style={[styles.block, { height: h, backgroundColor: C.trackSoft }]} />
                      );
                    })}
                  </View>
                  <Text style={[styles.weekNo, isCurrent && styles.weekNoCurrent, wk.phase === 'taper' && !isCurrent && { color: C.ink3 }, isSelected && styles.weekNoSelected]}>
                    {wk.week}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
        <View style={styles.axis}>
          <Text style={styles.axisText}>
            {maxKm}
            {unit}
          </Text>
          <Text style={styles.axisText}>
            {maxKm / 2}
            {unit}
          </Text>
          <Text style={styles.axisText}>0{unit}</Text>
        </View>
      </View>

      {tri && plannedSport ? (
        // Ironman: the two big totals, with swim, bike and run as three quiet lines between them
        // (under them on small phones).
        (() => {
          const sports = (
            <View style={[styles.sports, narrow && styles.sportsNarrow]}>
              {SPORTS.map(({ sport, icon, label }) => (
                <View
                  key={sport}
                  style={styles.sportLine}
                  accessible
                  accessibilityLabel={`${label}: ${sportNumber(doneSport?.[sport] ?? 0)} of ${sportNumber(plannedSport[sport])} km`}
                >
                  <Icon name={icon} size={15} color={C.ink2} />
                  <Text style={styles.sportText} numberOfLines={1}>
                    {sportNumber(doneSport?.[sport] ?? 0)}
                    <Text style={styles.sportPlanned}> / {sportNumber(plannedSport[sport])} km</Text>
                  </Text>
                </View>
              ))}
            </View>
          );
          return (
            <>
              <View style={styles.totals}>
                <View>
                  <Txt v="bodyReg">Training time</Txt>
                  <Text style={[styles.total, styles.totalTri]}>
                    {hoursText(doneKm, !!focus)} / {hoursText(totalKm, !!focus)}
                    <Text style={styles.totalUnit}> h</Text>
                  </Text>
                </View>
                {narrow ? null : sports}
                <View style={{ alignItems: 'flex-end' }}>
                  <Txt v="bodyReg">Sessions</Txt>
                  <Text style={[styles.total, styles.totalTri]}>
                    {doneRuns} / {counted.length}
                  </Text>
                </View>
              </View>
              {narrow ? sports : null}
            </>
          );
        })()
      ) : (
        <View style={styles.totals}>
          <View>
            <Txt v="bodyReg">Distance</Txt>
            <Text style={styles.total}>
              {Math.round(doneKm)} / {Math.round(totalKm)}
              <Text style={styles.totalUnit}> {unit}</Text>
            </Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            {/* Hybrid plans and plans with rides count gym sessions and rides too. */}
            <Txt v="bodyReg">{counted.every(isRunSession) ? 'Runs' : 'Sessions'}</Txt>
            <Text style={styles.total}>
              {doneRuns} / {counted.length}
            </Text>
          </View>
        </View>
      )}
    </Card>
  );
}

const styles = themed(() => StyleSheet.create({
  chartRow: { flexDirection: 'row', marginTop: S.xl },
  chartFrame: {
    flex: 1,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: C.line,
    borderRadius: 16,
    paddingTop: 8,
    overflow: 'hidden',
  },
  col: { width: COL + GAP, alignItems: 'center', borderRadius: 10, paddingBottom: 6 },
  colSelected: { backgroundColor: C.selected },
  weekNoSelected: { fontFamily: F.bold, color: C.ink },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: S.md },
  wholePlan: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 32, paddingHorizontal: 12, borderRadius: R.pill, backgroundColor: C.fill, marginTop: 4 },
  wholePlanText: { fontFamily: F.semibold, fontSize: 13, color: C.ink },
  totalTri: { fontSize: 26 },
  sports: { flex: 1, alignItems: 'center', gap: 3, paddingHorizontal: S.sm },
  // Small phones: under the two totals instead of between them.
  sportsNarrow: { flex: 0, alignItems: 'flex-start', marginTop: S.md, paddingHorizontal: 0 },
  sportLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sportText: { fontFamily: F.semibold, fontSize: 13, color: C.ink },
  sportPlanned: { fontFamily: F.medium, color: C.ink2 },
  block: { width: COL, borderRadius: 6, marginTop: BLOCK_GAP },
  weekNo: { fontFamily: F.medium, fontSize: 14, color: C.ink2, marginTop: 8 },
  weekNoCurrent: { fontFamily: F.bold, color: C.ink },
  axis: { width: 46, height: CHART_H + 14, justifyContent: 'space-between', alignItems: 'flex-end', paddingTop: 25 },
  axisText: { fontFamily: F.medium, fontSize: 14, color: C.ink2 },
  totals: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: S.xl },
  total: { fontFamily: F.display, fontSize: 30, color: C.ink, marginTop: 2 },
  totalUnit: { fontFamily: F.semibold, fontSize: 16, color: C.ink2 },
}));
