import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Suggestion } from '@/engine';
import { C, F, R, S, themed } from '@/theme';
import { Button, Card, Icon, Txt } from './ui';

export function SuggestionCard({
  suggestion,
  onAccept,
  onDismiss,
}: {
  suggestion: Suggestion;
  onAccept: () => void;
  onDismiss: () => void;
}) {
  const [open, setOpen] = useState(false);
  const actionable = !!suggestion.adjustment;
  const isPace = suggestion.kind === 'paceDown' || suggestion.kind === 'paceUp';
  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <View style={styles.icon}>
          <Icon name="tune-variant" size={20} color={C.warn} />
        </View>
        <View style={{ flex: 1 }}>
          <Txt v="small" color={C.warn} style={{ fontFamily: F.semibold }}>
            Fine-tuning suggestion
          </Txt>
          <Txt v="h2">{suggestion.title}</Txt>
        </View>
      </View>
      <Txt v="bodyReg" style={{ color: C.ink, marginTop: S.sm }}>
        {suggestion.message}
      </Txt>

      {suggestion.preview?.length ? (
        <View style={styles.preview}>
          {suggestion.preview.map((p) => (
            <View key={p.label} style={styles.previewRow}>
              <Text style={styles.previewLabel}>{p.label}</Text>
              <Text style={styles.previewFrom}>{p.from}</Text>
              <Icon name="arrow-right" size={14} color={C.ink3} style={{ marginHorizontal: 6 }} />
              <Text style={styles.previewTo}>
                {p.to}
                {isPace ? <Text style={styles.unit}> /km</Text> : null}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      <Pressable onPress={() => setOpen(!open)} style={styles.toggle} hitSlop={8}>
        <Txt v="label">{open ? 'Hide' : 'Show'} the runs behind this</Txt>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={18} color={C.ink} />
      </Pressable>
      {open
        ? suggestion.evidence.map((e) => (
            <Txt key={e} v="small" style={{ marginTop: 4 }}>
              {e}
            </Txt>
          ))
        : null}

      <View style={styles.actions}>
        {actionable ? (
          <>
            <Button title="Dismiss" variant="secondary" onPress={onDismiss} style={{ flex: 1 }} />
            <Button title="Apply to plan" onPress={onAccept} style={{ flex: 1.5 }} />
          </>
        ) : (
          <Button title="Got it" variant="secondary" onPress={onDismiss} style={{ flex: 1 }} />
        )}
      </View>
    </Card>
  );
}

const styles = themed(() => StyleSheet.create({
  card: { marginTop: S.lg },
  head: { flexDirection: 'row', alignItems: 'center', gap: S.md },
  icon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: C.warnSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  preview: { marginTop: S.lg, backgroundColor: C.fill, borderRadius: R.tile, padding: S.md },
  previewRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 5 },
  previewLabel: { flex: 1, fontFamily: F.medium, fontSize: 15, color: C.ink2 },
  previewFrom: { fontFamily: F.medium, fontSize: 15, color: C.ink3, textDecorationLine: 'line-through' },
  previewTo: { fontFamily: F.bold, fontSize: 16, color: C.ink },
  unit: { fontFamily: F.medium, fontSize: 13, color: C.ink2 },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: S.lg },
  actions: { flexDirection: 'row', gap: S.sm, marginTop: S.xl },
}));
