import { useLocalSearchParams, useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DaySheet } from '@/components/Sheet';
import { Button, Card, Icon, Segmented, TypeBadge, Txt, tick } from '@/components/ui';
import type { IconName } from '@/components/ui';
import {
  ZONE_LABEL,
  estimateStep,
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
import type { ISODate, OwnTargets, Sport, StepDuration, Template, WorkoutBlock, WorkoutStep, WorkoutType, Zone } from '@/engine';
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
  warmup?: WorkoutStep;
  cooldown?: WorkoutStep;
  main: WorkoutBlock[];
}

const SPORT_LABEL: Record<Sport, string> = { run: 'Run', bike: 'Bike', swim: 'Swim' };
const EASY_ZONES = new Set<Zone>(['recovery', 'easy', 'steady', 'jog', 'walk', 'rest', 'pRecovery', 'pEndurance', 'sEasy', 'sSteady']);
const isRest = (s: WorkoutStep) => s.zone === 'walk' || s.zone === 'jog' || s.zone === 'rest' || (s.role === 'recover' && !stepValue(s));

/** Suggested warm-up and cool-down per sport (the same as the templates'). */
function suggestions(sport: Sport, t: OwnTargets) {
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
  const t = useMemo(() => (view ? ownTargets(view.plan.profile) : undefined), [view?.plan.profile]);
  const sports = view ? ownSports(view.plan.profile) : ['run' as Sport];

  const [date, setDate] = useState<ISODate>(existing?.date ?? dateParam ?? view?.today ?? '');
  const [sport, setSport] = useState<Sport>(existing ? sessionSport(existing) : sports[0]);
  const [draft, setDraft] = useState<Draft | undefined>(existing ? draftFrom(existing.blocks, existing.type, existing.title) : undefined);
  const [picking, setPicking] = useState(false);

  if (!view || !t) return null;
  const vdot = view.plan.baseVdot;
  // Planned and built sessions both count: a day takes at most two.
  const others = view.workoutsOn(date).filter((w) => w.id !== id).length;
  const full = (d: ISODate) => view.workoutsOn(d).filter((w) => w.id !== id).length >= 2 || d >= view.plan.raceDate && !view.plan.profile.own;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/plan'));

  const pick = (tpl: Template) => {
    tick();
    setDraft({ sport: tpl.sport, type: tpl.type, title: tpl.title, main: tpl.main });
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
            {sports.length > 1 ? (
              <View style={{ marginTop: S.lg }}>
                <Segmented value={sport} onChange={setSport} options={sports.map((s) => ({ value: s, label: SPORT_LABEL[s] }))} />
              </View>
            ) : null}
            <Txt v="h2" style={{ marginTop: S.xl }}>
              What kind of session?
            </Txt>
            <View style={{ gap: S.sm, marginTop: S.md }}>
              {templates(sport, t).map((tpl) => (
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
  const sug = suggestions(sport, t);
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
  const S_ = (role: WorkoutStep['role'], zone: Zone, d: StepDuration, label?: string) => ownStep(sport, role, zone, d, t, label);

  const add = (what: 'step' | 'repeat' | 'rest') => {
    tick();
    const km = (k: number): StepDuration => ({ kind: 'distance', meters: k * 1000 });
    const m = (x: number): StepDuration => ({ kind: 'distance', meters: x });
    const sec = (x: number): StepDuration => ({ kind: 'time', seconds: x });
    let b: WorkoutBlock;
    if (what === 'step') b = sport === 'run' ? S_('run', 'easy', km(1)) : sport === 'bike' ? S_('run', 'pEndurance', sec(600)) : S_('run', 'sSteady', m(200));
    else if (what === 'rest') b = sport === 'run' ? S_('recover', 'walk', sec(90), 'Walking rest') : sport === 'bike' ? S_('recover', 'pRecovery', sec(120), 'Easy spin') : S_('recover', 'rest', sec(30));
    else
      b = {
        kind: 'repeat',
        count: 4,
        steps:
          sport === 'run'
            ? [S_('work', 'interval', m(400), 'Interval'), S_('recover', 'walk', sec(60), 'Walking rest')]
            : sport === 'bike'
              ? [S_('work', 'pThreshold', sec(300), 'Threshold'), S_('recover', 'pRecovery', sec(120), 'Easy spin')]
              : [S_('work', 'sCss', m(100), 'CSS'), S_('recover', 'rest', sec(20))],
      };
    set({ main: [...draft.main, b] });
  };

  return (
    <View style={{ marginTop: S.lg }}>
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
          <StepCard step={draft.warmup} sport={sport} t={t} vdot={vdot} onChange={(s) => set({ warmup: s })} onRemove={() => set({ warmup: undefined })} />
        ) : (
          <Suggestion label="Suggested warm-up" step={sug.warmup} sport={sport} onUse={() => set({ warmup: sug.warmup })} />
        )}

        {draft.main.map((b, i) =>
          b.kind === 'step' ? (
            <StepCard key={i} step={b} sport={sport} t={t} vdot={vdot} onChange={(s) => updateMain([i], () => s)} onRemove={() => removeMain(i)} />
          ) : (
            <Card key={i} style={styles.repeat}>
              <View style={styles.repeatHead}>
                <Icon name="repeat" size={20} color={C.ink} />
                <Txt v="title" style={{ flex: 1 }}>
                  Repeat
                </Txt>
                <Stepper
                  text={`${b.count} ×`}
                  onMinus={() => set({ main: draft.main.map((x, k) => (k === i && x.kind === 'repeat' ? { ...x, count: Math.max(2, x.count - 1) } : x)) })}
                  onPlus={() => set({ main: draft.main.map((x, k) => (k === i && x.kind === 'repeat' ? { ...x, count: Math.min(30, x.count + 1) } : x)) })}
                />
                <RemoveButton onPress={() => removeMain(i)} />
              </View>
              {b.steps.map((s, j) => (
                <StepCard key={j} step={s} sport={sport} t={t} vdot={vdot} nested onChange={(n) => updateMain([i, j], () => n)} />
              ))}
            </Card>
          ),
        )}

        <View style={styles.addRow}>
          <AddButton icon="plus" label="Step" onPress={() => add('step')} />
          <AddButton icon="repeat" label="Repeat" onPress={() => add('repeat')} />
          <AddButton icon="pause" label="Rest" onPress={() => add('rest')} />
        </View>

        {draft.cooldown ? (
          <StepCard step={draft.cooldown} sport={sport} t={t} vdot={vdot} onChange={(s) => set({ cooldown: s })} onRemove={() => set({ cooldown: undefined })} />
        ) : (
          <Suggestion label="Suggested cool-down" step={sug.cooldown} sport={sport} onUse={() => set({ cooldown: sug.cooldown })} />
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
          {durationLabel(step.duration, sport)} {v ? `at ${targetText(sport, v)}` : ZONE_LABEL[step.zone].toLowerCase()}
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
  nested,
}: {
  step: WorkoutStep;
  sport: Sport;
  t: OwnTargets;
  vdot: number;
  onChange: (s: WorkoutStep) => void;
  onRemove?: () => void;
  nested?: boolean;
}) {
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
        {onRemove ? <RemoveButton onPress={onRemove} /> : null}
      </View>

      <View style={styles.durRow}>
        <Stepper
          text={undefined}
          onMinus={() => onChange({ ...step, duration: bump(d, sport, -1) })}
          onPlus={() => onChange({ ...step, duration: bump(d, sport, 1) })}
        >
          <TextInput
            key={durationValue(d, sport)}
            defaultValue={durationValue(d, sport)}
            onEndEditing={(e) => {
              const next = parseDurationText(e.nativeEvent.text, d.kind, sport);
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
            {named.map((n) => {
              const on = value === n.value && step.zone === n.zone;
              return (
                <Pressable key={n.zone} onPress={() => setTarget(n.value, n.zone)} style={[styles.chip, on && styles.chipOn]}>
                  <Text style={[styles.chipLabel, on && styles.chipTextOn]}>{n.label}</Text>
                  <Text style={[styles.chipValue, on && styles.chipTextOn]}>{targetText(sport, n.value).replace(/ \/(km|100 m)$/, '')}</Text>
                </Pressable>
              );
            })}
            <Pressable onPress={() => setTarget(undefined)} style={[styles.chip, value === undefined && styles.chipOn]}>
              <Text style={[styles.chipLabel, value === undefined && styles.chipTextOn]}>By feel</Text>
            </Pressable>
          </ScrollView>
          <View style={styles.ownRow}>
            <Txt v="small">Own target</Txt>
            <TextInput
              key={String(value)}
              defaultValue={value === undefined ? '' : sport === 'bike' ? String(value) : formatPace(value)}
              placeholder={sport === 'bike' ? '200' : sport === 'swim' ? '1:50' : '4:30'}
              placeholderTextColor={C.faint}
              onEndEditing={(e) => {
                const txt = e.nativeEvent.text.trim();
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

/** The number shown in the field: km (runs, rides), m (swims), or minutes. */
function durationValue(d: StepDuration, sport: Sport): string {
  if (d.kind === 'time') return d.seconds % 60 ? `${Math.floor(d.seconds / 60)}:${String(d.seconds % 60).padStart(2, '0')}` : String(d.seconds / 60);
  return sport === 'swim' ? String(d.meters) : String(Math.round(d.meters / 10) / 100);
}

function durationLabel(d: StepDuration, sport: Sport): string {
  return `${durationValue(d, sport)} ${d.kind === 'time' ? 'min' : sport === 'swim' ? 'm' : 'km'}`;
}

/** "12" or "1:30" minutes; km for runs and rides ("0.8"), metres for swims. */
function parseDurationText(text: string, kind: StepDuration['kind'], sport: Sport): StepDuration | undefined {
  const tx = text.trim().replace(',', '.');
  if (kind === 'time') {
    const ms = tx.match(/^(\d+)[:.](\d{1,2})$/);
    const seconds = ms ? Number(ms[1]) * 60 + Number(ms[2]) : /^\d+$/.test(tx) ? Number(tx) * 60 : NaN;
    return seconds >= 5 ? { kind: 'time', seconds } : undefined;
  }
  const v = parseKmInput(tx);
  if (!v) return undefined;
  return { kind: 'distance', meters: Math.round(sport === 'swim' ? v : v * 1000) };
}

/** One tap on − or +: finer steps for short steps. */
function bump(d: StepDuration, sport: Sport, dir: 1 | -1): StepDuration {
  if (d.kind === 'time') {
    const ref = dir > 0 ? d.seconds : d.seconds - 1;
    const step = ref < 120 ? 15 : ref < 1200 ? 60 : 300;
    return { kind: 'time', seconds: Math.max(15, d.seconds + dir * step) };
  }
  const ref = dir > 0 ? d.meters : d.meters - 1;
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
    durInput: { fontFamily: F.bold, fontSize: 20, color: C.ink, minWidth: 64, textAlign: 'center', paddingVertical: 4 },
    unit: { fontFamily: F.medium, fontSize: 15, color: C.ink2 },
    unitChip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, height: 30, borderRadius: R.pill, backgroundColor: C.fill },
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
    addBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 44, borderRadius: R.tile, backgroundColor: C.fill },
    addText: { fontFamily: F.semibold, fontSize: 15, color: C.ink },
    footer: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: S.lg, backgroundColor: C.page, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  }),
);
