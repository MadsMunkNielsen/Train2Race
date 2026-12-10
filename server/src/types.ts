// Wire types shared with the app (mirrors app/src/engine/types.ts).

export type ISODate = string;

export type StepRole = 'warmup' | 'work' | 'recover' | 'cooldown' | 'run';

export interface PaceRange {
  /** The single pace shown to the runner (seconds per km). */
  target?: number;
  /** Tolerance band used for the watch target, fast < slow. */
  fast: number;
  slow: number;
}

export type StepDuration = { kind: 'distance'; meters: number } | { kind: 'time'; seconds: number };

export type Sport = 'run' | 'bike' | 'swim';

export interface WorkoutStep {
  kind: 'step';
  role: StepRole;
  zone: string;
  label: string;
  duration: StepDuration;
  /** 'run' when missing. */
  sport?: Sport;
  pace?: PaceRange;
  /** Heart-rate range in bpm. When present it is the target sent to the watch, instead of the pace. */
  hr?: { low: number; high: number };
  /** Bike power target, watts. */
  power?: { target: number; low: number; high: number };
  /** Swim pace, seconds per 100 m. */
  swim?: { target: number; fast: number; slow: number };
}

export interface RepeatBlock {
  kind: 'repeat';
  count: number;
  steps: WorkoutStep[];
}

export type WorkoutBlock = WorkoutStep | RepeatBlock;

export interface PlannedWorkout {
  id: string;
  date: ISODate;
  type: string;
  title: string;
  subtitle: string;
  blocks: WorkoutBlock[];
  distanceKm: number;
  durationMin: number;
}

export interface ActivityLap {
  distanceM: number;
  durationS: number;
  avgHr?: number;
  /** Average power, W (rides with a power meter). */
  avgPower?: number;
}

export interface CompletedActivity {
  id: string;
  source: 'garmin' | 'coros';
  /** 'run' when missing. */
  sport?: Sport;
  name?: string;
  startTime: string;
  date: ISODate;
  distanceM: number;
  durationS: number;
  avgHr?: number;
  maxHr?: number;
  /** Watch that recorded it, e.g. "Forerunner 965". */
  device?: string;
  /** GPS track as [lat, lon], thinned to about 150 points; absent for indoor sessions. */
  route?: [number, number][];
  /**
   * Through the activity, thinned to about 300 points: [distance m, timer s, heart rate | null, elevation m | null],
   * then power W | null on rides with a power meter.
   */
  series?: [number, number, number | null, number | null, (number | null)?][];
  /** Total climb, m. */
  elevationGainM?: number;
  /** Active kilocalories. */
  calories?: number;
  /** Average running cadence, steps per minute. */
  cadence?: number;
  /** Top speed, m/s. */
  maxSpeed?: number;
  laps?: ActivityLap[];
}
