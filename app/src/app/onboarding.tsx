import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DatePicker } from '@/components/Month';
import { PlanOverview } from '@/components/PlanOverview';
import { Button, Card, Icon, Txt, tick } from '@/components/ui';
import {
  LEVEL_LABEL,
  MIN_PLAN_DAYS,
  MAX_WEEKS,
  MIN_WEEKS,
  RACE_LABEL,
  RACE_METERS,
  WEEKDAY_LONG,
  WEEKDAY_SHORT,
  addDays,
  defaultRaceDate,
  diffDays,
  formatClock,
  formatKm,
  formatLongDate,
  formatPace,
  generatePlan,
  goalZone,
  longestRunCap,
  paceRangeForZone,
  parseKmInput,
  parseRaceTime,
  predictRaceSeconds,
  startOfMonth,
  todayISO,
  validateProfile,
  weeksUntil,
  TRI_DEFAULT_WEEKS,
  TRI_LABEL,
  TRI_MAX_WEEKS,
  TRI_MIN_WEEKS,
  isRunSession,
  TRI_RUN_GOAL,
  BIKE_KM,
  RUN_KM,
  SWIM_M,
  cssFrom,
  growthCap,
  parseSwimPace,
  startOfWeek,
  swimPaceFor,
  triEstimate,
  triRunPace,
  wattsFor,
  RIDE_FLOOR_KM,
  RIDE_MAX_MIN,
  RIDE_MIN_MIN,
  RIDE_SWIM_PERIOD_DAYS,
} from '@/engine';
import type { GoalDistance, InjuryRisk, Level, Program, TriDistance, UserProfile, Weekday } from '@/engine';
import { clearWatchCalendar, syncWatch } from '@/services/sync';
import { useAppStore } from '@/store/appStore';
import { C, F, R, S, themed } from '@/theme';
import { useScheme } from '@/theme/scheme';

// Web only: hide the browser focus ring (iOS has none).
const noOutline = { outlineStyle: 'none' } as object;

const GOALS: { value: GoalDistance; big: string; text: string }[] = [
  { value: '5k', big: '5K', text: '5 km' },
  { value: '10k', big: '10K', text: '10 km' },
  { value: 'half', big: 'Half marathon', text: '21.1 km' },
  { value: 'marathon', big: 'Marathon', text: '42.2 km' },
];
const ALL_DAYS: Weekday[] = [0, 1, 2, 3, 4, 5, 6];
const LEVELS: { value: Level; text: string }[] = [
  { value: 'beginner', text: 'New to structured training. Smaller sessions and one hard day a week.' },
  { value: 'intermediate', text: 'You run regularly and have raced. Up to two hard days a week.' },
  { value: 'pro', text: 'Experienced with high mileage. Bigger sessions and a faster build.' },
  { value: 'proPlus', text: 'Competitive. The biggest sessions and up to three hard days a week.' },
];
const TRI_LEVEL_TEXT: Record<Level, string> = {
  beginner: 'First Ironman, or new to structured training. Smaller sessions, one hard session per sport.',
  intermediate: 'You have done triathlons and train regularly in all three sports.',
  pro: 'Experienced with big training weeks. Longer sessions and a faster build.',
  proPlus: 'Competitive. The biggest weeks and two hard rides a week.',
};
const RISKS: { value: InjuryRisk; title: string; text: string }[] = [
  { value: 'low', title: 'Rarely', text: 'I seldom get injured.' },
  { value: 'moderate', title: 'Sometimes', text: 'Niggles now and then. Your load builds a little slower.' },
  { value: 'high', title: 'Often', text: 'Slower build-up, more recovery weeks and fewer hard sessions.' },
];
const PLACEHOLDER: Record<GoalDistance, string> = { '5k': '24.30', '10k': '51.00', half: '1.55.00', marathon: '4.05.00' };
const TRI_DISTANCES: { value: TriDistance; text: string }[] = [
  { value: 'im703', text: '1.9 km swim · 90 km bike · 21.1 km run' },
  { value: 'im', text: '3.8 km swim · 180 km bike · 42.2 km run' },
];
/** A sensible default race date for an Ironman: the recommended number of weeks, on a Sunday. */
const triDefaultDate = (d: TriDistance, today: string) => addDays(startOfWeek(today), TRI_DEFAULT_WEEKS[d] * 7 - 1);
const num = (t: string) => {
  const v = Number(t.replace(',', '.').trim());
  return t.trim() && Number.isFinite(v) ? v : undefined;
};

export default function OnboardingScreen() {
  // Redraw with the new colours when the scheme changes.
  useScheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ edit?: string }>();
  const existing = useAppStore((s) => s.planInput?.profile);
  const createPlan = useAppStore((s) => s.createPlan);
  const editing = params.edit === '1' && !!existing;
  const today = todayISO();

  const [step, setStep] = useState(0);
  const [program, setProgram] = useState<Program>(existing?.program ?? 'run');
  const [triDist, setTriDist] = useState<TriDistance>(existing?.tri?.distance ?? 'im703');
  const [swims, setSwims] = useState(existing?.tri?.swimsPerWeek ?? 3);
  const [bikes, setBikes] = useState(existing?.tri?.bikesPerWeek ?? 3);
  const [longRideDay, setLongRideDay] = useState<Weekday>(existing?.tri?.longRideDay ?? 5);
  const [swimWeekly, setSwimWeekly] = useState(existing?.tri ? String(existing.tri.swimWeeklyM) : '');
  const [longestSwim, setLongestSwim] = useState(existing?.tri ? String(existing.tri.longestSwimM) : '');
  const [bikeWeekly, setBikeWeekly] = useState(existing?.tri ? String(existing.tri.bikeWeeklyKm) : '');
  // Like FTP and ride speed, the longest ride is shared by Ironman plans and the rides of a running plan.
  const [longestRide, setLongestRide] = useState(
    existing?.tri ? String(existing.tri.longestRideKm) : existing?.crossRides ? String(existing.crossRides.longestKm) : '',
  );
  // FTP and ride speed are shared by Ironman plans and the rides of a running plan.
  const [ftpText, setFtpText] = useState(
    existing?.tri ? String(existing.tri.ftp) : existing?.crossRides?.ftp ? String(existing.crossRides.ftp) : existing?.own?.ftp ? String(existing.own.ftp) : '',
  );
  const [speedText, setSpeedText] = useState(
    existing?.tri
      ? String(existing.tri.rideSpeed)
      : existing?.crossRides
        ? String(existing.crossRides.rideSpeed)
        : existing?.own?.rideSpeed
          ? String(existing.own.rideSpeed)
          : '',
  );
  const [rides, setRides] = useState(existing?.crossRides?.perWeek ?? 0);
  // Own program: the athlete builds every session; setup only asks for (optional) targets.
  const [own, setOwn] = useState(!!existing?.own);
  const [ownBike, setOwnBike] = useState(existing?.own?.bike ?? false);
  const [swimPaceText, setSwimPaceText] = useState(
    existing?.tri ? formatPace(existing.tri.swimPace) : existing?.own?.swimPace ? formatPace(existing.own.swimPace) : '',
  );
  const [goal, setGoal] = useState<GoalDistance>(existing?.program === 'tri' ? 'half' : existing?.goal ?? 'half');
  const [longDay, setLongDay] = useState<Weekday>(existing?.longRunDay ?? 6);
  const [raceDate, setRaceDate] = useState(
    existing && existing.raceDate > addDays(today, MIN_PLAN_DAYS) ? existing.raceDate : defaultRaceDate('half', today, 6),
  );
  const [dateTouched, setDateTouched] = useState(!!existing);
  const [calMonth, setCalMonth] = useState(startOfMonth(raceDate));
  const [eventName, setEventName] = useState(existing?.eventName ?? '');
  const [level, setLevel] = useState<Level>(existing?.level ?? 'intermediate');
  const [runs, setRuns] = useState(existing?.runsPerWeek ?? 4);
  const [triRuns, setTriRuns] = useState(existing?.program === 'tri' ? existing.runsPerWeek : 3);
  const [days, setDays] = useState<Weekday[]>(existing?.availableDays ?? [1, 2, 3, 4, 5, 6]);
  const [wantsDoubles, setWantsDoubles] = useState((existing?.doubleDays.length ?? 0) > 0);
  const [doubleDays, setDoubleDays] = useState<Weekday[]>(existing?.doubleDays ?? []);
  const [risk, setRisk] = useState<InjuryRisk>(existing?.injuryRisk ?? 'moderate');
  const [times, setTimes] = useState<Record<GoalDistance, string>>(() => {
    const t: Record<GoalDistance, string> = { '5k': '', '10k': '', half: '', marathon: '' };
    for (const r of existing?.raceResults ?? []) t[r.distance] = formatClock(r.timeSec);
    return t;
  });
  const [weeklyKm, setWeeklyKm] = useState(existing ? String(existing.currentWeeklyKm) : '');
  const [longestKm, setLongestKm] = useState(existing ? String(existing.longestRunKm) : '');
  const [busy, setBusy] = useState(false);

  const parsedTimes = useMemo(
    () => Object.fromEntries(GOALS.map((g) => [g.value, parseRaceTime(times[g.value], g.value)])) as Record<GoalDistance, number | undefined>,
    [times],
  );
  const weekly = parseKmInput(weeklyKm);
  const longest = parseKmInput(longestKm);
  const tri = program === 'tri';
  const swimW = num(swimWeekly);
  const swimL = num(longestSwim);
  const bikeW = parseKmInput(bikeWeekly);
  const rideL = parseKmInput(longestRide);
  const ftp = num(ftpText);
  const speed = num(speedText);
  const swimPace = parseSwimPace(swimPaceText);
  const sessions = swims + bikes + triRuns;
  // Rides go on days without a run, or swap easy runs (one with 3 runs a week, two with 4 or more).
  const maxRides = Math.min(2, Math.max(0, days.length - runs) + Math.max(0, runs - 2));
  const crossRides = Math.min(rides, maxRides);
  const doublesNeeded = Math.max(0, sessions - days.length);

  const profile: UserProfile = useMemo(
    () => ({
      program,
      own: own
        ? {
            bike: program === 'tri' || ownBike,
            ...(ftp !== undefined && (program === 'tri' || ownBike) && { ftp }),
            ...(speed !== undefined && (program === 'tri' || ownBike) && { rideSpeed: speed }),
            ...(swimPace !== undefined && program === 'tri' && { swimPace }),
          }
        : undefined,
      tri:
        program === 'tri' && !own
          ? {
              distance: triDist,
              swimsPerWeek: swims,
              bikesPerWeek: bikes,
              longRideDay,
              swimWeeklyM: swimW ?? NaN,
              bikeWeeklyKm: bikeW ?? NaN,
              longestSwimM: swimL ?? NaN,
              longestRideKm: rideL ?? NaN,
              ftp: ftp ?? NaN,
              rideSpeed: speed ?? NaN,
              swimPace: swimPace ?? NaN,
            }
          : undefined,
      goal: program === 'tri' ? TRI_RUN_GOAL[triDist] : goal,
      raceDate,
      eventName: eventName.trim() || undefined,
      startDate: today,
      runsPerWeek: program === 'tri' ? triRuns : runs,
      availableDays: [...days].sort((a, b) => a - b),
      longRunDay: longDay,
      crossRides:
        program !== 'tri' && !own && crossRides > 0
          ? { perWeek: crossRides, rideSpeed: speed ?? NaN, longestKm: rideL ?? NaN, ...(ftp !== undefined && { ftp }) }
          : undefined,
      injuryRisk: risk,
      level,
      raceResults: GOALS.map((g) => ({ distance: g.value, timeSec: parsedTimes[g.value] ?? 0 })).filter((r) => r.timeSec > 0),
      currentWeeklyKm: weekly ?? NaN,
      longestRunKm: longest ?? NaN,
      doubleDays: wantsDoubles || (program === 'tri' && doublesNeeded > 0)
        ? doubleDays.filter((d) => days.includes(d) && d !== (program === 'tri' ? longRideDay : longDay)).sort((a, b) => a - b)
        : [],
    }),
    // prettier-ignore
    [own, ownBike, program, triDist, swims, bikes, longRideDay, swimW, bikeW, swimL, rideL, ftp, speed, swimPace, goal, raceDate, eventName, today, runs, triRuns, days, longDay, crossRides, risk, level, parsedTimes, weekly, longest, wantsDoubles, doubleDays, doublesNeeded],
  );

  const weeks = weeksUntil(today, raceDate);
  const maxWeeks = tri ? TRI_MAX_WEEKS : MAX_WEEKS;
  const invalidTimes = GOALS.filter((g) => times[g.value].trim() && !parsedTimes[g.value]);

  const toggleDay = (d: Weekday) => {
    tick();
    const next = days.includes(d) ? days.filter((x) => x !== d) : [...days, d];
    setDays(next);
    if (!next.includes(longDay) && next.length) setLongDay(Math.max(...next) as Weekday);
    if (!next.includes(longRideDay) && next.length > 1) setLongRideDay([...next].sort((a, b) => a - b)[next.length - 2] as Weekday);
  };

  const programStep = {
    title: 'What are you training for?',
    ok: true,
    body: (
      <View style={{ gap: S.sm }}>
        <Choice
          selected={program === 'run'}
          onPress={() => {
            setProgram('run');
            if (!dateTouched) {
              const d = defaultRaceDate(goal, today, longDay);
              setRaceDate(d);
              setCalMonth(startOfMonth(d));
            }
          }}
        >
          <View style={styles.programRow}>
            <Icon name="run" size={28} color={C.ink} />
            <Text style={styles.choiceBig}>Running</Text>
          </View>
          <Txt v="small">5K, 10K, half marathon or marathon</Txt>
        </Choice>
        <Choice
          selected={program === 'tri'}
          onPress={() => {
            setProgram('tri');
            if (!dateTouched) {
              const d = triDefaultDate(triDist, today);
              setRaceDate(d);
              setCalMonth(startOfMonth(d));
            }
          }}
        >
          <View style={styles.programRow}>
            <Icon name="swim" size={28} color={C.ink} />
            <Icon name="bike" size={28} color={C.ink} />
            <Text style={styles.choiceBig}>Ironman</Text>
          </View>
          <Txt v="small">Ironman 70.3 or full Ironman: swim, bike and run</Txt>
        </Choice>
        <Choice
          selected={program === 'hybrid'}
          onPress={() => {
            setProgram('hybrid');
            if (!dateTouched) {
              const d = defaultRaceDate(goal, today, longDay);
              setRaceDate(d);
              setCalMonth(startOfMonth(d));
            }
          }}
        >
          <View style={styles.programRow}>
            <Icon name="run" size={28} color={C.ink} />
            <Icon name="dumbbell" size={28} color={C.ink} />
            <Text style={styles.choiceBig}>Hybrid</Text>
          </View>
          <Txt v="small">A running plan plus your own gym, Hyrox or CrossFit sessions</Txt>
        </Choice>
      </View>
    ),
  };

  const triDistanceStep = {
    title: 'Which distance?',
    ok: true,
    body: (
      <View style={{ gap: S.sm }}>
        {TRI_DISTANCES.map((t) => (
          <Choice
            key={t.value}
            selected={!own && triDist === t.value}
            onPress={() => {
              setOwn(false);
              setTriDist(t.value);
              if (!dateTouched) {
                const d = triDefaultDate(t.value, today);
                setRaceDate(d);
                setCalMonth(startOfMonth(d));
              }
            }}
          >
            <Text style={styles.choiceBig}>{TRI_LABEL[t.value]}</Text>
            <Txt v="small">{t.text}</Txt>
          </Choice>
        ))}
        <Choice selected={own} onPress={() => setOwn(true)}>
          <Text style={styles.choiceBig}>Own program</Text>
          <Txt v="small">Build every session yourself, day by day</Txt>
        </Choice>
      </View>
    ),
  };

  const triSessionsStep = {
    title: 'How many sessions a week?',
    subtitle: 'Per sport. Most Ironman plans use 2–4 of each.',
    ok: true,
    body: (
      <Card pad={false}>
        {(
          [
            ['Swim', 'swim', swims, setSwims, [1, 2, 3, 4, 5]],
            ['Bike', 'bike', bikes, setBikes, [1, 2, 3, 4, 5]],
            ['Run', 'run', triRuns, setTriRuns, [1, 2, 3, 4, 5, 6]],
          ] as const
        ).map(([label, icon, value, set, options], i) => (
          <View key={label} style={[styles.sportRow, i > 0 && styles.timeBorderTop]}>
            <View style={styles.sportLabel}>
              <Icon name={icon} size={22} color={C.ink} />
              <Text style={styles.timeLabel}>{label}</Text>
            </View>
            <View style={styles.smallNumRow}>
              {options.map((n) => (
                <Pressable
                  key={n}
                  onPress={() => {
                    tick();
                    set(n);
                  }}
                  style={[styles.smallNum, value === n && styles.numOn]}
                  accessibilityRole="radio"
                  accessibilityLabel={`${label} ${n} per week`}
                  accessibilityState={{ selected: value === n }}
                >
                  <Text style={[styles.smallNumText, value === n && { color: C.onInk }]}>{n}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ))}
        <View style={[styles.sportRow, styles.timeBorderTop]}>
          <Txt v="small">{sessions} sessions a week</Txt>
        </View>
      </Card>
    ),
  };

  const triDaysStep = {
    title: 'Which days can you train?',
    subtitle: 'Days you leave out are rest days.',
    ok: days.length >= 3,
    body: (
      <View>
        <View style={styles.dayRow}>
          {ALL_DAYS.map((d) => (
            <DayTile key={d} label={WEEKDAY_SHORT[d]} selected={days.includes(d)} onPress={() => toggleDay(d)} />
          ))}
        </View>
        <Txt v="small" style={{ marginTop: S.lg }}>
          {days.length} training days, {7 - days.length} rest {7 - days.length === 1 ? 'day' : 'days'}
          {doublesNeeded > 0 ? `. ${sessions} sessions will need ${doublesNeeded} double ${doublesNeeded === 1 ? 'day' : 'days'}.` : ''}
        </Txt>
      </View>
    ),
  };

  const triLongDaysStep = {
    title: 'Long ride and long run',
    subtitle: 'Most athletes ride long on Saturday and run long on Sunday.',
    ok: days.includes(longRideDay) && days.includes(longDay) && longRideDay !== longDay,
    body: (
      <View style={{ gap: S.lg }}>
        {(
          [
            ['Long ride', longRideDay, setLongRideDay],
            ['Long run', longDay, setLongDay],
          ] as const
        ).map(([label, value, set]) => (
          <View key={label}>
            <Text style={[styles.timeLabel, { marginBottom: S.sm }]}>{label}</Text>
            <View style={styles.dayRow}>
              {ALL_DAYS.map((d) => (
                <DayTile
                  key={d}
                  label={WEEKDAY_SHORT[d]}
                  selected={value === d}
                  disabled={!days.includes(d)}
                  onPress={() => {
                    tick();
                    set(d);
                  }}
                />
              ))}
            </View>
          </View>
        ))}
        {longRideDay === longDay ? (
          <Note icon="information-outline" color={C.warn}>
            Pick different days for the long ride and the long run.
          </Note>
        ) : (
          <Txt v="small">
            Long rides on {WEEKDAY_LONG[longRideDay]}, long runs on {WEEKDAY_LONG[longDay]}
          </Txt>
        )}
      </View>
    ),
  };

  const triCurrentStep = {
    title: 'How much do you train now?',
    subtitle: 'Your plan starts from here. The longest sessions are from the last 90 days.',
    ok:
      swimW !== undefined && swimL !== undefined && swimL >= 200 &&
      bikeW !== undefined && rideL !== undefined && rideL >= 10 &&
      weekly !== undefined && longest !== undefined && longest >= 3,
    body: (
      <View style={{ gap: S.md }}>
        <Card pad={false}>
          <SportHead icon="swim" label="Swim" />
          <KmField label="Metres per week" hint="Average of the last few weeks" value={swimWeekly} onChange={setSwimWeekly} placeholder="4000" unit="m" />
          <View style={styles.timeBorder} />
          <KmField label="Longest swim" hint="In the last 90 days" value={longestSwim} onChange={setLongestSwim} placeholder="2000" unit="m" />
        </Card>
        <Card pad={false}>
          <SportHead icon="bike" label="Bike" />
          <KmField label="Kilometres per week" hint="Average of the last few weeks" value={bikeWeekly} onChange={setBikeWeekly} placeholder="120" />
          <View style={styles.timeBorder} />
          <KmField label="Longest ride" hint="In the last 90 days" value={longestRide} onChange={setLongestRide} placeholder="70" />
        </Card>
        <Card pad={false}>
          <SportHead icon="run" label="Run" />
          <KmField label="Kilometres per week" hint="Average of the last few weeks" value={weeklyKm} onChange={setWeeklyKm} placeholder="25" />
          <View style={styles.timeBorder} />
          <KmField label="Longest run" hint="In the last 90 days" value={longestKm} onChange={setLongestKm} placeholder="14" />
        </Card>
        {longest !== undefined && longest >= 3 && rideL !== undefined && rideL >= 10 ? (
          <Note icon="trending-up">
            Long runs grow at most 10 % per 90 days (up to {formatKm(longestRunCap({ ...profile, longestRunKm: longest }, today))} at first). Long rides and swims are
            lower-impact and grow at most 10 % every two weeks (rides up to {formatKm(growthCap(rideL, 20, today, today, RIDE_SWIM_PERIOD_DAYS))} at first).
          </Note>
        ) : null}
      </View>
    ),
  };

  const css = swimPace ? cssFrom(swimPace) : undefined;
  const triFitnessStep = {
    title: 'Bike and swim fitness',
    subtitle: 'Bike sessions use power from your FTP. Swim paces are set from your usual pace.',
    ok: ftp !== undefined && ftp >= 60 && ftp <= 600 && speed !== undefined && speed >= 12 && speed <= 50 && swimPace !== undefined,
    body: (
      <View style={{ gap: S.md }}>
        <Card pad={false}>
          <SportHead icon="bike" label="Bike" />
          <KmField label="FTP" hint="Power you could hold for about an hour" value={ftpText} onChange={setFtpText} placeholder="230" unit="W" />
          <View style={styles.timeBorder} />
          <KmField label="Usual ride speed" hint="Average on easy or long rides" value={speedText} onChange={setSpeedText} placeholder="28" unit="km/h" />
        </Card>
        <Card pad={false}>
          <SportHead icon="swim" label="Swim" />
          <View style={styles.timeRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.timeLabel}>Usual pace</Text>
              {swimPace ? (
                <Txt v="caption" color={C.success}>
                  Reads as {formatPace(swimPace)} /100 m
                </Txt>
              ) : swimPaceText.trim() ? (
                <Txt v="caption" color={C.danger}>
                  Type it like 1:55, 1.55 or 155
                </Txt>
              ) : (
                <Txt v="caption">Per 100 m, as you normally swim</Txt>
              )}
            </View>
            <View style={styles.kmWrap}>
              <TextInput
                value={swimPaceText}
                onChangeText={setSwimPaceText}
                onBlur={() => swimPace && setSwimPaceText(formatPace(swimPace))}
                placeholder="1.55"
                placeholderTextColor={C.faint}
                keyboardType="decimal-pad"
                style={styles.kmInput}
                accessibilityLabel="Usual swim pace"
              />
              <Text style={styles.kmUnit}>/100</Text>
            </View>
          </View>
        </Card>
        {ftp && speed && css ? (
          <Note icon="information-outline">
            Endurance rides at {wattsFor({ ftp, distance: triDist }, 'pEndurance')} W, race power {wattsFor({ ftp, distance: triDist }, 'pRace')} W. CSS pace{' '}
            {formatPace(css)} /100 m.
          </Note>
        ) : null}
      </View>
    ),
  };

  // Recent race times: needed for a generated plan, optional for an own program.
  const timesCard = (
        <Card pad={false}>
          {GOALS.map((g, i) => {
            const parsed = parsedTimes[g.value];
            const bad = invalidTimes.some((x) => x.value === g.value);
            return (
              <View key={g.value} style={[styles.timeRow, i > 0 && styles.timeBorderTop]}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.timeLabel}>{g.big}</Text>
                  {parsed ? (
                    <Txt v="caption" color={C.success}>
                      Reads as {formatClock(parsed)}
                    </Txt>
                  ) : bad ? (
                    <Txt v="caption" color={C.danger}>
                      Not a {g.big} time we can read
                    </Txt>
                  ) : null}
                </View>
                <TextInput
                  value={times[g.value]}
                  onChangeText={(t) => setTimes({ ...times, [g.value]: t })}
                  onBlur={() => parsed && setTimes((cur) => ({ ...cur, [g.value]: formatClock(parsed) }))}
                  placeholder={PLACEHOLDER[g.value]}
                  placeholderTextColor={C.faint}
                  keyboardType="decimal-pad"
                  autoCorrect={false}
                  style={[styles.fieldInput, bad && { borderColor: C.danger }]}
                  accessibilityLabel={`${g.big} time`}
                />
              </View>
            );
          })}
        </Card>
  );

  const hybrid = program === 'hybrid';
  const runSteps = [
    {
      title: hybrid ? 'Which race is your running plan for?' : 'Which race?',
      subtitle: hybrid ? 'The app plans your running. You add your own gym, Hyrox or CrossFit sessions, or build everything yourself.' : undefined,
      ok: true,
      body: (
        <View style={{ gap: S.sm }}>
          {GOALS.map((g) => (
            <Choice
              key={g.value}
              selected={!own && goal === g.value}
              onPress={() => {
                setOwn(false);
                setGoal(g.value);
                if (!dateTouched) {
                  const d = defaultRaceDate(g.value, today, longDay);
                  setRaceDate(d);
                  setCalMonth(startOfMonth(d));
                }
              }}
            >
              <Text style={styles.choiceBig}>{g.big}</Text>
              <Txt v="small">{g.text}</Txt>
            </Choice>
          ))}
          <Choice selected={own} onPress={() => setOwn(true)}>
            <Text style={styles.choiceBig}>Own program</Text>
            <Txt v="small">{hybrid ? 'An empty plan: build every run and gym session yourself' : 'Build every session yourself, day by day'}</Txt>
          </Choice>
        </View>
      ),
    },
    {
      title: 'When is your race?',
      subtitle: 'Pick the day of your race or event. The plan counts down to it.',
      ok: diffDays(today, raceDate) >= MIN_PLAN_DAYS,
      body: (
        <View style={{ gap: S.md }}>
          <View style={styles.inputWrap}>
            <Icon name="flag-checkered" size={20} color={C.ink2} />
            <TextInput
              value={eventName}
              onChangeText={setEventName}
              placeholder={tri ? 'Race name, e.g. Ironman 70.3 Elsinore' : goal === 'marathon' ? 'Race name, e.g. Copenhagen Marathon' : 'Race name (optional)'}
              placeholderTextColor={C.ink3}
              style={styles.input}
              accessibilityLabel="Race name"
              returnKeyType="done"
            />
          </View>
          <Card>
            <DatePicker
              value={raceDate}
              onChange={(d) => {
                setRaceDate(d);
                setDateTouched(true);
              }}
              minDate={addDays(today, MIN_PLAN_DAYS)}
              month={calMonth}
              onMonthChange={setCalMonth}
            />
          </Card>
          <View style={styles.dateSummary}>
            <Text style={styles.dateWeeks}>{weeks}</Text>
            <View style={{ flex: 1 }}>
              <Txt v="title">weeks of training</Txt>
              <Txt v="small">Race day {formatLongDate(raceDate)}</Txt>
            </View>
          </View>
          {weeks < (tri ? TRI_MIN_WEEKS[triDist] : MIN_WEEKS[goal]) ? (
            <Note icon="information-outline" color={C.warn}>
              We recommend at least {tri ? TRI_MIN_WEEKS[triDist] : MIN_WEEKS[goal]} weeks for {tri ? `an ${TRI_LABEL[triDist]}` : `a ${RACE_LABEL[goal].toLowerCase()}`}. The plan will be compressed.
            </Note>
          ) : null}
          {weeks > maxWeeks ? (
            <Note icon="information-outline">
              Your race is more than {maxWeeks} weeks away, so structured training starts {maxWeeks} weeks before it.
            </Note>
          ) : null}
        </View>
      ),
    },
    {
      title: 'What is your level?',
      subtitle: 'This sets how big and how hard the sessions are.',
      ok: true,
      body: (
        <View style={{ gap: S.sm }}>
          {LEVELS.map((l, i) => (
            <Choice key={l.value} selected={level === l.value} onPress={() => setLevel(l.value)}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
                <Text style={styles.choiceBig}>{LEVEL_LABEL[l.value]}</Text>
                <LevelMeter n={i + 1} />
              </View>
              <Txt v="small">{tri ? TRI_LEVEL_TEXT[l.value] : l.text}</Txt>
            </Choice>
          ))}
        </View>
      ),
    },
    {
      title: 'How many days a week do you want to run?',
      ok: true,
      body: (
        <View style={styles.numRow}>
          {[2, 3, 4, 5, 6].map((n) => (
            <Pressable
              key={n}
              onPress={() => {
                tick();
                setRuns(n);
              }}
              style={[styles.num, runs === n && styles.numOn]}
              accessibilityRole="radio"
              accessibilityState={{ selected: runs === n }}
            >
              <Text style={[styles.numText, runs === n && { color: C.onInk }]}>{n}</Text>
            </Pressable>
          ))}
        </View>
      ),
    },
    {
      title: 'Which days are you available?',
      subtitle: `Pick at least ${runs}. Runs are spread out so you rarely run hard two days in a row.`,
      ok: days.length >= runs,
      body: (
        <View>
          <View style={styles.dayRow}>
            {ALL_DAYS.map((d) => (
              <DayTile key={d} label={WEEKDAY_SHORT[d]} selected={days.includes(d)} onPress={() => toggleDay(d)} />
            ))}
          </View>
          <Txt v="small" style={{ marginTop: S.lg }}>
            {days.length} {days.length === 1 ? 'day' : 'days'} selected
          </Txt>
        </View>
      ),
    },
    {
      title: 'Which day for your long run?',
      ok: days.includes(longDay),
      body: (
        <View>
          <View style={styles.dayRow}>
            {ALL_DAYS.map((d) => (
              <DayTile
                key={d}
                label={WEEKDAY_SHORT[d]}
                selected={longDay === d}
                disabled={!days.includes(d)}
                onPress={() => {
                  tick();
                  setLongDay(d);
                  if (!dateTouched) {
                    const r = defaultRaceDate(goal, today, d);
                    setRaceDate(r);
                    setCalMonth(startOfMonth(r));
                  }
                }}
              />
            ))}
          </View>
          <Txt v="small" style={{ marginTop: S.lg }}>
            Long runs on {WEEKDAY_LONG[longDay]}
          </Txt>
        </View>
      ),
    },
    {
      title: 'Do you want bike workouts?',
      subtitle: 'Easy rides go on days you don\'t run: aerobic work with less pounding. If every day you picked is a run day, a ride takes the place of an easy run.',
      ok:
        crossRides === 0 ||
        (rideL !== undefined &&
          speed !== undefined && speed >= 12 && speed <= 50 && (ftpText.trim() ? ftp !== undefined && ftp >= 60 && ftp <= 600 : true)),
      body: (
        <View style={{ gap: S.sm }}>
          <Choice selected={crossRides === 0} onPress={() => setRides(0)}>
            <Txt v="h2">No, running only</Txt>
          </Choice>
          {[1, 2]
            .filter((n) => n <= maxRides)
            .map((n) => (
              <Choice key={n} selected={crossRides === n} onPress={() => setRides(n)}>
                <Txt v="h2">Yes, {n === 1 ? 'one ride' : 'two rides'} a week</Txt>
                <Txt v="small">{n === 1 ? 'One easy ride a week' : 'Two easy rides a week'}</Txt>
              </Choice>
            ))}
          {maxRides === 0 ? (
            <Note icon="information-outline">Every day you picked is a run day, and with 2 runs both are key sessions. Add a day you are available to make room for a ride.</Note>
          ) : null}
          {crossRides > 0 ? (
            <Card pad={false} style={{ marginTop: S.md }}>
              <SportHead icon="bike" label="Bike" />
              <KmField label="Longest ride" hint="In the last 90 days. 0 if none." value={longestRide} onChange={setLongestRide} placeholder="30" />
              <View style={styles.timeBorder} />
              <KmField label="Usual ride speed" hint="Average on easy rides" value={speedText} onChange={setSpeedText} placeholder="25" unit="km/h" />
              <View style={styles.timeBorder} />
              <KmField label="FTP (optional)" hint="With a power meter. Leave empty to ride by feel." value={ftpText} onChange={setFtpText} placeholder="200" unit="W" />
            </Card>
          ) : null}
          {crossRides > 0 ? (
            <Txt v="small" style={{ marginTop: S.sm }}>
              Each ride lasts about twice as long as an easy run ({RIDE_MIN_MIN} min to {RIDE_MAX_MIN / 60} h){ftp ? `, at ${Math.round((ftp * 0.68) / 5) * 5} W` : ', at an easy, chatty effort'}.
              {rideL !== undefined
                ? ` Rides grow at most 10 % every two weeks from your longest ride, so they start at up to ${formatKm(
                    Math.floor(growthCap(rideL, RIDE_FLOOR_KM, today, today, RIDE_SWIM_PERIOD_DAYS)),
                  )}.`
                : ''}
            </Txt>
          ) : null}
        </View>
      ),
    },
    {
      title: 'Do you want double days?',
      subtitle: 'A double day has a morning session and a short, easy run in the evening.',
      ok: !wantsDoubles || profile.doubleDays.length > 0,
      body: (
        <View style={{ gap: S.sm }}>
          <Choice selected={!wantsDoubles} onPress={() => setWantsDoubles(false)}>
            <Txt v="h2">No, one {crossRides > 0 ? 'session' : 'run'} a day</Txt>
          </Choice>
          <Choice selected={wantsDoubles} onPress={() => setWantsDoubles(true)}>
            <Txt v="h2">Yes, morning and evening</Txt>
            <Txt v="small">Choose the days you have time for both</Txt>
          </Choice>
          {wantsDoubles ? (
            <View style={{ marginTop: S.md }}>
              <View style={styles.dayRow}>
                {ALL_DAYS.map((d) => (
                  <DayTile
                    key={d}
                    label={WEEKDAY_SHORT[d]}
                    selected={doubleDays.includes(d) && days.includes(d) && d !== longDay}
                    disabled={!days.includes(d) || d === longDay}
                    onPress={() => {
                      tick();
                      setDoubleDays(doubleDays.includes(d) ? doubleDays.filter((x) => x !== d) : [...doubleDays, d]);
                    }}
                  />
                ))}
              </View>
              <Txt v="small" style={{ marginTop: S.lg }}>
                {profile.doubleDays.length
                  ? `Double days: ${profile.doubleDays.map((d) => WEEKDAY_LONG[d]).join(', ')}. Your long-run day stays a single run.`
                  : `Tap the days that can take two ${crossRides > 0 ? 'sessions' : 'runs'}.`}
              </Txt>
            </View>
          ) : null}
        </View>
      ),
    },
    {
      title: 'How prone are you to injuries?',
      ok: true,
      body: (
        <View style={{ gap: S.sm }}>
          {RISKS.map((o) => (
            <Choice key={o.value} selected={risk === o.value} onPress={() => setRisk(o.value)}>
              <Txt v="h2">{o.title}</Txt>
              <Txt v="small">{o.text}</Txt>
            </Choice>
          ))}
        </View>
      ),
    },
    {
      title: 'How much are you running now?',
      subtitle: 'Your plan starts from here, so be honest rather than hopeful.',
      ok: weekly !== undefined && weekly >= 0 && longest !== undefined && longest >= 3,
      body: (
        <View style={{ gap: S.md }}>
          <Card pad={false}>
            <KmField label="Kilometres per week" hint="Average of the last few weeks" value={weeklyKm} onChange={setWeeklyKm} placeholder="25" />
            <View style={styles.timeBorder} />
            <KmField label="Longest run" hint="In the last 90 days" value={longestKm} onChange={setLongestKm} placeholder="14" />
          </Card>
          {longest !== undefined && longest >= 3 ? (
            <Note icon="trending-up">
              Long runs grow at most 10 % per 90 days. Your longest run in the first 90 days will be up to{' '}
              {formatKm(longestRunCap({ ...profile, longestRunKm: longest }, today))}.
            </Note>
          ) : longest !== undefined && longestKm.trim() ? (
            <Note icon="information-outline" color={C.warn}>
              Enter at least 3 km.
            </Note>
          ) : null}
        </View>
      ),
    },
    {
      title: tri ? 'What are your current run times?' : 'What are your current times?',
      subtitle: 'Recent races or hard efforts. One is enough. Type it any way: 1.36.00, 1:36 or 13600.',
      ok: profile.raceResults.length > 0 && invalidTimes.length === 0,
      body: timesCard,
    },
  ];
  const triSteps = [
    triDistanceStep,
    {
      title: 'When is your race?',
      subtitle: 'Pick the day of your race or event. The plan counts down to it.',
      ok: diffDays(today, raceDate) >= MIN_PLAN_DAYS,
      body: (
        <View style={{ gap: S.md }}>
          <View style={styles.inputWrap}>
            <Icon name="flag-checkered" size={20} color={C.ink2} />
            <TextInput
              value={eventName}
              onChangeText={setEventName}
              placeholder={tri ? 'Race name, e.g. Ironman 70.3 Elsinore' : goal === 'marathon' ? 'Race name, e.g. Copenhagen Marathon' : 'Race name (optional)'}
              placeholderTextColor={C.ink3}
              style={styles.input}
              accessibilityLabel="Race name"
              returnKeyType="done"
            />
          </View>
          <Card>
            <DatePicker
              value={raceDate}
              onChange={(d) => {
                setRaceDate(d);
                setDateTouched(true);
              }}
              minDate={addDays(today, MIN_PLAN_DAYS)}
              month={calMonth}
              onMonthChange={setCalMonth}
            />
          </Card>
          <View style={styles.dateSummary}>
            <Text style={styles.dateWeeks}>{weeks}</Text>
            <View style={{ flex: 1 }}>
              <Txt v="title">weeks of training</Txt>
              <Txt v="small">Race day {formatLongDate(raceDate)}</Txt>
            </View>
          </View>
          {weeks < (tri ? TRI_MIN_WEEKS[triDist] : MIN_WEEKS[goal]) ? (
            <Note icon="information-outline" color={C.warn}>
              We recommend at least {tri ? TRI_MIN_WEEKS[triDist] : MIN_WEEKS[goal]} weeks for {tri ? `an ${TRI_LABEL[triDist]}` : `a ${RACE_LABEL[goal].toLowerCase()}`}. The plan will be compressed.
            </Note>
          ) : null}
          {weeks > maxWeeks ? (
            <Note icon="information-outline">
              Your race is more than {maxWeeks} weeks away, so structured training starts {maxWeeks} weeks before it.
            </Note>
          ) : null}
        </View>
      ),
    },
    {
      title: 'What is your level?',
      subtitle: 'This sets how big and how hard the sessions are.',
      ok: true,
      body: (
        <View style={{ gap: S.sm }}>
          {LEVELS.map((l, i) => (
            <Choice key={l.value} selected={level === l.value} onPress={() => setLevel(l.value)}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
                <Text style={styles.choiceBig}>{LEVEL_LABEL[l.value]}</Text>
                <LevelMeter n={i + 1} />
              </View>
              <Txt v="small">{tri ? TRI_LEVEL_TEXT[l.value] : l.text}</Txt>
            </Choice>
          ))}
        </View>
      ),
    },
    triSessionsStep,
    triDaysStep,
    triLongDaysStep,
    {
      title: 'Double days',
      subtitle: 'A double day has a morning and an evening session, for example a swim and a run.',
      ok: profile.doubleDays.length >= doublesNeeded && (!wantsDoubles || doublesNeeded > 0 || profile.doubleDays.length > 0),
      body: (
        <View style={{ gap: S.sm }}>
          {doublesNeeded > 0 ? (
            <Note icon="information-outline" color={C.warn}>
              {sessions} sessions on {days.length} days needs at least {doublesNeeded} double {doublesNeeded === 1 ? 'day' : 'days'}. Pick them below.
            </Note>
          ) : (
            <>
              <Choice selected={!wantsDoubles} onPress={() => setWantsDoubles(false)}>
                <Txt v="h2">No, one session a day</Txt>
              </Choice>
              <Choice selected={wantsDoubles} onPress={() => setWantsDoubles(true)}>
                <Txt v="h2">Yes, morning and evening</Txt>
                <Txt v="small">Choose the days you have time for two sessions</Txt>
              </Choice>
            </>
          )}
          {wantsDoubles || doublesNeeded > 0 ? (
            <View style={{ marginTop: S.md }}>
              <View style={styles.dayRow}>
                {ALL_DAYS.map((d) => (
                  <DayTile
                    key={d}
                    label={WEEKDAY_SHORT[d]}
                    selected={doubleDays.includes(d) && days.includes(d) && d !== longRideDay}
                    disabled={!days.includes(d) || d === longRideDay}
                    onPress={() => {
                      tick();
                      setDoubleDays(doubleDays.includes(d) ? doubleDays.filter((x) => x !== d) : [...doubleDays, d]);
                    }}
                  />
                ))}
              </View>
              <Txt v="small" style={{ marginTop: S.lg }}>
                {profile.doubleDays.length
                  ? `Double days: ${profile.doubleDays.map((d) => WEEKDAY_LONG[d]).join(', ')}. Your long-ride day stays a single session.`
                  : 'Tap the days that can take two sessions.'}
              </Txt>
            </View>
          ) : null}
        </View>
      ),
    },
    {
      title: 'How prone are you to injuries?',
      ok: true,
      body: (
        <View style={{ gap: S.sm }}>
          {RISKS.map((o) => (
            <Choice key={o.value} selected={risk === o.value} onPress={() => setRisk(o.value)}>
              <Txt v="h2">{o.title}</Txt>
              <Txt v="small">{o.text}</Txt>
            </Choice>
          ))}
        </View>
      ),
    },
    triCurrentStep,
    triFitnessStep,
    {
      title: tri ? 'What are your current run times?' : 'What are your current times?',
      subtitle: 'Recent races or hard efforts. One is enough. Type it any way: 1.36.00, 1:36 or 13600.',
      ok: profile.raceResults.length > 0 && invalidTimes.length === 0,
      body: timesCard,
    },
  ];
  const ownBikeStep = {
    title: 'Do you want bike workouts?',
    subtitle: 'Choose whether + Add offers rides as well as runs.',
    ok: true,
    body: (
      <View style={{ gap: S.sm }}>
        <Choice selected={!ownBike} onPress={() => setOwnBike(false)}>
          <Txt v="h2">No</Txt>
        </Choice>
        <Choice selected={ownBike} onPress={() => setOwnBike(true)}>
          <Txt v="h2">Yes</Txt>
        </Choice>
      </View>
    ),
  };
  const bikeOk = (!ftpText.trim() || (ftp !== undefined && ftp >= 60 && ftp <= 600)) && (!speedText.trim() || (speed !== undefined && speed >= 12 && speed <= 50));
  const ownTargetsStep = {
    title: 'Your paces (optional)',
    subtitle: 'They suggest targets when you build a session. Skip anything you don\'t know: those steps are done by feel, or you type the target.',
    ok: invalidTimes.length === 0 && bikeOk && (!tri || !swimPaceText.trim() || swimPace !== undefined),
    body: (
      <View style={{ gap: S.md }}>
        <View>
          <SportHead icon="run" label="Run: a recent race or hard effort" />
          {timesCard}
        </View>
        {tri || ownBike ? (
          <Card pad={false}>
            <SportHead icon="bike" label="Bike" />
            <KmField label="FTP" hint="Power you could hold for about an hour" value={ftpText} onChange={setFtpText} placeholder="230" unit="W" />
            <View style={styles.timeBorder} />
            <KmField label="Usual ride speed" hint="For ride times" value={speedText} onChange={setSpeedText} placeholder="28" unit="km/h" />
          </Card>
        ) : null}
        {tri ? (
          <Card pad={false}>
            <SportHead icon="swim" label="Swim" />
            <KmField label="Usual pace" hint="Per 100 m, e.g. 1.55" value={swimPaceText} onChange={setSwimPaceText} placeholder="1.55" unit="/100 m" />
          </Card>
        ) : null}
      </View>
    ),
  };

  const steps: { title: string; subtitle?: string; ok: boolean; body: ReactNode }[] = [
    programStep,
    ...(own ? (tri ? [triDistanceStep, ownTargetsStep] : [runSteps[0], ownBikeStep, ownTargetsStep]) : tri ? triSteps : runSteps),
    {
      title: 'Your plan is ready',
      ok: validateProfile(profile).length === 0,
      body: <Summary profile={profile} />,
    },
  ];

  const current = steps[step];
  const last = step === steps.length - 1;

  const finish = async () => {
    setBusy(true);
    try {
      if (editing) await clearWatchCalendar();
      createPlan(profile);
      router.replace('/');
      if (useAppStore.getState().watch.connected) syncWatch().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.top}>
          {step > 0 || editing ? (
            <Pressable onPress={() => (step > 0 ? setStep(step - 1) : router.back())} hitSlop={12} accessibilityLabel="Back" style={styles.back}>
              <Icon name="chevron-left" size={26} color={C.ink} />
            </Pressable>
          ) : (
            <View style={styles.back} />
          )}
          <View style={styles.progress}>
            {steps.map((_, i) => (
              <View key={i} style={[styles.progressSeg, i <= step && { backgroundColor: C.ink }]} />
            ))}
          </View>
        </View>

        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <Text style={styles.title}>{current.title}</Text>
          {current.subtitle ? (
            <Txt v="bodyReg" style={{ marginTop: S.sm }}>
              {current.subtitle}
            </Txt>
          ) : null}
          <View style={{ marginTop: S.xl }}>{current.body}</View>
        </ScrollView>

        <View style={styles.footer}>
          <Button
            title={last ? (editing ? 'Rebuild my plan' : 'Start training') : 'Continue'}
            onPress={() => {
              tick();
              if (last) finish();
              else setStep(step + 1);
            }}
            disabled={!current.ok}
            loading={busy}
          />
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** "Tue", "Tue & Thu", "Tue, Wed & Thu". */
function andList(items: string[]): string {
  return items.length <= 2 ? items.join(' & ') : `${items.slice(0, -1).join(', ')} & ${items[items.length - 1]}`;
}

/** Where a running plan's easy rides go: on days without a run, or in place of easy runs when there are too few. */
function rideDays(profile: UserProfile, rides: number): string {
  const free = profile.availableDays.length - profile.runsPerWeek;
  return free >= rides ? 'on days without a run' : free > 0 ? 'on your free day and in place of an easy run' : 'in place of easy runs';
}

function Summary({ profile }: { profile: UserProfile }) {
  const errors = validateProfile(profile);
  const plan = useMemo(() => (errors.length ? undefined : generatePlan(profile)), [profile, errors.length]);
  if (profile.own && !errors.length) {
    return (
      <Card>
        <Txt v="h2">An empty calendar, ready for you</Txt>
        <Txt v="bodyReg" style={{ marginTop: S.sm }}>
          Tap + Add on any day in the Plan tab (or Add session in the Calendar), pick {profile.program === 'tri'
            ? 'swim, bike or run'
            : profile.program === 'hybrid'
              ? profile.own.bike ? 'run, bike or gym' : 'run or gym'
              : profile.own.bike ? 'run or bike' : 'a run type'}
          , and adjust the ready-made session.{profile.program === 'hybrid' ? ' Gym sessions start from Strength, Hyrox or CrossFit templates.' : ''}
        </Txt>
      </Card>
    );
  }
  if (plan && profile.program === 'tri') return <TriSummary profile={plan.profile} plan={plan} />;
  if (!plan) {
    return (
      <Card>
        {errors.map((e) => (
          <Txt key={e} v="small" color={C.danger}>
            {e}
          </Txt>
        ))}
      </Card>
    );
  }
  const v = plan.baseVdot;
  const est = predictRaceSeconds(plan.baseVdot + plan.vdotGain, RACE_METERS[profile.goal]);
  const kms = plan.weeks.map((w) => w.targetKm);
  const longest = Math.max(...plan.workouts.filter((w) => w.type !== 'race' && isRunSession(w)).map((w) => w.distanceKm));
  const raceKm = RACE_METERS[profile.goal] / 1000;
  const paces: [string, number][] = [
    ['Easy', paceRangeForZone('easy', v)!.target],
    ['Tempo', paceRangeForZone('threshold', v)!.target],
    ['Intervals', paceRangeForZone('interval', v)!.target],
    [`${RACE_LABEL[profile.goal]} pace`, paceRangeForZone(goalZone(profile.goal), v)!.target],
  ];
  const facts: [string, string][] = [
    ['Level', LEVEL_LABEL[profile.level]],
    ['Weekly volume', `${kms[0]} → ${Math.max(...kms)} km`],
    ['Longest training run', formatKm(longest)],
    [
      'Runs per week',
      `${profile.runsPerWeek}${profile.doubleDays.length ? `, doubles on ${andList(profile.doubleDays.map((d) => WEEKDAY_SHORT[d]))}` : ''}`,
    ],
    ...(profile.crossRides ? [['Rides per week', `${profile.crossRides.perWeek}, easy, ${rideDays(profile, profile.crossRides.perWeek)}`] as [string, string]] : []),
  ];
  return (
    <View style={{ gap: S.md }}>
      <View style={styles.estCard}>
        <Txt v="small" color="rgba(255,255,255,0.65)">
          {profile.eventName || RACE_LABEL[profile.goal]}, estimated finish
        </Txt>
        <Text style={styles.estTime}>{formatClock(est)}</Text>
        <Txt v="small" color="rgba(255,255,255,0.65)">
          {formatLongDate(plan.raceDate)}
        </Txt>
      </View>
      <PlanOverview plan={plan} statusOf={() => 'planned'} doneKmOf={() => 0} filter="all" />
      <Card>
        {facts.map(([k, val]) => (
          <View key={k} style={styles.paceRow}>
            <Txt v="body" color={C.ink2}>
              {k}
            </Txt>
            <Txt v="label">{val}</Txt>
          </View>
        ))}
      </Card>
      {(profile.goal === 'half' || profile.goal === 'marathon') && longest < raceKm * 0.7 ? (
        <Note icon="information-outline" color={C.warn}>
          Because long runs grow at most 10 % per 90 days, your longest training run is {formatKm(longest)} before a{' '}
          {formatKm(raceKm)} race.
        </Note>
      ) : null}
      <Card>
        <Txt v="h2" style={{ marginBottom: S.sm }}>
          Starting paces
        </Txt>
        {paces.map(([k, p]) => (
          <View key={k} style={styles.paceRow}>
            <Txt v="body" color={C.ink2}>
              {k}
            </Txt>
            <Text style={styles.paceVal}>
              {formatPace(p)}
              <Text style={styles.paceUnit}> /km</Text>
            </Text>
          </View>
        ))}
      </Card>
      {profile.program === 'hybrid' ? (
        <Note icon="information-outline">
          Add your gym, Hyrox and CrossFit sessions with Add session in the Plan tab. On a run day the session becomes that day’s second session. Use Repeat weekly to fill the plan. The easy runs in the days after a session get shorter to make room for its cardio load.
        </Note>
      ) : null}
    </View>
  );
}

function TriSummary({ profile, plan }: { profile: UserProfile; plan: ReturnType<typeof generatePlan> }) {
  const t = profile.tri!;
  const css = cssFrom(t.swimPace);
  const ctx = { distance: t.distance, ftp: t.ftp, rideSpeed: t.rideSpeed, css };
  const est = triEstimate({ ...ctx, vdot: plan.baseVdot + plan.vdotGain });
  const hours = plan.weeks.map((w) => w.hours ?? 0);
  /** Longest single session of a sport, km (sum of its distance steps in one workout, repeats included). */
  const longestOf = (sport: 'bike' | 'run' | 'swim') =>
    Math.max(
      0,
      ...plan.workouts
        .filter((w) => w.type !== 'race')
        .map((w) =>
          w.blocks.reduce((a, b) => {
            const steps = b.kind === 'step' ? [b] : b.steps;
            const times = b.kind === 'step' ? 1 : b.count;
            const m = steps.reduce((x, st) => x + ((st.sport ?? 'run') === sport && st.duration.kind === 'distance' ? st.duration.meters : 0), 0);
            return a + m * times;
          }, 0),
        ),
    ) / 1000;
  const longRun = longestOf('run');
  const facts: [string, string][] = [
    ['Level', LEVEL_LABEL[profile.level]],
    ['Weekly training', `${hours[0]} → ${Math.max(...hours)} h`],
    ['Longest swim', `${Math.round(longestOf('swim') * 1000)} m`],
    ['Longest ride', formatKm(Math.round(longestOf('bike')))],
    ['Longest run', formatKm(longRun)],
    [
      'Sessions per week',
      `${t.swimsPerWeek} swim · ${t.bikesPerWeek} bike · ${profile.runsPerWeek} run${profile.doubleDays.length ? `, doubles on ${andList(profile.doubleDays.map((d) => WEEKDAY_SHORT[d]))}` : ''}`,
    ],
  ];
  const targets: [string, string][] = [
    ['Swim, CSS pace', `${formatPace(css)} /100 m`],
    ['Swim, race pace', `${formatPace(swimPaceFor(ctx, 'sRace'))} /100 m`],
    ['Bike, endurance', `${wattsFor(ctx, 'pEndurance')} W`],
    ['Bike, race power', `${wattsFor(ctx, 'pRace')} W`],
    ['Run, race pace', `${formatPace(triRunPace(plan.baseVdot, t.distance))} /km`],
  ];
  const legs: [string, number][] = [
    ['Swim', est.swim],
    ['Bike', est.bike],
    ['Run', est.run],
  ];
  return (
    <View style={{ gap: S.md }}>
      <View style={styles.estCard}>
        <Txt v="small" color="rgba(255,255,255,0.65)">
          {profile.eventName || TRI_LABEL[t.distance]}, estimated finish
        </Txt>
        <Text style={styles.estTime}>{formatClock(Math.round(est.total))}</Text>
        <View style={styles.legRow}>
          {legs.map(([k, v]) => (
            <View key={k} style={styles.legCell}>
              <Txt v="caption" color="rgba(255,255,255,0.65)">
                {k}
              </Txt>
              <Text style={styles.legVal}>{formatClock(Math.round(v))}</Text>
            </View>
          ))}
        </View>
        <Txt v="small" color="rgba(255,255,255,0.65)" style={{ marginTop: S.sm }}>
          {SWIM_M[t.distance] / 1000} km swim · {BIKE_KM[t.distance]} km bike · {RUN_KM[t.distance]} km run, {formatLongDate(plan.raceDate)}
        </Txt>
      </View>
      <PlanOverview plan={plan} statusOf={() => 'planned'} doneKmOf={() => 0} filter="all" />
      <Card>
        {facts.map(([k, val]) => (
          <View key={k} style={styles.paceRow}>
            <Txt v="body" color={C.ink2}>
              {k}
            </Txt>
            <Txt v="label" style={{ flexShrink: 1, textAlign: 'right' }}>
              {val}
            </Txt>
          </View>
        ))}
      </Card>
      {longRun < RUN_KM[t.distance] * 0.6 ? (
        <Note icon="information-outline" color={C.warn}>
          Because long runs grow at most 10 % per 90 days, your longest training run is {formatKm(longRun)} before a {RUN_KM[t.distance]} km run leg.
        </Note>
      ) : null}
      <Card>
        <Txt v="h2" style={{ marginBottom: S.sm }}>
          Starting targets
        </Txt>
        {targets.map(([k, v]) => (
          <View key={k} style={styles.paceRow}>
            <Txt v="body" color={C.ink2}>
              {k}
            </Txt>
            <Text style={styles.paceVal}>{v}</Text>
          </View>
        ))}
      </Card>
    </View>
  );
}

function KmField({
  label,
  hint,
  value,
  onChange,
  placeholder,
  unit = 'km',
}: {
  label: string;
  hint: string;
  value: string;
  onChange: (t: string) => void;
  placeholder: string;
  unit?: string;
}) {
  return (
    <View style={styles.timeRow}>
      <View style={{ flex: 1 }}>
        <Text style={styles.timeLabel}>{label}</Text>
        <Txt v="caption">{hint}</Txt>
      </View>
      <View style={styles.kmWrap}>
        <TextInput
          value={value}
          onChangeText={onChange}
          placeholder={placeholder}
          placeholderTextColor={C.faint}
          keyboardType="decimal-pad"
          style={styles.kmInput}
          accessibilityLabel={label}
        />
        <Text style={styles.kmUnit}>{unit}</Text>
      </View>
    </View>
  );
}

function SportHead({ icon, label }: { icon: 'swim' | 'bike' | 'run'; label: string }) {
  return (
    <View style={styles.sportHead}>
      <Icon name={icon} size={20} color={C.ink2} />
      <Txt v="label" color={C.ink2}>
        {label}
      </Txt>
    </View>
  );
}

function Note({ icon, color = C.ink2, children }: { icon: 'information-outline' | 'trending-up'; color?: string; children: ReactNode }) {
  return (
    <View style={styles.note}>
      <Icon name={icon} size={18} color={color} />
      <Txt v="small" color={C.ink} style={{ flex: 1 }}>
        {children}
      </Txt>
    </View>
  );
}

function LevelMeter({ n }: { n: number }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 3 }}>
      {[1, 2, 3, 4].map((i) => (
        <View key={i} style={{ width: 5, height: 6 + i * 4, borderRadius: 2, backgroundColor: i <= n ? C.ink : C.line }} />
      ))}
    </View>
  );
}

function Choice({ selected, onPress, children }: { selected: boolean; onPress: () => void; children: ReactNode }) {
  return (
    <Pressable
      onPress={() => {
        tick();
        onPress();
      }}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      style={[styles.choice, selected && styles.choiceOn]}
    >
      <View style={{ flex: 1 }}>{children}</View>
      <View style={[styles.radio, selected && styles.radioOn]}>{selected ? <Icon name="check-bold" size={16} color={C.onInk} /> : null}</View>
    </Pressable>
  );
}

function DayTile({ label, selected, disabled, onPress }: { label: string; selected: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected, disabled }}
      accessibilityLabel={label}
      style={[styles.dayTile, selected && styles.dayTileOn, disabled && { opacity: 0.3 }]}
    >
      <Text style={[styles.dayTileText, selected && { color: C.onInk }]}>{label}</Text>
      <View style={[styles.dayTick, selected && { backgroundColor: C.onInk }]} />
    </Pressable>
  );
}

const styles = themed(() => StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.page },
  top: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: S.lg, paddingTop: S.sm, gap: S.md },
  back: { width: 32, height: 32, justifyContent: 'center' },
  progress: { flex: 1, flexDirection: 'row', gap: 4, marginRight: 32 },
  progressSeg: { flex: 1, height: 4, borderRadius: 2, backgroundColor: C.track },
  body: { padding: S.lg, paddingTop: S.xl, paddingBottom: 40 },
  title: { fontFamily: F.display, fontSize: 40, lineHeight: 42, color: C.ink },
  footer: { paddingHorizontal: S.lg, paddingTop: S.sm, paddingBottom: S.md },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.card,
    borderRadius: 20,
    padding: S.xl,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  choiceOn: { borderColor: C.ink },
  choiceBig: { fontFamily: F.display, fontSize: 30, lineHeight: 32, color: C.ink },
  radio: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  radioOn: { backgroundColor: C.ink, borderColor: C.ink },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.sm,
    backgroundColor: C.card,
    borderRadius: R.pill,
    paddingHorizontal: S.xl,
    height: 56,
  },
  input: { flex: 1, fontFamily: F.semibold, fontSize: 17, color: C.ink, height: 56, ...noOutline },
  dateSummary: { flexDirection: 'row', alignItems: 'center', gap: S.md, paddingHorizontal: S.xs },
  dateWeeks: { fontFamily: F.display, fontSize: 48, lineHeight: 50, color: C.ink },
  note: { flexDirection: 'row', alignItems: 'center', gap: S.sm, backgroundColor: C.card, borderRadius: R.tile, padding: S.md },
  numRow: { flexDirection: 'row', justifyContent: 'space-between' },
  num: { width: 62, height: 62, borderRadius: 31, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center' },
  numOn: { backgroundColor: C.ink },
  numText: { fontFamily: F.display, fontSize: 30, color: C.ink },
  dayRow: { flexDirection: 'row', gap: 6 },
  dayTile: {
    flex: 1,
    height: 78,
    borderRadius: 16,
    backgroundColor: C.card,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  dayTileOn: { backgroundColor: C.ink },
  dayTileText: { fontFamily: F.bold, fontSize: 15, color: C.ink },
  dayTick: { width: 6, height: 6, borderRadius: 3, backgroundColor: C.line },
  timeRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: S.xl, paddingVertical: S.md, minHeight: 70 },
  timeBorder: { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginHorizontal: S.xl },
  timeBorderTop: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  timeLabel: { fontFamily: F.bold, fontSize: 18, color: C.ink },
  fieldInput: {
    width: 124,
    height: 48,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: C.line,
    paddingHorizontal: S.md,
    fontFamily: F.display,
    fontSize: 24,
    color: C.ink,
    textAlign: 'right',
    ...noOutline,
  },
  kmWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    overflow: 'hidden',
    width: 124,
    height: 48,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: C.line,
    paddingHorizontal: S.md,
  },
  kmInput: { width: 72, minWidth: 0, fontFamily: F.display, fontSize: 24, color: C.ink, textAlign: 'right', height: 46, ...noOutline },
  kmUnit: { fontFamily: F.semibold, fontSize: 15, color: C.ink2, marginLeft: 4 },
  estCard: { backgroundColor: C.heroCard, borderRadius: R.card, padding: S.xl },
  estTime: { fontFamily: F.display, fontSize: 56, lineHeight: 60, color: '#fff', marginVertical: 2 },
  paceRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', paddingVertical: 6, gap: S.md },
  paceVal: { fontFamily: F.display, fontSize: 24, color: C.ink },
  paceUnit: { fontFamily: F.medium, fontSize: 14, color: C.ink2 },
  programRow: { flexDirection: 'row', alignItems: 'center', gap: S.sm },
  sportRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: S.xl, paddingVertical: S.md },
  sportLabel: { flexDirection: 'row', alignItems: 'center', gap: S.sm, width: 74 },
  sportHead: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: S.xl, paddingTop: S.md },
  smallNumRow: { flexDirection: 'row', gap: 6 },
  smallNum: { width: 38, height: 38, borderRadius: 19, backgroundColor: C.fill, alignItems: 'center', justifyContent: 'center' },
  smallNumText: { fontFamily: F.display, fontSize: 19, color: C.ink },
  legRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: S.md },
  legCell: { alignItems: 'flex-start' },
  legVal: { fontFamily: F.display, fontSize: 20, color: '#fff' },
}));
