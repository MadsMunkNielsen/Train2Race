import { useRouter } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TabHeader } from '@/components/TabHeader';
import { amountOf, doneAmountOf, isTriPlan } from '@/components/measure';
import { PlanOverview } from '@/components/PlanOverview';
import { EstimatedLifts, RaceTimes } from '@/components/RaceTimes';
import type { TypeFilter } from '@/components/PlanOverview';
import { Button, Card, Icon, Pill, Segmented, Txt, tick } from '@/components/ui';
import { DragRow, useDragState } from '@/components/DragRow';
import type { DragHandlers } from '@/components/DragRow';
import { ActivityRow, RestRow, WorkoutRow } from '@/components/workout';
import {
  sportKm,
  activitySportKm,
  RACE_LABEL,
  addDays,
  canMoveTo,
  formatDayMonth,
  formatShortDate,
  isRunSession,
  moveWorkout,
  triLabel,
  resetWeekMoves,
  WEEKDAY_SHORT,
  weekdayOf,
  weekWarnings,
} from '@/engine';
import type { CompletedActivity, ISODate, PlanWeek, PlannedWorkout, Sport, WorkoutType } from '@/engine';
import { syncWatch } from '@/services/sync';
import { useAppStore, usePlanView } from '@/store/appStore';
import type { PlanView } from '@/store/appStore';
import { C, F, PHASE_LABEL, R, S, TYPE_LABEL, themed } from '@/theme';
import { useScheme } from '@/theme/scheme';

type Range = 'week' | 'month' | 'all';

export default function PlanScreen() {
  // Redraw with the new colours when the scheme changes.
  useScheme();
  const view = usePlanView();
  const currentWeek = view?.plan.weeks.find((w) => view.today >= w.startDate && view.today < addDays(w.startDate, 7))?.week;
  const [filter, setFilter] = useState<TypeFilter>('all');
  const dragging = useDragState((s) => s.dragging);
  const [range, setRange] = useState<Range>('week');
  const [selectedWeek, setSelectedWeekRaw] = useState<number>(currentWeek ?? 1);
  // The week tapped in the overview: its totals are shown until it is tapped again.
  const [focusWeek, setFocusWeek] = useState<number>();
  const setSelectedWeek = (w: number) => {
    setSelectedWeekRaw(w);
    if (focusWeek !== undefined) setFocusWeek(w);
  };
  const types = useMemo(() => {
    const present = new Set(view?.plan.workouts.map((w) => w.type));
    return (['swim', 'bike', 'brick', 'gym', 'easy', 'long', 'tempo', 'intervals', 'fartlek', 'racePace', 'timeTrial', 'recovery'] as WorkoutType[]).filter((t) =>
      present.has(t),
    );
  }, [view?.plan]);

  if (!view) return null;
  const { plan } = view;

  const sel = plan.weeks[selectedWeek - 1] ?? plan.weeks[0];
  const month = (sel.startDate > plan.startDate ? sel.startDate : plan.startDate).slice(0, 7);
  const listed =
    range === 'week'
      ? [sel]
      : range === 'month'
        ? plan.weeks.filter((w) => w.startDate.slice(0, 7) === month || addDays(w.startDate, 6).slice(0, 7) === month)
        : plan.weeks;

  return (
    <SafeAreaView edges={['top']} style={styles.screen}>
      <TabHeader
        title="Plan"
        subtitle={
          plan.profile.own
            ? 'Own program'
            : `${plan.profile.eventName || (isTriPlan(plan) ? triLabel(plan) : RACE_LABEL[plan.profile.goal])} · ${formatShortDate(plan.raceDate)}`
        }
      />
      <ScrollView contentContainerStyle={styles.content} scrollEnabled={!dragging}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filters} contentContainerStyle={{ gap: S.sm, paddingHorizontal: S.lg }}>
          <Pill label={isTriPlan(plan) || plan.profile.program === 'hybrid' ? 'All sessions' : 'All runs'} selected={filter === 'all'} onPress={() => setFilter('all')} />
          {types.map((t) => (
            <Pill key={t} label={TYPE_LABEL[t]} type={t} selected={filter === t} onPress={() => setFilter(filter === t ? 'all' : t)} />
          ))}
        </ScrollView>

        <PlanOverview
          plan={plan}
          statusOf={view.statusOf}
          doneKmOf={(w) => doneOf(view, w)}
          doneSportKmOf={(w) => doneSportOf(view, w)}
          filter={filter}
          currentWeek={currentWeek}
          focusWeek={focusWeek}
          onSelectWeek={(w) => {
            tick();
            if (focusWeek === w) {
              setFocusWeek(undefined);
              return;
            }
            setFocusWeek(w);
            setSelectedWeekRaw(w);
            setRange('week');
          }}
          onClearFocus={() => {
            tick();
            setFocusWeek(undefined);
          }}
        />

        {plan.profile.own ? null : <RaceTimes view={view} />}
        {plan.profile.program === 'hybrid' ? <EstimatedLifts view={view} /> : null}

        <View style={{ marginTop: S.xl }}>
          <Segmented
            value={range}
            onChange={setRange}
            options={[
              { value: 'week', label: 'Week' },
              { value: 'month', label: 'Month' },
              { value: 'all', label: 'All' },
            ]}
          />
        </View>

        {range === 'week' ? (
          <View style={styles.weekNav}>
            <Pressable
              disabled={sel.week <= 1}
              onPress={() => setSelectedWeek(sel.week - 1)}
              style={[styles.weekNavBtn, sel.week <= 1 && { opacity: 0.3 }]}
              accessibilityLabel="Previous week"
            >
              <Icon name="chevron-left" size={22} color={C.ink} />
            </Pressable>
            {currentWeek && sel.week !== currentWeek ? (
              <Pressable onPress={() => setSelectedWeek(currentWeek)} hitSlop={8}>
                <Txt v="label">Back to this week</Txt>
              </Pressable>
            ) : (
              <Txt v="small">{sel.week === currentWeek ? 'This week' : ' '}</Txt>
            )}
            <Pressable
              disabled={sel.week >= plan.weeks.length}
              onPress={() => setSelectedWeek(sel.week + 1)}
              style={[styles.weekNavBtn, sel.week >= plan.weeks.length && { opacity: 0.3 }]}
              accessibilityLabel="Next week"
            >
              <Icon name="chevron-right" size={22} color={C.ink} />
            </Pressable>
          </View>
        ) : null}

        {listed.map((w) => (
          <WeekCard key={w.week} week={w} view={view} filter={filter} current={w.week === currentWeek} />
        ))}

      </ScrollView>
    </SafeAreaView>
  );
}

// ---------------------------------------------------------------------------

function WeekCard({ week, view, filter, current }: { week: PlanWeek; view: PlanView; filter: TypeFilter; current: boolean }) {
  const router = useRouter();
  const setMoves = useAppStore((s) => s.setMoves);
  const moveSession = useAppStore((s) => s.moveSession);
  const copyWeek = useAppStore((s) => s.copyWeek);
  const own = !!view.plan.profile.own;
  const connected = useAppStore((s) => s.watch.connected);
  const [editing, setEditing] = useState(false);
  const [picked, setPicked] = useState<string>();
  const { plan, today } = view;

  const workouts = plan.workouts
    .filter((w) => w.week === week.week)
    .sort((a, b) => (a.date === b.date ? (a.slot === 'pm' ? 1 : -1) : a.date < b.date ? -1 : 1));
  const shown = workouts.filter((w) => filter === 'all' || w.type === filter);
  const days = Array.from({ length: 7 }, (_, i) => addDays(week.startDate, i)).filter(
    (d) => d >= plan.startDate && d <= plan.raceDate,
  );
  // Runs, rides and swims done outside the plan, on their day (grey; only under "All").
  const extras = filter === 'all' ? days.flatMap(view.extrasOn) : [];
  const movable = workouts.some((w) => w.type !== 'race' && w.slot !== 'pm' && w.date >= today);
  const prevMonday = addDays(week.startDate, -7);
  const lastWeek = (plan.custom ?? []).filter((s) => s.date >= prevMonday && s.date < week.startDate);
  const pickedWorkout = workouts.find((w) => w.id === picked);
  const warnings = editing ? weekWarnings(plan, week.week) : [];
  const hasMoves = workouts.some((w) => plan.moves[w.id]);
  // A week is done once its last day is behind us; done weeks start folded.
  const done = addDays(week.startDate, 6) < today;
  const [open, setOpen] = useState(!done);
  const doneCount = workouts.filter((w) => view.statusOf(w) === 'completed').length;
  // km for running plans, hours for Ironman plans
  const tri = isTriPlan(plan);
  const plannedKm = workouts.reduce((sum, w) => sum + amountOf(plan, w), 0);
  const doneKm = workouts.reduce((sum, w) => sum + doneOf(view, w), 0);
  const started = doneCount > 0 || week.startDate <= today;
  const toggle = () => {
    if (editing) return;
    tick();
    setOpen(!open);
  };

  const moveTo = (w: PlannedWorkout, date: ISODate) => {
    if (!canMoveTo(plan, w, date, today)) return;
    tick();
    // Own programs move the session itself; generated plans keep a move that survives rebuilds.
    if (own) moveSession(w.id, date);
    else setMoves(moveWorkout(plan, w.id, date));
    setPicked(undefined);
    if (connected) syncWatch().catch(() => undefined);
  };
  const drop = (date: ISODate) => {
    if (pickedWorkout) moveTo(pickedWorkout, date);
  };

  // Drag and drop: where each day's row sits in the list and the day under the dragged row.
  const dayLayout = useRef<Record<ISODate, { y: number; h: number }>>({});
  const [dragId, setDragId] = useState<string>();
  const [hover, setHover] = useState<ISODate>();
  const hoverRef = useRef<ISODate>(undefined);
  // Set for a moment after a drag ends: the tap that ends a drag must not also pick the row.
  const [justDragged, setJustDragged] = useState(false);
  const dayUnder = (w: PlannedWorkout, dy: number): ISODate | undefined => {
    const from = dayLayout.current[w.date];
    if (!from) return undefined;
    const centre = from.y + from.h / 2 + dy;
    const d = days.find((x) => {
      const l = dayLayout.current[x];
      return l && centre >= l.y && centre < l.y + l.h;
    });
    return d && d !== w.date && canMoveTo(plan, w, d, today) ? d : undefined;
  };
  const handlersFor = (w: PlannedWorkout): DragHandlers => ({
    onStart() {
      tick();
      setDragId(w.id);
      setPicked(w.id);
    },
    onMove(dy) {
      const d = dayUnder(w, dy);
      if (d !== hoverRef.current) {
        hoverRef.current = d;
        setHover(d);
        if (d) tick();
      }
    },
    onEnd(_dy, cancelled) {
      const target = hoverRef.current;
      hoverRef.current = undefined;
      setJustDragged(true);
      setTimeout(() => setJustDragged(false), 400);
      setHover(undefined);
      setDragId(undefined);
      if (!cancelled && target) moveTo(w, target);
      else setPicked(undefined);
    },
  });
  const onRow = (w: PlannedWorkout) => {
    if (!editing) return router.push(`/workout/${w.id}`);
    if (justDragged) return;
    if (pickedWorkout && pickedWorkout.id !== w.id) return drop(w.date);
    if (w.type === 'race' || w.date < today || w.slot === 'pm') return;
    tick();
    setPicked(picked === w.id ? undefined : w.id);
  };

  return (
    <Card pad={false} style={[styles.weekCard, current && !editing && styles.weekCurrent, editing && styles.weekEditing]}>
      {/* Header: tapping the dates, title or progress folds the week. The Rearrange button sits beside
          these tap areas, never inside one (a button inside a button is invalid on web). */}
      <View style={styles.weekHead}>
        <View style={styles.weekTop}>
          <Pressable
            onPress={toggle}
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            accessibilityLabel={`Week ${week.week}, ${open ? 'hide' : 'show'} sessions`}
            style={{ flex: 1 }}
          >
            <Txt v="small">
              {formatDayMonth(week.startDate)} – {formatDayMonth(addDays(week.startDate, 6))}
              {own ? '' : ` · ${PHASE_LABEL[week.phase]}${week.cutback ? ', lighter week' : ' week'}`}
            </Txt>
            <Txt v="h1" style={{ fontSize: 34, lineHeight: 38, marginTop: 2 }}>
              Week {week.week}
            </Txt>
          </Pressable>
          <View style={styles.weekSide}>
            {editing ? null : (
              <Pressable onPress={toggle} hitSlop={10} accessible={false}>
                <Icon name={open ? 'chevron-up' : 'chevron-down'} size={24} color={C.ink2} />
              </Pressable>
            )}
            {movable && open ? (
              <Button
                small
                variant={editing ? 'primary' : 'secondary'}
                title={editing ? 'Done' : 'Rearrange'}
                icon={editing ? undefined : 'swap-vertical'}
                onPress={() => {
                  tick();
                  setEditing(!editing);
                  setPicked(undefined);
                }}
              />
            ) : null}
          </View>
        </View>

        <Pressable onPress={toggle} accessible={false}>
        <View style={styles.progress} accessibilityLabel={`${doneCount} of ${workouts.length} sessions done`}>
          {workouts.map((w) => {
            const st = view.statusOf(w);
            return (
              <View
                key={w.id}
                style={[
                  styles.progressSeg,
                  st === 'completed' ? styles.segDone : st === 'missed' || st === 'skipped' ? styles.segMissed : styles.segTodo,
                ]}
              />
            );
          })}
        </View>
        <View style={styles.progressText}>
          <Text style={styles.progressLabel}>
            {started ? 'Workouts ' : 'Total workouts '}
            <Text style={styles.progressValue}>{started ? `${doneCount}/${workouts.length}` : workouts.length}</Text>
          </Text>
          <Text style={styles.progressLabel}>
            {tri ? 'Time ' : 'Distance '}
            <Text style={styles.progressValue}>
              {started ? `${doneKm.toFixed(1)}/${plannedKm.toFixed(1)} ${tri ? 'h' : 'km'}` : `${plannedKm.toFixed(1)} ${tri ? 'h' : 'km'}`}
            </Text>
          </Text>
        </View>
        </Pressable>
      </View>

      {open || editing ? (
        <>
      {editing ? (
        <View style={styles.hint}>
          <Icon name="gesture-tap" size={18} color={C.ink2} />
          <Txt v="small" style={{ flex: 1, minHeight: 40 }}>
            {dragId
              ? 'Drop it on the day you want it on.'
              : pickedWorkout
                ? `Now tap the day to move ${pickedWorkout.title.toLowerCase()} to.`
                : 'Hold a session and drag it to another day, or tap it and then tap the day.'}
          </Txt>
        </View>
      ) : null}

      <View style={styles.divider} />
      {editing
        ? days.map((d, i) => {
            const w = workouts.find((x) => x.date === d && x.slot !== 'pm');
            const pm = workouts.find((x) => x.date === d && x.slot === 'pm');
            const isTarget = !!pickedWorkout && canMoveTo(plan, pickedWorkout, d, today);
            const canDrag = !!w && w.date >= today && w.type !== 'race';
            return (
              <View
                key={d}
                style={[i > 0 && styles.rowDivider, hover === d && styles.dropTarget, w && w.id === dragId && { zIndex: 10 }]}
                onLayout={(e) => {
                  dayLayout.current[d] = { y: e.nativeEvent.layout.y, h: e.nativeEvent.layout.height };
                }}
              >
                {w ? (
                  <DragRow enabled={canDrag} lifted={w.id === dragId} handlers={handlersFor(w)}>
                    <WorkoutRow
                      workout={w}
                      status={view.statusOf(w)}
                      day
                      linked={!!pm}
                      onPress={() => onRow(w)}
                      selected={w.id === picked && w.id !== dragId}
                      lifted={w.id === dragId}
                      dim={(!!pickedWorkout && w.id !== picked && !isTarget) || (!pickedWorkout && (w.date < today || w.type === 'race'))}
                      accessory={w.id === picked ? 'moving' : isTarget ? 'swap' : canDrag ? 'move' : 'none'}
                    />
                  </DragRow>
                ) : (
                  <RestRow date={d} day onPress={isTarget ? () => drop(d) : undefined} target={isTarget} />
                )}
                {pm ? (
                  <>
                    <View style={styles.sameDayDivider} />
                    <WorkoutRow workout={pm} status={view.statusOf(pm)} day linked={!!w} dim accessory="none" />
                  </>
                ) : null}
              </View>
            );
          })
        : own
          ? days.map((d, i) => {
              const ws = shown.filter((w) => w.date === d);
              const canAdd = workouts.filter((w) => w.date === d).length < 2 && d >= today;
              return (
                <View key={d} style={i > 0 && styles.rowDivider}>
                  {ws.map((w, k) => (
                    <View key={w.id}>
                      {k > 0 ? <View style={styles.sameDayDivider} /> : null}
                      <WorkoutRow workout={w} status={view.statusOf(w)} day linked={ws.length > 1} onPress={() => onRow(w)} />
                    </View>
                  ))}
                  {view.extrasOn(d).map((a, k) => (
                    <View key={a.id}>
                      {ws.length || k > 0 ? <View style={styles.sameDayDivider} /> : null}
                      <ActivityRow activity={a} day={!ws.length && k === 0} onPress={() => router.push(`/run/${a.id}`)} />
                    </View>
                  ))}
                  {canAdd || !(ws.length + view.extrasOn(d).length) ? (
                    <AddRow date={d} showDay={!(ws.length + view.extrasOn(d).length)} disabled={!canAdd} onPress={() => router.push(`/build?date=${d}`)} />
                  ) : null}
                </View>
              );
            })
          : listRows(shown, extras).map((r, i, rows) => {
              const prev = rows[i - 1];
              const sameDay = !!prev && prev.date === r.date;
              if (r.a) {
                return (
                  <View key={r.a.id} style={i > 0 && !sameDay && styles.rowDivider}>
                    {sameDay ? <View style={styles.sameDayDivider} /> : null}
                    <ActivityRow activity={r.a} day={!sameDay} onPress={() => router.push(`/run/${r.a!.id}`)} />
                  </View>
                );
              }
              const w = r.w!;
              const pmAfterAm = w.slot === 'pm' && prev?.w?.date === w.date;
              return (
                <View key={w.id} style={i > 0 && !pmAfterAm && styles.rowDivider}>
                  {pmAfterAm ? <View style={styles.sameDayDivider} /> : null}
                  <WorkoutRow
                    workout={w}
                    status={view.statusOf(w)}
                    day
                    linked={w.slot === 'am' ? rows[i + 1]?.w?.date === w.date : pmAfterAm}
                    onPress={() => onRow(w)}
                  />
                </View>
              );
            })}
      {!own && !editing && addDays(week.startDate, 6) >= today && week.startDate < plan.raceDate ? (
        <View style={styles.editFoot}>
          <Button
            small
            variant="ghost"
            icon="plus"
            title="Add session"
            onPress={() => {
              tick();
              router.push(`/build?date=${week.startDate > today ? week.startDate : today}`);
            }}
            style={{ alignSelf: 'flex-start', marginTop: S.sm }}
          />
        </View>
      ) : null}
      {own && !editing && lastWeek.length && !workouts.length && addDays(week.startDate, 6) >= today ? (
        <View style={styles.editFoot}>
          <Button
            small
            variant="secondary"
            icon="content-copy"
            title={`Copy last week (${lastWeek.length} ${lastWeek.length === 1 ? 'session' : 'sessions'})`}
            onPress={() => {
              tick();
              copyWeek(prevMonday, week.startDate);
              if (connected) syncWatch().catch(() => undefined);
            }}
            style={{ alignSelf: 'flex-start', marginTop: S.md }}
          />
        </View>
      ) : null}
      {!own && !editing && !shown.length && !extras.length ? (
        <Txt v="small" style={{ padding: S.xl }}>
          No {filter !== 'all' ? `${TYPE_LABEL[filter as WorkoutType].toLowerCase()} sessions` : workouts.every(isRunSession) ? 'runs' : 'sessions'} this week.
        </Txt>
      ) : null}

      {editing ? (
        <View style={styles.editFoot}>
          {warnings.map((w) => (
            <View key={w} style={styles.warning}>
              <Icon name="alert-circle-outline" size={18} color={C.warn} />
              <Txt v="small" color={C.ink} style={{ flex: 1 }}>
                {w}
              </Txt>
            </View>
          ))}
          {hasMoves ? (
            <Button
              small
              variant="ghost"
              icon="undo-variant"
              title="Reset this week"
              onPress={() => {
                tick();
                setMoves(resetWeekMoves(plan, week.week));
                setPicked(undefined);
              }}
              style={{ alignSelf: 'flex-start' }}
            />
          ) : null}
        </View>
      ) : null}
        </>
      ) : null}
    </Card>
  );
}

// ---------------------------------------------------------------------------


/** The week's sessions and the activities done outside the plan, by date; on a day, the plan's sessions (AM, PM) first. */
function listRows(shown: PlannedWorkout[], extras: CompletedActivity[]): { date: ISODate; w?: PlannedWorkout; a?: CompletedActivity }[] {
  const rows = [...shown.map((w, k) => ({ date: w.date, k, w })), ...extras.map((a, k) => ({ date: a.date, k: shown.length + k, a }))];
  return rows.sort((x, y) => x.date.localeCompare(y.date) || x.k - y.k);
}

/** Own programs: an empty slot on a day, tap to build a session there. */
function AddRow({ date, showDay, disabled, onPress }: { date: ISODate; showDay: boolean; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={() => {
        tick();
        onPress();
      }}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`Add a session on ${formatDayMonth(date)}`}
      style={({ pressed }) => [styles.addRow, pressed && { opacity: 0.6 }]}
    >
      <Text style={styles.addDay}>{showDay ? WEEKDAY_SHORT[weekdayOf(date)] : ''}</Text>
      {disabled ? (
        <Txt v="small" color={C.ink3}>
          Rest day
        </Txt>
      ) : (
        <>
          <Icon name="plus" size={20} color={C.ink2} />
          <Txt v="label" color={C.ink2} style={{ marginLeft: 6 }}>
            Add
          </Txt>
        </>
      )}
    </Pressable>
  );
}

/** Ironman: estimated finish on race day and today, with the three legs. */
/** Done amount of a session (km, or hours for Ironman plans). Ticked off by hand counts as planned. */
function doneOf(view: PlanView, w: PlannedWorkout): number {
  if (view.doneByHand(w)) return amountOf(view.plan, w);
  return doneAmountOf(view.plan, view.matches.get(w.id));
}

/** Done km per sport: a brick's synced legs each to their sport; one ticked off by hand (or a brick with one leg synced) counts as planned. */
function doneSportOf(view: PlanView, w: PlannedWorkout): Record<Sport, number> {
  const none = { swim: 0, bike: 0, run: 0, gym: 0 };
  if (view.doneByHand(w)) return sportKm(w);
  const act = view.matches.get(w.id);
  if (!act) return none;
  if (act.legs) return { ...none, ...activitySportKm(act) };
  const planned = sportKm(w);
  const sports = (Object.keys(planned) as Sport[]).filter((k) => planned[k] > 0);
  if (sports.length > 1) return planned;
  return { ...none, [act.sport ?? sports[0] ?? 'run']: act.distanceM / 1000 };
}

const styles = themed(() => StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.page },
  content: { padding: S.lg, paddingTop: S.xs, paddingBottom: 56 },
  filters: { marginHorizontal: -S.lg, marginBottom: S.lg, flexGrow: 0 },
  weekNav: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: S.lg },
  weekNavBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center' },
  weekCard: { marginTop: S.md, overflow: 'hidden', borderWidth: 1.5, borderColor: 'transparent' },
  weekCurrent: { borderColor: C.ink },
  weekEditing: { borderColor: C.ink, borderStyle: 'dashed' },
  weekHead: { padding: S.xl, paddingBottom: S.lg },
  weekTop: { flexDirection: 'row', gap: S.md },
  weekSide: { alignItems: 'flex-end', justifyContent: 'space-between', gap: S.sm },
  weekTitleRow: { flexDirection: 'row', alignItems: 'center', gap: S.md, marginTop: 2 },
  // Progress: one segment per session in the week.
  progress: { flexDirection: 'row', gap: 6, marginTop: S.lg },
  progressSeg: { flex: 1, height: 8, borderRadius: 4 },
  segDone: { backgroundColor: C.segDone },
  segTodo: { backgroundColor: C.segTodo },
  segMissed: { backgroundColor: C.segMissed },
  progressText: { flexDirection: 'row', justifyContent: 'space-between', marginTop: S.sm },
  progressLabel: { fontFamily: F.medium, fontSize: 14, color: C.ink2 },
  progressValue: { fontFamily: F.bold, color: C.ink },
  hint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.sm,
    marginHorizontal: S.xl,
    marginBottom: S.md,
    padding: S.md,
    borderRadius: R.tile,
    backgroundColor: C.fill,
  },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginHorizontal: S.xl },
  // Divider between the AM and PM sessions of one day starts after the day column, so the grey day line stays unbroken.
  sameDayDivider: { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginLeft: S.xl + 46 },
  rowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, marginHorizontal: 0 },
  editFoot: { paddingHorizontal: S.xl, paddingBottom: S.lg, gap: S.sm },
  dropTarget: { backgroundColor: C.successSoft },
  addRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: S.xl, paddingVertical: S.md, minHeight: 52 },
  addDay: { width: 46, fontFamily: F.medium, fontSize: 16, color: C.ink2 },
  warning: { flexDirection: 'row', alignItems: 'center', gap: S.sm, backgroundColor: C.warnSoft, borderRadius: R.tile, padding: S.md },
}));
