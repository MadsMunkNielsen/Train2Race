import type { ReactNode } from 'react';
import { useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { startOfMonth } from '@/engine';
import type { ISODate } from '@/engine';
import { C, R, S, themed } from '@/theme';
import { DatePicker } from './Month';
import { Button, Txt } from './ui';

/** A card that slides up from the bottom; tapping outside closes it. */
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + S.lg }]}>
        <Txt v="h2">{title}</Txt>
        <View style={{ marginTop: S.lg }}>{children}</View>
      </View>
    </Modal>
  );
}

/** Pick one day, e.g. to copy a session to. */
export function DaySheet({
  open,
  onClose,
  title,
  initial,
  minDate,
  isFull,
  onPick,
  action,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  initial: ISODate;
  minDate: ISODate;
  /** Days that already have two sessions. */
  isFull: (d: ISODate) => boolean;
  onPick: (d: ISODate) => void;
  action: string;
}) {
  const [day, setDay] = useState(initial);
  const [month, setMonth] = useState(startOfMonth(initial));
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      <DatePicker value={day} onChange={setDay} minDate={minDate} month={month} onMonthChange={setMonth} mark="check-bold" disabledDate={isFull} />
      <Txt v="small" style={{ marginTop: S.sm }}>
        Days with two sessions already are greyed out.
      </Txt>
      <Button title={action} onPress={() => onPick(day)} disabled={isFull(day)} style={{ marginTop: S.lg }} />
    </Sheet>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
    sheet: { backgroundColor: C.page, borderTopLeftRadius: R.card, borderTopRightRadius: R.card, padding: S.xl },
  }),
);
