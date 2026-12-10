import { EXERCISES } from './custom';
import { paceRangeForZone } from './paces';
import type { WorkoutBlock, WorkoutStep, WorkoutType, Zone } from './types';
import { estimateStep, flattenBlocks } from './workouts';

// Training load, as TSS: hours × intensity² × 100, where intensity is relative to threshold
// (threshold pace, FTP or CSS). An all-out hour scores 100, an easy hour about 50.

export const INTENSITY: Record<Zone, number> = {
  recovery: 0.65,
  easy: 0.72,
  steady: 0.8,
  marathon: 0.85,
  half: 0.9,
  tenK: 0.96,
  threshold: 1,
  fiveK: 1.02,
  interval: 1.06,
  repetition: 1.1,
  trial: 1.02,
  jog: 0.6,
  walk: 0.4,
  rest: 0.3,
  pRecovery: 0.5,
  pEndurance: 0.68,
  pTempo: 0.82,
  pSweetSpot: 0.9,
  pThreshold: 1,
  pVo2: 1.15,
  pRace: 0.75,
  sEasy: 0.7,
  sSteady: 0.8,
  sCss: 0.95,
  sFast: 1.05,
  sRace: 0.85,
  sDrill: 0.6,
  gym: 0.55,
};

/** Gym exercises by kind: how hard the work is, and what share of that load is cardio (it tires you for running). */
export type GymKind = 'run' | 'cardio' | 'station' | 'metcon' | 'legs' | 'upper' | 'core';
const KIND: Record<GymKind, { intensity: number; cardio: number }> = {
  run: { intensity: 0.9, cardio: 1 },
  cardio: { intensity: 0.85, cardio: 0.9 },
  station: { intensity: 0.9, cardio: 0.7 },
  metcon: { intensity: 0.8, cardio: 0.5 },
  legs: { intensity: 0.8, cardio: 0.35 },
  upper: { intensity: 0.75, cardio: 0.1 },
  core: { intensity: 0.6, cardio: 0.1 },
};
const SECTION_KIND: Record<string, GymKind> = {
  Chest: 'upper',
  Back: 'upper',
  Shoulders: 'upper',
  Arms: 'upper',
  Legs: 'legs',
  Core: 'core',
  Cardio: 'cardio',
  Stations: 'station',
  Training: 'station',
  Running: 'run',
  Weightlifting: 'legs',
  Gymnastics: 'metcon',
};
const KIND_OF = new Map<string, GymKind>([
  ['Run', 'run'],
  ['Treadmill', 'run'],
  ['Shuttle runs', 'run'],
  ['SkiErg', 'cardio'],
  ['Row', 'cardio'],
  ['Deadlift', 'legs'],
  ['Rack pull', 'legs'],
]);
for (const e of EXERCISES) if (!KIND_OF.has(e.name)) KIND_OF.set(e.name, SECTION_KIND[e.section] ?? 'metcon');

/**
 * What kind of exercise a gym step is; exercises typed in by hand count as mixed conditioning. In a
 * circuit (no rests: rounds for time, AMRAPs) lifts and bodyweight moves are conditioning too.
 */
export function gymKind(name: string, circuit = false): GymKind {
  const k = KIND_OF.get(name) ?? 'metcon';
  return circuit && (k === 'legs' || k === 'upper' || k === 'core') ? 'metcon' : k;
}
const isCircuit = (steps: WorkoutStep[]) => !steps.some((s) => s.sport === 'gym' && s.zone === 'rest');

export interface Load {
  /** Training load (TSS-like points). */
  load: number;
  /** The part of it that is cardio: all of it for runs, rides and swims, a share of it for gym work. */
  cardio: number;
}

export function blocksLoad(blocks: WorkoutBlock[], vdot: number): Load {
  let load = 0;
  let cardio = 0;
  let last: GymKind = 'metcon';
  const steps = flattenBlocks(blocks);
  const circuit = isCircuit(steps);
  for (const s of steps) {
    const hours = estimateStep(s, vdot).sec / 3600;
    let intensity = INTENSITY[s.zone];
    let share = 1;
    if (s.sport === 'gym') {
      // Rests between sets stay part of the exercise; warm-up and mobility are light.
      if (s.zone === 'rest') [intensity, share] = [0.55, KIND[last].cardio];
      else if (s.role === 'warmup') [intensity, share] = [0.55, 0.5];
      else if (s.role === 'cooldown') [intensity, share] = [0.4, 0.3];
      else {
        last = gymKind(s.label, circuit);
        [intensity, share] = [KIND[last].intensity, KIND[last].cardio];
      }
    }
    const l = hours * intensity * intensity * 100;
    load += l;
    cardio += l * share;
  }
  return { load, cardio };
}

/** Load of one km of easy running. */
export const easyKmLoad = (vdot: number) => (paceRangeForZone('easy', vdot)!.target / 3600) * INTENSITY.easy ** 2 * 100;

/** A session's cardio load as km of easy running. */
export const cardioKm = (blocks: WorkoutBlock[], vdot: number) => blocksLoad(blocks, vdot).cardio / easyKmLoad(vdot);

export function loadLevel(load: number): string {
  return load < 40 ? 'Light' : load < 80 ? 'Moderate' : load < 130 ? 'Hard' : 'Very hard';
}

// ---------------------------------------------------------------------------
// What a session trains

export interface Trains {
  label: string;
  text: string;
}

const ZONE_TRAINS: Partial<Record<Zone, Trains>> = {
  recovery: { label: 'Recovery', text: 'Very easy: blood flow to the legs helps you recover from the hard days without adding fatigue.' },
  easy: { label: 'Aerobic base', text: 'Easy running grows the aerobic engine (heart, capillaries, mitochondria) and toughens legs, with little fatigue.' },
  steady: { label: 'Aerobic endurance', text: 'A steady effort just above easy: endurance and economy at a pace you can hold for hours.' },
  marathon: { label: 'Marathon pace', text: 'Practises the pace for the marathon until it feels smooth, and teaches the body to spare its carbs.' },
  half: { label: 'Race pace', text: 'Running at half-marathon pace makes it feel familiar and economical, between threshold and marathon effort.' },
  tenK: { label: 'Threshold', text: 'Just faster than threshold: raises the pace you can hold before lactate builds up, and the feel for 10K pace.' },
  threshold: { label: 'Lactate threshold', text: 'Comfortably hard: raises the pace you can hold for about an hour before lactate builds up.' },
  fiveK: { label: 'VO₂max', text: 'Hard reps near 5K pace raise the most oxygen your body can use: the engine for every race from 5K up.' },
  interval: { label: 'VO₂max', text: 'Hard reps at interval pace raise the most oxygen your body can use: the engine for every race from 5K up.' },
  repetition: { label: 'Speed and economy', text: 'Short, fast reps with full rest: leg speed, form and running economy, with little fatigue.' },
  trial: { label: 'Fitness check', text: 'A hard, even effort that shows where your fitness is: the plan’s paces follow the result.' },
  pRecovery: { label: 'Recovery', text: 'Easy spinning: blood flow to recover, no fatigue added.' },
  pEndurance: { label: 'Aerobic endurance', text: 'Long, steady riding builds the aerobic engine and the endurance for race day.' },
  pTempo: { label: 'Muscular endurance', text: 'Tempo power: holding a solid effort for a long time.' },
  pSweetSpot: { label: 'Threshold', text: 'Sweet-spot power, just under threshold: raises your FTP for little fatigue.' },
  pThreshold: { label: 'Threshold (FTP)', text: 'Work at FTP raises the power you can hold for about an hour.' },
  pVo2: { label: 'VO₂max', text: 'Short, hard efforts above FTP raise the top of your aerobic engine.' },
  pRace: { label: 'Race pace', text: 'Riding at race power, so the bike leg feels controlled on the day.' },
  sEasy: { label: 'Aerobic endurance', text: 'Easy, relaxed swimming: endurance and a smooth stroke.' },
  sSteady: { label: 'Aerobic endurance', text: 'Steady swimming builds endurance in the water.' },
  sCss: { label: 'Threshold (CSS)', text: 'Swims at critical swim speed raise the pace you can hold for the whole swim.' },
  sFast: { label: 'Speed', text: 'Fast swims with rest: speed and a strong stroke.' },
  sRace: { label: 'Race pace', text: 'Swimming at race pace, so the start feels controlled.' },
  sDrill: { label: 'Technique', text: 'Drills for a smoother, more efficient stroke.' },
};

const GYM_TRAINS: Record<GymKind, Trains> = {
  run: { label: 'Running under fatigue', text: 'Running between hard stations or exercises: running on tired legs, as Hyrox and CrossFit ask for.' },
  cardio: { label: 'Aerobic capacity', text: 'Machine cardio builds the aerobic engine without the pounding of running.' },
  station: { label: 'Strength endurance', text: 'Heavy stations and carries: strength you can keep up while breathing hard.' },
  metcon: { label: 'Conditioning', text: 'Mixed high-intensity work: strength endurance with your heart rate high.' },
  legs: { label: 'Strength', text: 'Heavy lifts build strength and resilient muscles, tendons and bones, and make running more economical.' },
  upper: { label: 'Upper-body strength', text: 'Strength and muscle for the upper body: posture and arm drive, with little effect on your running legs.' },
  core: { label: 'Core stability', text: 'A strong trunk keeps your form when you tire and protects the back.' },
};

/** What a session mainly trains: the work with the most load, or the session type when that says more. */
export function trainsOf(w: { type: WorkoutType; blocks: WorkoutBlock[] }, vdot: number): Trains | undefined {
  if (w.type === 'race') return undefined;
  if (w.type === 'long') {
    return { label: 'Endurance', text: 'The long run builds the endurance to last the distance: more capillaries and mitochondria, better fat burning, tougher legs.' };
  }
  if (w.type === 'brick') {
    return { label: 'Running off the bike', text: 'Teaches your legs to run well straight after riding, as on race day.' };
  }
  const by = new Map<string, number>();
  const steps = flattenBlocks(w.blocks);
  const circuit = isCircuit(steps);
  for (const s of steps) {
    if (s.role === 'warmup' || s.role === 'cooldown' || s.role === 'recover' || s.zone === 'rest' || s.zone === 'walk' || s.zone === 'jog') continue;
    const key = s.sport === 'gym' ? `gym:${gymKind(s.label, circuit)}` : s.zone;
    by.set(key, (by.get(key) ?? 0) + blocksLoad([s], vdot).load);
  }
  const top = [...by.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!top) return undefined;
  if (top.startsWith('gym:')) {
    const kinds = [...by.keys()].filter((k) => k.startsWith('gym:')).map((k) => k.slice(4) as GymKind);
    // Hyrox: running between the stations.
    if (kinds.includes('run') && (kinds.includes('station') || kinds.includes('metcon'))) return GYM_TRAINS.run;
    // Squats or deadlifts with the upper-body lifts: strength for the whole body.
    if (top === 'gym:upper' && kinds.includes('legs')) return GYM_TRAINS.legs;
    return GYM_TRAINS[top.slice(4) as GymKind];
  }
  // Tempo sessions with fast parts (on/off kilometres, over/unders): hard running without stopping.
  if (w.type === 'tempo' && (top === 'fiveK' || top === 'interval' || top === 'repetition' || top === 'tenK')) {
    return { label: 'Lactate threshold', text: 'Fast and steady parts without stopping teach the body to clear lactate while still running hard, which raises your threshold.' };
  }
  const t = ZONE_TRAINS[top as Zone];
  // Race-pace sessions run at the goal pace, whatever the zone is called (10K pace sits just above threshold).
  if (t && w.type === 'racePace') return { ...t, label: 'Race pace' };
  if (t && w.type === 'easy' && by.has('repetition') && top === 'easy') {
    return { label: 'Aerobic base and speed', text: `${t.text} The strides keep your legs quick.` };
  }
  return t;
}
