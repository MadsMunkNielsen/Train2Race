import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { diffDays, formatClock, formatGain, racePredictions, triGains, triPredictions, vdotOnDate } from '@/engine';
import type { GoalDistance } from '@/engine';
import type { PlanView } from '@/store/appStore';
import { C, F, S, themed } from '@/theme';
import { Card, Icon, Txt, tick } from './ui';
import type { IconName } from './ui';
import { isTriPlan } from './measure';

// Estimated race times (Plan tab): the goal race's estimate, folding out to what each
// distance (running) or each leg (Ironman) takes today and on race day, and the gain.

const BADGE: Record<GoalDistance, string> = { '5k': '5K', '10k': '10K', half: '21.1', marathon: '42.2' };

interface Row {
  key: string;
  badge: { text?: string; icon?: IconName };
  label: string;
  now: number;
  raceDay: number;
}

function Badge({ text, icon, label }: { text?: string; icon?: IconName; label: string }) {
  return (
    <View style={styles.badge} accessible accessibilityLabel={label}>
      {icon ? <Icon name={icon} size={22} color="#fff" /> : <Text style={styles.badgeText}>{text}</Text>}
    </View>
  );
}

export function RaceTimes({ view }: { view: PlanView }) {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState(false);
  const { plan, today } = view;
  const tri = isTriPlan(plan);

  let goal: { badge: string; label: string; time: number };
  let rows: Row[];
  if (tri) {
    const { now, raceDay } = triPredictions(plan, today, vdotOnDate);
    const full = plan.profile.tri!.distance === 'im';
    goal = { badge: full ? '140.6' : '70.3', label: full ? 'Full Ironman' : 'Ironman 70.3', time: raceDay.total };
    rows = [
      { key: 'swim', badge: { icon: 'swim' }, label: 'Swim', now: now.swim, raceDay: raceDay.swim },
      { key: 'bike', badge: { icon: 'bike' }, label: 'Bike', now: now.bike, raceDay: raceDay.bike },
      { key: 'run', badge: { icon: 'run' }, label: 'Run', now: now.run, raceDay: raceDay.run },
    ];
  } else {
    const preds = racePredictions(plan, today);
    const g = preds.find((p) => p.distance === plan.profile.goal)!;
    goal = { badge: BADGE[g.distance], label: BADGE[g.distance], time: g.raceDay };
    rows = preds.map((p) => ({ key: p.distance, badge: { text: BADGE[p.distance] }, label: BADGE[p.distance], now: p.now, raceDay: p.raceDay }));
  }

  const weeksLeft = Math.max(0, Math.ceil(diffDays(today, plan.raceDate) / 7));
  const toggle = () => {
    tick();
    setOpen(!open);
  };
  const gains = tri ? triGains(plan) : undefined;

  return (
    <Card style={{ marginTop: S.xl }}>
      <View style={styles.head}>
        <Pressable onPress={toggle} style={{ flexShrink: 1 }} accessibilityRole="button" accessibilityState={{ expanded: open }}>
          <Txt v="title">Estimated race times</Txt>
        </Pressable>
        <Pressable onPress={() => setInfo(!info)} hitSlop={10} accessibilityRole="button" accessibilityLabel="About these estimates">
          <Icon name="information-outline" size={19} color={C.ink2} />
        </Pressable>
        <View style={{ flex: 1 }} />
        <Pressable onPress={toggle} hitSlop={10} accessibilityRole="button" accessibilityLabel={open ? 'Fold in' : 'Show every distance'}>
          <Icon name={open ? 'chevron-up' : 'chevron-down'} size={26} color={C.ink} />
        </Pressable>
      </View>

      {info ? (
        <Txt v="small" style={{ marginTop: S.sm }}>
          {tri
            ? `Current is what you could do today; race day is where the plan takes you if you keep to it. It assumes your FTP rises about ${Math.round(gains!.ftp * 100)} % and your swim pace gets about ${Math.round(gains!.swim * 1000) / 10} % faster, and the total includes transitions.`
            : 'Current is what you could run today, from your race times and fine-tuning. Race day is where the plan takes you if you keep to it.'}
        </Txt>
      ) : null}

      <Pressable onPress={toggle} style={styles.goal} accessibilityRole="button" accessibilityLabel={`${goal.label} on race day: ${formatClock(Math.round(goal.time))}`}>
        <Badge text={goal.badge} label={goal.label} />
        <Text style={styles.goalTime}>{formatClock(Math.round(goal.time))}</Text>
      </Pressable>

      {open ? (
        <>
          <View style={[styles.rule, { marginTop: S.lg }]} />
          <View style={styles.colHead}>
            <View style={styles.badgeSpace} />
            <Text style={[styles.colLabel, { flex: 1 }]}>Current</Text>
            <Text style={[styles.colLabel, { textAlign: 'right' }]}>{weeksLeft > 0 ? `In ${weeksLeft} week${weeksLeft === 1 ? '' : 's'}` : 'Race day'}</Text>
          </View>
          <View style={styles.rule} />
          {rows.map((r) => {
            const gain = r.now - r.raceDay;
            return (
              <View
                key={r.key}
                style={styles.row}
                accessible
                accessibilityLabel={`${r.label}: ${formatClock(Math.round(r.now))} now, ${formatClock(Math.round(r.raceDay))} on race day`}
              >
                <Badge text={r.badge.text} icon={r.badge.icon} label={r.label} />
                <Text style={styles.now}>{formatClock(Math.round(r.now))}</Text>
                <View style={styles.track}>
                  <View style={styles.dot} />
                  <View style={styles.dot} />
                  <Icon name={tri ? 'arrow-right' : 'run'} size={16} color={C.ink3} />
                  <View style={styles.dot} />
                  <View style={styles.dot} />
                </View>
                <View style={styles.then}>
                  <Text style={styles.thenTime}>{formatClock(Math.round(r.raceDay))}</Text>
                  <Text style={[styles.gain, gain < 1 && { color: C.ink3 }]}>{formatGain(gain)}</Text>
                </View>
              </View>
            );
          })}
        </>
      ) : null}
    </Card>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    head: { flexDirection: 'row', alignItems: 'center', gap: S.sm },
    goal: { flexDirection: 'row', alignItems: 'center', gap: S.lg, marginTop: S.lg },
    goalTime: { fontFamily: F.display, fontSize: 38, lineHeight: 42, color: C.ink },
    badge: { width: 46, height: 46, borderRadius: 14, backgroundColor: C.heroCard, alignItems: 'center', justifyContent: 'center' },
    badgeText: { fontFamily: F.display, fontSize: 16, color: '#fff' },
    badgeSpace: { width: 46 + S.lg },
    rule: { height: StyleSheet.hairlineWidth, backgroundColor: C.line },
    colHead: { flexDirection: 'row', alignItems: 'center', paddingVertical: S.md },
    colLabel: { fontFamily: F.medium, fontSize: 14, color: C.ink2 },
    row: { flexDirection: 'row', alignItems: 'center', paddingVertical: S.md, gap: S.lg },
    now: { flex: 1, fontFamily: F.display, fontSize: 22, color: C.ink },
    track: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    dot: { width: 4, height: 4, borderRadius: 2, backgroundColor: C.rule },
    then: { flex: 1, alignItems: 'flex-end' },
    thenTime: { fontFamily: F.display, fontSize: 22, color: C.ink },
    gain: { fontFamily: F.semibold, fontSize: 14, color: C.success, marginTop: 1 },
  }),
);
