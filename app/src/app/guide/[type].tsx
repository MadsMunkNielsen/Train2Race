import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Card, Divider, Grad, Icon, IconButton, Section, Txt } from '@/components/ui';
import { Walkthrough } from '@/components/Walkthrough';
import { WorkoutRow } from '@/components/workout';
import { GUIDES } from '@/content/guides';
import {
  RACE_LABEL,
  ZONE_LABEL,
  doubleRun,
  easyRun,
  fartlekSession,
  formatClock,
  formatLongDate,
  formatPace,
  goalZone,
  intervalSession,
  longRun,
  paceRangeForZone,
  raceDay,
  racePaceSession,
  racePredictions,
  tempoFamilySession,
  timeTrialPace,
  timeTrialSession,
  vdotOnDate,
  brickSession,
  cssFrom,
  intervalRide,
  longRide,
  swimPaceFor,
  swimSession,
  triRunPace,
  wattsFor,
} from '@/engine';
import type { BuildCtx, BuiltSession, PlannedWorkout, TriCtx, WorkoutType, Zone } from '@/engine';
import { usePlanView } from '@/store/appStore';
import type { PlanView } from '@/store/appStore';
import { C, F, HERO_GRAD, R, S, TYPE_ICON, TYPE_LABEL, themed } from '@/theme';
import { useScheme } from '@/theme/scheme';

/** Which paces matter for each kind of session. */
const PACE_ZONES: Partial<Record<WorkoutType, Zone[]>> = {
  easy: ['easy'],
  long: ['easy', 'steady'],
  recovery: ['recovery'],
  tempo: ['threshold'],
  intervals: ['tenK', 'fiveK', 'interval', 'repetition'],
  fartlek: ['tenK'],
};

/** Swim/bike context from the athlete's Ironman setup, or typical values for runners looking at the guides. */
function triCtxFor(view: PlanView): TriCtx {
  const { plan, today } = view;
  const t = plan.profile.tri;
  return {
    vdot: vdotOnDate(plan, today),
    goal: plan.profile.goal,
    distance: t?.distance ?? 'im703',
    level: plan.profile.level,
    phase: 'build',
    cutback: false,
    ftp: t?.ftp ?? 200,
    rideSpeed: t?.rideSpeed ?? 27,
    css: cssFrom(t?.swimPace ?? 125),
    bikeWeekKm: 150,
    swimWeekM: 6000,
    runWeekKm: 30,
    maxRideKm: 120,
    maxSwimM: 3000,
    maxRunKm: 20,
  };
}

/** A typical session of this type, sized for the runner now, when the plan has none coming up. */
function sampleSession(type: WorkoutType, view: PlanView): BuiltSession {
  const { plan, today } = view;
  const week = plan.weeks.find((w) => today >= w.startDate) ?? plan.weeks[0];
  const ctx: BuildCtx = { vdot: vdotOnDate(plan, today), goal: plan.profile.goal, weekKm: week.targetKm, capScale: 1, maxKm: 40 };
  const tctx = triCtxFor(view);
  switch (type) {
    case 'swim':
      return swimSession(tctx, 'css', 2400, 1);
    case 'bike':
      return intervalRide(tctx, 'sweetSpot', 1);
    case 'brick':
      return brickSession(tctx, longRide(tctx, 60, 1), 5);
    case 'long':
      return longRun(ctx, 14, { n: 0, phase: 'build' });
    case 'recovery':
      return doubleRun(ctx, 4);
    case 'tempo':
      return tempoFamilySession(ctx, 0, 1);
    case 'intervals':
      return intervalSession(ctx, 1, 1);
    case 'fartlek':
      return fartlekSession(ctx, 0, 1);
    case 'racePace':
      return racePaceSession(ctx, 1);
    case 'timeTrial':
      return timeTrialSession(ctx, 5000);
    case 'race':
      return raceDay(ctx, plan.profile.eventName);
    default:
      return easyRun(ctx, 6, true);
  }
}

export default function GuideScreen() {
  // Redraw with the new colours when the scheme changes.
  useScheme();
  const { type } = useLocalSearchParams<{ type: string }>();
  const view = usePlanView();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const guide = GUIDES[type as WorkoutType];

  const fromPlan = useMemo(() => {
    if (!view || !guide) return undefined;
    const ofType = view.plan.workouts.filter((w) => w.type === guide.type);
    return ofType.find((w) => w.date >= view.today) ?? ofType[ofType.length - 1];
  }, [view, guide]);
  const example = useMemo(() => (view && guide && !fromPlan ? sampleSession(guide.type, view) : undefined), [view, guide, fromPlan]);

  if (!view || !guide) {
    return (
      <View style={styles.empty}>
        <Txt v="h2">Guide not found</Txt>
      </View>
    );
  }

  const { plan, today } = view;
  const t = guide.type;
  const vdot = vdotOnDate(plan, today);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));
  const open = (w: PlannedWorkout) => router.push(`/workout/${w.id}`);

  const ofType = plan.workouts.filter((w) => w.type === t);
  const done = ofType.filter((w) => view.statusOf(w) === 'completed').length;
  const next = ofType.find((w) => w.date >= today);

  // Paces today
  const paces: { label: string; value: string }[] = (PACE_ZONES[t] ?? []).map((z) => ({
    label: ZONE_LABEL[z],
    value: `${formatPace(paceRangeForZone(z, vdot)!.target)} /km`,
  }));
  if (t === 'racePace' || t === 'race') {
    const z = goalZone(plan.profile.goal);
    paces.push({ label: ZONE_LABEL[z], value: `${formatPace(paceRangeForZone(z, vdot)!.target)} /km` });
  }
  if (t === 'race') {
    const est = racePredictions(plan, today).find((p) => p.distance === plan.profile.goal)!;
    paces.push({ label: 'Estimated finish', value: formatClock(est.raceDay) });
  }
  if (t === 'swim' || t === 'bike' || t === 'brick') {
    const c = triCtxFor(view);
    if (t === 'swim') {
      paces.push({ label: 'CSS pace', value: `${formatPace(c.css)} /100 m` });
      paces.push({ label: 'Steady', value: `${formatPace(swimPaceFor(c, 'sSteady'))} /100 m` });
      paces.push({ label: 'Race pace', value: `${formatPace(swimPaceFor(c, 'sRace'))} /100 m` });
    } else {
      paces.push({ label: 'Endurance', value: `${wattsFor(c, 'pEndurance')} W` });
      paces.push({ label: 'Sweet spot', value: `${wattsFor(c, 'pSweetSpot')} W` });
      paces.push({ label: 'Threshold (FTP)', value: `${wattsFor(c, 'pThreshold')} W` });
      paces.push({ label: 'Race power', value: `${wattsFor(c, 'pRace')} W` });
      if (t === 'brick') paces.push({ label: 'Run off the bike', value: `${formatPace(triRunPace(c.vdot, c.distance))} /km` });
    }
    if (!plan.profile.tri) paces.push({ label: 'Example values', value: 'Set yours in an Ironman plan' });
  }
  if (t === 'timeTrial') {
    for (const m of [3000, 5000, 10000]) paces.push({ label: `${m / 1000} km trial`, value: `${formatPace(timeTrialPace(vdot, m))} /km` });
  }

  const sessionTitle = (fromPlan ?? example)!.title.replace(/ /g, ' ');
  const blocks = (fromPlan ?? example)!.blocks;

  return (
    <ScrollView style={{ backgroundColor: C.page }} contentContainerStyle={{ paddingBottom: 64 }}>
      <Grad colors={HERO_GRAD[t]} style={[styles.header, { paddingTop: insets.top + S.sm }]}>
        <Icon name={TYPE_ICON[t]} size={230} color="rgba(255,255,255,0.12)" style={styles.watermark} />
        <IconButton icon="chevron-left" label="Back" onPress={back} light />
        <View style={styles.chip}>
          <Icon name="book-open-variant" size={15} color="#fff" />
          <Text style={styles.chipText}>Workout guide</Text>
        </View>
        <Text style={styles.title}>{TYPE_LABEL[t]}</Text>
        <Text style={styles.summary}>{guide.summary}</Text>
      </Grad>

      <View style={styles.body}>
        <Card>
          <Walkthrough blocks={blocks} title={sessionTitle} />
          <Text style={styles.source}>
            {fromPlan
              ? `${fromPlan.date >= today ? 'Your next one' : 'Your last one'}: ${formatLongDate(fromPlan.date)}`
              : 'An example session at your current paces'}
          </Text>
        </Card>

        <Section title="What it is">
          <Card>
            <Txt v="bodyReg">{guide.what}</Txt>
            <View style={styles.effort}>
              <Txt v="small">Effort</Txt>
              <Txt v="title">{guide.effort}</Txt>
            </View>
          </Card>
        </Section>

        <Section title="Why it helps">
          <Card>
            {guide.why.map((line, i) => (
              <View key={i} style={[styles.bullet, i > 0 && { marginTop: S.md }]}>
                <Icon name="check-circle" size={20} color={C.success} />
                <Txt v="bodyReg" style={{ flex: 1 }}>
                  {line}
                </Txt>
              </View>
            ))}
          </Card>
        </Section>

        <Section title="How to run it">
          <Card>
            {guide.how.map((line, i) => (
              <View key={i} style={[styles.bullet, i > 0 && { marginTop: S.md }]}>
                <View style={styles.dot} />
                <Txt v="bodyReg" style={{ flex: 1 }}>
                  {line}
                </Txt>
              </View>
            ))}
          </Card>
        </Section>

        {guide.formats ? (
          <Section title="Formats in your plan">
            <Card pad={false}>
              {guide.formats.map((f, i) => (
                <View key={f.name}>
                  {i > 0 ? <Divider inset={S.xl} /> : null}
                  <View style={styles.format}>
                    <Txt v="title">{f.name}</Txt>
                    <Txt v="small">{f.text}</Txt>
                  </View>
                </View>
              ))}
            </Card>
          </Section>
        ) : null}

        {paces.length ? (
          <Section title="Your paces today">
            <Card pad={false}>
              {paces.map((p, i) => (
                <View key={p.label}>
                  {i > 0 ? <Divider inset={S.xl} /> : null}
                  <View style={styles.paceRow}>
                    <Txt v="bodyReg" style={{ flex: 1 }}>
                      {p.label}
                    </Txt>
                    <Text style={styles.paceValue}>{p.value}</Text>
                  </View>
                </View>
              ))}
            </Card>
          </Section>
        ) : null}

        <Section title="In your plan">
          <Card pad={false} style={{ paddingVertical: 4 }}>
            <View style={styles.planCount}>
              <Txt v="bodyReg">
                {ofType.length
                  ? `${ofType.length} ${ofType.length === 1 ? 'session' : 'sessions'} before ${plan.profile.eventName || RACE_LABEL[plan.profile.goal]}, ${done} done`
                  : `None in your plan. This plan doesn’t use ${TYPE_LABEL[t].toLowerCase()} sessions.`}
              </Txt>
            </View>
            {next ? (
              <>
                <Divider inset={S.xl} />
                <WorkoutRow workout={next} status={view.statusOf(next)} onPress={() => open(next)} date />
              </>
            ) : null}
          </Card>
        </Section>
      </View>
    </ScrollView>
  );
}

const styles = themed(() => StyleSheet.create({
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.page, padding: S.xl },
  header: { paddingHorizontal: S.xl, paddingBottom: 64, overflow: 'hidden' },
  watermark: { position: 'absolute', right: -40, bottom: -10 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.22)',
    paddingHorizontal: 10,
    height: 28,
    borderRadius: R.pill,
    marginTop: S.xl,
  },
  chipText: { fontFamily: F.semibold, fontSize: 13, color: '#fff' },
  title: { fontFamily: F.display, fontSize: 56, lineHeight: 58, color: '#fff', marginTop: S.md },
  summary: { fontFamily: F.semibold, fontSize: 19, lineHeight: 25, color: 'rgba(255,255,255,0.94)', maxWidth: 320 },
  body: { paddingHorizontal: S.lg, marginTop: -44 },
  source: { fontFamily: F.medium, fontSize: 12, color: C.ink3, marginTop: S.md },
  effort: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: S.lg, paddingTop: S.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  bullet: { flexDirection: 'row', gap: S.md, alignItems: 'flex-start' },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: C.ink, marginTop: 8, marginHorizontal: 6 },
  format: { paddingHorizontal: S.xl, paddingVertical: 14, gap: 2 },
  paceRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: S.xl, paddingVertical: 14 },
  paceValue: { fontFamily: F.display, fontSize: 20, color: C.ink },
  planCount: { paddingHorizontal: S.xl, paddingVertical: 14 },
}));
