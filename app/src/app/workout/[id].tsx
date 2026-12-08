import { useLocalSearchParams, useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Card, Grad, Icon, IconButton, Metric, Section, Segmented, Txt, tick } from '@/components/ui';
import type { IconName } from '@/components/ui';
import { RouteTrace, WatchBadge, StepList, StructureChart, headline } from '@/components/workout';
import { stepTargetShort } from '@/components/measure';
import {
  ZONE_LABEL,
  addDays,
  analyzeWorkout,
  flattenBlocks,
  formatClock,
  formatLongDate,
  formatMinutes,
  formatPace,
  formatShortDate,
  canEase,
  hasBike,
  hasRun,
} from '@/engine';
import type { CompletedActivity, ISODate, StepResult, Zone } from '@/engine';
import { DaySheet, Sheet } from '@/components/Sheet';
import { canGoIndoors, indoorBlocks, pushWorkout, syncWatch, useWatchSyncState } from '@/services/sync';
import { PROVIDER_LABEL } from '@/services/watch/types';
import { useAppStore, usePlanView } from '@/store/appStore';
import { C, F, HERO_GRAD, R, S, TYPE_ICON, TYPE_LABEL, ZONE_GRAD, themed } from '@/theme';
import { useScheme } from '@/theme/scheme';

export default function WorkoutScreen() {
  // Redraw with the new colours when the scheme changes.
  useScheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const view = usePlanView();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const connected = useAppStore((s) => s.watch.connected);
  const setSkipped = useAppStore((s) => s.setSkipped);
  const setDone = useAppStore((s) => s.setDone);
  const setEased = useAppStore((s) => s.setEased);
  const workout = view?.plan.workouts.find((w) => w.id === id);
  const watchState = useWatchSyncState(workout);
  const provider = PROVIDER_LABEL[useAppStore((s) => s.watch.provider)];
  const [pushing, setPushing] = useState(false);
  const [pushError, setPushError] = useState<string>();
  const indoor = useAppStore((s) => !!(id && s.indoor[id]));
  const setIndoor = useAppStore((s) => s.setIndoor);

  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  if (!view || !workout) {
    return (
      <View style={[styles.empty, { paddingTop: insets.top }]}>
        <Txt v="h2">Session not found</Txt>
        <Txt v="bodyReg" style={{ marginTop: 4 }}>
          It is no longer part of your plan.
        </Txt>
        <Button title="Back to plan" onPress={back} style={{ marginTop: S.xl }} />
      </View>
    );
  }

  const status = view.statusOf(workout);
  const act = view.matches.get(workout.id);
  const analysis = act ? analyzeWorkout(workout, act) : undefined;
  const byHand = view.doneByHand(workout);
  const eased = !!workout.eased;
  const future = workout.date > view.today;
  const isRace = workout.type === 'race';
  /** Changes on the plan reach the watch on the next sync; do it now when a watch is connected. */
  const resync = () => {
    if (connected) syncWatch().catch(() => undefined);
  };
  // Rides have an indoor-trainer version and runs a treadmill version: the same steps in minutes.
  const bike = hasBike(workout.blocks);
  const run = hasRun(workout.blocks);
  const indoorable = canGoIndoors(workout);
  const blocks = indoor && indoorable ? indoorBlocks(workout) : workout.blocks;
  const shown = { ...workout, blocks };
  const head = headline(shown);
  // One legend entry per zone and target; when a zone has two targets (e.g. a drop set), the step label tells them apart.
  const flat = flattenBlocks(blocks);
  const zones = Array.from(new Map(flat.map((s) => [`${s.zone}:${stepTargetShort(s) ?? ''}`, s])).values());
  const multi = new Set(zones.map((s) => s.zone).filter((z, i, a) => a.indexOf(z) !== i));
  // In a brick or race day the run is named by its step ("Run off the bike"), not by its pace zone.
  const mixed = new Set(flat.map((s) => s.sport ?? 'run')).size > 1;
  const keyLabel = (s: (typeof flat)[number]) => (multi.has(s.zone) || (mixed && (s.sport ?? 'run') === 'run') ? s.label : undefined);

  const send = async () => {
    setPushing(true);
    setPushError(undefined);
    try {
      await pushWorkout(workout);
      tick();
    } catch (e) {
      setPushError(e instanceof Error ? e.message : String(e));
    } finally {
      setPushing(false);
    }
  };

  return (
    <ScrollView style={{ backgroundColor: C.page }} contentContainerStyle={{ paddingBottom: 64 }}>
      <Grad colors={HERO_GRAD[workout.type]} style={[styles.header, { paddingTop: insets.top + S.sm }]}>
        <Icon name={TYPE_ICON[workout.type]} size={230} color="rgba(255,255,255,0.12)" style={styles.watermark} />
        <View style={styles.headerBar}>
          <IconButton icon="chevron-left" label="Back" onPress={back} light />
          {status === 'completed' || status === 'skipped' ? (
            <View style={styles.done}>
              <Icon name={status === 'completed' ? 'check-bold' : 'debug-step-over'} size={14} color="#000" />
              <Text style={styles.doneText}>{status === 'completed' ? 'Completed' : 'Skipped'}</Text>
            </View>
          ) : eased ? (
            <View style={styles.done}>
              <Icon name="feather" size={14} color="#000" />
              <Text style={styles.doneText}>Easier today</Text>
            </View>
          ) : null}
        </View>
        <View style={styles.typeChip}>
          <Icon name={TYPE_ICON[workout.type]} size={16} color="#fff" />
          <Text style={styles.typeChipText}>{TYPE_LABEL[workout.type]}</Text>
        </View>
        <Text style={styles.title}>{workout.title}</Text>
        <Text style={styles.subtitle}>{workout.subtitle}</Text>
        <Text style={styles.date}>
          {formatLongDate(workout.date)}
          {workout.slot ? (workout.slot === 'am' ? ', morning' : ', evening') : ''}, week {workout.week}
        </Text>
      </Grad>

      <View style={styles.body}>
        <Card style={styles.metrics}>
          <Metric value={String(workout.distanceKm)} unit="km" label="Distance" />
          <View style={styles.vr} />
          <Metric value={formatMinutes(workout.durationMin).replace(' min', '')} unit={workout.durationMin < 60 ? 'min' : undefined} label="Estimated time" />
          <View style={styles.vr} />
          <Metric value={head ? head.value : 'Hard'} unit={head?.unit} label={head ? head.label : 'Effort'} />
        </Card>

        {/* A synced run goes first: once the session is done, what you ran matters more than the plan. */}
        {act && analysis ? (
          <Section
            title={act.sport === 'bike' ? 'Your ride' : act.sport === 'swim' ? 'Your swim' : 'Your run'}
            right={<Icon name="check-circle" size={22} color={C.success} />}
          >
            <Pressable
              onPress={() => router.push(`/run/${workout.id}`)}
              accessibilityRole="button"
              accessibilityLabel="Open the details of this run"
              style={({ pressed }) => pressed && { opacity: 0.85 }}
            >
            <Card>
              <View style={styles.runHead}>
                {act.route ? <RouteTrace route={act.route} /> : null}
                <View style={{ flex: 1 }}>
                  <Txt v="title" numberOfLines={2}>
                    {act.name || workout.title}
                  </Txt>
                  <Txt v="small">{startedAt(act, view.today)}</Txt>
                </View>
                <Icon name="chevron-right" size={26} color={C.ink3} />
              </View>
              <View style={styles.runStats}>
                <Metric value={(act.distanceM / 1000).toFixed(1)} unit="km" label="Distance" />
                {act.sport === 'bike' ? (
                  <Metric value={(3600 / analysis.avgPace).toFixed(1)} unit="km/h" label="Avg speed" />
                ) : act.sport === 'swim' ? (
                  <Metric value={formatPace(analysis.avgPace / 10)} unit="/100 m" label="Avg pace" />
                ) : (
                  <Metric value={formatPace(analysis.avgPace)} unit="/km" label="Avg pace" />
                )}
                <Metric value={formatClock(act.durationS)} label="Time" />
                {act.avgHr ? <Metric value={String(act.avgHr)} unit="bpm" label="Avg HR" /> : null}
              </View>
              {analysis.lapsMatched && (act.sport ?? 'run') === 'run' ? (
                <View style={styles.table}>
                  <View style={styles.tr}>
                    <Text style={[styles.th, { flex: 1.5 }]}>Step</Text>
                    <Text style={[styles.th, styles.kmCol]}>km</Text>
                    <Text style={styles.th}>Target</Text>
                    <Text style={[styles.th, { textAlign: 'right' }]}>Actual</Text>
                  </View>
                  {analysis.steps
                    .filter((s) => s.role !== 'recover')
                    .map((s, i) => (
                      <ResultRow key={i} result={s} />
                    ))}
                </View>
              ) : (
                <Txt v="small" style={{ marginTop: S.lg }}>
                  {(act.sport ?? 'run') === 'run'
                    ? 'Step-by-step results appear when the session is run as the workout on your watch.'
                    : 'Synced from your watch.'}
                </Txt>
              )}
            </Card>
            </Pressable>
            <Txt v="small" style={{ marginTop: S.sm, marginLeft: S.xs }}>
              Source: {act.source === 'demo' ? 'Demo watch' : [PROVIDER_LABEL[act.source], act.device].filter(Boolean).join(' ')}
            </Txt>
          </Section>
        ) : null}

        <View style={styles.actions}>
          <ActionButton
            icon="check"
            label={status === 'completed' ? 'Done' : 'Mark as done'}
            on={status === 'completed'}
            tone="success"
            disabled={future || isRace || (status === 'completed' && !byHand)}
            onPress={() => {
              tick();
              setDone(workout.id, !byHand);
              resync();
            }}
          />
          <ActionButton
            icon="debug-step-over"
            label={status === 'skipped' ? 'Skipped' : 'Skip workout'}
            on={status === 'skipped'}
            disabled={status === 'completed' || isRace}
            onPress={() => {
              tick();
              setSkipped(workout.id, status !== 'skipped');
              resync();
            }}
          />
          <ActionButton
            icon="feather"
            label={eased ? 'Easier today' : 'Not feeling 100%'}
            on={eased}
            disabled={!eased && (!canEase(workout, view.today) || status === 'completed' || status === 'skipped')}
            onPress={() => {
              tick();
              setEased(workout.id, !eased);
              resync();
            }}
          />
        </View>
        {view.plan.custom?.some((s) => s.id === workout.id) ? <OwnActions id={workout.id} date={workout.date} onDeleted={back} resync={resync} /> : null}

        {eased ? (
          <Note icon="feather">
            <Text style={styles.noteStrong}>Easier today: </Text>
            {workout.eased!.note}. Tap "Easier today" again for the full session.
          </Note>
        ) : byHand ? (
          <Note icon="check">Ticked off by hand. If you ran with a watch, the run still shows here when it syncs.</Note>
        ) : status === 'skipped' ? (
          <Note icon="debug-step-over">Skipped{connected ? ' and taken off your watch' : ''}. Tap "Skipped" to put it back.</Note>
        ) : null}

        {indoorable && status !== 'completed' && status !== 'skipped' ? (
          <View style={{ marginTop: S.lg }}>
            <Segmented
              value={indoor ? 'indoor' : 'outdoor'}
              onChange={(v) => {
                tick();
                setIndoor(workout.id, v === 'indoor');
                resync();
              }}
              options={[
                { value: 'outdoor', label: 'Outdoor' },
                { value: 'indoor', label: bike && run ? 'Indoors' : bike ? 'Indoor trainer' : 'Treadmill' },
              ]}
            />
            {indoor ? (
              <Txt v="small" style={{ marginTop: S.sm }}>
                {bike && run
                  ? 'The ride in minutes at the same watts, then the run in minutes at treadmill speeds. This version goes to your watch.'
                  : bike
                    ? 'Same watts, in minutes, for a smart trainer. This version goes to your watch.'
                    : 'Same session in minutes, with the treadmill speed for each step. Set a 1 % incline to match running outside. This version goes to your watch.'}
              </Txt>
            ) : null}
          </View>
        ) : null}

        <Section title="Structure">
          <Card>
            <StructureChart workout={shown} />
            <View style={styles.zones}>
              {zones.map((s) => (
                <ZoneKey key={`${s.zone}:${stepTargetShort(s) ?? ''}`} zone={s.zone} value={stepTargetShort(s)} label={keyLabel(s)} />
              ))}
            </View>
          </Card>
        </Section>

        <Section title="Session">
          <Card style={{ paddingVertical: S.sm }}>
            <StepList blocks={blocks} />
          </Card>
        </Section>


        {workout.date >= view.today && status !== 'completed' && status !== 'skipped' ? (
          <Section title={provider}>
            <Card>
              {connected ? (
                <>
                  <WatchBadge state={watchState} />
                  <Button
                    title={watchState === 'synced' ? 'Send again' : watchState === 'outdated' ? `Update on ${provider}` : `Send to ${provider}`}
                    icon="watch-variant"
                    variant={watchState === 'synced' ? 'secondary' : 'primary'}
                    onPress={send}
                    loading={pushing}
                    style={{ marginTop: S.lg }}
                  />
                  {pushError ? (
                    <Txt v="small" color={C.danger} style={{ marginTop: S.sm }}>
                      {pushError}
                    </Txt>
                  ) : null}
                </>
              ) : (
                <>
                  <Txt v="bodyReg">Connect your Garmin or COROS watch to get this session on it.</Txt>
                  <Button
                    title="Connect a watch"
                    variant="secondary"
                    icon="watch-variant"
                    onPress={() => router.push('/settings')}
                    style={{ marginTop: S.lg }}
                  />
                </>
              )}
            </Card>
          </Section>
        ) : null}

      </View>
    </ScrollView>
  );
}

/** Own programs: edit, copy to another day, repeat weekly, delete. */
function OwnActions({ id, date, onDeleted, resync }: { id: string; date: string; onDeleted: () => void; resync: () => void }) {
  const router = useRouter();
  const view = usePlanView()!;
  const copySession = useAppStore((s) => s.copySession);
  const deleteSession = useAppStore((s) => s.deleteSession);
  const [sheet, setSheet] = useState<'copy' | 'repeat'>();
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState<string>();
  const full = (d: string) => view.workoutsOn(d).length >= 2 || (!view.plan.profile.own && d >= view.plan.raceDate);
  const copyTo = (dates: string[]) => {
    const free = dates.filter((d) => !full(d));
    copySession(id, free);
    resync();
    setSheet(undefined);
    setDone(
      free.length === 1
        ? `Copied to ${formatLongDate(free[0])}.`
        : `Copied to ${free.length} more weeks${free.length < dates.length ? ` (${dates.length - free.length} skipped: two sessions already)` : ''}.`,
    );
  };
  return (
    <View style={{ marginTop: S.lg }}>
      <View style={styles.ownRow}>
        <SmallAction icon="pencil-outline" label="Edit" onPress={() => router.push(`/build?id=${id}`)} />
        <SmallAction icon="content-copy" label="Copy" onPress={() => setSheet('copy')} />
        <SmallAction icon="calendar-sync-outline" label="Repeat weekly" onPress={() => setSheet('repeat')} />
        <SmallAction
          icon="trash-can-outline"
          label={confirm ? 'Tap to delete' : 'Delete'}
          danger={confirm}
          onPress={() => {
            if (!confirm) return setConfirm(true);
            deleteSession(id);
            resync();
            onDeleted();
          }}
        />
      </View>
      {done ? <Note icon="check">{done}</Note> : null}
      {sheet === 'copy' ? (
        <DaySheet
          open
          onClose={() => setSheet(undefined)}
          title="Copy to which day?"
          initial={date}
          minDate={view.plan.startDate}
          isFull={full}
          action="Copy here"
          onPick={(d) => copyTo([d])}
        />
      ) : null}
      <Sheet open={sheet === 'repeat'} onClose={() => setSheet(undefined)} title="Repeat every week for">
        <View style={{ gap: S.sm }}>
          {[2, 4, 8, 12].map((n) => (
            <Button
              key={n}
              variant="secondary"
              title={`${n} more weeks`}
              onPress={() => copyTo(Array.from({ length: n }, (_, i) => addDays(date, 7 * (i + 1))))}
            />
          ))}
        </View>
      </Sheet>
    </View>
  );
}

function SmallAction({ icon, label, onPress, danger }: { icon: IconName; label: string; onPress: () => void; danger?: boolean }) {
  return (
    <Pressable
      onPress={() => {
        tick();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.small, danger && { backgroundColor: C.danger }, pressed && { opacity: 0.6 }]}
    >
      <Icon name={icon} size={18} color={danger ? '#fff' : C.ink} />
      <Text style={[styles.smallText, danger && { color: '#fff' }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

/** One of the three round buttons under the header: mark as done, skip, not feeling 100%. */
function ActionButton({
  icon,
  label,
  on,
  tone,
  disabled,
  onPress,
}: {
  icon: IconName;
  label: string;
  on: boolean;
  tone?: 'success';
  disabled?: boolean;
  onPress: () => void;
}) {
  const fill = on ? (tone === 'success' ? C.success : C.ink) : undefined;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ selected: on, disabled }}
      accessibilityLabel={label}
      style={({ pressed }) => [styles.action, (disabled || pressed) && { opacity: disabled ? 0.35 : 0.6 }]}
    >
      <View style={[styles.actionCircle, fill ? { backgroundColor: fill, borderColor: fill } : null]}>
        <Icon name={icon} size={26} color={fill ? (tone === 'success' ? '#fff' : C.onInk) : C.ink} />
      </View>
      <Text style={[styles.actionLabel, on && { fontFamily: F.bold }]} numberOfLines={2}>
        {label}
      </Text>
    </Pressable>
  );
}

/** "Today · 16.50": when the run started, in the phone's own clock format. */
function startedAt(act: CompletedActivity, today: ISODate): string {
  const day = act.date === today ? 'Today' : act.date === addDays(today, -1) ? 'Yesterday' : formatShortDate(act.date);
  // Built from parts: startTime is the watch's local time with no zone, so it must not be parsed as UTC.
  const [h, m] = act.startTime.slice(11, 16).split(':').map(Number);
  return `${day} · ${new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

function Note({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <View style={styles.note}>
      <Icon name={icon} size={18} color={C.ink2} style={{ marginTop: 1 }} />
      <Text style={styles.noteText}>{children}</Text>
    </View>
  );
}

function ZoneKey({ zone, value, label }: { zone: Zone; value?: string; label?: string }) {
  return (
    <View style={styles.zoneKey}>
      <Grad colors={ZONE_GRAD[zone]} style={styles.zoneDot} />
      <Txt v="small" color={C.ink}>
        {label ?? ZONE_LABEL[zone]}
        {value ? <Text style={{ color: C.ink2 }}> {value}</Text> : null}
      </Txt>
    </View>
  );
}

function ResultRow({ result }: { result: StepResult }) {
  const off = Math.abs(result.deviation) > 0.02;
  const color = !result.target ? C.ink : off ? (result.deviation > 0 ? C.warn : C.info) : C.success;
  const icon = !result.target ? undefined : off ? (result.deviation > 0 ? 'arrow-down' : 'arrow-up') : 'check';
  return (
    <View style={styles.tr}>
      <Text style={[styles.td, { flex: 1.5 }]} numberOfLines={1}>
        {result.label}
      </Text>
      <Text style={[styles.td, styles.kmCol]}>{(result.distanceM / 1000).toFixed(2)}</Text>
      <Text style={[styles.td, { color: C.ink2 }]}>{result.target ? formatPace(result.target.target) : '–'}</Text>
      <View style={{ flex: 1, flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center' }}>
        <Text style={[styles.td, { flex: 0, color, fontFamily: F.bold }]}>{formatPace(result.actualPace)}</Text>
        {icon ? <Icon name={icon} size={16} color={color} style={{ marginLeft: 3 }} /> : null}
      </View>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.page, padding: S.xl },
  header: { paddingHorizontal: S.xl, paddingBottom: 64, overflow: 'hidden' },
  watermark: { position: 'absolute', right: -40, bottom: -10 },
  headerBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  typeChip: {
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
  typeChipText: { fontFamily: F.semibold, fontSize: 13, color: '#fff' },
  title: { fontFamily: F.display, fontSize: 56, lineHeight: 58, color: '#fff', marginTop: S.md },
  subtitle: { fontFamily: F.semibold, fontSize: 20, color: 'rgba(255,255,255,0.94)' },
  date: { fontFamily: F.medium, fontSize: 14, color: 'rgba(255,255,255,0.8)', marginTop: S.md },
  done: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#fff', paddingHorizontal: 12, height: 32, borderRadius: R.pill },
  // The chip is white on the coloured header in both schemes.
  doneText: { fontFamily: F.bold, fontSize: 14, color: '#000' },
  body: { paddingHorizontal: S.lg, marginTop: -44 },
  metrics: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  actions: { flexDirection: 'row', justifyContent: 'space-around', marginTop: S.xl, paddingHorizontal: S.sm },
  action: { flex: 1, alignItems: 'center', gap: 8 },
  actionCircle: {
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 1.5,
    borderColor: C.rule,
    backgroundColor: C.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionLabel: { fontFamily: F.semibold, fontSize: 13, color: C.ink, textAlign: 'center', maxWidth: 104 },
  ownRow: { flexDirection: 'row', gap: S.sm },
  small: { flex: 1, alignItems: 'center', gap: 4, paddingVertical: S.sm, borderRadius: R.tile, backgroundColor: C.card },
  smallText: { fontFamily: F.semibold, fontSize: 12, color: C.ink },
  note: { flexDirection: 'row', gap: S.sm, backgroundColor: C.card, borderRadius: R.tile, padding: S.md, marginTop: S.lg },
  noteText: { flex: 1, fontFamily: F.regular, fontSize: 14, lineHeight: 20, color: C.ink2 },
  noteStrong: { fontFamily: F.bold, color: C.ink },
  vr: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', backgroundColor: C.line },
  zones: { flexDirection: 'row', flexWrap: 'wrap', gap: S.md, marginTop: S.lg },
  zoneKey: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  zoneDot: { width: 12, height: 12, borderRadius: 4 },
  runHead: { flexDirection: 'row', alignItems: 'center', gap: S.lg, marginBottom: S.lg },
  runStats: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', rowGap: S.md },
  table: { marginTop: S.lg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  tr: { flexDirection: 'row', alignItems: 'center', paddingVertical: 9 },
  th: { flex: 1, fontFamily: F.semibold, fontSize: 13, color: C.ink3 },
  td: { flex: 1, fontFamily: F.medium, fontSize: 15, color: C.ink },
  kmCol: { flex: 0.8 },
}));
