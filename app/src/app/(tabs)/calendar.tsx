import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TabHeader } from '@/components/TabHeader';
import { amountOf, amountText, isTriPlan } from '@/components/measure';
import { MonthGrid, MonthHeader, monthStyles } from '@/components/Month';
import { Button, Card, Grad, Icon, TypeBadge, Txt, tick } from '@/components/ui';
import { headline } from '@/components/workout';
import {
  RACE_LABEL,
  dayOfMonth,
  formatKm,
  formatLongDate,
  formatPace,
  startOfMonth,
} from '@/engine';
import type { ISODate, WorkoutType } from '@/engine';
import { usePlanView } from '@/store/appStore';
import { C, F, GRAD, R, S, TYPE_LABEL, themed } from '@/theme';
import { useScheme } from '@/theme/scheme';

export default function CalendarScreen() {
  // Redraw with the new colours when the scheme changes.
  useScheme();
  const view = usePlanView();
  const router = useRouter();
  const [month, setMonth] = useState<ISODate>(() => startOfMonth(view?.today ?? '2026-01-01'));
  const [selected, setSelected] = useState<ISODate>(() => view?.today ?? '2026-01-01');
  if (!view) return null;
  const { plan, today } = view;

  const inPlan = (d: ISODate) => d >= plan.startDate && d <= plan.raceDate;
  const monthWorkouts = plan.workouts.filter((w) => w.date.slice(0, 7) === month.slice(0, 7));
  const monthKm = monthWorkouts.reduce((s, w) => s + amountOf(plan, w), 0);
  const usedTypes = Array.from(new Set(plan.workouts.map((w) => w.type))) as WorkoutType[];

  const selectedSessions = view.workoutsOn(selected);

  return (
    <SafeAreaView edges={['top']} style={styles.screen}>
      <TabHeader
        title="Calendar"
        subtitle={`${monthWorkouts.length} ${isTriPlan(plan) ? 'sessions' : 'runs'} · ${amountText(plan, monthKm)} this month`}
      />
      <ScrollView contentContainerStyle={styles.content}>

        <Card>
          <MonthHeader month={month} onChange={setMonth} />
          <MonthGrid
            month={month}
            renderDay={(d, inMonth) => {
              if (!inMonth) return <View style={{ height: 58 }} />;
              const sessions = view.workoutsOn(d);
              const wk = sessions[0];
              const isSel = d === selected;
              const isToday = d === today;
              return (
                <Pressable
                  onPress={() => {
                    tick();
                    setSelected(d);
                  }}
                  style={styles.cell}
                  accessibilityLabel={formatLongDate(d)}
                >
                  <View style={[monthStyles.dayCircle, isSel && monthStyles.daySelected, !isSel && isToday && monthStyles.dayToday]}>
                    <Text style={[monthStyles.dayNum, !inPlan(d) && { color: C.ink3 }, isSel && { color: C.onInk }]}>
                      {dayOfMonth(d)}
                    </Text>
                  </View>
                  <View style={styles.marker}>
                    {wk?.type === 'race' ? (
                      <Icon name="flag-checkered" size={14} color={C.ink} />
                    ) : (
                      sessions.map((x) => {
                        const st = view.statusOf(x);
                        return (
                          <Grad
                            key={x.id}
                            colors={GRAD[x.type]}
                            horizontal
                            style={[
                              styles.bar,
                              sessions.length > 1 && styles.barHalf,
                              { opacity: st === 'missed' || st === 'skipped' ? 0.3 : 1 },
                            ]}
                          >
                            {st === 'completed' && sessions.length === 1 ? <Icon name="check-bold" size={9} color="#fff" /> : null}
                          </Grad>
                        );
                      })
                    )}
                  </View>
                </Pressable>
              );
            }}
          />
        </Card>

        <Card style={{ marginTop: S.lg }}>
          <Txt v="small">{formatLongDate(selected)}</Txt>
          {selectedSessions.length ? (
            selectedSessions.map((w) => {
              const act = view.matches.get(w.id);
              const status = view.statusOf(w);
              return (
                <View key={w.id}>
                  <Pressable onPress={() => router.push(`/workout/${w.id}`)} style={styles.day}>
                    <TypeBadge type={w.type} size={52} />
                    <View style={{ flex: 1, marginLeft: S.md }}>
                      {w.slot ? <Txt v="caption">{w.slot === 'am' ? 'Morning' : 'Evening'}</Txt> : null}
                      <Txt v="h2">{w.title}</Txt>
                      <Txt v="small">{w.subtitle}</Txt>
                    </View>
                    <Icon name="chevron-right" size={24} color={C.ink3} />
                  </Pressable>
                  <View style={styles.dayStats}>
                    <View>
                      <Text style={styles.statVal}>{act ? formatKm(act.distanceM / 1000) : formatKm(w.distanceKm)}</Text>
                      <Txt v="caption">{act ? 'Run' : 'Distance'}</Txt>
                    </View>
                    <View>
                      <Text style={styles.statVal}>
                        {act
                          ? act.sport === 'bike'
                            ? `${(act.distanceM / 1000 / (act.durationS / 3600)).toFixed(1)} km/h`
                            : `${formatPace(act.durationS / (act.distanceM / (act.sport === 'swim' ? 100 : 1000)))} ${act.sport === 'swim' ? '/100 m' : '/km'}`
                          : headline(w)
                            ? `${headline(w)!.value} ${headline(w)!.unit}`
                            : 'By effort'}
                      </Text>
                      <Txt v="caption">{act ? (act.sport === 'bike' ? 'Average speed' : 'Average pace') : headline(w)?.label ?? 'Effort'}</Txt>
                    </View>
                    <View>
                      <Text style={[styles.statVal, status === 'completed' && { color: C.success }, status === 'missed' && { color: C.danger }]}>
                        {status === 'completed' ? 'Done' : status === 'missed' ? 'Missed' : status === 'skipped' ? 'Skipped' : 'Planned'}
                      </Text>
                      <Txt v="caption">Status</Txt>
                    </View>
                  </View>
                </View>
              );
            })
          ) : (
            <View style={styles.day}>
              <View style={styles.rest}>
                <Icon name="sofa-outline" size={24} color={C.ink3} />
              </View>
              <Txt v="h2" style={{ marginLeft: S.md }} color={C.ink2}>
                {inPlan(selected) ? 'Rest day' : selected > plan.raceDate ? 'After your race' : 'Before your plan'}
              </Txt>
            </View>
          )}
          {selected >= today && selectedSessions.length < 2 && (plan.profile.own || selected < plan.raceDate) ? (
            <Button
              small
              variant="secondary"
              icon="plus"
              title="Add session"
              onPress={() => router.push(`/build?date=${selected}`)}
              style={{ alignSelf: 'flex-start', marginTop: S.lg }}
            />
          ) : null}
        </Card>

        <View style={styles.legend}>
          {usedTypes.map((t) => (
            <View key={t} style={styles.legendItem}>
              <Grad colors={GRAD[t]} horizontal style={styles.legendBar} />
              <Txt v="small">{t === 'race' ? RACE_LABEL[plan.profile.goal] : TYPE_LABEL[t]}</Txt>
            </View>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = themed(() => StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.page },
  content: { padding: S.lg, paddingTop: S.xs, paddingBottom: 56 },
  cell: { alignItems: 'center', height: 58, paddingTop: 2 },
  marker: { height: 14, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: 3 },
  bar: { width: 24, height: 9, borderRadius: 5, alignItems: 'center', justifyContent: 'center' },
  barHalf: { width: 11, marginHorizontal: 1 },
  day: { flexDirection: 'row', alignItems: 'center', marginTop: S.md },
  rest: { width: 52, height: 52, borderRadius: 16, backgroundColor: C.fill, alignItems: 'center', justifyContent: 'center' },
  dayStats: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: S.lg,
    paddingTop: S.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.line,
  },
  statVal: { fontFamily: F.bold, fontSize: 17, color: C.ink },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: S.lg, marginTop: S.xl, paddingHorizontal: S.xs },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendBar: { width: 18, height: 8, borderRadius: R.pill },
}));
