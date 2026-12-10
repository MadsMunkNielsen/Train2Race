import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { LayoutChangeEvent } from 'react-native';
import { stepCue } from '@/content/guides';
import { formatStepDuration } from '@/engine';
import { stepTarget } from './measure';
import type { WorkoutBlock, WorkoutStep } from '@/engine';
import { C, F, R, S, ZONE_GRAD, ZONE_LEVEL, themed } from '@/theme';
import { Grad, Icon, Txt } from './ui';

/** One caption in the walkthrough: a step, and which rep of its repeat block it is. */
interface Scene {
  step: WorkoutStep;
  rep?: number;
  of?: number;
  ms: number;
}

/** First pass through everything is narrated in full; later reps of a repeat flash by. */
const FULL_MS = 3200;
const QUICK_MS = 700;

function scenesOf(blocks: WorkoutBlock[]): Scene[] {
  const out: Scene[] = [];
  for (const b of blocks) {
    if (b.kind === 'step') {
      out.push({ step: b, ms: FULL_MS });
      continue;
    }
    for (let r = 1; r <= b.count; r++) {
      for (const s of b.steps) out.push({ step: s, rep: r, of: b.count, ms: r === 1 ? FULL_MS : QUICK_MS });
    }
  }
  return out;
}

/** Bar width for a step: its distance, or a walking distance for timed steps (as in StructureChart). */
const weight = (s: WorkoutStep) =>
  s.duration.kind === 'distance' ? s.duration.meters : Math.max(60, (s.duration.kind === 'time' ? s.duration.seconds : s.duration.reps * 3) * 1.7);

const clock = (ms: number) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * A short, video-like walkthrough of a session: press play and a playhead runs across the
 * session's structure while each step is described, from warm-up to cool-down.
 */
export function Walkthrough({ blocks, title }: { blocks: WorkoutBlock[]; title: string }) {
  const scenes = useMemo(() => scenesOf(blocks), [blocks]);
  const total = scenes.reduce((s, x) => s + x.ms, 0);
  const starts = useMemo(() => {
    const out: number[] = [];
    let t = 0;
    for (const x of scenes) {
      out.push(t);
      t += x.ms;
    }
    return out;
  }, [scenes]);
  // x-positions (0..1) of each bar in the chart
  const xs = useMemo(() => {
    const sum = scenes.reduce((a, x) => a + weight(x.step), 0);
    const out: { from: number; to: number }[] = [];
    let acc = 0;
    for (const x of scenes) {
      const from = acc / sum;
      acc += weight(x.step);
      out.push({ from, to: acc / sum });
    }
    return out;
  }, [scenes]);

  const [elapsed, setElapsed] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [width, setWidth] = useState(0);
  const last = useRef(0);
  const finished = elapsed >= total;
  // Playback stops by itself at the end.
  const running = playing && !finished;

  useEffect(() => {
    if (!running) return;
    last.current = Date.now();
    const id = setInterval(() => {
      const now = Date.now();
      const dt = now - last.current;
      last.current = now;
      setElapsed((e) => Math.min(total, e + dt));
    }, 50);
    return () => clearInterval(id);
  }, [running, total]);

  const started = elapsed > 0;
  let index = scenes.length - 1;
  for (let i = 0; i < scenes.length; i++) {
    if (elapsed < starts[i] + scenes[i].ms) {
      index = i;
      break;
    }
  }
  const scene = scenes[index];
  const within = Math.min(1, Math.max(0, (elapsed - starts[index]) / scene.ms));
  const head = finished ? 1 : xs[index].from + (xs[index].to - xs[index].from) * within;

  const toggle = () => {
    if (finished) {
      setElapsed(0);
      setPlaying(true);
    } else setPlaying(!running);
  };

  const seek = (x: number) => {
    if (!width) return;
    const f = Math.min(1, Math.max(0, x / width));
    const i = Math.max(0, xs.findIndex((p) => f < p.to));
    const into = (f - xs[i].from) / Math.max(1e-6, xs[i].to - xs[i].from);
    setElapsed(starts[i] + into * scenes[i].ms);
  };

  const s = scene.step;
  const target = stepTarget(s);
  const detail = target ? `${formatStepDuration(s.duration)} at ${target}` : formatStepDuration(s.duration);
  const where = scene.rep ? `Rep ${scene.rep} of ${scene.of}` : s.role === 'warmup' ? 'Start' : s.role === 'cooldown' ? 'Finish' : `Step ${index + 1}`;

  return (
    <View>
      {/* Structure with a moving playhead */}
      <Pressable
        accessibilityLabel="Session structure. Tap to jump to a step."
        onPress={(e) => seek(e.nativeEvent.locationX)}
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
        style={styles.chart}
      >
        {scenes.map((x, i) => (
          <Grad
            key={i}
            colors={ZONE_GRAD[x.step.zone]}
            style={{
              flex: weight(x.step),
              height: Math.max(8, (ZONE_LEVEL[x.step.zone] / 7.6) * 92),
              borderRadius: 3,
              opacity: !started || finished || i === index ? 1 : i < index ? 0.55 : 0.25,
            }}
          />
        ))}
        {started && !finished ? <View pointerEvents="none" style={[styles.playhead, { left: head * width - 1 }]} /> : null}
      </Pressable>

      {/* Caption */}
      <View style={styles.caption} accessibilityLiveRegion="polite">
        {started && !finished ? (
          <>
            <Text style={styles.where}>{where}</Text>
            <Text style={styles.label}>{s.label}</Text>
            <Text style={styles.detail}>{detail}</Text>
            <Txt v="small" style={{ marginTop: 2 }}>
              {stepCue(s.zone, s.role)}
            </Txt>
          </>
        ) : (
          <>
            <Text style={styles.where}>{finished ? 'Done' : 'Walkthrough'}</Text>
            <Text style={styles.label}>{title}</Text>
            <Txt v="small" style={{ marginTop: 2 }}>
              {finished ? 'That’s the whole session. Press play to watch it again.' : 'Press play to go through the session step by step.'}
            </Txt>
          </>
        )}
      </View>

      {/* Controls */}
      <View style={styles.controls}>
        <Pressable
          onPress={toggle}
          accessibilityRole="button"
          accessibilityLabel={running ? 'Pause walkthrough' : finished ? 'Replay walkthrough' : 'Play walkthrough'}
          style={({ pressed }) => [styles.play, pressed && { opacity: 0.8 }]}
        >
          <Icon name={running ? 'pause' : finished ? 'replay' : 'play'} size={26} color={C.onInk} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${(elapsed / total) * 100}%` }]} />
          </View>
          <View style={styles.times}>
            <Text style={styles.time}>{clock(elapsed)}</Text>
            <Text style={styles.time}>{clock(total)}</Text>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  chart: { flexDirection: 'row', alignItems: 'flex-end', height: 96, gap: 2 },
  playhead: { position: 'absolute', top: -4, bottom: -4, width: 2, borderRadius: 1, backgroundColor: C.ink },
  caption: { minHeight: 118, marginTop: S.lg, paddingTop: S.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  where: { fontFamily: F.semibold, fontSize: 13, color: C.ink3 },
  label: { fontFamily: F.display, fontSize: 28, lineHeight: 32, color: C.ink, marginTop: 2 },
  detail: { fontFamily: F.semibold, fontSize: 16, color: C.ink, marginTop: 2 },
  controls: { flexDirection: 'row', alignItems: 'center', gap: S.md, marginTop: S.sm },
  play: { width: 52, height: 52, borderRadius: 26, backgroundColor: C.ink, alignItems: 'center', justifyContent: 'center' },
  track: { height: 6, borderRadius: R.pill, backgroundColor: C.fill, overflow: 'hidden' },
  fill: { height: 6, backgroundColor: C.ink },
  times: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
  time: { fontFamily: F.medium, fontSize: 12, color: C.ink3 },
}));
