import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';
import {
  RACE_LABEL,
  RACE_METERS,
  addDays,
  diffDays,
  formatClock,
  formatGain,
  formatShortDate,
  liftProgress,
  ownSports,
  predictRaceSeconds,
  racePredictions,
  triLabel,
  triPredictions,
  vdotOnDate,
} from '@/engine';
import type { GoalDistance, ISODate, TrainingPlan } from '@/engine';
import type { PlanView } from '@/store/appStore';
import { C, F, R, S, themed } from '@/theme';
import { isTriPlan } from './measure';
import { Card, Icon, Pill, Section, Segmented, Txt } from './ui';

// Today tab: how far the athlete has come. Running (or Ironman) plans: the estimated race time
// when the plan started, now, and on race day if they keep to it. Gym work: each lift's estimated
// one-rep max, from the first session with it to the latest.

type Point = { x: number; y: number };
const SHORT: Record<GoalDistance, string> = { '5k': '5K', '10k': '10K', half: 'Half', marathon: 'Marathon' };
type Row = { key: string; label: string; start: number; now: number };

interface RaceProgress {
  title: string;
  start: number;
  now: number;
  raceDay: number;
  past: Point[];
  future: Point[];
  /** Where "now" sits on the chart, 0..1. */
  at: number;
  rows: Row[];
}

function raceProgress(plan: TrainingPlan, today: ISODate): RaceProgress {
  const tri = isTriPlan(plan);
  const first = plan.startDate;
  const span = Math.max(1, diffDays(first, plan.raceDate));
  // "Now" counts fine-tuning accepted today, as the race-time estimates do.
  const tomorrow = addDays(today, 1);
  const now = tomorrow < first ? first : tomorrow > plan.raceDate ? plan.raceDate : tomorrow;
  const legsOn = (d: ISODate) => triPredictions(plan, addDays(d, -1), vdotOnDate).now;
  const timeOn = (d: ISODate) => (tri ? legsOn(d).total : predictRaceSeconds(vdotOnDate(plan, d), RACE_METERS[plan.profile.goal]));
  const point = (d: ISODate): Point => ({ x: diffDays(first, d) / span, y: timeOn(d) });
  const weeks: ISODate[] = [];
  for (let d = first; d < plan.raceDate; d = addDays(d, 7)) weeks.push(d);
  weeks.push(plan.raceDate);

  let rows: Row[];
  if (tri) {
    const [a, b] = [legsOn(first), legsOn(now)];
    rows = (['swim', 'bike', 'run'] as const).map((k) => ({ key: k, label: k === 'swim' ? 'Swim' : k === 'bike' ? 'Bike' : 'Run', start: a[k], now: b[k] }));
  } else {
    const startVdot = vdotOnDate(plan, first);
    rows = racePredictions(plan, today).map((p) => ({ key: p.distance, label: SHORT[p.distance], start: predictRaceSeconds(startVdot, RACE_METERS[p.distance]), now: p.now }));
  }
  return {
    title: tri ? triLabel(plan) : RACE_LABEL[plan.profile.goal],
    start: timeOn(first),
    now: timeOn(now),
    raceDay: timeOn(plan.raceDate),
    past: [...weeks.filter((d) => d < now).map(point), point(now)],
    future: [point(now), ...weeks.filter((d) => d > now).map(point)],
    at: diffDays(first, now) / span,
    rows,
  };
}

export function ProgressSection({ view }: { view: PlanView }) {
  const { plan, today } = view;
  const lifts = liftProgress(view.liftSessions);
  const showRace = !plan.profile.own;
  const showLifts = lifts.length > 0 || ownSports(plan.profile).includes('gym');
  const [tab, setTab] = useState<'race' | 'lifts'>(showRace ? 'race' : 'lifts');
  if (!showRace && !showLifts) return null;
  const current = showRace && (tab === 'race' || !showLifts) ? 'race' : 'lifts';

  return (
    <Section title="Your progress" right={<Txt v="small">Since {formatShortDate(plan.startDate)}</Txt>}>
      <Card>
        {showRace && showLifts ? (
          <View style={{ marginBottom: S.lg }}>
            <Segmented
              value={current}
              onChange={setTab}
              options={[
                { value: 'race', label: isTriPlan(plan) ? 'Race time' : 'Running' },
                { value: 'lifts', label: 'Lifts' },
              ]}
            />
          </View>
        ) : null}
        {current === 'race' ? <RacePanel p={raceProgress(plan, today)} started={today >= plan.startDate} /> : <LiftPanel lifts={lifts} />}
      </Card>
    </Section>
  );
}

/** "−4m 10s" → "4m 10s faster". */
const faster = (sec: number) => `${formatGain(sec).replace('-', '')} faster`;

function RacePanel({ p, started }: { p: RaceProgress; started: boolean }) {
  const gain = p.start - p.now;
  return (
    <View>
      <Txt v="small">{p.title}, estimated now</Txt>
      <View style={styles.top}>
        <Text style={styles.big}>{formatClock(Math.round(p.now))}</Text>
        <Chip text={gain >= 1 ? faster(gain) : started ? 'Just started' : 'Not started'} up={gain >= 1} />
      </View>
      <Txt v="small" style={{ marginTop: S.xs }}>
        {formatClock(Math.round(p.start))} when you started. {formatClock(Math.round(p.raceDay))} on race day if you keep to the plan.
      </Txt>
      <TrendChart past={p.past} future={p.future} lowerIsBetter labels={['Start', 'Race day']} />
      <View style={styles.rows}>
        <View style={styles.row}>
          <Text style={[styles.colLabel, { flex: 1 }]} />
          <Text style={[styles.colLabel, styles.colStart]}>Start</Text>
          <View style={styles.arrowSpace} />
          <Text style={[styles.colLabel, styles.colNow]}>Now</Text>
          <Text style={[styles.colLabel, styles.colGain]} />
        </View>
        {p.rows.map((r) => {
          const g = r.start - r.now;
          return (
            <View
              key={r.key}
              style={[styles.row, styles.rowRule]}
              accessible
              accessibilityLabel={`${r.label}: ${formatClock(Math.round(r.start))} at the start, ${formatClock(Math.round(r.now))} now`}
            >
              <Text style={styles.rowLabel} numberOfLines={1}>
                {r.label}
              </Text>
              <Text style={[styles.rowStart, styles.colStart]}>{formatClock(Math.round(r.start))}</Text>
              <Icon name="arrow-right" size={14} color={C.ink3} style={styles.arrowSpace} />
              <Text style={[styles.rowNow, styles.colNow]}>{formatClock(Math.round(r.now))}</Text>
              <Text style={[styles.rowGain, styles.colGain, g < 1 && { color: C.ink3 }]}>{formatGain(g)}</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const kg = (v: number) => `${Math.round(v)} kg`;
const kgGain = (d: number) => (Math.round(d) === 0 ? 'Same' : `${d > 0 ? '+' : '−'}${Math.abs(Math.round(d))} kg`);

function LiftPanel({ lifts }: { lifts: ReturnType<typeof liftProgress> }) {
  const [name, setName] = useState<string>();
  const lift = lifts.find((l) => l.name === name) ?? lifts[0];
  if (!lift) {
    return (
      <View style={styles.empty}>
        <Icon name="dumbbell" size={26} color={C.ink3} />
        <Txt v="small" style={{ flex: 1 }}>
          Add a weight to the exercises in your gym sessions and mark them as done: each lift’s progress shows up here.
        </Txt>
      </View>
    );
  }
  const gain = lift.latest - lift.first;
  const firstDate = lift.points[0].date;
  const lastDate = lift.points[lift.points.length - 1].date;
  const span = Math.max(1, diffDays(firstDate, lastDate));
  return (
    <View>
      {lifts.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          // Scrolls to the card's edges instead of clipping at its padding.
          contentContainerStyle={{ gap: S.sm, paddingHorizontal: S.xl }}
          style={{ marginBottom: S.lg, marginHorizontal: -S.xl }}
        >
          {lifts.slice(0, 8).map((l) => (
            <Pill key={l.name} label={l.name} selected={l.name === lift.name} onPress={() => setName(l.name)} />
          ))}
        </ScrollView>
      ) : null}
      <Txt v="small">{lift.name}, estimated one-rep max</Txt>
      <View style={styles.top}>
        <Text style={styles.big}>{kg(lift.latest)}</Text>
        <Chip text={Math.round(gain) > 0 ? `${kgGain(gain)} stronger` : lift.sessions > 1 ? 'Holding' : 'First session'} up={Math.round(gain) > 0} />
      </View>
      <Txt v="small" style={{ marginTop: S.xs }}>
        {kg(lift.first)} in your first session with it, {formatShortDate(firstDate)}. {lift.sessions} session{lift.sessions === 1 ? '' : 's'} so far.
      </Txt>
      {lift.points.length > 1 ? (
        <TrendChart
          past={lift.points.map((pt) => ({ x: diffDays(firstDate, pt.date) / span, y: pt.kg }))}
          labels={[formatShortDate(firstDate), formatShortDate(lastDate)]}
        />
      ) : null}
      {lifts.length > 1 ? (
        <View style={styles.rows}>
          <View style={styles.row}>
            <Text style={[styles.colLabel, { flex: 1 }]} />
            <Text style={[styles.colLabel, styles.colStart]}>First</Text>
            <View style={styles.arrowSpace} />
            <Text style={[styles.colLabel, styles.colNow]}>Now</Text>
            <Text style={[styles.colLabel, styles.colGain]} />
          </View>
          {lifts.map((l) => {
            const g = l.latest - l.first;
            return (
              <View key={l.name} style={[styles.row, styles.rowRule]} accessible accessibilityLabel={`${l.name}: ${kg(l.first)} first, ${kg(l.latest)} now`}>
                <Text style={styles.rowLabel} numberOfLines={2}>
                  {l.name}
                </Text>
                <Text style={[styles.rowStart, styles.colStart]}>{kg(l.first)}</Text>
                <Icon name="arrow-right" size={14} color={C.ink3} style={styles.arrowSpace} />
                <Text style={[styles.rowNow, styles.colNow]}>{kg(l.latest)}</Text>
                <Text style={[styles.rowGain, styles.colGain, Math.round(g) <= 0 && { color: C.ink3 }]}>{kgGain(g)}</Text>
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

function Chip({ text, up }: { text: string; up: boolean }) {
  return (
    <View style={[styles.chip, !up && { backgroundColor: C.fill }]}>
      {up ? <Icon name="trending-up" size={16} color={C.success} /> : null}
      <Text style={[styles.chipText, !up && { color: C.ink2 }]}>{text}</Text>
    </View>
  );
}

/**
 * A trend line: solid and filled up to now, then dashed to where the plan expects to be. Times
 * draw with faster higher up, so progress always climbs.
 */
function TrendChart({ past, future = [], lowerIsBetter, labels }: { past: Point[]; future?: Point[]; lowerIsBetter?: boolean; labels: [string, string] }) {
  const [w, setW] = useState(0);
  const h = 128;
  const pad = 9; // room for the dots
  const ys = [...past, ...future].map((p) => p.y);
  const spread = Math.max(...ys) - Math.min(...ys);
  const margin = spread * 0.12 || Math.max(1, Math.abs(ys[0]) * 0.02);
  const [lo, hi] = [Math.min(...ys) - margin, Math.max(...ys) + margin];
  const X = (x: number) => pad + x * (w - 2 * pad);
  const Y = (y: number) => {
    const f = (y - lo) / (hi - lo);
    return pad + (lowerIsBetter ? f : 1 - f) * (h - 2 * pad);
  };
  const line = (pts: Point[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join('');
  const first = past[0];
  const now = past[past.length - 1];
  const end = future[future.length - 1];
  const area = `${line(past)}L${X(now.x).toFixed(1)},${h}L${X(first.x).toFixed(1)},${h}Z`;
  // "Now" sits under its dot, unless the start or end label is already there.
  const nowLabel = end && now.x > 0.16 && now.x < 0.84;
  return (
    <View style={{ marginTop: S.lg }} onLayout={(e) => setW(Math.round(e.nativeEvent.layout.width))}>
      {w ? (
        <Svg width={w} height={h}>
          <Defs>
            <LinearGradient id="progressFill" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={C.success} stopOpacity={0.3} />
              <Stop offset="1" stopColor={C.success} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          {[0.25, 0.5, 0.75].map((f) => (
            <Line key={f} x1={0} x2={w} y1={h * f} y2={h * f} stroke={C.line} strokeWidth={1} />
          ))}
          {past.length > 1 ? <Path d={area} fill="url(#progressFill)" /> : null}
          {future.length > 1 ? <Path d={line(future)} stroke={C.ink3} strokeWidth={2} strokeDasharray="3 6" strokeLinecap="round" fill="none" /> : null}
          {past.length > 1 ? <Path d={line(past)} stroke={C.success} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" fill="none" /> : null}
          <Circle cx={X(first.x)} cy={Y(first.y)} r={4.5} fill={C.card} stroke={C.ink2} strokeWidth={2} />
          {end && end !== now ? <Circle cx={X(end.x)} cy={Y(end.y)} r={4.5} fill={C.card} stroke={C.ink3} strokeWidth={2} /> : null}
          <Circle cx={X(now.x)} cy={Y(now.y)} r={7} fill={C.success} stroke={C.card} strokeWidth={3} />
        </Svg>
      ) : (
        <View style={{ height: h }} />
      )}
      <View style={styles.axis}>
        <Text style={styles.axisText}>{labels[0]}</Text>
        {nowLabel ? <Text style={[styles.axisText, styles.axisNow, { left: X(now.x) - 30 }]}>Now</Text> : null}
        <Text style={styles.axisText}>{labels[1]}</Text>
      </View>
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: S.md },
    big: { fontFamily: F.display, fontSize: 44, lineHeight: 48, color: C.ink, marginTop: 2 },
    chip: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: C.successSoft, borderRadius: R.pill, paddingHorizontal: S.md, height: 32, flexShrink: 1 },
    chipText: { fontFamily: F.bold, fontSize: 14, color: C.success },
    axis: { flexDirection: 'row', justifyContent: 'space-between', marginTop: S.xs },
    axisText: { fontFamily: F.medium, fontSize: 12, lineHeight: 16, color: C.ink3 },
    axisNow: { position: 'absolute', width: 60, textAlign: 'center', color: C.success, fontFamily: F.bold },
    rows: { marginTop: S.lg },
    row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 9, gap: S.sm },
    rowRule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
    colLabel: { fontFamily: F.medium, fontSize: 12, color: C.ink3 },
    colStart: { width: 60, textAlign: 'right' },
    colNow: { width: 60, textAlign: 'right' },
    colGain: { width: 56, textAlign: 'right' },
    arrowSpace: { width: 14 },
    rowLabel: { flex: 1, fontFamily: F.semibold, fontSize: 15, color: C.ink },
    rowStart: { fontFamily: F.medium, fontSize: 15, color: C.ink2 },
    rowNow: { fontFamily: F.display, fontSize: 18, color: C.ink },
    rowGain: { fontFamily: F.semibold, fontSize: 13, color: C.success },
    empty: { flexDirection: 'row', alignItems: 'center', gap: S.md },
  }),
);
