import { useLocalSearchParams, useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, G, Line, Path, Polyline, Rect } from 'react-native-svg';
import { Button, Card, Icon, IconButton, Section, Txt } from '@/components/ui';
import type { IconName } from '@/components/ui';
import { StepList } from '@/components/workout';
import { analyzeWorkout, formatClock, formatLongDate, formatPace, hrZones, kmSplits, paceCurve } from '@/engine';
import type { CompletedActivity, StepResult } from '@/engine';
import { PROVIDER_LABEL } from '@/services/watch/types';
import { usePlanView } from '@/store/appStore';
import { C, F, R, S, TYPE_COLOR, TYPE_LABEL, themed } from '@/theme';
import { useScheme } from '@/theme/scheme';

// Details of a synced run (or ride or swim), opened from the "Your run" card of a session:
// route, totals, laps against their targets, km splits and charts of pace, elevation and heart rate.
// Sections without data (an indoor run has no route, COROS sends no per-second data) are left out.

export default function RunScreen() {
  useScheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const view = usePlanView();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const workout = view?.plan.workouts.find((w) => w.id === id);
  const act = workout ? view?.matches.get(workout.id) : undefined;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  if (!view || !workout || !act) {
    return (
      <View style={[styles.empty, { paddingTop: insets.top }]}>
        <Txt v="h2">No run synced</Txt>
        <Button title="Back" onPress={back} style={{ marginTop: S.xl }} />
      </View>
    );
  }

  const sport = act.sport ?? 'run';
  const analysis = analyzeWorkout(workout, act);
  const series = act.series && act.series.length > 1 ? act.series : undefined;
  const maxHr = view.plan.profile.maxHr;
  const km = act.distanceM / 1000;
  const curve = series && sport === 'run' ? paceCurve(series) : [];
  const paces = curve.flatMap((p) => (p.pace === null ? [] : [p.pace]));
  const maxPace = act.maxSpeed ? 1000 / act.maxSpeed : paces.length ? Math.min(...paces) : undefined;
  const elevations = series?.flatMap((p) => (p[3] === null ? [] : [p[3]])) ?? [];
  const hrs = series?.flatMap((p) => (p[2] === null ? [] : [p[2]])) ?? [];
  const splits = series && sport === 'run' ? kmSplits(series) : [];
  const source = act.source === 'demo' ? 'Demo watch' : [PROVIDER_LABEL[act.source], act.device].filter(Boolean).join(' ');

  return (
    <View style={{ flex: 1, backgroundColor: C.page }}>
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + S.xxl }}>
        {act.route ? (
          <RouteMap route={act.route} color={TYPE_COLOR[workout.type]} height={220 + insets.top} />
        ) : (
          <View style={{ height: insets.top + 56 }} />
        )}
        <View style={[styles.back, { top: insets.top + S.sm }]}>
          <IconButton icon="chevron-left" label="Back" onPress={back} />
        </View>

        <View style={styles.body}>
          <Txt v="h1">{workout.title}</Txt>
          <View style={styles.line}>
            <View style={[styles.typeDot, { backgroundColor: TYPE_COLOR[workout.type] }]} />
            <Txt v="body">
              {TYPE_LABEL[workout.type]} · {km.toFixed(2)} km
            </Txt>
          </View>
          <InfoLine icon="calendar-blank-outline">
            {formatLongDate(act.date)} {act.date.slice(0, 4)} at {clockTime(act.startTime)}
          </InfoLine>
          <InfoLine icon="watch-variant">{source}</InfoLine>

          <View style={styles.stats}>
            <Stat label="Distance" value={km.toFixed(2)} unit="km" />
            <Stat label="Time" value={formatClock(act.durationS)} />
            {sport === 'bike' ? (
              <Stat label="Avg speed" value={(3600 / analysis.avgPace).toFixed(1)} unit="km/h" />
            ) : sport === 'swim' ? (
              <Stat label="Avg pace" value={formatPace(analysis.avgPace / 10)} unit="/100 m" />
            ) : (
              <Stat label="Avg pace" value={formatPace(analysis.avgPace)} unit="/km" />
            )}
            {act.elevationGainM !== undefined ? <Stat label="Elevation gain" value={String(act.elevationGainM)} unit="m" /> : null}
            {act.avgHr ? <Stat label="Avg HR" value={String(act.avgHr)} /> : null}
            {act.cadence ? <Stat label="Cadence" value={String(act.cadence)} /> : null}
            {act.calories ? <Stat label="Calories" value={String(act.calories)} /> : null}
          </View>

          <Section title="Session">
            <Card>
              <StepList blocks={workout.blocks} />
            </Card>
          </Section>

          {analysis.lapsMatched && sport === 'run' ? (
            <Section title="Laps" right={<Legend />}>
              <Card>
                <LapChart steps={analysis.steps} />
              </Card>
            </Section>
          ) : null}

          {splits.length > 1 ? (
            <Section title="Splits">
              <Card>
                <Splits splits={splits} color={TYPE_COLOR[workout.type]} />
              </Card>
            </Section>
          ) : null}

          {paces.length > 1 ? (
            <Section title="Pace">
              <Card>
                <AreaChart
                  points={curve.map((p) => ({ x: p.km, y: p.pace }))}
                  color={C.success}
                  invert
                  format={formatPace}
                  unit="/km"
                  xMax={km}
                />
                <Row label="Avg. pace" value={`${formatPace(analysis.avgPace)} /km`} />
                {maxPace ? <Row label="Max. pace" value={`${formatPace(maxPace)} /km`} last /> : null}
              </Card>
            </Section>
          ) : null}

          {series && elevations.length > 1 ? (
            <Section title="Elevation">
              <Card>
                <AreaChart points={series.map((p) => ({ x: p[0] / 1000, y: p[3] }))} color={C.info} format={(v) => String(Math.round(v))} unit="m" xMax={km} />
                {act.elevationGainM !== undefined ? <Row label="Elevation gain" value={`${act.elevationGainM} m`} /> : null}
                <Row label="Max elevation" value={`${Math.round(Math.max(...elevations))} m`} last />
              </Card>
            </Section>
          ) : null}

          {series && hrs.length > 1 ? (
            <Section title="Heart rate">
              <Card>
                <AreaChart points={series.map((p) => ({ x: p[0] / 1000, y: p[2] }))} color={C.danger} format={(v) => String(Math.round(v))} unit="bpm" xMax={km} />
                <Row label="Avg. heart rate" value={`${act.avgHr ?? Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length)} bpm`} />
                <Row label="Max. heart rate" value={`${act.maxHr ?? Math.max(...hrs)} bpm`} last />
              </Card>
            </Section>
          ) : null}

          {series && hrs.length > 1 ? (
            <Section title="Heart rate zones">
              <Card>
                {maxHr ? (
                  <Zones series={series} maxHr={maxHr} />
                ) : (
                  <>
                    <Txt v="small">Add your max heart rate to see the time you spent in each zone.</Txt>
                    <Button title="Open settings" variant="secondary" small onPress={() => router.push('/settings')} style={{ marginTop: S.md, alignSelf: 'flex-start' }} />
                  </>
                )}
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
      <Text style={styles.statLabel}>{label.toUpperCase()}</Text>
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
      <Text style={styles.legendText}>TARGET</Text>
    </View>
  );
}

/** One bar per lap: width by distance, height by speed. The dark band is the target pace. */
function LapChart({ steps }: { steps: StepResult[] }) {
  const [w, onLayout] = useWidth();
  const h = 170;
  const gap = 2;
  const speeds = steps.flatMap((s) => [1000 / s.actualPace, ...(s.target ? [1000 / s.target.fast] : [])]);
  const top = Math.max(...speeds) * 1.08;
  const total = steps.reduce((a, s) => a + Math.max(s.distanceM, 1), 0);
  const y = (speed: number) => h - (speed / top) * h;
  let x = 0;
  return (
    <View onLayout={onLayout}>
      {w ? (
        <Svg width={w} height={h}>
          {steps.map((s, i) => {
            const bw = Math.max(3, ((w - gap * steps.length) * Math.max(s.distanceM, 1)) / total);
            const x0 = x;
            x += bw + gap;
            const inRange = !s.target || Math.abs(s.deviation) <= 0.02;
            const bar = s.role === 'recover' ? C.trackSoft : inRange ? C.segDone : C.warn;
            return (
              <G key={i}>
                <Rect x={x0} y={y(1000 / s.actualPace)} width={bw} height={h - y(1000 / s.actualPace)} rx={2} fill={bar} />
                {s.target ? (
                  <Rect
                    x={x0}
                    y={y(1000 / s.target.fast)}
                    width={bw}
                    height={Math.max(4, y(1000 / s.target.slow) - y(1000 / s.target.fast))}
                    fill={C.ink}
                    opacity={0.75}
                  />
                ) : null}
              </G>
            );
          })}
        </Svg>
      ) : null}
      <Txt v="small" style={{ marginTop: S.sm }}>
        Taller is faster. Green laps were on target, orange ones off it; grey bars are rests.
      </Txt>
    </View>
  );
}

function Splits({ splits, color }: { splits: { label: string; pace: number }[]; color: string }) {
  const fastest = Math.min(...splits.map((s) => s.pace));
  return (
    <View>
      <View style={styles.splitRow}>
        <Text style={[styles.th, { width: 44 }]}>KM</Text>
        <Text style={[styles.th, { flex: 1 }]}>AVG PACE</Text>
        <Text style={[styles.th, { width: 56, textAlign: 'right' }]}>+/-</Text>
      </View>
      {splits.map((s, i) => {
        const diff = i ? splits[i - 1].pace - s.pace : 0;
        return (
          <View key={s.label} style={styles.splitRow}>
            <Text style={[styles.td, { width: 44 }]}>{s.label}</Text>
            <View style={{ flex: 1 }}>
              <View style={[styles.splitBar, { width: `${Math.max(35, (fastest / s.pace) * 100)}%`, backgroundColor: color }]}>
                <Text style={styles.splitText}>{formatPace(s.pace)}/km</Text>
              </View>
            </View>
            <Text style={[styles.td, { width: 56, textAlign: 'right', color: !i || Math.round(diff) === 0 ? C.ink2 : diff > 0 ? C.success : C.danger }]}>
              {i ? signed(diff) : ''}
            </Text>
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

function Zones({ series, maxHr }: { series: NonNullable<CompletedActivity['series']>; maxHr: number }) {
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
      <Txt v="small">Zones are shares of your max heart rate ({maxHr} bpm): 60, 70, 80 and 90 %.</Txt>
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
    statLabel: { fontFamily: F.semibold, fontSize: 12, color: C.ink2, letterSpacing: 0.3 },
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
    axis: { fontFamily: F.medium, fontSize: 11, color: C.ink2 },
    axisUnit: { fontFamily: F.medium, fontSize: 11, color: C.ink2, marginBottom: 4 },
    zoneHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
    zoneTrack: { height: 12, borderRadius: 6, backgroundColor: C.fill, overflow: 'hidden' },
    zoneBar: { height: 12, borderRadius: 6 },
  }),
);
