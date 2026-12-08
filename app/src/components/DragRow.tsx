import type { ReactNode, RefObject } from 'react';
import { useRef } from 'react';
import { Animated, StyleSheet } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { create } from 'zustand';
import { C, R, themed } from '@/theme';

// A row that can be picked up and dragged up or down (Plan → Rearrange). Press and hold
// for a moment, then drag: holding first leaves normal scrolling and tapping alone.

export interface DragHandlers {
  onStart(): void;
  /** dy: how far the row has moved from where it was picked up. */
  onMove(dy: number): void;
  onEnd(dy: number, cancelled: boolean): void;
}

/** True while a row is being dragged, so the page doesn't scroll under the finger. */
export const useDragState = create<{ dragging: boolean }>(() => ({ dragging: false }));

const HOLD_MS = 220;

export function DragRow({ enabled, lifted, handlers, children }: { enabled: boolean; lifted: boolean; handlers: RefObject<DragHandlers>; children: ReactNode }) {
  const y = useRef(new Animated.Value(0)).current;
  const pan = usePanGesture({
    enabled,
    activateAfterLongPress: HOLD_MS,
    runOnJS: true,
    onActivate: () => {
      useDragState.setState({ dragging: true });
      handlers.current?.onStart();
    },
    onUpdate: (e) => {
      y.setValue(e.translationY);
      handlers.current?.onMove(e.translationY);
    },
    onDeactivate: (e) => {
      handlers.current?.onEnd(e.translationY, e.canceled);
    },
    onFinalize: () => {
      y.setValue(0);
      useDragState.setState({ dragging: false });
    },
  });
  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={[lifted && styles.lifted, { transform: [{ translateY: y }, { scale: lifted ? 1.02 : 1 }] }]}>{children}</Animated.View>
    </GestureDetector>
  );
}

const styles = themed(() => StyleSheet.create({
  lifted: {
    backgroundColor: C.card,
    borderRadius: R.tile,
    borderWidth: 2,
    borderColor: C.ink,
    opacity: 0.97,
  },
}));
