import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  WEEKDAY_SHORT,
  dayOfMonth,
  flattenBlocks,
  formatKm,
  formatMeters,
  formatPace,
  formatShortDate,
  formatStepDuration,
  weekdayOf,
} from '@/engine';
import type { CompletedActivity, ISODate, PaceRange, PlannedWorkout, RepeatBlock, WorkoutBlock, WorkoutStatus, WorkoutStep } from '@/engine';
import type { WatchSyncState } from '@/services/sync';
import { PROVIDER_LABEL } from '@/services/watch/types';
import { useAppStore } from '@/store/appStore';
import { C, EXTRA_GRAD, F, GRAD, R, S, SPORT_NAME, ZONE_GRAD, ZONE_LEVEL, themed } from '@/theme';
import { CheckSquare, Grad, Icon, Txt } from './ui';
import { noTargetText, sizeText, stepTarget } from './measure';

/** The pace that best represents the session (work pace for key sessions). */
/** The step whose target heads a run: the main work step of a key session, the fastest block of a long run, otherwise the run itself. */
export function primaryStep(w: PlannedWorkout): WorkoutStep | undefined {
  const steps = flattenBlocks(w.blocks);
  const fastest = (list: WorkoutStep[]) => (list.length ? list.reduce((a, b) => (b.pace!.target < a.pace!.target ? b : a)) : undefined);
  // The hardest pace of the main set (on/off kilometres: the "on" pace), leaving out strides.
  const work = fastest(steps.filter((s) => s.role === 'work' && s.zone !== 'repetition' && s.pace));
  // Long runs are built from blocks: show the fastest block's pace.
  if (w.type === 'long') return fastest(steps.filter((s) => s.role === 'work' && s.pace)) ?? steps.find((s) => s.role === 'run' && s.pace);
  return (w.isKey ? work : undefined) ?? steps.find((s) => s.role === 'run' && s.pace) ?? work;
}

export function primaryPace(w: PlannedWorkout): PaceRange | undefined {
  return primaryStep(w)?.pace;
}

/** What the headline pace of a session is called. */
export function primaryPaceLabel(w: PlannedWorkout): string {
  if (w.type === 'long') return w.title.includes('progressive') ? 'Finishing pace' : 'Block pace';
  return w.isKey ? 'Target pace' : 'Easy pace';
}

/**
 * The headline target of a session for the header metric: pace /km for runs, watts for rides,
 * pace /100 m for swims. Undefined = by effort.
 */
export function headline(w: PlannedWorkout): { value: string; unit: string; label: string } | undefined {
  const steps = flattenBlocks(w.blocks);
  if (w.type === 'gym') {
    const n = new Set(steps.filter((s) => s.zone === 'gym' && s.role !== 'warmup' && s.role !== 'cooldown').map((s) => s.label)).size;
    return { value: String(n), unit: '', label: n === 1 ? 'Exercise' : 'Exercises' };
  }
  if (w.type === 'bike' || (w.type === 'race' && steps.some((s) => s.sport === 'swim'))) {
    const work = steps.filter((s) => s.power && s.role === 'work');
    const main = work.length ? work.reduce((a, b) => (b.power!.target > a.power!.target ? b : a)) : steps.find((s) => s.power);
    if (!main?.power) return undefined;
    const label = w.type === 'race' ? 'Race power' : work.length ? (w.title.includes('long ride') ? 'Block power' : 'Target power') : 'Endurance power';
    return { value: String(main.power.target), unit: 'W', label };
  }
  if (w.type === 'swim') {
    const main = steps.find((s) => s.swim && s.role === 'work' && s.zone !== 'sDrill') ?? steps.find((s) => s.swim);
    return main?.swim ? { value: formatPace(main.swim.target), unit: '/100 m', label: 'Main set pace' } : undefined;
  }
  if (w.type === 'brick') {
    const run = steps.find((s) => s.sport === 'run' && s.pace);
    if (run?.hr) return { value: `${run.hr.low}–${run.hr.high}`, unit: 'bpm', label: 'Run off the bike' };
    return run?.pace ? { value: formatPace(run.pace.target), unit: '/km', label: 'Run off the bike' } : undefined;
  }
  const main = primaryStep(w);
  if (main?.speedKmh && !main.hr) return { value: main.speedKmh.toFixed(1), unit: 'km/h', label: primaryPaceLabel(w).replace('pace', 'speed') };
  if (main?.hr) return { value: `${main.hr.low}–${main.hr.high}`, unit: 'bpm', label: primaryPaceLabel(w).replace('pace', 'heart rate') };
  return main?.pace ? { value: formatPace(main.pace.target), unit: '/km', label: primaryPaceLabel(w) } : undefined;
}

export function paceLabel(p?: PaceRange): string {
  return p ? `${formatPace(p.target)} /km` : 'By effort';
}

// ---------------------------------------------------------------------------

export function WatchBadge({ state, light }: { state?: WatchSyncState; light?: boolean }) {
  const name = PROVIDER_LABEL[useAppStore((s) => s.watch.provider)];
  if (!state) return null;
  const map: Record<WatchSyncState, { text: string; icon: 'watch-variant' | 'sync' | 'alert-circle-outline' }> = {
    synced: { text: `On your ${name}`, icon: 'watch-variant' },
    outdated: { text: `${name} update pending`, icon: 'sync' },
    notSynced: { text: `Not on ${name} yet`, icon: 'watch-variant' },
    error: { text: `${name} sync failed`, icon: 'alert-circle-outline' },
  };
  const { text, icon } = map[state];
  const color = light ? '#fff' : state === 'error' ? C.danger : state === 'synced' ? C.success : C.ink2;
  return (
    <View style={[styles.badge, light && { backgroundColor: 'rgba(255,255,255,0.2)' }]}>
      <Icon name={icon} size={14} color={color} />
      <Text style={[styles.badgeText, { color }]}>{text}</Text>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Rows

export function WorkoutRow({
  workout,
  status,
  onPress,
  day,
  date,
  selected,
  dim,
  accessory,
  linked,
  lifted,
}: {
  workout: PlannedWorkout;
  status: WorkoutStatus;
  onPress?: () => void;
  /** Show the weekday in a left column (plan list). */
  day?: boolean;
  /** Show the date above the title (coming up list). */
  date?: boolean;
  selected?: boolean;
  dim?: boolean;
  /** Edit-mode marker shown instead of the chevron. */
  accessory?: 'move' | 'swap' | 'moving' | 'none';
  /** Draw the grey line joining the AM and PM rows of a double day (both rows are listed next to each other). */
  linked?: boolean;
  /** Being dragged: no pressed fade. */
  lifted?: boolean;
}) {
  const showSub = !day && workout.subtitle !== formatKm(workout.distanceKm);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.row, selected && styles.rowSelected, ((pressed && !lifted) || dim) && { opacity: dim ? 0.35 : 0.65 }]}
    >
      {day ? (
        linked && workout.slot === 'am' ? (
          // Morning half of a double day: the grey line runs from under "AM" to the bottom edge of the row.
          <View style={styles.dayColWrap}>
            <Text style={styles.dayCol}>{WEEKDAY_SHORT[weekdayOf(workout.date)]}</Text>
            <Text style={styles.slot}>AM</Text>
          </View>
        ) : linked && workout.slot === 'pm' ? (
          // Evening half: the line continues from the top edge (over the divider) down to "PM".
          <View style={styles.dayColWrap} accessibilityLabel={`${WEEKDAY_SHORT[weekdayOf(workout.date)]} evening`}>
            <Text style={styles.slot}>PM</Text>
          </View>
        ) : (
          <View style={styles.dayColWrap}>
            <Text style={styles.dayCol}>{WEEKDAY_SHORT[weekdayOf(workout.date)]}</Text>
            {workout.slot ? <Text style={styles.slot}>{workout.slot === 'am' ? 'AM' : 'PM'}</Text> : null}
          </View>
        )
      ) : null}
      <CheckSquare type={workout.type} status={status} />
      <View style={{ flex: 1, marginLeft: S.md }}>
        {date ? (
          <Txt v="caption">
            {formatShortDate(workout.date)}
            {workout.slot ? (workout.slot === 'am' ? ', morning' : ', evening') : ''}
          </Txt>
        ) : null}
        <Txt v="title" numberOfLines={1} color={status === 'missed' || status === 'skipped' ? C.ink3 : C.ink}>
          {workout.title}
        </Txt>
        {showSub ? (
          <Txt v="small" numberOfLines={1}>
            {workout.subtitle}
          </Txt>
        ) : null}
      </View>
      <Text style={styles.km}>{sizeText(workout)}</Text>
      {accessory === 'moving' ? (
        <View style={styles.moving}>
          <Text style={styles.movingText}>Moving</Text>
        </View>
      ) : accessory === 'swap' ? (
        <Txt v="caption" color={C.ink}>
          Swap
        </Txt>
      ) : accessory === 'move' ? (
        <Icon name="drag" size={22} color={C.ink3} />
      ) : accessory === 'none' ? (
        <View style={{ width: 22 }} />
      ) : (
        <Icon name="chevron-right" size={22} color={C.ink3} />
      )}
      {day && linked && workout.slot === 'am' ? <View pointerEvents="none" style={[styles.dayLink, styles.dayLinkDown]} /> : null}
      {day && linked && workout.slot === 'pm' ? <View pointerEvents="none" style={[styles.dayLink, styles.dayLinkUp]} /> : null}
    </Pressable>
  );
}

export function RestRow({ date, day, onPress, selected, target }: { date: ISODate; day?: boolean; onPress?: () => void; selected?: boolean; target?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={[styles.row, selected && styles.rowSelected, target && styles.rowTarget]}>
      {day ? (
        <View style={styles.dayColWrap}>
          <Text style={styles.dayCol}>{WEEKDAY_SHORT[weekdayOf(date)]}</Text>
        </View>
      ) : null}
      <View style={styles.restSquare}>
        <Icon name="sofa-outline" size={15} color={C.ink3} />
      </View>
      <Txt v="label" color={C.ink3} style={{ marginLeft: S.md, flex: 1 }}>
        Rest day
      </Txt>
      {target ? (
        <Txt v="caption" color={C.ink}>
          Move here
        </Txt>
      ) : null}
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// A synced activity that was not part of the plan, in a list of sessions: grey, ticked.
// The weekday shows on the day's first row only.

export function ActivityRow({ activity: a, day, onPress }: { activity: CompletedActivity; day?: boolean; onPress?: () => void }) {
  const sport = a.sport ?? 'run';
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.row, pressed && { opacity: 0.65 }]}>
      <View style={styles.dayColWrap}>{day ? <Text style={styles.dayCol}>{WEEKDAY_SHORT[weekdayOf(a.date)]}</Text> : null}</View>
      <Grad colors={EXTRA_GRAD} style={styles.extraSquare}>
        <Icon name="check-bold" size={16} color="#fff" />
      </Grad>
      <View style={{ flex: 1, marginLeft: S.md }}>
        <Txt v="title" numberOfLines={1}>
          {a.name || SPORT_NAME[sport]}
        </Txt>
        <Txt v="small" numberOfLines={1}>
          {SPORT_NAME[sport]} · not in your plan
        </Txt>
      </View>
      <Text style={styles.km}>{formatKm(a.distanceM / 1000)}</Text>
      <Icon name="chevron-right" size={22} color={C.ink3} />
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Week strip: one column per day with a gradient block sized by distance

export function WeekStrip({
  days,
  today,
  workoutsOn,
  statusOf,
  onPressDay,
  onPressWorkout,
  amount = (w) => w.distanceKm,
  extrasOn = () => [],
  extraAmount = (a) => a.distanceM / 1000,
  onPressActivity,
}: {
  days: ISODate[];
  today: ISODate;
  /** Bar height measure: km for running plans, hours for Ironman plans. */
  amount?: (w: PlannedWorkout) => number;
  workoutsOn: (d: ISODate) => PlannedWorkout[];
  statusOf: (w: PlannedWorkout) => WorkoutStatus;
  onPressDay: (d: ISODate) => void;
  /** Tapping one block of a double day opens that session. */
  onPressWorkout?: (w: PlannedWorkout) => void;
  /** Activities that were not part of the plan: grey blocks on their day, measured like the sessions. */
  extrasOn?: (d: ISODate) => CompletedActivity[];
  extraAmount?: (a: CompletedActivity) => number;
  /** Tapping one grey block (on a day with more than one block) opens that activity. */
  onPressActivity?: (a: CompletedActivity) => void;
}) {
  const dayKm = (d: ISODate) => workoutsOn(d).reduce((s, w) => s + amount(w), 0) + extrasOn(d).reduce((s, a) => s + extraAmount(a), 0);
  const maxKm = Math.max(5, ...days.map(dayKm));
  const H = 72;
  return (
    <View style={styles.strip}>
      {days.map((d) => {
        const ws = workoutsOn(d);
        const xs = extrasOn(d);
        const n = ws.length + xs.length;
        const isToday = d === today;
        return (
          <Pressable key={d} style={styles.stripDay} onPress={() => onPressDay(d)} accessibilityLabel={formatShortDate(d)}>
            <View style={{ height: H, justifyContent: 'flex-end', alignItems: 'center' }}>
              {/* Stacked bottom-up: the plan's sessions, then anything done outside it on top. */}
              {[...xs].reverse().map((a) => {
                const h = Math.max(n > 1 ? 14 : 18, (extraAmount(a) / maxKm) * H - (n - 1) * 3);
                const block = (
                  <Grad colors={EXTRA_GRAD} style={[styles.stripBlock, { height: h }]}>
                    {h >= 18 ? <Icon name="check-bold" size={13} color="#fff" /> : null}
                  </Grad>
                );
                return onPressActivity && n > 1 ? (
                  <Pressable
                    key={a.id}
                    onPress={() => onPressActivity(a)}
                    accessibilityRole="button"
                    accessibilityLabel={`${formatShortDate(d)}: ${a.name || SPORT_NAME[a.sport ?? 'run']}, not in your plan`}
                    style={({ pressed }) => [styles.stripHit, pressed && { opacity: 0.6 }]}
                  >
                    {block}
                  </Pressable>
                ) : (
                  <View key={a.id} style={styles.stripHit}>
                    {block}
                  </View>
                );
              })}
              {n ? (
                [...ws].reverse().map((w) => {
                  const status = statusOf(w);
                  const h = Math.max(n > 1 ? 14 : 18, (amount(w) / maxKm) * H - (n - 1) * 3);
                  const block = (
                    <Grad
                      colors={GRAD[w.type]}
                      style={[
                        styles.stripBlock,
                        { height: h, opacity: status === 'missed' || status === 'skipped' ? 0.25 : 1 },
                      ]}
                    >
                      {status === 'completed' && h >= 18 ? <Icon name="check-bold" size={13} color="#fff" /> : null}
                    </Grad>
                  );
                  return onPressWorkout && n > 1 ? (
                    <Pressable
                      key={w.id}
                      onPress={() => onPressWorkout(w)}
                      accessibilityRole="button"
                      accessibilityLabel={`${formatShortDate(d)}, ${w.slot === 'pm' ? 'evening' : 'morning'}: ${w.title}`}
                      style={({ pressed }) => [styles.stripHit, pressed && { opacity: 0.6 }]}
                    >
                      {block}
                    </Pressable>
                  ) : (
                    <View key={w.id} style={styles.stripHit}>
                      {block}
                    </View>
                  );
                })
              ) : (
                <View style={styles.stripRest} />
              )}
            </View>
            <Text style={[styles.stripWd, isToday && { color: C.ink }]}>{WEEKDAY_SHORT[weekdayOf(d)].slice(0, 1)}</Text>
            <View style={[styles.stripNumWrap, isToday && { backgroundColor: C.ink }]}>
              <Text style={[styles.stripNum, isToday && { color: C.onInk }]}>{dayOfMonth(d)}</Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Workout structure chart: one bar per executed step, width = distance

export function StructureChart({ workout, height = 84 }: { workout: PlannedWorkout; height?: number }) {
  const steps = flattenBlocks(workout.blocks);
  const meters = (s: WorkoutStep) =>
    s.duration.kind === 'distance' ? s.duration.meters : Math.max(60, (s.duration.kind === 'time' ? s.duration.seconds : s.duration.reps * 3) * 1.7);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', height, gap: 2 }}>
      {steps.map((s, i) => (
        <Grad
          key={i}
          colors={ZONE_GRAD[s.zone]}
          style={{
            flex: meters(s),
            height: Math.max(10, (ZONE_LEVEL[s.zone] / 7.6) * height),
            borderRadius: 4,
          }}
        />
      ))}
    </View>
  );
}

/**
 * Outline of a GPS track, without map tiles: each leg is a short rotated bar, and a dot marks the finish.
 * A flat projection is fine at the scale of one run.
 */
export function RouteTrace({ route, width = 56, height = 72, stroke = 3 }: { route: [number, number][]; width?: number; height?: number; stroke?: number }) {
  const k = Math.cos((route[0][0] * Math.PI) / 180); // a degree of longitude shrinks away from the equator
  const xs = route.map(([, lon]) => lon * k);
  const ys = route.map(([lat]) => -lat);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const spanX = Math.max(...xs) - minX || 1e-9;
  const spanY = Math.max(...ys) - minY || 1e-9;
  const pad = stroke * 1.5;
  const scale = Math.min((width - 2 * pad) / spanX, (height - 2 * pad) / spanY);
  const ox = (width - spanX * scale) / 2;
  const oy = (height - spanY * scale) / 2;
  const pts = xs.map((x, i) => [ox + (x - minX) * scale, oy + (ys[i] - minY) * scale]);
  const [ex, ey] = pts[pts.length - 1];
  return (
    <View style={{ width, height }} accessibilityLabel="Route map">
      {pts.slice(1).map(([x2, y2], i) => {
        const [x1, y1] = pts[i];
        const len = Math.hypot(x2 - x1, y2 - y1) + stroke; // overlap so the corners close
        return (
          <View
            key={i}
            style={{
              position: 'absolute',
              left: (x1 + x2) / 2 - len / 2,
              top: (y1 + y2) / 2 - stroke / 2,
              width: len,
              height: stroke,
              borderRadius: stroke / 2,
              backgroundColor: C.ink,
              transform: [{ rotate: `${Math.atan2(y2 - y1, x2 - x1)}rad` }],
            }}
          />
        );
      })}
      <View style={{ position: 'absolute', left: ex - stroke * 1.5, top: ey - stroke * 1.5, width: stroke * 3, height: stroke * 3, borderRadius: stroke * 1.5, backgroundColor: C.ink }} />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Step list

function StepLine({ step, first }: { step: WorkoutStep; first?: boolean }) {
  const target = stepTarget(step) ?? noTargetText(step);
  return (
    <View style={[styles.step, !first && styles.stepBorder]}>
      <Grad colors={ZONE_GRAD[step.zone]} style={styles.stepBar} />
      <View style={{ flex: 1 }}>
        <Txt v="title">{step.label}</Txt>
        {target ? <Txt v="small">{target}</Txt> : null}
      </View>
      <Text style={styles.stepDist}>{formatStepDuration(step.duration)}</Text>
    </View>
  );
}

/** "2.4 km", or the total time when the reps are timed (treadmill and indoor versions). Gym sets: none. */
function repeatTotal(b: RepeatBlock): string {
  if (b.steps.some((s) => s.sport === 'gym')) return '';
  const meters = b.steps.reduce((m, s) => m + (s.duration.kind === 'distance' ? s.duration.meters : 0), 0) * b.count;
  if (meters > 0) return formatMeters(meters);
  const seconds = b.steps.reduce((t, s) => t + (s.duration.kind === 'time' ? s.duration.seconds : 0), 0) * b.count;
  return formatStepDuration({ kind: 'time', seconds });
}

export function StepList({ blocks }: { blocks: WorkoutBlock[] }) {
  return (
    <View>
      {blocks.map((b, i) =>
        b.kind === 'step' ? (
          <StepLine key={i} step={b} first={i === 0} />
        ) : (
          <View key={i} style={styles.repeat}>
            <View style={styles.repeatHead}>
              <View style={styles.repeatCount}>
                <Text style={styles.repeatCountText}>{b.count}×</Text>
              </View>
              <Txt v="label" color={C.ink2}>
                Repeat {b.count} times{repeatTotal(b) ? ` · ${repeatTotal(b)}` : ''}
              </Txt>
            </View>
            {b.steps.map((s, j) => (
              <StepLine key={j} step={s} first={j === 0} />
            ))}
          </View>
        ),
      )}
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    paddingHorizontal: 10,
    height: 28,
    borderRadius: R.pill,
    backgroundColor: C.fill,
  },
  badgeText: { fontFamily: F.semibold, fontSize: 13 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingHorizontal: S.xl, minHeight: 64 },
  rowSelected: { backgroundColor: C.selected },
  rowTarget: { backgroundColor: C.fill },
  dayColWrap: { width: 46 },
  // Grey line joining the AM and PM rows of a double day. It is drawn on the row itself, reaching
  // 1 px past the row edge, so it runs unbroken across the divider between the two rows.
  dayLink: { position: 'absolute', left: S.xl + 8, width: 2, borderRadius: 1, backgroundColor: C.rule, zIndex: 2 },
  dayLinkDown: { top: '50%', marginTop: 21, bottom: -2 },
  dayLinkUp: { top: -2, bottom: '50%', marginBottom: 11 },
  dayCol: { fontFamily: F.medium, fontSize: 16, color: C.ink2 },
  slot: { fontFamily: F.bold, fontSize: 11, color: C.ink3, marginTop: 1 },
  km: { fontFamily: F.semibold, fontSize: 17, color: C.ink, marginHorizontal: S.sm },
  moving: { backgroundColor: C.ink, borderRadius: R.pill, paddingHorizontal: 10, height: 26, justifyContent: 'center' },
  movingText: { fontFamily: F.bold, fontSize: 12, color: C.onInk },
  extraSquare: { width: 26, height: 26, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  restSquare: {
    width: 26,
    height: 26,
    borderRadius: 8,
    backgroundColor: C.fill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  strip: { flexDirection: 'row', justifyContent: 'space-between' },
  stripDay: { flex: 1, alignItems: 'center' },
  // Full-width tap target around each block, so the small evening block is easy to hit.
  stripHit: { alignSelf: 'stretch', alignItems: 'center', paddingTop: 3 },
  stripBlock: { width: 30, borderRadius: R.block + 2, alignItems: 'center', justifyContent: 'flex-start', paddingTop: 5 },
  stripRest: { width: 6, height: 6, borderRadius: 3, backgroundColor: C.line, marginBottom: 6 },
  stripWd: { fontFamily: F.semibold, fontSize: 12, color: C.ink3, marginTop: 10 },
  stripNumWrap: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  stripNum: { fontFamily: F.bold, fontSize: 14, color: C.ink },
  step: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14 },
  stepBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  stepBar: { width: 5, alignSelf: 'stretch', borderRadius: 3, marginRight: S.md },
  stepDist: { fontFamily: F.display, fontSize: 24, color: C.ink, marginLeft: S.sm },
  repeat: { backgroundColor: C.fill, borderRadius: 18, paddingHorizontal: S.md, paddingTop: S.md, marginVertical: S.sm },
  repeatHead: { flexDirection: 'row', alignItems: 'center', gap: S.sm, paddingBottom: 4 },
  repeatCount: { backgroundColor: C.ink, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2 },
  repeatCountText: { fontFamily: F.display, fontSize: 18, color: C.onInk },
}));
