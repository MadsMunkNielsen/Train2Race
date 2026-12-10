import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ProgressSection } from '@/components/Progress';
import { SuggestionCard } from '@/components/SuggestionCard';
import { TabHeader } from '@/components/TabHeader';
import { GUIDE_ORDER, TRI_GUIDE_ORDER } from '@/content/guides';
import { ActivityBadge, Button, Card, Divider, Grad, Icon, Metric, Section, TypeBadge, Txt, tick } from '@/components/ui';
import { ActivityRow, WatchBadge, WeekStrip, WorkoutRow, headline } from '@/components/workout';
import { amountOf, amountText, doneAmountOf, isTriPlan, sizeMetric, sizeText } from '@/components/measure';
import {
  RACE_LABEL,
  addDays,
  diffDays,
  formatClock,
  formatKm,
  formatLongDate,
  formatPace,
  formatShortDate,
  racePredictions,
  triLabel,
  triPredictions,
  vdotOnDate,
  startOfWeek,
} from '@/engine';
import type { PlannedWorkout, WorkoutType } from '@/engine';
import { syncWatch, useWatchSyncState, useSyncStore } from '@/services/sync';
import { useAppStore, usePlanView } from '@/store/appStore';
import type { PlanView } from '@/store/appStore';
import { C, F, HERO_GRAD, PHASE_LABEL, R, S, SPORT_NAME, TYPE_ICON, TYPE_LABEL, themed } from '@/theme';
import { useScheme } from '@/theme/scheme';

export default function TodayScreen() {
  // Redraw with the new colours when the scheme changes.
  useScheme();
  const view = usePlanView();
  const router = useRouter();
  const allSuggestions = useAppStore((s) => s.suggestions);
  const accept = useAppStore((s) => s.acceptSuggestion);
  const dismiss = useAppStore((s) => s.dismissSuggestion);
  const connected = useAppStore((s) => s.watch.connected);
  const syncing = useSyncStore((s) => s.syncing);
  // Fine-tuning suggestions are the athlete's to take: a coach's phone doesn't show them.
  const coach = useAppStore((s) => !!s.account?.username);
  const pending = useMemo(() => (coach ? [] : allSuggestions.filter((s) => s.status === 'pending')), [allSuggestions, coach]);

  if (!view) return null;
  const { plan, today } = view;
  const todaySessions = view.workoutsOn(today);
  const todayWorkout = todaySessions.find((w) => view.statusOf(w) !== 'completed') ?? todaySessions[0];
  const otherToday = todaySessions.filter((w) => w !== todayWorkout);
  const week = plan.weeks.find((w) => today >= w.startDate && today < addDays(w.startDate, 7));
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(today), i));
  const weekKm = weekDays.reduce((s, d) => s + view.workoutsOn(d).reduce((a, w) => a + amountOf(plan, w), 0), 0);
  const upcoming = plan.workouts.filter((w) => w.date > today).slice(0, 3);
  const open = (w: PlannedWorkout) => router.push(`/workout/${w.id}`);

  return (
    <SafeAreaView edges={['top']} style={styles.screen}>
      <TabHeader title="Today" subtitle={formatLongDate(today)} />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          connected ? (
            <RefreshControl
              refreshing={syncing}
              onRefresh={() => {
                syncWatch().catch(() => undefined);
              }}
            />
          ) : undefined
        }
      >
        {plan.profile.own ? null : <RaceCard view={view} weekNo={week?.week} />}

        {pending.map((s) => (
          <SuggestionCard
            key={s.id}
            suggestion={s}
            onAccept={() => {
              tick();
              accept(s.id);
              if (connected) syncWatch().catch(() => undefined);
            }}
            onDismiss={() => dismiss(s.id)}
          />
        ))}

        <View style={{ marginTop: S.lg }}>
          <TodayHero view={view} workout={todayWorkout} onOpen={open} />
        </View>
        {otherToday.length ? (
          <Card pad={false} style={{ marginTop: S.md, paddingVertical: 4 }}>
            {otherToday.map((w) => (
              <WorkoutRow key={w.id} workout={w} status={view.statusOf(w)} onPress={() => open(w)} date />
            ))}
          </Card>
        ) : null}
        {/* Synced today but not connected to a session (the rest-day card lists them itself). */}
        {todayWorkout && view.extrasOn(today).length ? (
          <Card pad={false} style={{ marginTop: S.md, paddingVertical: 4 }}>
            {view.extrasOn(today).map((a) => (
              <ActivityRow key={a.id} activity={a} onPress={() => router.push(`/run/${a.id}`)} />
            ))}
          </Card>
        ) : null}

        <Section
          title="This week"
          right={
            week ? (
              <Txt v="small">
                Week {week.week}
                {plan.profile.own ? '' : ` · ${PHASE_LABEL[week.phase]}`} · {amountText(plan, weekKm)}
              </Txt>
            ) : undefined
          }
        >
          <Card>
            <WeekStrip
              amount={(w) => amountOf(plan, w)}
              days={weekDays}
              today={today}
              workoutsOn={view.workoutsOn}
              statusOf={view.statusOf}
              extrasOn={view.extrasOn}
              extraAmount={(a) => doneAmountOf(plan, a)}
              onPressDay={(d) => {
                const ws = view.workoutsOn(d);
                const w = ws.find((x) => view.statusOf(x) !== 'completed') ?? ws[0];
                const extra = view.extrasOn(d)[0];
                if (w) open(w);
                else if (extra) router.push(`/run/${extra.id}`);
              }}
              onPressWorkout={open}
              onPressActivity={(a) => router.push(`/run/${a.id}`)}
            />
          </Card>
        </Section>

        {upcoming.length ? (
          <Section title="Coming up">
            <Card pad={false} style={{ paddingVertical: 4 }}>
              {upcoming.map((w, i) => (
                <View key={w.id}>
                  {i > 0 ? <Divider inset={S.xl + 26 + S.md} /> : null}
                  <WorkoutRow workout={w} status={view.statusOf(w)} onPress={() => open(w)} date />
                </View>
              ))}
            </Card>
          </Section>
        ) : null}

        <ProgressSection view={view} />

        {plan.profile.own ? null : (
        <Section title="Workout guides">
          <Txt v="small" style={{ marginTop: -S.sm, marginBottom: S.md }}>
            What each session is and how to run it, with a walkthrough.
          </Txt>
          <GuideGrid order={isTriPlan(plan) ? TRI_GUIDE_ORDER : GUIDE_ORDER} onOpen={(t) => router.push(`/guide/${t}`)} />
        </Section>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

/** Tiles that open the guide for each kind of session. */
function GuideGrid({ order, onOpen }: { order: WorkoutType[]; onOpen: (t: WorkoutType) => void }) {
  return (
    <View style={styles.guides}>
      {order.map((t) => (
        <Pressable
          key={t}
          onPress={() => onOpen(t)}
          accessibilityRole="button"
          accessibilityLabel={`${TYPE_LABEL[t]} guide`}
          style={({ pressed }) => [styles.guideTile, pressed && { opacity: 0.85, transform: [{ scale: 0.98 }] }]}
        >
          <Grad colors={HERO_GRAD[t]} style={styles.guideFill}>
            <Icon name={TYPE_ICON[t]} size={76} color="rgba(255,255,255,0.18)" style={styles.guideMark} />
            <Icon name={TYPE_ICON[t]} size={20} color="#fff" />
            <Text style={styles.guideLabel} numberOfLines={1}>
              {TYPE_LABEL[t]}
            </Text>
          </Grad>
        </Pressable>
      ))}
    </View>
  );
}

/** Countdown to race day with the estimated finish time. */
function RaceCard({ view, weekNo }: { view: PlanView; weekNo?: number }) {
  const { plan, today } = view;
  const days = diffDays(today, plan.raceDate);
  if (days < 0) return null;
  const goal = plan.profile.goal;
  const tri = isTriPlan(plan);
  const est = tri
    ? { raceDay: triPredictions(plan, today, vdotOnDate).raceDay.total }
    : racePredictions(plan, today).find((p) => p.distance === goal)!;
  const progress = weekNo ? weekNo / plan.weeks.length : 0;
  return (
    <View style={styles.race}>
      <Text style={styles.raceName} numberOfLines={2}>
        {plan.profile.eventName || (tri ? triLabel(plan) : RACE_LABEL[goal])}
      </Text>
      <View style={styles.raceRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.raceDays}>{days === 0 ? 'Today' : days === 1 ? '1 day' : `${days} days`}</Text>
          <Text style={styles.raceMeta}>{days <= 1 ? formatShortDate(plan.raceDate) : `to go, ${formatShortDate(plan.raceDate)}`}</Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={styles.raceTime}>{formatClock(Math.round(est.raceDay))}</Text>
          <Text style={styles.raceMeta}>estimated finish</Text>
        </View>
      </View>
      <View style={styles.raceTrack}>
        <View style={[styles.raceFill, { width: `${Math.max(4, progress * 100)}%` }]} />
      </View>
    </View>
  );
}

function TodayHero({
  view,
  workout,
  onOpen,
}: {
  view: PlanView;
  workout?: PlannedWorkout;
  onOpen: (w: PlannedWorkout) => void;
}) {
  const watchState = useWatchSyncState(workout);
  const router = useRouter();
  const { plan, today } = view;

  if (today < plan.startDate) {
    return (
      <Card>
        <Txt v="h2">Training starts {formatShortDate(plan.startDate)}</Txt>
        <Txt v="bodyReg" style={{ marginTop: 4 }}>
          {plan.weeks.length} weeks to {plan.profile.eventName || (isTriPlan(plan) ? triLabel(plan) : RACE_LABEL[plan.profile.goal])}
        </Txt>
      </Card>
    );
  }
  if (today > plan.raceDate) {
    return (
      <Card>
        <Txt v="h2">Plan complete</Txt>
        <Txt v="bodyReg" style={{ marginTop: 4 }}>
          Create a new plan in Settings.
        </Txt>
      </Card>
    );
  }

  if (!workout) {
    const next = plan.workouts.find((w) => w.date > today);
    return (
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
          <View style={styles.restIcon}>
            <Icon name="sofa-outline" size={26} color={C.ink2} />
          </View>
          <View>
            <Txt v="h1" style={{ fontSize: 34, lineHeight: 36 }}>
              Rest day
            </Txt>
            <Txt v="small">{plan.profile.own ? 'Nothing planned today' : 'No run planned today'}</Txt>
          </View>
        </View>
        {today < plan.raceDate || plan.profile.own ? (
          <Button title="Add a session" icon="plus" variant="secondary" onPress={() => router.push(`/build?date=${today}`)} style={{ marginTop: S.lg }} />
        ) : null}
        {/* Trained anyway: the activity shows here, and ticks off nothing else in the plan. */}
        {view.extrasOn(today).map((a) => (
          <Pressable key={a.id} onPress={() => router.push(`/run/${a.id}`)} style={styles.next} accessibilityRole="button">
            <ActivityBadge sport={a.sport} size={40} />
            <View style={{ flex: 1, marginLeft: S.md }}>
              <Txt v="caption">Done today · not in your plan</Txt>
              <Txt v="title">{a.name || SPORT_NAME[a.sport ?? 'run']}</Txt>
            </View>
            <Text style={styles.nextKm}>{formatKm(a.distanceM / 1000)}</Text>
            <Icon name="chevron-right" size={22} color={C.ink3} />
          </Pressable>
        ))}
        {next ? (
          <Pressable onPress={() => onOpen(next)} style={styles.next}>
            <TypeBadge type={next.type} size={40} />
            <View style={{ flex: 1, marginLeft: S.md }}>
              <Txt v="caption">Next · {formatShortDate(next.date)}</Txt>
              <Txt v="title">{next.title}</Txt>
            </View>
            <Text style={styles.nextKm}>{sizeText(next)}</Text>
            <Icon name="chevron-right" size={22} color={C.ink3} />
          </Pressable>
        ) : null}
      </Card>
    );
  }

  const status = view.statusOf(workout);
  const act = view.matches.get(workout.id);
  const head = headline(workout);
  return (
    <Pressable onPress={() => onOpen(workout)} accessibilityRole="button" style={({ pressed }) => pressed && { opacity: 0.92 }}>
      <Grad colors={HERO_GRAD[workout.type]} style={styles.hero}>
        <Icon name={TYPE_ICON[workout.type]} size={190} color="rgba(255,255,255,0.13)" style={styles.heroWatermark} />
        <View style={styles.heroTop}>
          <View style={styles.heroType}>
            <Icon name={TYPE_ICON[workout.type]} size={16} color="#fff" />
            <Text style={styles.heroTypeText}>
              {TYPE_LABEL[workout.type]}
              {workout.slot ? (workout.slot === 'am' ? ' · Morning' : ' · Evening') : ''}
            </Text>
          </View>
          {status === 'completed' || status === 'skipped' ? (
            <View style={styles.done}>
              <Icon name={status === 'completed' ? 'check-bold' : 'debug-step-over'} size={14} color="#000" />
              <Text style={styles.doneText}>{status === 'completed' ? 'Done' : 'Skipped'}</Text>
            </View>
          ) : workout.eased ? (
            <View style={styles.done}>
              <Icon name="feather" size={14} color="#000" />
              <Text style={styles.doneText}>Easier today</Text>
            </View>
          ) : (
            <WatchBadge state={watchState} light />
          )}
        </View>
        <Text style={styles.heroTitle}>{workout.title}</Text>
        <Text style={styles.heroSub}>{workout.subtitle}</Text>
        <View style={styles.heroBottom}>
          {act ? (
            <>
              <Metric light size="lg" value={(act.distanceM / 1000).toFixed(1)} unit="km" label={act.sport === 'bike' ? 'Ride' : act.sport === 'swim' ? 'Swim' : 'Run'} />
              {act.sport === 'bike' ? (
                <Metric light size="lg" value={(act.distanceM / 1000 / (act.durationS / 3600)).toFixed(1)} unit="km/h" label="Avg speed" />
              ) : (
                <Metric
                  light
                  size="lg"
                  value={formatPace(act.durationS / (act.distanceM / (act.sport === 'swim' ? 100 : 1000)))}
                  unit={act.sport === 'swim' ? '/100 m' : '/km'}
                  label="Avg pace"
                />
              )}
            </>
          ) : (
            <>
              <Metric light size="lg" {...sizeMetric(workout)} />
              <Metric light size="lg" value={head ? head.value : 'Hard'} unit={head?.unit} label={head ? head.label : 'Effort'} />
            </>
          )}
          <View style={styles.heroGo}>
            <Icon name="arrow-right" size={24} color="#000" />
          </View>
        </View>
      </Grad>
    </Pressable>
  );
}

const styles = themed(() => StyleSheet.create({
  guides: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10 },
  guideTile: { width: '31.8%', height: 96, borderRadius: 18, overflow: 'hidden' },
  guideFill: { flex: 1, padding: 12, justifyContent: 'space-between' },
  guideMark: { position: 'absolute', right: -14, bottom: -14 },
  guideLabel: { fontFamily: F.display, fontSize: 19, lineHeight: 22, color: '#fff' },
  screen: { flex: 1, backgroundColor: C.page },
  content: { padding: S.lg, paddingTop: S.xs, paddingBottom: 56 },
  race: { backgroundColor: C.heroCard, borderRadius: R.card, padding: S.xl },
  raceName: { fontFamily: F.bold, fontSize: 18, lineHeight: 22, color: '#fff' },
  raceRow: { flexDirection: 'row', alignItems: 'flex-end', marginTop: S.md },
  raceDays: { fontFamily: F.display, fontSize: 36, lineHeight: 38, color: '#fff' },
  raceMeta: { fontFamily: F.medium, fontSize: 14, color: 'rgba(255,255,255,0.62)', marginTop: 2 },
  raceTime: { fontFamily: F.display, fontSize: 36, lineHeight: 38, color: '#fff' },
  raceTrack: { height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.16)', marginTop: S.lg, overflow: 'hidden' },
  raceFill: { height: 6, borderRadius: 3, backgroundColor: '#fff' },
  hero: { borderRadius: R.hero, padding: S.xl, paddingTop: S.lg, minHeight: 260, overflow: 'hidden' },
  heroWatermark: { position: 'absolute', right: -30, top: 30 },
  heroTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  heroType: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.22)',
    paddingHorizontal: 10,
    height: 28,
    borderRadius: R.pill,
  },
  heroTypeText: { fontFamily: F.semibold, fontSize: 13, color: '#fff' },
  heroTitle: { fontFamily: F.display, fontSize: 52, lineHeight: 54, color: '#fff', marginTop: S.xl },
  heroSub: { fontFamily: F.semibold, fontSize: 18, color: 'rgba(255,255,255,0.92)' },
  heroBottom: { flexDirection: 'row', alignItems: 'flex-end', gap: S.xxl, marginTop: S.xxl },
  heroGo: {
    marginLeft: 'auto',
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  done: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#fff', paddingHorizontal: 10, height: 28, borderRadius: R.pill },
  doneText: { fontFamily: F.bold, fontSize: 13, color: '#000' },
  restIcon: { width: 56, height: 56, borderRadius: 18, backgroundColor: C.fill, alignItems: 'center', justifyContent: 'center' },
  next: { flexDirection: 'row', alignItems: 'center', marginTop: S.xl, paddingTop: S.lg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  nextKm: { fontFamily: F.semibold, fontSize: 17, color: C.ink, marginRight: S.sm },
}));
