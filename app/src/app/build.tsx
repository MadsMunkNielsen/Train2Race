import { useLocalSearchParams, useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import type { TextInputProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DaySheet, Sheet } from '@/components/Sheet';
import { Button, Card, Icon, Segmented, TypeBadge, Txt, tick } from '@/components/ui';
import type { IconName } from '@/components/ui';
import {
  EXERCISES,
  GYM_GROUPS,
  brickTemplates,
  ZONE_LABEL,
  durationText,
  estimateStep,
  exerciseStep,
  formatLongDate,
  formatPace,
  namedTargets,
  newSessionId,
  ownSports,
  ownStep,
  ownTargets,
  parseKmInput,
  parsePace,
  parseSwimPace,
  sessionSport,
  sessionSubtitle,
  stepValue,
  targetText,
  templates,
  withTarget,
} from '@/engine';
import type { GymGroup, ISODate, OwnTargets, Sport, StepDuration, Template, WorkoutBlock, WorkoutStep, WorkoutType, Zone } from '@/engine';
import { syncWatch } from '@/services/sync';
import { useAppStore, usePlanView } from '@/store/appStore';
import { C, F, R, S, themed } from '@/theme';
import { useScheme } from '@/theme/scheme';

// Own programs: build a session. Pick a sport and a type to get a ready-made session, then change
// anything: a suggested warm-up and cool-down to add with one tap, every step's distance or time,
// and its target (the athlete's named paces first, or typed in, or by feel).

interface Draft {
  sport: Sport;
  type: WorkoutType;
  title: string;
  /** Gym sessions: which exercise list the picker opens on. */
  group?: GymGroup;
  warmup?: WorkoutStep;
  cooldown?: WorkoutStep;
  main: WorkoutBlock[];
}

const SPORT_LABEL: Record<Sport, string> = { run: 'Run', bike: 'Bike', swim: 'Swim', gym: 'Gym' };
const ALL_SPORTS = Object.keys(SPORT_LABEL) as Sport[];
/** What the sport switch picks: a sport, or a brick (ride straight into a run). */
type Choice = Sport | 'brick';
const EASY_ZONES = new Set<Zone>(['recovery', 'easy', 'steady', 'jog', 'walk', 'rest', 'pRecovery', 'pEndurance', 'sEasy', 'sSteady']);
const isRest = (s: WorkoutStep) => s.zone === 'walk' || s.zone === 'jog' || s.zone === 'rest' || (s.role === 'recover' && !stepValue(s));

/** Suggested warm-up and cool-down per sport (the same as the templates'). */
function suggestions(sport: Sport, t: OwnTargets, brick = false): { warmup: WorkoutStep; cooldown: WorkoutStep } {
  // Bricks warm up on the bike and cool down on the run.
  if (brick) return { warmup: suggestions('bike', t).warmup, cooldown: suggestions('run', t).cooldown };
  const withWu = templates(sport, t).find((x) => x.warmup)!;
  return { warmup: withWu.warmup!, cooldown: withWu.cooldown! };
}

function draftFrom(blocks: WorkoutBlock[], type: WorkoutType, title: string): Draft {
  const first = blocks[0];
  const last = blocks[blocks.length - 1];
  const warmup = first?.kind === 'step' && first.role === 'warmup' ? first : undefined;
  const cooldown = blocks.length > 1 && last?.kind === 'step' && last.role === 'cooldown' ? last : undefined;
  const main = blocks.slice(warmup ? 1 : 0, cooldown ? -1 : undefined);
  return { sport: sessionSport({ blocks }), type, title, warmup, cooldown, main };
}

const blocksOf = (d: Draft): WorkoutBlock[] => [...(d.warmup ? [d.warmup] : []), ...d.main, ...(d.cooldown ? [d.cooldown] : [])];

export default function BuildScreen() {
  useScheme();
  const { date: dateParam, id } = useLocalSearchParams<{ date?: string; id?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const view = usePlanView();
  const saveSession = useAppStore((s) => s.saveSession);
  const connected = useAppStore((s) => s.watch.connected);
  const existing = view?.plan.custom?.find((s) => s.id === id);
  const profile = view?.plan.profile;
  const t = useMemo(() => (profile ? ownTargets(profile) : undefined), [profile]);
  const own = view ? ownSports(view.plan.profile) : ['run' as Sport];
  // A coach can add any sport to any program (a swim for a hybrid athlete); the program's own come first.
  const coach = useAppStore((s) => !!s.account?.username);
  const sports = coach ? [...own, ...ALL_SPORTS.filter((x) => !own.includes(x))] : own;
  // Bricks wherever rides and runs both are (Ironman programs, and any program for a coach).
  const choices: Choice[] = sports.includes('bike') && sports.includes('run') ? [...sports, 'brick'] : sports;

  const [date, setDate] = useState<ISODate>(existing?.date ?? dateParam ?? view?.today ?? '');
  // Hybrid plans: the app plans the runs, so what the athlete adds is mostly gym.
  const [sport, setSport] = useState<Choice>(existing ? sessionSport(existing) : own.includes('gym') && !view?.plan.profile.own ? 'gym' : own[0]);
  const [draft, setDraft] = useState<Draft | undefined>(existing ? draftFrom(existing.blocks, existing.type, existing.title) : undefined);
  const [picking, setPicking] = useState(false);
  const [group, setGroup] = useState<GymGroup>('gym');

  if (!view || !t) return null;
  const vdot = view.plan.baseVdot;
  // Planned and built sessions both count: a day takes at most two.
  const others = view.workoutsOn(date).filter((w) => w.id !== id).length;
  const full = (d: ISODate) => view.workoutsOn(d).filter((w) => w.id !== id).length >= 2 || d >= view.plan.raceDate && !view.plan.profile.own;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/plan'));

  const pick = (tpl: Template) => {
    tick();
    setDraft({ sport: tpl.sport, type: tpl.type, title: tpl.title, group: tpl.group, main: tpl.main });
  };

  const save = () => {
    if (!draft) return;
    tick();
    saveSession({ id: existing?.id ?? newSessionId(), date, type: draft.type, title: draft.title.trim() || 'Session', blocks: blocksOf(draft) });
    if (connected) syncWatch().catch(() => undefined);
    back();
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.top}>
        <Pressable onPress={back} hitSlop={12} accessibilityLabel="Back">
          <Icon name="chevron-left" size={28} color={C.ink} />
        </Pressable>
        <Text style={styles.topTitle}>{existing ? 'Edit session' : 'New session'}</Text>
        <View style={{ width: 28 }} />
      </View>

      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 120 }]} keyboardShouldPersistTaps="handled">
        <Pressable onPress={() => setPicking(true)} style={styles.dateRow} accessibilityRole="button" accessibilityLabel="Change day">
          <Icon name="calendar-blank-outline" size={20} color={C.ink2} />
          <Txt v="title" style={{ flex: 1 }}>
            {formatLongDate(date)}
          </Txt>
          <Txt v="small">Change</Txt>
        </Pressable>

        {!draft ? (
          <>
            {choices.length > 1 ? (
              <View style={{ marginTop: S.lg }}>
                <Segmented value={sport} onChange={setSport} options={choices.map((s) => ({ value: s, label: s === 'brick' ? 'Brick' : SPORT_LABEL[s] }))} />
              </View>
            ) : null}
            <Txt v="h2" style={{ marginTop: S.xl }}>
              What kind of session?
            </Txt>
            {sport === 'gym' ? (
              <View style={{ marginTop: S.md }}>
                <Segmented value={group} onChange={setGroup} options={GYM_GROUPS} />
              </View>
            ) : null}
            <View style={{ gap: S.sm, marginTop: S.md }}>
              {sport === 'gym' ? (
                <Pressable
                  onPress={() => {
                    tick();
                    setDraft({ sport, type: 'gym', title: `${GYM_GROUPS.find((g) => g.value === group)!.label} session`, group, main: [] });
                  }}
                  style={({ pressed }) => [styles.template, pressed && { opacity: 0.7 }]}
                >
                  <View style={styles.emptyBadge}>
                    <Icon name="plus" size={24} color={C.ink} />
                  </View>
                  <View style={{ flex: 1, marginLeft: S.md }}>
                    <Txt v="title">Empty session</Txt>
                    <Txt v="small">Pick your own exercises from the library</Txt>
                  </View>
                  <Icon name="chevron-right" size={22} color={C.ink3} />
                </Pressable>
              ) : null}
              {(sport === 'brick' ? brickTemplates(t) : templates(sport, t))
                .filter((tpl) => sport !== 'gym' || tpl.group === group)
                .map((tpl) => (
                <Pressable key={tpl.key} onPress={() => pick(tpl)} style={({ pressed }) => [styles.template, pressed && { opacity: 0.7 }]}>
                  <TypeBadge type={tpl.type} size={40} />
                  <View style={{ flex: 1, marginLeft: S.md }}>
                    <Txt v="title">{tpl.title}</Txt>
                    <Txt v="small">{sessionSubtitle(tpl.main, vdot)}</Txt>
                  </View>
                  <Icon name="chevron-right" size={22} color={C.ink3} />
                </Pressable>
                ))}
            </View>
          </>
        ) : (
          <Editor draft={draft} setDraft={setDraft} t={t} vdot={vdot} />
        )}
      </ScrollView>

      {draft ? (
        <View style={[styles.footer, { paddingBottom: insets.bottom + S.md }]}>
          {others >= 2 ? (
            <Txt v="small" color={C.danger} style={{ marginBottom: S.sm }}>
              This day already has two sessions. Pick another day.
            </Txt>
          ) : null}
          <Button title="Save session" onPress={save} disabled={others >= 2 || !draft.main.length} />
        </View>
      ) : null}

      {picking ? (
        <DaySheet
          open
          onClose={() => setPicking(false)}
          title="Which day?"
          initial={date}
          minDate={view.plan.startDate}
          isFull={full}
          action="Use this day"
          onPick={(d) => {
            setDate(d);
            setPicking(false);
          }}
        />
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------

type Path = [number] | [number, number];

function Editor({ draft, setDraft, t, vdot }: { draft: Draft; setDraft: (d: Draft) => void; t: OwnTargets; vdot: number }) {
  const { sport } = draft;
  const brick = draft.type === 'brick';
  const sug = suggestions(sport, t, brick);
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });

  const updateMain = (path: Path, fn: (s: WorkoutStep) => WorkoutStep) =>
    set({
      main: draft.main.map((b, i) => {
        if (i !== path[0]) return b;
        if (b.kind === 'step') return fn(b);
        return path.length === 2 ? { ...b, steps: b.steps.map((s, j) => (j === path[1] ? fn(s) : s)) } : b;
      }),
    });
  const removeMain = (i: number) => set({ main: draft.main.filter((_, k) => k !== i) });
  /** Swaps a main step or repeat with its neighbour; undefined at the ends. */
  const moveMain = (i: number, j: number) =>
    j < 0 || j >= draft.main.length
      ? undefined
      : () => {
          const main = [...draft.main];
          [main[i], main[j]] = [main[j], main[i]];
          set({ main });
        };
  // Gym: the exercise library, opened to add an exercise or swap one.
  const [library, setLibrary] = useState<{ onPick: (name: string, d: StepDuration) => void }>();
  const pickExercise = (onPick: (name: string, d: StepDuration) => void) => setLibrary({ onPick });
  /** Puts an exercise into a round, before the round's rest. */
  const addToRound = (i: number) =>
    pickExercise((name, d) =>
      set({
        main: draft.main.map((b, k) => {
          if (k !== i || b.kind !== 'repeat') return b;
          const at = b.steps[b.steps.length - 1]?.zone === 'rest' ? b.steps.length - 1 : b.steps.length;
          return { ...b, steps: [...b.steps.slice(0, at), exerciseStep(name, d), ...b.steps.slice(at)] };
        }),
      }),
    );
  const add = (what: 'step' | 'repeat' | 'rest', sp: Sport = sport) => {
    tick();
    const S_ = (role: WorkoutStep['role'], zone: Zone, d: StepDuration, label?: string) => ownStep(sp, role, zone, d, t, label);
    const km = (k: number): StepDuration => ({ kind: 'distance', meters: k * 1000 });
    const m = (x: number): StepDuration => ({ kind: 'distance', meters: x });
    const sec = (x: number): StepDuration => ({ kind: 'time', seconds: x });
    let b: WorkoutBlock;
    if (sport === 'gym') {
      const rest = S_('recover', 'rest', sec(90));
      if (what === 'rest') set({ main: [...draft.main, rest] });
      // An exercise on its own, or as sets: 3 × the exercise with a rest after each.
      else pickExercise((name, d) => set({ main: [...draft.main, what === 'step' ? exerciseStep(name, d) : { kind: 'repeat', count: 3, steps: [exerciseStep(name, d), rest] }] }));
      return;
    }
    if (what === 'step') b = sp === 'run' ? S_('run', 'easy', km(1)) : sp === 'bike' ? S_('run', 'pEndurance', sec(600)) : S_('run', 'sSteady', m(200));
    else if (what === 'rest') b = sp === 'run' ? S_('recover', 'walk', sec(90), 'Walking rest') : sp === 'bike' ? S_('recover', 'pRecovery', sec(120), 'Easy spin') : S_('recover', 'rest', sec(30));
    // A brick's repeat is a ride straight into a run.
    else if (brick) b = { kind: 'repeat', count: 3, steps: [S_('work', 'pTempo', km(10), 'Ride'), ownStep('run', 'work', 'marathon', km(2), t, 'Run')] };
    else
      b = {
        kind: 'repeat',
        count: 4,
        steps:
          sp === 'run'
            ? [S_('work', 'interval', m(400), 'Interval'), S_('recover', 'walk', sec(60), 'Walking rest')]
            : sp === 'bike'
              ? [S_('work', 'pThreshold', sec(300), 'Threshold'), S_('recover', 'pRecovery', sec(120), 'Easy spin')]
              : [S_('work', 'sCss', m(100), 'CSS'), S_('recover', 'rest', sec(20))],
      };
    set({ main: [...draft.main, b] });
  };

  return (
    <View style={{ marginTop: S.lg }}>
      {library ? (
        <ExercisePicker
          group={draft.group ?? 'gym'}
          onClose={() => setLibrary(undefined)}
          onPick={(name, d) => {
            tick();
            library.onPick(name, d);
            setLibrary(undefined);
          }}
        />
      ) : null}
      <TextInput
        value={draft.title}
        onChangeText={(title) => set({ title })}
        style={styles.titleInput}
        placeholder="Session name"
        placeholderTextColor={C.faint}
        accessibilityLabel="Session name"
      />
      <Txt v="small">{sessionSubtitle(blocksOf(draft), vdot)}</Txt>

      <View style={{ gap: S.md, marginTop: S.lg }}>
        {draft.warmup ? (
          <StepCard step={draft.warmup} sport={draft.warmup.sport ?? sport} t={t} vdot={vdot} onChange={(s) => set({ warmup: s })} onRemove={() => set({ warmup: undefined })} />
        ) : (
          <Suggestion label="Suggested warm-up" step={sug.warmup} sport={sug.warmup.sport ?? sport} onUse={() => set({ warmup: sug.warmup })} />
        )}

        {draft.main.map((b, i) =>
          b.kind === 'step' ? (
            <StepCard
              key={i}
              step={b}
              sport={b.sport ?? sport}
              t={t}
              vdot={vdot}
              onChange={(s) => updateMain([i], () => s)}
              onRemove={() => removeMain(i)}
              onSwap={() => pickExercise((name, d) => updateMain([i], (s) => swapExercise(s, name, d)))}
              onUp={moveMain(i, i - 1)}
              onDown={moveMain(i, i + 1)}
            />
          ) : (
            <Card key={i} style={styles.repeat}>
              <View style={styles.repeatHead}>
                <Icon name="repeat" size={20} color={C.ink} />
                <Txt v="title" style={{ flex: 1 }}>
                  {sport !== 'gym' ? 'Repeat' : b.steps.filter((s) => s.zone !== 'rest').length > 1 ? 'Rounds' : 'Sets'}
                </Txt>
                <Stepper
                  text={`${b.count} ×`}
                  onMinus={() => set({ main: draft.main.map((x, k) => (k === i && x.kind === 'repeat' ? { ...x, count: Math.max(2, x.count - 1) } : x)) })}
                  onPlus={() => set({ main: draft.main.map((x, k) => (k === i && x.kind === 'repeat' ? { ...x, count: Math.min(30, x.count + 1) } : x)) })}
                />
                <MoveButtons onUp={moveMain(i, i - 1)} onDown={moveMain(i, i + 1)} />
                <RemoveButton onPress={() => removeMain(i)} />
              </View>
              {b.steps.map((s, j) => (
                <StepCard
                  key={j}
                  step={s}
                  sport={s.sport ?? sport}
                  t={t}
                  vdot={vdot}
                  nested
                  onChange={(n) => updateMain([i, j], () => n)}
                  onSwap={() => pickExercise((name, d) => updateMain([i, j], (x) => swapExercise(x, name, d)))}
                  onRemove={
                    sport === 'gym' && b.steps.length > 1
                      ? () => set({ main: draft.main.map((x, k) => (k === i && x.kind === 'repeat' ? { ...x, steps: x.steps.filter((_, m) => m !== j) } : x)) })
                      : undefined
                  }
                />
              ))}
              {sport === 'gym' ? (
                <Pressable onPress={() => addToRound(i)} style={styles.roundAdd} accessibilityRole="button" accessibilityLabel="Add an exercise to this round">
                  <Icon name="plus" size={16} color={C.ink2} />
                  <Text style={styles.roundAddText}>Add exercise</Text>
                </Pressable>
              ) : null}
            </Card>
          ),
        )}

        <View style={styles.addRow}>
          {brick ? (
            <>
              <AddButton icon="bike" label="Ride" onPress={() => add('step', 'bike')} />
              <AddButton icon="run" label="Run" onPress={() => add('step', 'run')} />
              <AddButton icon="repeat" label="Repeat" onPress={() => add('repeat')} />
            </>
          ) : (
            <>
              <AddButton icon="plus" label={sport === 'gym' ? 'Exercise' : 'Step'} onPress={() => add('step')} />
              <AddButton icon="repeat" label={sport === 'gym' ? 'Sets' : 'Repeat'} onPress={() => add('repeat')} />
              <AddButton icon="pause" label="Rest" onPress={() => add('rest')} />
            </>
          )}
        </View>

        {draft.cooldown ? (
          <StepCard step={draft.cooldown} sport={draft.cooldown.sport ?? sport} t={t} vdot={vdot} onChange={(s) => set({ cooldown: s })} onRemove={() => set({ cooldown: undefined })} />
        ) : (
          <Suggestion label="Suggested cool-down" step={sug.cooldown} sport={sug.cooldown.sport ?? sport} onUse={() => set({ cooldown: sug.cooldown })} />
        )}
      </View>
    </View>
  );
}

function Suggestion({ label, step, sport, onUse }: { label: string; step: WorkoutStep; sport: Sport; onUse: () => void }) {
  const v = stepValue(step);
  return (
    <Pressable
      onPress={() => {
        tick();
        onUse();
      }}
      style={({ pressed }) => [styles.suggestion, pressed && { opacity: 0.7 }]}
      accessibilityRole="button"
      accessibilityLabel={`${label}: use it`}
    >
      <Icon name="plus-circle-outline" size={22} color={C.ink2} />
      <View style={{ flex: 1 }}>
        <Txt v="small">{label}</Txt>
        <Txt v="title">
          {durationLabel(step.duration, sport)} {v ? `at ${targetText(sport, v)}` : sport === 'gym' ? step.label.toLowerCase() : ZONE_LABEL[step.zone].toLowerCase()}
        </Txt>
      </View>
      <Text style={styles.use}>Use</Text>
    </Pressable>
  );
}

/** One step: what it is, how long (distance or time), and its target. */
function StepCard({
  step,
  sport,
  t,
  vdot,
  onChange,
  onRemove,
  onSwap,
  onUp,
  onDown,
  nested,
}: {
  step: WorkoutStep;
  sport: Sport;
  t: OwnTargets;
  vdot: number;
  onChange: (s: WorkoutStep) => void;
  onRemove?: () => void;
  /** Gym: replace the exercise with one from the library. */
  onSwap?: () => void;
  onUp?: () => void;
  onDown?: () => void;
  nested?: boolean;
}) {
  if (sport === 'gym') return <GymStepCard step={step} onChange={onChange} onRemove={onRemove} onSwap={onSwap} onUp={onUp} onDown={onDown} nested={nested} />;
  const rest = isRest(step);
  const named = rest ? [] : namedTargets(sport, t);
  const value = stepValue(step);
  const d = step.duration;
  const title = step.role === 'warmup' ? 'Warm-up' : step.role === 'cooldown' ? 'Cool-down' : step.label;

  const setTarget = (v: number | undefined, zone?: Zone) => {
    tick();
    let s = withTarget(step, t, v, zone);
    // Main steps: a hard target makes it a work step (for the watch and the run check), and takes the zone's name.
    if (zone && step.role !== 'warmup' && step.role !== 'cooldown' && step.role !== 'recover') {
      s = { ...s, role: EASY_ZONES.has(zone) ? 'run' : 'work', label: ZONE_LABEL[zone] };
    }
    onChange(s);
  };
  const switchUnit = () => {
    tick();
    const e = estimateStep(step, vdot);
    onChange({
      ...step,
      duration:
        d.kind === 'distance'
          ? { kind: 'time', seconds: Math.max(60, Math.round(e.sec / 60) * 60) }
          : { kind: 'distance', meters: Math.max(sport === 'swim' ? 50 : 100, Math.round((e.km * 1000) / (sport === 'swim' ? 50 : 100)) * (sport === 'swim' ? 50 : 100)) },
    });
  };

  return (
    <View style={[styles.step, nested && styles.stepNested]}>
      <View style={styles.stepHead}>
        <Txt v="title" style={{ flex: 1 }}>
          {title}
        </Txt>
        <MoveButtons onUp={onUp} onDown={onDown} />
        {onRemove ? <RemoveButton onPress={onRemove} /> : null}
      </View>

      <View style={styles.durRow}>
        <Stepper
          text={undefined}
          onMinus={() => onChange({ ...step, duration: bump(d, sport, -1) })}
          onPlus={() => onChange({ ...step, duration: bump(d, sport, 1) })}
        >
          <CommitInput
            key={durationValue(d, sport)}
            defaultValue={durationValue(d, sport)}
            onCommit={(text) => {
              const next = parseDurationText(text, d.kind, sport);
              if (next) onChange({ ...step, duration: next });
            }}
            keyboardType="numbers-and-punctuation"
            style={styles.durInput}
            accessibilityLabel={`${title} ${d.kind === 'time' ? 'time' : 'distance'}`}
          />
        </Stepper>
        {rest && sport === 'swim' ? (
          <Text style={styles.unit}>s</Text>
        ) : (
          <Pressable onPress={switchUnit} style={styles.unitChip} accessibilityRole="button" accessibilityLabel="Switch between distance and time">
            <Text style={styles.unitText}>{d.kind === 'time' ? 'min' : sport === 'swim' ? 'm' : 'km'}</Text>
            <Icon name="swap-horizontal" size={14} color={C.ink2} />
          </Pressable>
        )}
      </View>

      {rest ? (
        <Txt v="small" style={{ marginTop: S.sm }}>
          {step.zone === 'walk' ? 'Walk, on a timer' : step.zone === 'jog' ? 'Easy jog' : sport === 'bike' ? 'Easy spinning' : 'Rest'}
        </Txt>
      ) : (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} style={{ marginTop: S.md }}>
            {/* The kind of step; with the athlete's fitness known it also sets that kind's target. */}
            {named.map((n) => {
              const on = step.zone === n.zone && (n.value === undefined || value === n.value);
              return (
                <Pressable key={n.zone} onPress={() => setTarget(n.value ?? value, n.zone)} style={[styles.chip, on && styles.chipOn]}>
                  <Text style={[styles.chipLabel, on && styles.chipTextOn]}>{n.label}</Text>
                  {n.value !== undefined ? (
                    <Text style={[styles.chipValue, on && styles.chipTextOn]}>{targetText(sport, n.value).replace(/ \/(km|100 m)$/, '')}</Text>
                  ) : null}
                </Pressable>
              );
            })}
            <Pressable onPress={() => setTarget(undefined)} style={[styles.chip, value === undefined && styles.chipOn]}>
              <Text style={[styles.chipLabel, value === undefined && styles.chipTextOn]}>By feel</Text>
            </Pressable>
          </ScrollView>
          <View style={styles.ownRow}>
            <Txt v="small">Own target</Txt>
            <CommitInput
              key={String(value)}
              defaultValue={value === undefined ? '' : sport === 'bike' ? String(value) : formatPace(value)}
              placeholder={sport === 'bike' ? '200' : sport === 'swim' ? '1:50' : '4:30'}
              placeholderTextColor={C.faint}
              onCommit={(text) => {
                const txt = text.trim();
                if (!txt) return;
                const v = sport === 'bike' ? Math.round(Number(txt.replace(',', '.'))) : sport === 'swim' ? parseSwimPace(txt) : parsePace(txt);
                if (v && v > 0) setTarget(v);
              }}
              keyboardType="numbers-and-punctuation"
              style={styles.ownInput}
              accessibilityLabel={`${title} own target`}
            />
            <Txt v="small">{sport === 'bike' ? 'W' : sport === 'swim' ? '/100 m' : '/km'}</Txt>
          </View>
        </>
      )}
    </View>
  );
}

const GYM_UNIT: Record<StepDuration['kind'], string> = { reps: 'reps', time: 'min', distance: 'm' };
/** Tapping the unit cycles reps → minutes → metres. */
const GYM_NEXT: Record<StepDuration['kind'], StepDuration> = {
  reps: { kind: 'time', seconds: 60 },
  time: { kind: 'distance', meters: 500 },
  distance: { kind: 'reps', reps: 10 },
};

/** Gym: an exercise (its name, reps, minutes or metres, and an optional weight), or a rest on a timer. */
function GymStepCard({
  step,
  onChange,
  onRemove,
  onSwap,
  onUp,
  onDown,
  nested,
}: {
  step: WorkoutStep;
  onChange: (s: WorkoutStep) => void;
  onRemove?: () => void;
  onSwap?: () => void;
  onUp?: () => void;
  onDown?: () => void;
  nested?: boolean;
}) {
  const rest = step.zone === 'rest';
  const loaded = !rest && step.role !== 'warmup' && step.role !== 'cooldown';
  const d = step.duration;
  return (
    <View style={[styles.step, nested && styles.stepNested]}>
      <View style={styles.stepHead}>
        {rest ? (
          <Txt v="title" style={{ flex: 1 }}>
            Rest
          </Txt>
        ) : (
          <TextInput
            value={step.label}
            onChangeText={(label) => onChange({ ...step, label })}
            placeholder="Exercise"
            placeholderTextColor={C.faint}
            style={styles.nameInput}
            accessibilityLabel="Exercise name"
          />
        )}
        {loaded && onSwap ? (
          <Pressable onPress={onSwap} hitSlop={10} accessibilityRole="button" accessibilityLabel="Pick from the exercise library" style={{ marginLeft: S.sm }}>
            <Icon name="format-list-bulleted" size={20} color={C.ink2} />
          </Pressable>
        ) : null}
        <MoveButtons onUp={onUp} onDown={onDown} />
        {onRemove ? <RemoveButton onPress={onRemove} /> : null}
      </View>
      <View style={styles.durRow}>
        <Stepper text={undefined} onMinus={() => onChange({ ...step, duration: bump(d, 'gym', -1) })} onPlus={() => onChange({ ...step, duration: bump(d, 'gym', 1) })}>
          <CommitInput
            key={durationValue(d, 'gym')}
            defaultValue={durationValue(d, 'gym')}
            onCommit={(text) => {
              const next = parseDurationText(text, d.kind, 'gym');
              if (next) onChange({ ...step, duration: next });
            }}
            keyboardType="numbers-and-punctuation"
            style={styles.durInput}
            accessibilityLabel={`${step.label} ${GYM_UNIT[d.kind]}`}
          />
        </Stepper>
        {rest ? (
          <Text style={styles.unit}>min</Text>
        ) : (
          <Pressable
            onPress={() => {
              tick();
              onChange({ ...step, duration: GYM_NEXT[d.kind] });
            }}
            style={styles.unitChip}
            accessibilityRole="button"
            accessibilityLabel="Switch between reps, minutes and metres"
          >
            <Text style={styles.unitText}>{GYM_UNIT[d.kind]}</Text>
            <Icon name="swap-horizontal" size={14} color={C.ink2} />
          </Pressable>
        )}
      </View>
      {loaded ? (
        <View style={styles.ownRow}>
          <Txt v="small">Weight</Txt>
          <CommitInput
            key={String(step.weightKg)}
            defaultValue={step.weightKg ? String(step.weightKg) : ''}
            placeholder="Optional"
            placeholderTextColor={C.faint}
            onCommit={(text) => {
              const { weightKg: _w, ...unloaded } = step;
              const v = Number(text.trim().replace(',', '.'));
              onChange(v > 0 && v < 1000 ? { ...unloaded, weightKg: Math.round(v * 10) / 10 } : unloaded);
            }}
            keyboardType="decimal-pad"
            style={styles.ownInput}
            accessibilityLabel={`${step.label} weight`}
          />
          <Txt v="small">kg</Txt>
        </View>
      ) : null}
    </View>
  );
}

/** Another exercise in a step's place: its reps, time or distance stay when the unit is the same. */
const swapExercise = (s: WorkoutStep, name: string, d: StepDuration): WorkoutStep => ({
  ...exerciseStep(name, d.kind === s.duration.kind ? s.duration : d),
  role: s.role,
});

/** The exercise library (Gym, Hyrox, CrossFit), searchable; a name it doesn't have becomes the athlete's own exercise. */
function ExercisePicker({ group: initial, onPick, onClose }: { group: GymGroup; onPick: (name: string, d: StepDuration) => void; onClose: () => void }) {
  const [group, setGroup] = useState(initial);
  const [query, setQuery] = useState('');
  const { height } = useWindowDimensions();
  const q = query.trim().toLowerCase();
  // Searching looks in every list; the same exercise in two lists shows once.
  const found = q ? EXERCISES.filter((x, i) => x.name.toLowerCase().includes(q) && EXERCISES.findIndex((y) => y.name === x.name) === i) : EXERCISES.filter((x) => x.group === group);
  const own = q && !EXERCISES.some((x) => x.name.toLowerCase() === q);
  return (
    <Sheet open onClose={onClose} title="Add exercise">
      <View style={styles.search}>
        <Icon name="magnify" size={20} color={C.ink2} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search exercises"
          placeholderTextColor={C.ink3}
          style={styles.searchInput}
          autoCorrect={false}
          accessibilityLabel="Search exercises"
        />
      </View>
      {q ? null : (
        <View style={{ marginTop: S.md }}>
          <Segmented value={group} onChange={setGroup} options={GYM_GROUPS} />
        </View>
      )}
      <ScrollView style={{ height: Math.min(height * 0.5, 480), marginTop: S.md }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        {own ? (
          <Pressable onPress={() => onPick(query.trim(), { kind: 'reps', reps: 10 })} style={styles.exRow} accessibilityRole="button">
            <Icon name="plus-circle-outline" size={20} color={C.ink} />
            <Txt v="title" style={{ flex: 1 }}>
              Add “{query.trim()}”
            </Txt>
            <Txt v="small">Your own</Txt>
          </Pressable>
        ) : null}
        {found.map((x, i) => (
          <View key={`${x.group}-${x.name}`}>
            {!q && x.section !== found[i - 1]?.section ? (
              <Text style={styles.exSection}>{x.section}</Text>
            ) : null}
            <Pressable onPress={() => onPick(x.name, x.duration)} style={({ pressed }) => [styles.exRow, pressed && { opacity: 0.6 }]} accessibilityRole="button">
              <Txt v="title" style={{ flex: 1 }}>
                {x.name}
              </Txt>
              <Txt v="small">{q ? x.section : durationText(x.duration, 'gym')}</Txt>
            </Pressable>
          </View>
        ))}
      </ScrollView>
    </Sheet>
  );
}

/**
 * A typed field that commits when it loses focus. Not `onEndEditing`: the web never fires it.
 * And a phone's blur event carries no text, so the text is kept as it is typed.
 */
function CommitInput({ onCommit, ...props }: TextInputProps & { onCommit: (text: string) => void }) {
  const typed = useRef<string | undefined>(undefined);
  return (
    <TextInput
      {...props}
      onChangeText={(x) => (typed.current = x)}
      onBlur={() => {
        if (typed.current !== undefined) onCommit(typed.current);
        typed.current = undefined;
      }}
    />
  );
}

function Stepper({ text, onMinus, onPlus, children }: { text?: string; onMinus: () => void; onPlus: () => void; children?: ReactNode }) {
  const press = (fn: () => void) => () => {
    tick();
    fn();
  };
  return (
    <View style={styles.stepper}>
      <Pressable onPress={press(onMinus)} style={styles.stepBtn} accessibilityLabel="Less" hitSlop={6}>
        <Icon name="minus" size={18} color={C.ink} />
      </Pressable>
      {children ?? <Text style={styles.stepText}>{text}</Text>}
      <Pressable onPress={press(onPlus)} style={styles.stepBtn} accessibilityLabel="More" hitSlop={6}>
        <Icon name="plus" size={18} color={C.ink} />
      </Pressable>
    </View>
  );
}

function RemoveButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      onPress={() => {
        tick();
        onPress();
      }}
      hitSlop={10}
      accessibilityLabel="Remove"
      style={{ marginLeft: S.sm }}
    >
      <Icon name="close" size={20} color={C.ink3} />
    </Pressable>
  );
}

/** Up and down arrows to reorder the session; hidden when there is nothing to move past. */
function MoveButtons({ onUp, onDown }: { onUp?: () => void; onDown?: () => void }) {
  if (!onUp && !onDown) return null;
  return (
    <View style={styles.move}>
      {([['chevron-up', 'Move up', onUp], ['chevron-down', 'Move down', onDown]] as const).map(([icon, label, fn]) => (
        <Pressable
          key={icon}
          onPress={() => {
            tick();
            fn?.();
          }}
          disabled={!fn}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ disabled: !fn }}
          style={!fn && { opacity: 0.25 }}
        >
          <Icon name={icon} size={22} color={C.ink2} />
        </Pressable>
      ))}
    </View>
  );
}

function AddButton({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.addBtn, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel={`Add ${label}`}>
      <Icon name={icon} size={18} color={C.ink} />
      <Text style={styles.addText}>{label}</Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Durations: steppers, and typed values

/** The number shown in the field: km (runs, rides), m (swims, gym), reps, or minutes. */
function durationValue(d: StepDuration, sport: Sport): string {
  if (d.kind === 'reps') return String(d.reps);
  if (d.kind === 'time') return d.seconds % 60 ? `${Math.floor(d.seconds / 60)}:${String(d.seconds % 60).padStart(2, '0')}` : String(d.seconds / 60);
  return sport === 'swim' || sport === 'gym' ? String(d.meters) : String(Math.round(d.meters / 10) / 100);
}

function durationLabel(d: StepDuration, sport: Sport): string {
  return `${durationValue(d, sport)} ${d.kind === 'reps' ? 'reps' : d.kind === 'time' ? 'min' : sport === 'swim' || sport === 'gym' ? 'm' : 'km'}`;
}

/** "12" or "1:30" minutes; km for runs and rides ("0.8"), metres for swims and gym; whole reps. */
function parseDurationText(text: string, kind: StepDuration['kind'], sport: Sport): StepDuration | undefined {
  const tx = text.trim().replace(',', '.');
  if (kind === 'reps') return /^\d+$/.test(tx) && Number(tx) >= 1 ? { kind: 'reps', reps: Number(tx) } : undefined;
  if (kind === 'time') {
    const ms = tx.match(/^(\d+)[:.](\d{1,2})$/);
    const seconds = ms ? Number(ms[1]) * 60 + Number(ms[2]) : /^\d+$/.test(tx) ? Number(tx) * 60 : NaN;
    return seconds >= 5 ? { kind: 'time', seconds } : undefined;
  }
  const v = parseKmInput(tx);
  if (!v) return undefined;
  return { kind: 'distance', meters: Math.round(sport === 'swim' || sport === 'gym' ? v : v * 1000) };
}

/** One tap on − or +: finer steps for short steps. */
function bump(d: StepDuration, sport: Sport, dir: 1 | -1): StepDuration {
  if (d.kind === 'reps') {
    const ref = dir > 0 ? d.reps : d.reps - 1;
    return { kind: 'reps', reps: Math.max(1, d.reps + dir * (ref < 10 ? 1 : ref < 50 ? 5 : 10)) };
  }
  if (d.kind === 'time') {
    const ref = dir > 0 ? d.seconds : d.seconds - 1;
    const step = ref < 120 ? 15 : ref < 1200 ? 60 : 300;
    return { kind: 'time', seconds: Math.max(15, d.seconds + dir * step) };
  }
  const ref = dir > 0 ? d.meters : d.meters - 1;
  if (sport === 'gym') return { kind: 'distance', meters: Math.max(10, d.meters + dir * (ref < 100 ? 10 : ref < 1000 ? 50 : 100)) };
  const step = sport === 'swim' ? (ref < 400 ? 25 : 100) : sport === 'bike' ? (ref < 10_000 ? 1000 : 5000) : ref < 1000 ? 100 : ref < 5000 ? 500 : 1000;
  return { kind: 'distance', meters: Math.max(sport === 'swim' ? 25 : 100, d.meters + dir * step) };
}

const styles = themed(() =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: C.page },
    top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: S.lg, paddingVertical: S.sm },
    topTitle: { fontFamily: F.bold, fontSize: 18, color: C.ink },
    body: { paddingHorizontal: S.lg },
    dateRow: { flexDirection: 'row', alignItems: 'center', gap: S.sm, backgroundColor: C.card, borderRadius: R.tile, padding: S.md },
    template: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.card, borderRadius: R.tile, padding: S.md },
    titleInput: { fontFamily: F.display, fontSize: 32, color: C.ink, paddingVertical: 4 },
    nameInput: { flex: 1, fontFamily: F.bold, fontSize: 18, color: C.ink, paddingVertical: 2 },
    suggestion: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: S.md,
      borderWidth: 1.5,
      borderStyle: 'dashed',
      borderColor: C.rule,
      borderRadius: R.tile,
      padding: S.md,
    },
    use: { fontFamily: F.bold, fontSize: 15, color: C.ink },
    step: { backgroundColor: C.card, borderRadius: R.tile, padding: S.md },
    stepNested: { backgroundColor: C.fill, marginTop: S.sm },
    stepHead: { flexDirection: 'row', alignItems: 'center' },
    durRow: { flexDirection: 'row', alignItems: 'center', gap: S.sm, marginTop: S.sm },
    stepper: { flexDirection: 'row', alignItems: 'center', gap: S.sm },
    stepBtn: { width: 34, height: 34, borderRadius: 17, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center', backgroundColor: C.card },
    stepText: { fontFamily: F.bold, fontSize: 16, color: C.ink, minWidth: 36, textAlign: 'center' },
    durInput: { fontFamily: F.bold, fontSize: 20, color: C.ink, width: 76, textAlign: 'center', paddingVertical: 4 },
    unit: { fontFamily: F.medium, fontSize: 15, color: C.ink2 },
    unitChip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, height: 30, borderRadius: R.pill, borderWidth: 1, borderColor: C.line, backgroundColor: C.card },
    unitText: { fontFamily: F.semibold, fontSize: 14, color: C.ink },
    chips: { gap: S.sm },
    chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: R.tile, borderWidth: 1, borderColor: C.line, backgroundColor: C.card },
    chipOn: { backgroundColor: C.ink, borderColor: C.ink },
    chipLabel: { fontFamily: F.semibold, fontSize: 13, color: C.ink },
    chipValue: { fontFamily: F.medium, fontSize: 12, color: C.ink2 },
    chipTextOn: { color: C.onInk },
    ownRow: { flexDirection: 'row', alignItems: 'center', gap: S.sm, marginTop: S.sm },
    ownInput: { fontFamily: F.semibold, fontSize: 15, color: C.ink, borderWidth: 1, borderColor: C.line, borderRadius: R.block, paddingHorizontal: 10, paddingVertical: 6, minWidth: 72 },
    repeat: { padding: S.md },
    repeatHead: { flexDirection: 'row', alignItems: 'center', gap: S.sm },
    addRow: { flexDirection: 'row', gap: S.sm },
    move: { flexDirection: 'row', gap: 2, marginLeft: S.sm },
    addBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 44, borderRadius: R.tile, backgroundColor: C.fill },
    addText: { fontFamily: F.semibold, fontSize: 15, color: C.ink },
    emptyBadge: { width: 40, height: 40, borderRadius: 13, borderWidth: 1.5, borderStyle: 'dashed', borderColor: C.ink3, alignItems: 'center', justifyContent: 'center' },
    roundAdd: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', marginTop: S.sm, paddingVertical: 6 },
    roundAddText: { fontFamily: F.semibold, fontSize: 14, color: C.ink2 },
    search: { flexDirection: 'row', alignItems: 'center', gap: S.sm, backgroundColor: C.card, borderRadius: R.pill, paddingHorizontal: S.lg, height: 46 },
    searchInput: { flex: 1, fontFamily: F.semibold, fontSize: 16, color: C.ink, height: 46, ...({ outlineStyle: 'none' } as object) },
    exSection: { fontFamily: F.bold, fontSize: 15, color: C.ink2, marginTop: S.lg, marginBottom: 2 },
    exRow: { flexDirection: 'row', alignItems: 'center', gap: S.sm, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
    footer: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: S.lg, backgroundColor: C.page, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  }),
);
