import * as AppleAuthentication from 'expo-apple-authentication';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Button, Card, Divider, Section, Segmented, Txt, tick } from '@/components/ui';
import {
  LEVEL_LABEL,
  RACE_LABEL,
  formatKm,
  WEEKDAY_LONG,
  WEEKDAY_SHORT,
  ZONE_LABEL,
  addDays,
  defaultRaceDate,
  demoStartDate,
  formatClock,
  formatPace,
  formatShortDate,
  generatePlan,
  goalZone,
  TRI_LABEL,
  cssFrom,
  swimPaceFor,
  triRunPace,
  wattsFor,
  paceRangeForZone,
  simulateHistory,
  todayISO,
  vdotOnDate,
  hrRange,
  usesHeartRate,
  MIN_MAX_HR,
  MAX_MAX_HR,
} from '@/engine';
import type { UserProfile, Zone } from '@/engine';
import { clearWatchCalendar, getWatchClient, syncWatch, useSyncStore } from '@/services/sync';
import {
  AccountError,
  appleSignInAvailable,
  deleteAccountAndData,
  refreshAccount,
  signInDeveloper,
  signInWithAppleAccount,
  signOutAccount,
} from '@/services/account';
import { PROVIDER_LABEL } from '@/services/watch/types';
import { useAppStore } from '@/store/appStore';
import { C, F, R, S, themed } from '@/theme';
import { useScheme } from '@/theme/scheme';

// Web only: hide the browser focus ring (iOS has none).
const noOutline = { outlineStyle: 'none' } as object;

const RISK_LABEL = { low: 'Rarely injured', moderate: 'Sometimes injured', high: 'Often injured' } as const;

function Row({ label, value, last }: { label: string; value: string; last?: boolean }) {
  return (
    <>
      <View style={styles.row}>
        <Txt v="body" color={C.ink2}>
          {label}
        </Txt>
        <Txt v="label" style={{ flexShrink: 1, textAlign: 'right' }}>
          {value}
        </Txt>
      </View>
      {last ? null : <Divider />}
    </>
  );
}

export default function SettingsScreen() {
  // Redraw with the new colours when the scheme changes.
  const scheme = useScheme();
  const router = useRouter();
  const watch = useAppStore((s) => s.watch);
  const plan = useAppStore((s) => s.plan);
  const suggestions = useAppStore((s) => s.suggestions);
  const setWatch = useAppStore((s) => s.setWatch);
  const resetPlan = useAppStore((s) => s.resetPlan);
  const loadDemo = useAppStore((s) => s.loadDemo);
  const syncing = useSyncStore((s) => s.syncing);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [serverUrl, setServerUrl] = useState(watch.serverUrl);
  const [appleAvailable, setAppleAvailable] = useState(false);
  const [confirmAccountDelete, setConfirmAccountDelete] = useState(false);
  const setRunTargets = useAppStore((s) => s.setRunTargets);
  const appearance = useAppStore((s) => s.appearance);
  const setAppearance = useAppStore((s) => s.setAppearance);
  const [targetMode, setTargetMode] = useState<'pace' | 'hr'>(plan?.profile.targets === 'hr' ? 'hr' : 'pace');
  const [maxHrText, setMaxHrText] = useState(plan?.profile.maxHr ? String(plan.profile.maxHr) : '');
  const live = watch.mode === 'live';
  const account = live ? watch.account : undefined;

  useEffect(() => {
    appleSignInAvailable().then(setAppleAvailable);
    refreshAccount();
  }, []);

  /** Runs an account action with the busy state and error line. A cancelled Apple sheet is not an error. */
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      tick();
    } catch (e) {
      if (!(e instanceof AccountError && e.code === 'cancelled')) setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  /** The server address is saved before signing in, since the account lives on that server. */
  const saveServer = () => {
    if (!serverUrl.trim()) throw new Error('Enter your RunPlan server address first.');
    if (serverUrl.trim() !== watch.serverUrl) setWatch({ serverUrl: serverUrl.trim(), account: undefined });
  };

  const connect = async () => {
    setBusy(true);
    setError(undefined);
    try {
      if (watch.mode === 'live') {
        if (!serverUrl.trim()) throw new Error('Enter your RunPlan server address first.');
        setWatch({ serverUrl: serverUrl.trim() });
      }
      const ok = await getWatchClient(useAppStore.getState().watch).connect();
      if (ok) {
        tick();
        setWatch({ connected: true, lastError: undefined });
        await syncWatch();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await clearWatchCalendar();
      await getWatchClient().disconnect();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setWatch({ connected: false, records: {}, lastSyncAt: undefined });
      setBusy(false);
    }
  };

  const startDemo = () => {
    const today = todayISO();
    const base = plan?.profile;
    const start = demoStartDate(today);
    const raceDate = base && base.raceDate > addDays(today, 28) ? base.raceDate : defaultRaceDate(base?.goal ?? 'half', start, base?.longRunDay ?? 6);
    const profile: UserProfile = {
      // Keep an Ironman plan an Ironman plan in the demo.
      program: base?.program ?? 'run',
      tri: base?.tri,
      goal: base?.goal ?? 'half',
      raceDate,
      eventName: base?.eventName ?? 'Copenhagen Half Marathon',
      startDate: start,
      runsPerWeek: base?.runsPerWeek ?? 4,
      availableDays: base?.availableDays ?? [1, 2, 3, 4, 5, 6],
      longRunDay: base?.longRunDay ?? 6,
      injuryRisk: base?.injuryRisk ?? 'moderate',
      level: base?.level ?? 'intermediate',
      raceResults: base?.raceResults ?? [{ distance: '10k', timeSec: 47 * 60 }],
      currentWeeklyKm: base?.currentWeeklyKm ?? 28,
      longestRunKm: base?.longestRunKm ?? 14,
      doubleDays: base?.doubleDays ?? [],
    };
    const demoPlan = generatePlan(profile);
    // Key sessions run about 6 % slow so the fine-tuning suggestion shows up.
    const history = simulateHistory(demoPlan, today, { keySlowdown: 0.06, seed: 7 });
    loadDemo(profile, history);
    syncWatch().catch(() => undefined);
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  const hrOn = !!plan && usesHeartRate(plan.profile);
  const maxHrValue = Number(maxHrText.replace(/[^0-9]/g, ''));
  const maxHrValid = maxHrValue >= MIN_MAX_HR && maxHrValue <= MAX_MAX_HR;

  const accepted = suggestions.filter((s) => s.status === 'accepted');
  const zones: Zone[] = plan ? ['easy', 'marathon', 'threshold', 'interval', goalZone(plan.profile.goal)] : [];
  const vdotNow = plan ? vdotOnDate(plan, todayISO()) : 0;

  return (
    <ScrollView style={{ backgroundColor: C.page }} contentContainerStyle={styles.content}>
      <Section title="Your watch" first>
        <Card>
          <View style={styles.status}>
            <View style={[styles.dot, { backgroundColor: watch.connected ? C.success : C.ink3 }]} />
            <Txt v="title">
              {watch.connected
                ? `Connected to ${PROVIDER_LABEL[watch.provider]}${watch.mode === 'demo' ? ' (demo)' : ''}`
                : 'No watch connected'}
            </Txt>
          </View>

          {!watch.connected ? (
            <>
              <Txt v="small" style={{ marginTop: S.lg, marginBottom: S.sm }}>
                Watch brand
              </Txt>
              <Segmented
                value={watch.provider}
                onChange={(p) => setWatch({ provider: p })}
                options={[
                  { value: 'garmin', label: 'Garmin' },
                  { value: 'coros', label: 'COROS' },
                ]}
              />
              <Txt v="small" style={{ marginTop: S.lg, marginBottom: S.sm }}>
                Connection
              </Txt>
              <Segmented
                value={watch.mode}
                onChange={(m) => setWatch({ mode: m })}
                options={[
                  { value: 'demo', label: 'Demo' },
                  { value: 'live', label: 'Real watch' },
                ]}
              />
            </>
          ) : null}

          {live && !watch.connected && !account ? (
            <View style={{ marginTop: S.lg }}>
              <Txt v="small">RunPlan server address</Txt>
              <TextInput
                value={serverUrl}
                onChangeText={setServerUrl}
                placeholder="https://your-server.example.com"
                placeholderTextColor={C.ink3}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                style={styles.input}
                accessibilityLabel="RunPlan server address"
              />
            </View>
          ) : !live && !watch.connected ? (
            <Txt v="small" style={{ marginTop: S.md }}>
              Demo mode simulates a watch on this phone: sessions are sent to a pretend watch and runs appear for past sessions.
            </Txt>
          ) : null}

          {live ? (
            account ? (
              <View style={[styles.row, { marginTop: S.sm }]}>
                <View style={{ flexShrink: 1 }}>
                  <Txt v="small">{account.kind === 'apple' ? 'Signed in with Apple' : 'Signed in (developer)'}</Txt>
                  <Txt v="label" numberOfLines={1}>
                    {account.name ?? account.email ?? 'Your Apple ID'}
                  </Txt>
                </View>
                <Button title="Sign out" variant="ghost" onPress={() => run(signOutAccount)} />
              </View>
            ) : (
              <View style={{ marginTop: S.lg, gap: S.sm }}>
                <Txt v="small">
                  {watch.needsAppleSignIn
                    ? 'Sign in with Apple once to keep syncing. Your watch connection stays as it is.'
                    : 'Sign in with Apple to connect your watch. Your plan stays on this phone; the server keeps only what syncing needs.'}
                </Txt>
                {appleAvailable ? (
                  <AppleAuthentication.AppleAuthenticationButton
                    buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
                    buttonStyle={
                      scheme === 'dark' ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK
                    }
                    cornerRadius={25}
                    style={{ height: 50, width: '100%' }}
                    onPress={() =>
                      run(async () => {
                        saveServer();
                        await signInWithAppleAccount();
                      })
                    }
                  />
                ) : (
                  <Txt v="small" color={C.ink2}>
                    Sign in with Apple works in the iPhone app.
                  </Txt>
                )}
                {__DEV__ ? (
                  <Button
                    title="Developer sign-in"
                    variant="secondary"
                    loading={busy}
                    onPress={() =>
                      run(async () => {
                        saveServer();
                        await signInDeveloper();
                      })
                    }
                  />
                ) : null}
              </View>
            )
          ) : null}

          {watch.connected ? (
            <View style={{ marginTop: S.md }}>
              <View style={styles.row}>
                <Txt v="body" color={C.ink2}>
                  Sync when the app opens
                </Txt>
                <Switch value={watch.autoSync} onValueChange={(v) => setWatch({ autoSync: v })} trackColor={{ true: C.switchOn, false: C.line }} />
              </View>
              <Divider />
              <Row label="Last sync" value={watch.lastSyncAt ? new Date(watch.lastSyncAt).toLocaleString() : 'Never'} last />
              <View style={{ flexDirection: 'row', gap: S.sm, marginTop: S.lg }}>
                <Button
                  title="Sync now"
                  icon="sync"
                  variant="secondary"
                  loading={syncing}
                  onPress={() => syncWatch().catch((e) => setError(String(e?.message ?? e)))}
                  style={{ flex: 1 }}
                />
                <Button title="Disconnect" variant="danger" onPress={disconnect} loading={busy} style={{ flex: 1 }} />
              </View>
            </View>
          ) : !live || account ? (
            <Button
              title={`Connect ${PROVIDER_LABEL[watch.provider]}`}
              icon="watch-variant"
              onPress={connect}
              loading={busy}
              style={{ marginTop: S.lg }}
            />
          ) : null}
          {error || watch.lastError ? (
            <Txt v="small" color={C.danger} style={{ marginTop: S.md }}>
              {error ?? watch.lastError}
            </Txt>
          ) : null}
          <Txt v="small" style={{ marginTop: S.lg }}>
            {watch.provider === 'coros'
              ? 'The next 7 days of sessions are added to your COROS calendar and updated when your plan changes. COROS does not let apps remove sessions, so a session you move or delete must also be removed in the COROS app. Runs from your watch come back automatically.'
              : 'The next 7 days of sessions stay on your Garmin Connect calendar and update when your plan changes. Runs from your watch come back automatically.'}
          </Txt>
        </Card>
      </Section>

      {plan ? (
        <>
          {plan.profile.tri ? (
            <Section title="Swim and bike targets">
              <Card style={{ paddingVertical: S.sm }}>
                {(() => {
                  const t = plan.profile.tri;
                  const ctx = { distance: t.distance, ftp: t.ftp, css: cssFrom(t.swimPace) };
                  const rows: [string, string][] = [
                    ['Swim, CSS pace', `${formatPace(ctx.css)} /100 m`],
                    ['Swim, race pace', `${formatPace(swimPaceFor(ctx, 'sRace'))} /100 m`],
                    ['Bike, endurance', `${wattsFor(ctx, 'pEndurance')} W`],
                    ['Bike, sweet spot', `${wattsFor(ctx, 'pSweetSpot')} W`],
                    ['Bike, threshold', `${wattsFor(ctx, 'pThreshold')} W`],
                    ['Bike, race power', `${wattsFor(ctx, 'pRace')} W`],
                    ['Run, race pace', `${formatPace(triRunPace(vdotNow, t.distance))} /km`],
                  ];
                  return rows.map(([k, v], i) => <Row key={k} label={k} value={v} last={i === rows.length - 1} />);
                })()}
              </Card>
            </Section>
          ) : null}

          <Section title="Run targets">
            <Card>
              <Segmented
                value={targetMode}
                onChange={(m) => {
                  setTargetMode(m);
                  if (m === 'pace') setRunTargets('pace');
                  else if (maxHrValid) setRunTargets('hr', maxHrValue);
                }}
                options={[
                  { value: 'pace', label: 'Pace' },
                  { value: 'hr', label: 'Heart rate' },
                ]}
              />
              {targetMode === 'hr' ? (
                <>
                  <View style={[styles.row, { marginTop: S.md }]}>
                    <View style={{ flexShrink: 1 }}>
                      <Txt v="label">Max heart rate</Txt>
                      <Txt v="small">From a hard race finish or a test. Or estimate it: 208 − 0.7 × your age.</Txt>
                    </View>
                    <TextInput
                      value={maxHrText}
                      onChangeText={(t) => {
                        setMaxHrText(t);
                        const n = Number(t.replace(/[^0-9]/g, ''));
                        if (n >= MIN_MAX_HR && n <= MAX_MAX_HR) setRunTargets('hr', n);
                      }}
                      placeholder="190"
                      placeholderTextColor={C.ink3}
                      keyboardType="number-pad"
                      maxLength={3}
                      style={[styles.input, styles.hrInput]}
                      accessibilityLabel="Max heart rate"
                    />
                  </View>
                  <Txt v="small" color={maxHrValid ? C.ink2 : maxHrText.trim() ? C.danger : C.ink2} style={{ marginTop: S.sm }}>
                    {maxHrValid
                      ? 'Easy, steady, marathon, half, threshold and 10K steps now have a heart-rate range, on the app and on your watch. Faster reps and time trials keep their pace: heart rate is too slow to follow them.'
                      : maxHrText.trim()
                        ? `Enter a number from ${MIN_MAX_HR} to ${MAX_MAX_HR}.`
                        : 'Enter your max heart rate to switch to heart-rate targets.'}
                  </Txt>
                </>
              ) : (
                <Txt v="small" style={{ marginTop: S.md }}>
                  Every run step has one target pace. Switch to heart rate to run easy and steady sessions by heart rate instead.
                </Txt>
              )}
            </Card>
          </Section>

          <Section title={plan.profile.tri ? 'Run paces' : hrOn ? 'Your paces and heart rate' : 'Your paces'}>
            <Card style={{ paddingVertical: S.sm }}>
              {zones.map((z, i) => {
                const pace = `${formatPace(paceRangeForZone(z, vdotNow)!.target)} /km`;
                const hr = hrOn ? hrRange(z, plan.profile.maxHr!) : undefined;
                return <Row key={z} label={ZONE_LABEL[z]} value={hr ? `${hr.low}–${hr.high} bpm · ${pace}` : pace} last={i === zones.length - 1} />;
              })}
            </Card>
          </Section>

          <Section title="Plan">
            <Card style={{ paddingVertical: S.sm }}>
              <Row
                label={plan.profile.own ? 'Program' : 'Race'}
                value={plan.profile.own ? 'Own program' : `${plan.profile.eventName || (plan.profile.tri ? TRI_LABEL[plan.profile.tri.distance] : RACE_LABEL[plan.profile.goal])}, ${formatShortDate(plan.raceDate)}`}
              />
              <Row label="Level" value={LEVEL_LABEL[plan.profile.level]} />
              {plan.profile.tri ? (
                <>
                  <Row
                    label="Sessions per week"
                    value={`${plan.profile.tri.swimsPerWeek} swim · ${plan.profile.tri.bikesPerWeek} bike · ${plan.profile.runsPerWeek} run`}
                  />
                  <Row label="FTP" value={`${plan.profile.tri.ftp} W`} />
                  <Row label="Usual ride speed" value={`${plan.profile.tri.rideSpeed} km/h`} />
                  <Row label="Usual swim pace" value={`${formatPace(plan.profile.tri.swimPace)} /100 m`} />
                  <Row label="Swim and bike per week at start" value={`${plan.profile.tri.swimWeeklyM} m · ${plan.profile.tri.bikeWeeklyKm} km`} />
                  <Row label="Longest swim and ride, last 90 days" value={`${plan.profile.tri.longestSwimM} m · ${plan.profile.tri.longestRideKm} km`} />
                  <Row label="Long ride" value={WEEKDAY_LONG[plan.profile.tri.longRideDay]} />
                </>
              ) : (
                <Row label="Runs per week" value={String(plan.profile.runsPerWeek)} />
              )}
              <Row
                label="Double days"
                value={plan.profile.doubleDays.length ? plan.profile.doubleDays.map((d) => WEEKDAY_SHORT[d]).join(', ') : 'None'}
              />
              <Row label="Weekly km at start" value={formatKm(plan.profile.currentWeeklyKm)} />
              <Row label="Longest run, last 90 days" value={formatKm(plan.profile.longestRunKm)} />
              <Row label="Available" value={plan.profile.availableDays.map((d) => WEEKDAY_SHORT[d]).join(', ')} />
              <Row label="Long run" value={WEEKDAY_LONG[plan.profile.longRunDay]} />
              <Row label="Injuries" value={RISK_LABEL[plan.profile.injuryRisk]} />
              <Row
                label="Times"
                value={plan.profile.raceResults.map((r) => `${RACE_LABEL[r.distance]} ${formatClock(r.timeSec)}`).join(', ')}
                last
              />
              <Button title="Change plan settings" variant="secondary" onPress={() => router.push('/onboarding?edit=1')} style={{ marginVertical: S.md }} />
            </Card>
          </Section>

          {accepted.length ? (
            <Section title="Fine-tuning applied">
              <Card style={{ paddingVertical: S.sm }}>
                {accepted.map((s, i) => (
                  <Row key={s.id} label={s.title} value={s.resolvedAt ? formatShortDate(s.resolvedAt) : ''} last={i === accepted.length - 1} />
                ))}
              </Card>
            </Section>
          ) : null}
        </>
      ) : null}

      <Section title="Appearance">
        <Card>
          <Segmented
            value={appearance}
            onChange={(a) => {
              tick();
              setAppearance(a);
            }}
            options={[
              { value: 'system', label: 'System' },
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
            ]}
          />
          <Txt v="small" style={{ marginTop: S.md }}>
            {appearance === 'system' ? 'Follows your iPhone: dark when Dark Mode is on.' : appearance === 'dark' ? 'Always dark.' : 'Always light.'}
          </Txt>
        </Card>
      </Section>

      <Section title="Try it out">
        <Card>
          <Txt v="bodyReg">
            Load a plan that started three weeks ago, with simulated watch runs where the key sessions were a little slow, to see the
            fine-tuning suggestion.
          </Txt>
          <Button title="Load demo history" variant="secondary" onPress={startDemo} style={{ marginTop: S.lg }} />
        </Card>
      </Section>

      {account ? (
        <Section title="Account">
          <Card>
            <Txt v="bodyReg">
              Deleting your account removes it from the RunPlan server with your watch connections and synced activities, and stops
              Sign in with Apple for this app. Your plan stays on this phone.
            </Txt>
            <Button
              title={confirmAccountDelete ? 'Tap again to delete your account' : 'Delete account'}
              variant="danger"
              loading={busy}
              onPress={() => {
                if (!confirmAccountDelete) return setConfirmAccountDelete(true);
                run(deleteAccountAndData);
              }}
              style={{ marginTop: S.lg }}
            />
          </Card>
        </Section>
      ) : null}

      {plan ? (
        <Button
          title={confirmDelete ? 'Tap again to delete your plan' : 'Delete plan'}
          variant="danger"
          onPress={async () => {
            if (!confirmDelete) return setConfirmDelete(true);
            await clearWatchCalendar();
            resetPlan();
            router.replace('/onboarding');
          }}
          style={{ marginTop: S.xxl }}
        />
      ) : null}
      <Text style={styles.version}>RunPlan · V5</Text>
    </ScrollView>
  );
}

const styles = themed(() => StyleSheet.create({
  content: { padding: S.lg, paddingBottom: 60 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12, gap: S.md },
  status: { flexDirection: 'row', alignItems: 'center', gap: S.sm },
  dot: { width: 10, height: 10, borderRadius: 5 },
  input: {
    height: 50,
    borderRadius: R.tile,
    borderWidth: 1.5,
    borderColor: C.line,
    paddingHorizontal: S.md,
    fontFamily: F.medium,
    fontSize: 16,
    color: C.ink,
    marginTop: 6,
    ...noOutline,
  },
  hrInput: { width: 84, marginTop: 0, textAlign: 'right', fontSize: 18 },
  version: { fontFamily: F.medium, fontSize: 12, color: C.ink3, textAlign: 'center', marginTop: S.xl },
}));
