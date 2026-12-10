import { useLocalSearchParams, useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, G, Line, Path, Polyline, Rect } from 'react-native-svg';
import { Button, Card, Icon, IconButton, Section, Segmented, Txt } from '@/components/ui';
import type { IconName } from '@/components/ui';
import { StepList } from '@/components/workout';
import { analyzeWorkout, formatClock, formatLongDate, formatPace, hrZones, joinLegs, kmSplits, legsOf, paceCurve } from '@/engine';
import type { CompletedActivity, Sport, StepResult } from '@/engine';
import { PROVIDER_LABEL } from '@/services/watch/types';
import { useAppStore, usePlanView } from '@/store/appStore';
import { C, EXTRA_GRAD, F, R, S, SPORT_NAME, TYPE_COLOR, TYPE_LABEL, themed } from '@/theme';
import { useScheme } from '@/theme/scheme';

// Details of a synced run, ride, swim or brick, opened from the "Your …" card of a session: route, totals,
// laps against their targets, splits and charts of pace (speed on the bike), power, elevation and heart
// rate, and time in heart-rate zones. A brick shows one sport at a time (Ride / Run at the top). Sections
// without data (an indoor run has no route, an old COROS sync has no per-second data) are left out.

export default function RunScreen() {
  useScheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const view = usePlanView();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const activities = useAppStore((s) => s.activities);
  const [pick, setPick] = useState<Sport>();
  // A session's id, or an activity's id: the session it counts for, if any (none for a run on a rest day).
  const workout = view?.plan.workouts.find((w) => {
    const m = view.matches.get(w.id);
    return w.id === id || (!!m && legsOf(m).some((l) => l.id === id));
  });
  const act = workout ? view?.matches.get(workout.id) : activities.find((a) => a.id === id);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  if (!view || !act) {
    return (
      <View style={[styles.empty, { paddingTop: insets.top }]}>
        <Txt v="h2">No session synced</Txt>
        <Button title="Back" onPress={back} style={{ marginTop: S.xl }} />
      </View>
    );
  }

  // A brick or race day: one part per sport (its legs joined), picked at the top.
  const legs = legsOf(act);
  const sports = [...new Set(legs.map((l) => l.sport ?? 'run'))];
  const sport = pick && sports.includes(pick) ? pick : sports[0];
  const mine = legs.filter((l) => (l.sport ?? 'run') === sport);
  const part = mine.length === 1 ? mine[0] : joinLegs(mine);

  // Not part of the plan: grey, like everywhere else.
  const color = workout ? TYPE_COLOR[workout.type] : EXTRA_GRAD[1];
  const analysis = workout ? analyzeWorkout(workout, act) : undefined;
  const series = part.series && part.series.length > 1 ? part.series : undefined;
  const km = part.distanceM / 1000;
  const avgPace = part.distanceM > 0 ? part.durationS / km : 0;
  // Swims: pace over the last 50 m, and anything under 5:00 /100 m counts as swimming.
  const curve = series ? (sport === 'swim' ? paceCurve(series, 50, 3000) : paceCurve(series, sport === 'bike' ? 500 : 200)) : [];
  const paces = curve.flatMap((p) => (p.pace === null ? [] : [p.pace]));
  const fastest = part.maxSpeed ? 1000 / part.maxSpeed : paces.length ? Math.min(...paces) : undefined;
  const elevations = sport === 'swim' ? [] : (series?.flatMap((p) => (p[3] === null ? [] : [p[3]])) ?? []);
  const hrs = series?.flatMap((p) => (p[2] === null ? [] : [p[2]])) ?? [];
  const watts = series?.flatMap((p) => (p[4] === null || p[4] === undefined ? [] : [p[4]])) ?? [];
  const splits = series ? kmSplits(series, sport === 'bike' ? 5000 : sport === 'swim' ? 100 : 1000) : [];
  // Laps: the session's steps with their targets when the laps line up with them, else the watch's own laps.
  const laps: StepResult[] =
    analysis?.lapsMatched
      ? analysis.steps.filter((s) => (s.sport ?? 'run') === sport)
      : (part.laps ?? [])
          .filter((l) => l.distanceM >= 30 && l.durationS > 0)
          .map((l, i) => ({ label: `Lap ${i + 1}`, role: 'run', sport, actualPace: l.durationS / (l.distanceM / 1000), distanceM: l.distanceM, deviation: 0, actualPower: l.avgPower, avgHr: l.avgHr }));
  // Zones need a max heart rate: the athlete's own, else an estimate from the highest one in their synced
  // sessions (hard sessions rarely go above about 95 % of max).
  const seenMax = Math.max(0, ...activities.map((a) => a.maxHr ?? 0), ...hrs);
  const maxHr = view.plan.profile.maxHr ?? (seenMax ? Math.round(seenMax / 0.95) : undefined);
  const source = act.source === 'demo' ? 'Demo watch' : [PROVIDER_LABEL[act.source], act.device].filter(Boolean).join(' ');
  const per = sport === 'swim' ? 10 : 1;
  const paceUnit = sport === 'swim' ? '/100 m' : '/km';
  const speed = (pace: number) => (3600 / pace).toFixed(1);

  return (
    <View style={{ flex: 1, backgroundColor: C.page }}>
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + S.xxl }}>
        {part.route ? (
          <RouteMap route={part.route} color={color} height={220 + insets.top} />
        ) : (
          <View style={{ height: insets.top + 56 }} />
        )}
        <View style={[styles.back, { top: insets.top + S.sm }]}>
          <IconButton icon="chevron-left" label="Back" onPress={back} />
        </View>

        <View style={styles.body}>
          <Txt v="h1">{workout?.title ?? act.name ?? SPORT_NAME[sport]}</Txt>
          <View style={styles.line}>
            <View style={[styles.typeDot, { backgroundColor: color }]} />
            <Txt v="body">
              {workout ? TYPE_LABEL[workout.type] : 'Not in your plan'} · {(act.distanceM / 1000).toFixed(2)} km · {formatClock(act.durationS)}
            </Txt>
          </View>
          <InfoLine icon="calendar-blank-outline">
            {formatLongDate(act.date)} {act.date.slice(0, 4)} at {clockTime(act.startTime)}
          </InfoLine>
          <InfoLine icon="watch-variant">{source}</InfoLine>

          {sports.length > 1 ? (
            <View style={{ marginTop: S.xl }}>
              <Segmented value={sport} onChange={setPick} options={sports.map((x) => ({ value: x, label: SPORT_NAME[x] }))} />
            </View>
          ) : null}

          <View style={styles.stats}>
            <Stat label="Distance" value={sport === 'swim' ? String(part.distanceM) : km.toFixed(2)} unit={sport === 'swim' ? 'm' : 'km'} />
            <Stat label="Time" value={formatClock(part.durationS)} />
            {sport === 'bike' ? (
              <Stat label="Avg speed" value={speed(avgPace)} unit="km/h" />
            ) : (
              <Stat label="Avg pace" value={formatPace(avgPace / per)} unit={paceUnit} />
            )}
            {watts.length ? <Stat label="Avg power" value={String(Math.round(watts.reduce((a, b) => a + b, 0) / watts.length))} unit="W" /> : null}
            {part.elevationGainM !== undefined && sport !== 'swim' ? <Stat label="Elevation gain" value={String(part.elevationGainM)} unit="m" /> : null}
            {part.avgHr ? <Stat label="Avg HR" value={String(part.avgHr)} unit="bpm" /> : null}
            {part.cadence ? <Stat label="Cadence" value={String(part.cadence)} unit="spm" /> : null}
            {part.calories ? <Stat label="Calories" value={String(part.calories)} /> : null}
          </View>

          {laps.length > 1 ? (
            <Section title="Laps" right={laps.some((l) => l.target || l.power) ? <Legend /> : undefined}>
              <Card>
                <LapChart steps={laps} sport={sport} />
              </Card>
            </Section>
          ) : null}

          {splits.length > 1 ? (
            <Section title="Splits">
              <Card>
                <Splits splits={splits} sport={sport} color={color} />
              </Card>
            </Section>
          ) : null}

          {paces.length > 1 ? (
            <Section title={sport === 'bike' ? 'Speed' : 'Pace'}>
              <Card>
                {sport === 'bike' ? (
                  <AreaChart points={curve.map((p) => ({ x: p.km, y: p.pace === null ? null : 3600 / p.pace }))} color={C.success} format={(v) => String(Math.round(v))} unit="km/h" xMax={km} />
                ) : (
                  <AreaChart points={curve.map((p) => ({ x: p.km, y: p.pace === null ? null : p.pace / per }))} color={C.success} invert format={formatPace} unit={paceUnit} xMax={km} />
                )}
                <Row label={sport === 'bike' ? 'Avg. speed' : 'Avg. pace'} value={sport === 'bike' ? `${speed(avgPace)} km/h` : `${formatPace(avgPace / per)} ${paceUnit}`} />
                {fastest ? (
                  <Row label={sport === 'bike' ? 'Max. speed' : 'Max. pace'} value={sport === 'bike' ? `${speed(fastest)} km/h` : `${formatPace(fastest / per)} ${paceUnit}`} last />
                ) : null}
              </Card>
            </Section>
          ) : null}

          {series && watts.length > 1 ? (
            <Section title="Power">
              <Card>
                <AreaChart points={series.map((p) => ({ x: p[0] / 1000, y: p[4] ?? null }))} color={C.warn} format={(v) => String(Math.round(v))} unit="W" xMax={km} />
                <Row label="Avg. power" value={`${Math.round(watts.reduce((a, b) => a + b, 0) / watts.length)} W`} />
                <Row label="Max. power" value={`${Math.max(...watts)} W`} last />
              </Card>
            </Section>
          ) : null}

          {series && elevations.length > 1 ? (
            <Section title="Elevation">
              <Card>
                <AreaChart points={series.map((p) => ({ x: p[0] / 1000, y: p[3] }))} color={C.info} format={(v) => String(Math.round(v))} unit="m" xMax={km} />
                {part.elevationGainM !== undefined ? <Row label="Elevation gain" value={`${part.elevationGainM} m`} /> : null}
                <Row label="Max elevation" value={`${Math.round(Math.max(...elevations))} m`} last />
              </Card>
            </Section>
          ) : null}

          {series && hrs.length > 1 ? (
            <Section title="Heart rate">
              <Card>
                <AreaChart points={series.map((p) => ({ x: p[0] / 1000, y: p[2] }))} color={C.danger} format={(v) => String(Math.round(v))} unit="bpm" xMax={km} />
                <Row label="Avg. heart rate" value={`${part.avgHr ?? Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length)} bpm`} />
                <Row label="Max. heart rate" value={`${part.maxHr ?? Math.max(...hrs)} bpm`} last />
              </Card>
            </Section>
          ) : null}

          {series && hrs.length > 1 && maxHr ? (
            <Section title="Heart rate zones">
              <Card>
                <Zones series={series} maxHr={maxHr} estimated={!view.plan.profile.maxHr} onSettings={() => router.push('/settings')} />
              </Card>
            </Section>
          ) : null}

          {workout ? (
            <Section title="Session">
              <Card>
                <StepList blocks={workout.blocks} />
              </Card>
            </Section>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

/** "4:50 PM" from the watch's local start time (no zone, so built from its parts). */
function clockTime(startTime: string): string {
  const [h, m] = startTime.slice(11, 16).split(':').map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** m:ss with a sign, for split differences. */
const signed = (sec: number) => `${sec > 0 ? '+' : sec < 0 ? '-' : ''}${formatClock(Math.abs(Math.round(sec)))}`;

function InfoLine({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <View style={styles.line}>
      <Icon name={icon} size={20} color={C.ink2} />
      <Txt v="body" style={{ flex: 1 }}>
        {children}
      </Txt>
    </View>
  );
}

function Stat({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>
        {value}
        {unit ? <Text style={styles.statUnit}> {unit}</Text> : null}
      </Text>
    </View>
  );
}

function Row({ label, value, last }: { label: string; value: string; last?: boolean }) {
  return (
    <View style={[styles.row, !last && styles.rowLine]}>
      <Txt v="body">{label}</Txt>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}

/** Width of a view once it is laid out. */
function useWidth(): [number, (e: { nativeEvent: { layout: { width: number } } }) => void] {
  const [w, setW] = useState(0);
  return [w, (e) => setW(Math.round(e.nativeEvent.layout.width))];
}

function RouteMap({ route, color, height }: { route: [number, number][]; color: string; height: number }) {
  const [w, onLayout] = useWidth();
  const k = Math.cos((route[0][0] * Math.PI) / 180); // a degree of longitude shrinks away from the equator
  const xs = route.map(([, lon]) => lon * k);
  const ys = route.map(([lat]) => -lat);
  const [minX, minY] = [Math.min(...xs), Math.min(...ys)];
  const span = Math.max(Math.max(...xs) - minX, Math.max(...ys) - minY) || 1e-9;
  const pad = 40;
  const scale = Math.min((w - 2 * pad) / span, (height - 2 * pad) / span);
  const ox = (w - (Math.max(...xs) - minX) * scale) / 2;
  const oy = (height - (Math.max(...ys) - minY) * scale) / 2 + 16;
  const pts = xs.map((x, i) => [ox + (x - minX) * scale, oy + (ys[i] - minY) * scale]);
  return (
    <View style={[styles.map, { height }]} onLayout={onLayout}>
      {w ? (
        <Svg width={w} height={height}>
          <Polyline points={pts.map((p) => p.join(',')).join(' ')} fill="none" stroke={color} strokeWidth={4} strokeLinejoin="round" strokeLinecap="round" />
          <Circle cx={pts[0][0]} cy={pts[0][1]} r={6} fill={C.success} stroke={C.card} strokeWidth={2} />
          <Circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r={6} fill={C.danger} stroke={C.card} strokeWidth={2} />
        </Svg>
      ) : null}
    </View>
  );
}

function Legend() {
  return (
    <View style={styles.legend}>
      <View style={styles.legendDot} />
      <Text style={styles.legendText}>Target</Text>
    </View>
  );
}

/**
 * What a lap bar shows, by sport: speed for runs and swims (labelled with the pace), power for rides with a
 * power meter (else speed). Taller is faster or harder; the band is the step's target range.
 */
function lapScale(sport: Sport, steps: StepResult[]) {
  if (sport === 'bike' && steps.some((s) => s.actualPower)) {
    return {
      value: (s: StepResult) => s.actualPower ?? 0,
      band: (s: StepResult): [number, number] | undefined => (s.power ? [s.power.low, s.power.high] : undefined),
      text: (s: StepResult) => `${s.actualPower ?? '–'} W`,
    };
  }
  if (sport === 'bike') {
    return { value: (s: StepResult) => 3600 / s.actualPace, band: () => undefined, text: (s: StepResult) => `${(3600 / s.actualPace).toFixed(1)}` };
  }
  const per = sport === 'swim' ? 10 : 1; // swim targets and labels are per 100 m
  return {
    value: (s: StepResult) => 1000 / s.actualPace,
    band: (s: StepResult): [number, number] | undefined => (s.target ? [1000 / (s.target.slow * per), 1000 / (s.target.fast * per)] : undefined),
    text: (s: StepResult) => formatPace(s.actualPace / per),
  };
}

/** One bar per lap: width by distance, height by speed (or power), the value on the bar, the target band behind it. */
function LapChart({ steps, sport }: { steps: StepResult[]; sport: Sport }) {
  const [w, onLayout] = useWidth();
  const h = 200;
  const gap = 3;
  const scale = lapScale(sport, steps);
  const values = steps.flatMap((s) => [scale.value(s), ...(scale.band(s) ?? [])]);
  const top = Math.max(...values) * 1.06;
  const floor = Math.min(...values) * 0.7; // bars start above zero, so differences show
  const y = (v: number) => h - (Math.max(0, v - floor) / (top - floor)) * h;
  const total = steps.reduce((a, s) => a + Math.max(s.distanceM, 1), 0);
  const widths = steps.map((s) => Math.max(3, ((w - gap * (steps.length - 1)) * Math.max(s.distanceM, 1)) / total));
  const lefts: number[] = [];
  for (let i = 0, x = 0; i < widths.length; x += widths[i] + gap, i++) lefts.push(x);
  const unit = sport === 'bike' ? (steps.some((s) => s.actualPower) ? 'W' : 'km/h') : sport === 'swim' ? '/100 m' : '/km';
  return (
    <View>
      <View onLayout={onLayout}>
        {w ? (
          <Svg width={w} height={h}>
            {steps.map((s, i) => {
              const band = scale.band(s);
              const inRange = !band || Math.abs(s.deviation) <= 0.02;
              const rest = s.role === 'recover';
              const bar = rest ? C.info : inRange ? C.segDone : C.warn;
              const yv = Math.min(y(scale.value(s)), h - 6);
              return (
                <G key={i}>
                  {band ? <Rect x={lefts[i]} y={y(band[1])} width={widths[i]} height={Math.max(5, y(band[0]) - y(band[1]))} rx={3} fill={C.ink} /> : null}
                  <Rect x={lefts[i]} y={yv} width={widths[i]} height={h - yv} rx={4} fill={bar} opacity={rest ? 0.75 : 0.72} />
                </G>
              );
            })}
          </Svg>
        ) : null}
        {/* The value on each bar wide enough to hold it. */}
        {w
          ? steps.map((s, i) =>
              widths[i] >= 40 && s.role !== 'recover' ? (
                <Text key={i} style={[styles.lapValue, { left: lefts[i], width: widths[i], top: Math.min(y(scale.value(s)), h - 26) + 6 }]} numberOfLines={1}>
                  {scale.text(s)}
                </Text>
              ) : null,
            )
          : null}
      </View>
      <Txt v="small" style={{ marginTop: S.sm }}>
        Taller is {sport === 'bike' && unit === 'W' ? 'harder' : 'faster'}. Green laps were on target, orange ones off it; blue bars are rests.
      </Txt>
      <View style={[styles.splitRow, { marginTop: S.md }]}>
        <Text style={[styles.th, { flex: 1 }]}>Lap</Text>
        <Text style={[styles.th, { width: 64, textAlign: 'right' }]}>{sport === 'swim' ? 'm' : 'km'}</Text>
        <Text style={[styles.th, { width: 76, textAlign: 'right' }]}>{unit}</Text>
        <Text style={[styles.th, { width: 48, textAlign: 'right' }]}>bpm</Text>
      </View>
      {steps.map((s, i) => (
        <View key={i} style={[styles.lapRow, i < steps.length - 1 && styles.rowLine]}>
          <Text style={[styles.td, { flex: 1 }]} numberOfLines={1}>
            {s.label}
          </Text>
          <Text style={[styles.td, { width: 64, textAlign: 'right' }]}>{sport === 'swim' ? Math.round(s.distanceM) : (s.distanceM / 1000).toFixed(2)}</Text>
          <Text style={[styles.td, { width: 76, textAlign: 'right', fontFamily: F.bold }]}>{scale.text(s).replace(' W', '')}</Text>
          <Text style={[styles.td, { width: 48, textAlign: 'right', color: C.ink2 }]}>{s.avgHr ?? '–'}</Text>
        </View>
      ))}
    </View>
  );
}

/** Splits: pace per km (per 100 m in the pool), speed per 5 km on the bike; the change from the split before. */
function Splits({ splits, sport, color }: { splits: { label: string; pace: number }[]; sport: Sport; color: string }) {
  const fastest = Math.min(...splits.map((s) => s.pace));
  const per = sport === 'swim' ? 10 : 1;
  const text = (pace: number) => (sport === 'bike' ? `${(3600 / pace).toFixed(1)} km/h` : `${formatPace(pace / per)}${sport === 'swim' ? '/100m' : '/km'}`);
  const change = (prev: number, cur: number) => (sport === 'bike' ? 3600 / cur - 3600 / prev : (prev - cur) / per);
  const changeText = (d: number) => (sport !== 'bike' ? signed(d) : Math.abs(d) < 0.05 ? '0.0' : `${d > 0 ? '+' : '-'}${Math.abs(d).toFixed(1)}`);
  return (
    <View>
      <View style={styles.splitRow}>
        <Text style={[styles.th, { width: 52 }]}>{sport === 'swim' ? 'm' : 'km'}</Text>
        <Text style={[styles.th, { flex: 1 }]}>{sport === 'bike' ? 'Avg speed' : 'Avg pace'}</Text>
        <Text style={[styles.th, { width: 56, textAlign: 'right' }]}>+/-</Text>
      </View>
      {splits.map((s, i) => {
        const diff = i ? change(splits[i - 1].pace, s.pace) : 0;
        const same = sport === 'bike' ? Math.abs(diff) < 0.05 : Math.round(diff) === 0;
        return (
          <View key={s.label + i} style={styles.splitRow}>
            <Text style={[styles.td, { width: 52 }]}>{s.label}</Text>
            <View style={{ flex: 1 }}>
              <View style={[styles.splitBar, { width: `${Math.max(40, (fastest / s.pace) * 100)}%`, backgroundColor: color }]}>
                <Text style={styles.splitText} numberOfLines={1}>
                  {text(s.pace)}
                </Text>
              </View>
            </View>
            <Text style={[styles.td, { width: 56, textAlign: 'right', color: !i || same ? C.ink2 : diff > 0 ? C.success : C.danger }]}>{i ? changeText(diff) : ''}</Text>
          </View>
        );
      })}
    </View>
  );
}

/**
 * Filled line chart over distance. `invert` puts small values at the top (pace: faster is higher).
 * Pace outliers (stops, a walk) are capped so they don't flatten the rest.
 */
function AreaChart({
  points,
  color,
  invert,
  format,
  unit,
  xMax,
}: {
  points: { x: number; y: number | null }[];
  color: string;
  invert?: boolean;
  format: (v: number) => string;
  unit: string;
  xMax: number;
}) {
  const [w, onLayout] = useWidth();
  const h = 170;
  const values = points.flatMap((p) => (p.y === null ? [] : [p.y])).sort((a, b) => a - b);
  let lo = values[0];
  let hi = invert ? Math.min(values[values.length - 1], values[Math.floor(values.length / 2)] * 1.5) : values[values.length - 1];
  const margin = (hi - lo) * 0.1 || 1;
  lo -= margin;
  hi += margin;
  const yOf = (v: number) => {
    const f = (Math.min(Math.max(v, lo), hi) - lo) / (hi - lo);
    return invert ? f * h : h - f * h;
  };
  const xOf = (x: number) => (x / (xMax || 1)) * w;
  // The line, broken where there is no value; the fill closes each piece down to the axis.
  const pieces: { x: number; y: number }[][] = [[]];
  for (const p of points) {
    if (p.y === null) pieces.push([]);
    else pieces[pieces.length - 1].push({ x: xOf(p.x), y: yOf(p.y) });
  }
  const line = pieces.filter((pc) => pc.length > 1).map((pc) => pc.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(''));
  const fill = pieces
    .filter((pc) => pc.length > 1)
    .map((pc) => `M${pc[0].x.toFixed(1)},${h}${pc.map((p) => `L${p.x.toFixed(1)},${p.y.toFixed(1)}`).join('')}L${pc[pc.length - 1].x.toFixed(1)},${h}Z`);
  const ticks = [0, 1, 2, 3].map((i) => lo + ((hi - lo) * (i + 0.5)) / 4);
  const step = Math.max(1, Math.ceil(xMax / 6));
  const kms = Array.from({ length: Math.floor(xMax / step) + 1 }, (_, i) => i * step);
  return (
    <View>
      <Text style={styles.axisUnit}>{unit}</Text>
      <View style={{ flexDirection: 'row' }}>
        <View style={{ width: 42, height: h }}>
          {ticks.map((t) => (
            <Text key={t} style={[styles.axis, { position: 'absolute', top: yOf(t) - 8, right: 6 }]}>
              {format(t)}
            </Text>
          ))}
        </View>
        <View style={{ flex: 1 }} onLayout={onLayout}>
          {w ? (
            <Svg width={w} height={h}>
              {ticks.map((t) => (
                <Line key={t} x1={0} x2={w} y1={yOf(t)} y2={yOf(t)} stroke={C.line} strokeWidth={1} />
              ))}
              {fill.map((d, i) => (
                <Path key={`f${i}`} d={d} fill={color} opacity={0.18} />
              ))}
              {line.map((d, i) => (
                <Path key={`l${i}`} d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
              ))}
            </Svg>
          ) : null}
          <View style={{ height: 18 }}>
            {w
              ? kms.map((k) => (
                  <Text key={k} style={[styles.axis, { position: 'absolute', left: Math.min(xOf(k) - 4, w - 12), top: 2 }]}>
                    {k}
                  </Text>
                ))
              : null}
          </View>
        </View>
      </View>
      <Text style={[styles.axisUnit, { textAlign: 'right', marginBottom: S.sm }]}>km</Text>
    </View>
  );
}

const ZONE_COLORS = () => [C.ink3, C.info, C.success, C.warn, C.danger];

function Zones({ series, maxHr, estimated, onSettings }: { series: NonNullable<CompletedActivity['series']>; maxHr: number; estimated: boolean; onSettings: () => void }) {
  const colors = ZONE_COLORS();
  return (
    <View style={{ gap: S.md }}>
      {hrZones(series, maxHr).map((z) => (
        <View key={z.zone}>
          <View style={styles.zoneHead}>
            <Txt v="label">
              Zone {z.zone}{' '}
              <Text style={{ color: C.ink2, fontFamily: F.medium }}>
                {z.high === undefined ? `${z.low}+` : `${z.low}–${z.high}`} bpm
              </Text>
            </Txt>
            <Txt v="label">
              {Math.round(z.share * 100)}% <Text style={{ color: C.ink2, fontFamily: F.medium }}>{formatClock(z.seconds)}</Text>
            </Txt>
          </View>
          <View style={styles.zoneTrack}>
            <View style={[styles.zoneBar, { width: `${z.share * 100}%`, backgroundColor: colors[z.zone - 1] }]} />
          </View>
        </View>
      ))}
      <Txt v="small">
        {estimated
          ? `Zones are shares of an estimated max heart rate (${maxHr} bpm, from the highest one in your synced sessions): 60, 70, 80 and 90 %. Add your own max heart rate for exact zones.`
          : `Zones are shares of your max heart rate (${maxHr} bpm): 60, 70, 80 and 90 %.`}
      </Txt>
      {estimated ? <Button title="Open settings" variant="secondary" small onPress={onSettings} style={{ alignSelf: 'flex-start' }} /> : null}
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    empty: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.page, padding: S.xl },
    map: { backgroundColor: C.track, overflow: 'hidden' },
    back: { position: 'absolute', left: S.lg },
    body: { paddingHorizontal: S.lg, paddingTop: S.lg },
    line: { flexDirection: 'row', alignItems: 'center', gap: S.sm, marginTop: S.sm },
    typeDot: { width: 18, height: 18, borderRadius: 5 },
    stats: { flexDirection: 'row', flexWrap: 'wrap', marginTop: S.xl, rowGap: S.lg },
    stat: { width: '33.33%', alignItems: 'center' },
    statLabel: { fontFamily: F.semibold, fontSize: 13, color: C.ink2 },
    statValue: { fontFamily: F.display, fontSize: 28, lineHeight: 32, color: C.ink, marginTop: 2 },
    statUnit: { fontFamily: F.semibold, fontSize: 14 },
    row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: S.md },
    rowLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
    rowValue: { fontFamily: F.bold, fontSize: 16, color: C.ink },
    legend: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    legendDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: C.ink },
    legendText: { fontFamily: F.semibold, fontSize: 12, color: C.ink2 },
    th: { fontFamily: F.semibold, fontSize: 12, color: C.ink2 },
    td: { fontFamily: F.medium, fontSize: 15, color: C.ink },
    splitRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4 },
    splitBar: { height: 32, borderRadius: R.block, justifyContent: 'center', paddingHorizontal: S.sm },
    splitText: { fontFamily: F.semibold, fontSize: 14, color: '#fff' },
    lapRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 },
    lapValue: { position: 'absolute', textAlign: 'center', fontFamily: F.bold, fontSize: 13, color: '#0B2E14' },
    axis: { fontFamily: F.medium, fontSize: 11, color: C.ink2 },
    axisUnit: { fontFamily: F.medium, fontSize: 11, color: C.ink2, marginBottom: 4 },
    zoneHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
    zoneTrack: { height: 12, borderRadius: 6, backgroundColor: C.fill, overflow: 'hidden' },
    zoneBar: { height: 12, borderRadius: 6 },
  }),
);
