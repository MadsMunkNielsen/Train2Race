import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { MONTH_LONG, WEEKDAY_SHORT, addDays, addMonths, dayOfMonth, startOfMonth, startOfWeek, todayISO } from '@/engine';
import type { ISODate } from '@/engine';
import { C, F, S, themed } from '@/theme';
import { Icon, tick } from './ui';

/** Weeks (Mon–Sun) that cover a month. */
export function monthRows(month: ISODate): ISODate[][] {
  const start = startOfWeek(startOfMonth(month));
  const rows: ISODate[][] = [];
  for (let r = 0; r < 6; r++) {
    const row = Array.from({ length: 7 }, (_, i) => addDays(start, r * 7 + i));
    if (r > 0 && row[0].slice(0, 7) !== month.slice(0, 7)) break;
    rows.push(row);
  }
  return rows;
}

export function MonthHeader({
  month,
  onChange,
  canGoBack = true,
}: {
  month: ISODate;
  onChange: (m: ISODate) => void;
  canGoBack?: boolean;
}) {
  const [y, m] = month.split('-').map(Number);
  return (
    <View style={styles.header}>
      <Text style={styles.month}>
        {MONTH_LONG[m - 1]} <Text style={{ color: C.ink3 }}>{y}</Text>
      </Text>
      <View style={{ flexDirection: 'row', gap: S.sm }}>
        <Pressable
          disabled={!canGoBack}
          onPress={() => {
            tick();
            onChange(addMonths(month, -1));
          }}
          style={[styles.nav, !canGoBack && { opacity: 0.3 }]}
          accessibilityLabel="Previous month"
        >
          <Icon name="chevron-left" size={24} color={C.ink} />
        </Pressable>
        <Pressable
          onPress={() => {
            tick();
            onChange(addMonths(month, 1));
          }}
          style={styles.nav}
          accessibilityLabel="Next month"
        >
          <Icon name="chevron-right" size={24} color={C.ink} />
        </Pressable>
      </View>
    </View>
  );
}

export function WeekdayRow() {
  return (
    <View style={styles.row}>
      {WEEKDAY_SHORT.map((d) => (
        <Text key={d} style={styles.wd}>
          {d.slice(0, 2)}
        </Text>
      ))}
    </View>
  );
}

/** Date picker for the race day. Dates before minDate are disabled. */
export function DatePicker({
  value,
  onChange,
  minDate,
  month,
  onMonthChange,
  mark = 'flag-checkered',
  disabledDate,
}: {
  value: ISODate;
  onChange: (d: ISODate) => void;
  minDate: ISODate;
  month: ISODate;
  onMonthChange: (m: ISODate) => void;
  /** Icon under the selected day: a flag for race days. */
  mark?: 'flag-checkered' | 'check-bold';
  /** Days that can't be picked besides those before minDate. */
  disabledDate?: (d: ISODate) => boolean;
}) {
  const today = todayISO();
  return (
    <View>
      <MonthHeader month={month} onChange={onMonthChange} canGoBack={month > startOfMonth(today)} />
      <WeekdayRow />
      {monthRows(month).map((row) => (
        <View key={row[0]} style={styles.row}>
          {row.map((d) => {
            const inMonth = d.slice(0, 7) === month.slice(0, 7);
            const disabled = d < minDate || !!disabledDate?.(d);
            const selected = d === value;
            return (
              <Pressable
                key={d}
                disabled={disabled || !inMonth}
                onPress={() => {
                  tick();
                  onChange(d);
                }}
                style={styles.cell}
                accessibilityLabel={d}
                accessibilityState={{ selected, disabled }}
              >
                {inMonth ? (
                  <View style={[styles.dayCircle, selected && styles.daySelected, d === today && !selected && styles.dayToday]}>
                    <Text style={[styles.dayNum, disabled && { color: C.faint }, selected && { color: C.onInk }]}>
                      {dayOfMonth(d)}
                    </Text>
                  </View>
                ) : null}
                {selected ? <Icon name={mark} size={13} color={C.ink} style={{ marginTop: 2 }} /> : <View style={{ height: 15 }} />}
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

export function MonthGrid({ month, renderDay }: { month: ISODate; renderDay: (d: ISODate, inMonth: boolean) => ReactNode }) {
  return (
    <View>
      <WeekdayRow />
      {monthRows(month).map((row) => (
        <View key={row[0]} style={styles.row}>
          {row.map((d) => (
            <View key={d} style={{ flex: 1 }}>
              {renderDay(d, d.slice(0, 7) === month.slice(0, 7))}
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

export const monthStyles = themed(() => StyleSheet.create({
  dayCircle: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  daySelected: { backgroundColor: C.ink },
  dayToday: { borderWidth: 1.5, borderColor: C.ink },
  dayNum: { fontFamily: F.semibold, fontSize: 16, color: C.ink },
}));

const styles = themed(() => StyleSheet.create({
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: S.md },
  month: { fontFamily: F.display, fontSize: 28, color: C.ink },
  nav: { width: 40, height: 40, borderRadius: 20, backgroundColor: C.fill, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row' },
  wd: { flex: 1, textAlign: 'center', fontFamily: F.semibold, fontSize: 13, color: C.ink3, marginBottom: 6 },
  cell: { flex: 1, alignItems: 'center', paddingVertical: 2 },
  ...monthStyles,
}));
