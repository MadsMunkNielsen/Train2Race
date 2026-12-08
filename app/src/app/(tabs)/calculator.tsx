import { useMemo, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TabHeader } from '@/components/TabHeader';
import { Card, Divider, Pill, Section, Segmented, Txt } from '@/components/ui';
import {
  EQUIVALENT_DISTANCES,
  equivalents,
  formatClock,
  formatPace,
  parseKmInput,
  parsePace,
  parseTimeFor,
  paceOf,
  speedOf,
  splits,
  timeAt,
  trainingPaces,
} from '@/engine';
import { C, F, R, S, themed } from '@/theme';
import { useScheme } from '@/theme/scheme';

type Mode = 'pace' | 'time' | 'equivalent';

const noOutline = Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : {};

/** Distances offered for the pace and time calculators. */
const COMMON = [
  { key: '1k', label: '1 km', m: 1000 },
  { key: '5k', label: '5 km', m: 5000 },
  { key: '10k', label: '10 km', m: 10000 },
  { key: 'half', label: 'Half marathon', m: 21097.5 },
  { key: 'marathon', label: 'Marathon', m: 42195 },
];

const clock = (sec: number) => formatClock(Math.round(sec));
const pace = (sec: number) => formatPace(Math.round(sec));
const NAMED: Record<number, string> = { 21097.5: 'Half marathon', 42195: 'Marathon' };
const kmText = (m: number) => NAMED[m] ?? `${Number((m / 1000).toFixed(m % 1000 === 0 ? 0 : 3))} km`;

export default function CalculatorScreen() {
  // Redraw with the new colours when the scheme changes.
  useScheme();
  const [mode, setMode] = useState<Mode>('pace');
  return (
    <SafeAreaView edges={['top']} style={styles.screen}>
      <TabHeader title="Calculator" subtitle="Pace, time and race equivalents" />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Segmented
          value={mode}
          onChange={setMode}
          options={[
            { value: 'pace', label: 'Pace' },
            { value: 'time', label: 'Time' },
            { value: 'equivalent', label: 'Equivalent' },
          ]}
        />
        {mode === 'pace' ? <PaceCalc /> : mode === 'time' ? <TimeCalc /> : <EquivalentCalc />}
      </ScrollView>
    </SafeAreaView>
  );
}

// ---------------------------------------------------------------------------

/** Chips for common distances plus "Other" with a km field. */
function DistancePicker({
  options,
  value,
  onChange,
}: {
  options: { key: string; label: string; m: number }[];
  value: { key: string; m?: number };
  onChange: (v: { key: string; m?: number }) => void;
}) {
  const [custom, setCustom] = useState(value.key === 'other' && value.m ? String(value.m / 1000) : '');
  return (
    <View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: S.sm }}>
        {options.map((o) => (
          <Pill key={o.key} label={o.label} selected={value.key === o.key} onPress={() => onChange({ key: o.key, m: o.m })} />
        ))}
        <Pill
          label="Other"
          selected={value.key === 'other'}
          onPress={() => {
            const km = parseKmInput(custom);
            onChange({ key: 'other', m: km ? km * 1000 : undefined });
          }}
        />
      </ScrollView>
      {value.key === 'other' ? (
        <View style={[styles.field, { marginTop: S.md }]}>
          <Txt v="title" style={{ flex: 1 }}>
            Distance
          </Txt>
          <View style={styles.inputWrap}>
            <TextInput
              accessibilityLabel="Distance in km"
              value={custom}
              onChangeText={(t) => {
                setCustom(t);
                const km = parseKmInput(t);
                onChange({ key: 'other', m: km ? km * 1000 : undefined });
              }}
              placeholder="e.g. 7,5"
              placeholderTextColor={C.ink3}
              keyboardType="decimal-pad"
              style={styles.input}
            />
            <Text style={styles.unit}>km</Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** A forgiving time or pace field that shows how it read the input. */
function ClockField({
  label,
  hint,
  value,
  onChange,
  parsed,
  unit,
  placeholder,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (t: string) => void;
  parsed?: number;
  unit?: string;
  placeholder: string;
}) {
  return (
    <View style={styles.field}>
      <View style={{ flex: 1 }}>
        <Txt v="title">{label}</Txt>
        {value.trim() ? (
          parsed !== undefined ? (
            <Text style={styles.reads}>Reads as {unit ? `${pace(parsed)} ${unit}` : clock(parsed)}</Text>
          ) : (
            <Text style={styles.bad}>Couldn{'’'}t read that</Text>
          )
        ) : hint ? (
          <Txt v="caption">{hint}</Txt>
        ) : null}
      </View>
      <View style={styles.inputWrap}>
        <TextInput
          accessibilityLabel={label}
          value={value}
          onChangeText={onChange}
          placeholder={placeholder}
          placeholderTextColor={C.ink3}
          keyboardType="numbers-and-punctuation"
          style={styles.input}
        />
        {unit ? <Text style={styles.unit}>{unit}</Text> : null}
      </View>
    </View>
  );
}

function Result({ big, unit, caption }: { big: string; unit?: string; caption: string }) {
  return (
    <View style={styles.result}>
      <Text style={styles.resultCaption}>{caption}</Text>
      <Text style={styles.resultBig}>
        {big}
        {unit ? <Text style={styles.resultUnit}> {unit}</Text> : null}
      </Text>
    </View>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.row}>
      <Txt v={strong ? 'title' : 'bodyReg'} style={{ flex: 1 }}>
        {label}
      </Txt>
      <Text style={[styles.rowValue, strong && { fontFamily: F.display, fontSize: 20 }]}>{value}</Text>
    </View>
  );
}

// ---------------------------------------------------------------------------

function PaceCalc() {
  const [dist, setDist] = useState<{ key: string; m?: number }>({ key: '10k', m: 10000 });
  const [text, setText] = useState('45:00');
  const sec = dist.m ? parseTimeFor(text, dist.m) : undefined;
  const p = dist.m && sec ? paceOf(dist.m, sec) : undefined;
  return (
    <>
      <Section title="Your run">
        <Card>
          <DistancePicker options={COMMON} value={dist} onChange={setDist} />
          <View style={{ marginVertical: S.lg }}><Divider /></View>
          <ClockField label="Time" hint="Type it any way: 45:00, 45.00 or 4500" value={text} onChange={setText} parsed={sec} placeholder="45:00" />
        </Card>
      </Section>
      {p && dist.m && sec ? (
        <Section title="Pace">
          <Result big={pace(p)} unit="/km" caption={`${kmText(dist.m)} in ${clock(sec)}`} />
          <Card pad={false} style={{ marginTop: S.md }}>
            <Row label="Speed" value={`${speedOf(p).toFixed(1)} km/h`} />
            <Divider inset={S.xl} />
            <Row label="400 m" value={clock(p * 0.4)} />
            <Divider inset={S.xl} />
            <Row label="Per km" value={pace(p)} />
          </Card>
        </Section>
      ) : null}
    </>
  );
}

function TimeCalc() {
  const [dist, setDist] = useState<{ key: string; m?: number }>({ key: 'half', m: 21097.5 });
  const [text, setText] = useState('4:30');
  const p = parsePace(text);
  const total = dist.m && p ? timeAt(dist.m, p) : undefined;
  const list = useMemo(() => (dist.m && p ? splits(dist.m, p, dist.m <= 10000 ? 1000 : 5000) : []), [dist.m, p]);
  return (
    <>
      <Section title="Your run">
        <Card>
          <DistancePicker options={COMMON} value={dist} onChange={setDist} />
          <View style={{ marginVertical: S.lg }}><Divider /></View>
          <ClockField label="Pace" hint="Per km: 4:30, 4.30 or 430" value={text} onChange={setText} parsed={p} unit="/km" placeholder="4:30" />
        </Card>
      </Section>
      {total && dist.m && p ? (
        <Section title="Finish time">
          <Result big={clock(total)} caption={`${kmText(dist.m)} at ${pace(p)} /km`} />
          <Card pad={false} style={{ marginTop: S.md }}>
            <Row label="Speed" value={`${speedOf(p).toFixed(1)} km/h`} />
            {list.map((x) => (
              <View key={x.at}>
                <Divider inset={S.xl} />
                <Row label={x.at === dist.m ? 'Finish' : kmText(x.at)} value={clock(x.seconds)} strong={x.at === dist.m} />
              </View>
            ))}
          </Card>
        </Section>
      ) : null}
    </>
  );
}

function EquivalentCalc() {
  const [dist, setDist] = useState<{ key: string; m?: number }>({ key: '5k', m: 5000 });
  const [text, setText] = useState('20:00');
  const sec = dist.m ? parseTimeFor(text, dist.m) : undefined;
  const eq = dist.m && sec ? equivalents(dist.m, sec) : undefined;
  const label = EQUIVALENT_DISTANCES.find((d) => d.key === dist.key)?.label ?? (dist.m ? kmText(dist.m) : '');
  return (
    <>
      <Section title="A race or hard effort">
        <Card>
          <DistancePicker options={EQUIVALENT_DISTANCES} value={dist} onChange={setDist} />
          <View style={{ marginVertical: S.lg }}><Divider /></View>
          <ClockField label="Time" hint="Type it any way: 20:00, 20.00 or 2000" value={text} onChange={setText} parsed={sec} placeholder="20:00" />
        </Card>
      </Section>

      {eq && sec ? (
        <>
          <Section title="Equivalent times">
            <Result big={eq.vdot.toFixed(1)} caption={`VDOT for ${label.toLowerCase()} in ${clock(sec)}`} />
            <Card pad={false} style={{ marginTop: S.md }}>
              <View style={[styles.row, { paddingBottom: S.sm }]}>
                <Txt v="caption" style={{ flex: 1 }}>
                  Distance
                </Txt>
                <Txt v="caption" style={styles.colTime}>
                  Time
                </Txt>
                <Txt v="caption" style={styles.colPace}>
                  Pace /km
                </Txt>
              </View>
              {eq.rows.map((r) => {
                const mine = dist.m !== undefined && Math.abs(r.m - dist.m) < 1;
                return (
                  <View key={r.key}>
                    <Divider inset={S.xl} />
                    <View style={[styles.row, mine && styles.mine]}>
                      <Txt v={mine ? 'title' : 'bodyReg'} style={{ flex: 1 }}>
                        {r.label}
                      </Txt>
                      <Text style={[styles.colTime, styles.eqTime]}>{clock(r.seconds)}</Text>
                      <Text style={[styles.colPace, styles.eqPace]}>{pace(r.pace)}</Text>
                    </View>
                  </View>
                );
              })}
            </Card>
            <Txt v="small" style={{ marginTop: S.sm }}>
              {eq.outOfRange
                ? 'This result is outside the range the VDOT tables cover, so treat the equivalents as rough.'
                : 'Equivalents assume you train for each distance. Longer races also need the endurance to match.'}
            </Txt>
          </Section>

          <Section title="Training paces">
            <Card pad={false}>
              {trainingPaces(eq.vdot).map((t, i) => (
                <View key={t.zone}>
                  {i > 0 ? <Divider inset={S.xl} /> : null}
                  <View style={styles.row}>
                    <View style={{ flex: 1 }}>
                      <Txt v="title">{t.label}</Txt>
                      <Txt v="caption">{t.use}</Txt>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text style={styles.rowValue}>{pace(t.pace)} /km</Text>
                      {t.zone !== 'easy' && t.zone !== 'marathon' ? <Txt v="caption">400 m in {clock(t.per400)}</Txt> : null}
                    </View>
                  </View>
                </View>
              ))}
            </Card>
          </Section>
        </>
      ) : null}
    </>
  );
}

const styles = themed(() => StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.page },
  content: { padding: S.lg, paddingTop: S.xs, paddingBottom: 56 },
  field: { flexDirection: 'row', alignItems: 'center', gap: S.md },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    width: 132,
    height: 50,
    borderRadius: R.tile,
    borderWidth: 1.5,
    borderColor: C.line,
    paddingHorizontal: S.md,
    backgroundColor: C.card,
    overflow: 'hidden',
  },
  input: { width: 84, minWidth: 0, fontFamily: F.display, fontSize: 24, color: C.ink, textAlign: 'right', height: 46, ...noOutline },
  unit: { fontFamily: F.semibold, fontSize: 14, color: C.ink2, marginLeft: 4 },
  reads: { fontFamily: F.semibold, fontSize: 12, color: C.success, marginTop: 2 },
  bad: { fontFamily: F.semibold, fontSize: 12, color: C.danger, marginTop: 2 },
  result: { backgroundColor: C.heroCard, borderRadius: R.card, padding: S.xl },
  resultCaption: { fontFamily: F.medium, fontSize: 14, color: 'rgba(255,255,255,0.75)' },
  resultBig: { fontFamily: F.display, fontSize: 56, lineHeight: 62, color: '#fff', marginTop: 2 },
  resultUnit: { fontFamily: F.semibold, fontSize: 20, color: 'rgba(255,255,255,0.8)' },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: S.xl, paddingVertical: 13 },
  rowValue: { fontFamily: F.semibold, fontSize: 17, color: C.ink },
  mine: { backgroundColor: C.fill },
  colTime: { width: 92, textAlign: 'right' },
  colPace: { width: 76, textAlign: 'right' },
  eqTime: { fontFamily: F.display, fontSize: 19, color: C.ink },
  eqPace: { fontFamily: F.medium, fontSize: 15, color: C.ink2 },
}));
