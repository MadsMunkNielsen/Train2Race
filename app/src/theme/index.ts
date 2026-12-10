import type { ComponentProps } from 'react';
import type MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import type { Phase, Sport, WorkoutType, Zone } from '@/engine/types';

// Design tokens.
// The interface is monochrome (white cards on cool grey, black type) so that
// colour only ever means one thing: the type of run. The workout gradients
// are the signature of the app, and stay the same in dark mode.
//
// Dark mode swaps the neutrals: black page, dark grey cards, white type. Elements filled
// with ink (primary buttons, selected chips, today's date) turn white with black text, so
// text on them uses C.onInk. The big black cards (race countdown, results) use C.heroCard,
// which stays dark in both modes so their white text keeps working.

export const LIGHT = {
  page: '#EEEFF2',
  card: '#FFFFFF',
  ink: '#000000',
  /** Text and icons on an ink-filled element. */
  onInk: '#FFFFFF',
  ink2: '#5A5F6B',
  ink3: '#9DA2AD',
  /** Disabled text. */
  faint: '#C9CCD3',
  line: '#E3E5EA',
  /** Stronger rule, e.g. the line joining a double day. */
  rule: '#D3D6DD',
  fill: '#F4F5F7',
  /** Unfilled progress, segmented-control track. */
  track: '#E2E4E9',
  /** Empty bars in charts. */
  trackSoft: '#E6E7EB',
  /** Selected list row. */
  selected: '#E9EAEE',
  /** Black cards with white text (race countdown, results). */
  heroCard: '#000000',
  success: '#17A34A',
  successSoft: '#E4F5E8',
  /** Progress segments: done, to come, missed. */
  segDone: '#34B53A',
  segTodo: '#E2F3E1',
  segMissed: '#F4D9DA',
  danger: '#E5484D',
  dangerSoft: '#FDECEC',
  info: '#1F63F0',
  warn: '#E08A00',
  warnSoft: '#FFF4E0',
  /** Track of a switch that is on. */
  switchOn: '#000000',
};

export type Palette = typeof LIGHT;
export type Scheme = 'light' | 'dark';

export const DARK: Palette = {
  page: '#000000',
  card: '#1C1C1E',
  ink: '#FFFFFF',
  onInk: '#000000',
  ink2: '#A8ACB5',
  ink3: '#6E737C',
  faint: '#4A4D54',
  line: '#2C2D31',
  rule: '#45474D',
  fill: '#26272B',
  track: '#2C2D31',
  trackSoft: '#2A2B2F',
  selected: '#2E2F34',
  heroCard: '#2A2B30',
  success: '#34C759',
  successSoft: '#12301C',
  segDone: '#34C759',
  segTodo: '#1D3A24',
  segMissed: '#4A2326',
  danger: '#FF6B6E',
  dangerSoft: '#3B1B1D',
  info: '#5B9BFF',
  warn: '#FFB224',
  warnSoft: '#3A2A0B',
  switchOn: '#34C759',
};

let scheme: Scheme = 'light';
let palette: Palette = LIGHT;

/** The colours of the current scheme. Read them at render time (or inside themed()). */
export const C = {} as Palette;
for (const key of Object.keys(LIGHT) as (keyof Palette)[]) {
  Object.defineProperty(C, key, { get: () => palette[key], enumerable: true });
}

export function currentScheme(): Scheme {
  return scheme;
}

/** Switches the palette. Screens re-render through useScheme (see scheme.ts). */
export function setPalette(next: Scheme) {
  scheme = next;
  palette = next === 'dark' ? DARK : LIGHT;
}

/**
 * Styles built per scheme: themed(() => StyleSheet.create({...})) returns an object that
 * reads like the stylesheet, built with the current colours the first time each scheme asks.
 */
export function themed<T extends object>(build: () => T): T {
  const cache: Partial<Record<Scheme, T>> = {};
  const get = () => (cache[scheme] ??= build());
  return new Proxy({} as T, {
    get: (_t, key) => get()[key as keyof T],
    has: (_t, key) => key in get(),
    ownKeys: () => Reflect.ownKeys(get()),
    getOwnPropertyDescriptor: (_t, key) => Object.getOwnPropertyDescriptor(get(), key),
  });
}

export const F = {
  regular: 'Barlow_400Regular',
  medium: 'Barlow_500Medium',
  semibold: 'Barlow_600SemiBold',
  bold: 'Barlow_700Bold',
  display: 'BarlowCondensed_700Bold',
  displaySemi: 'BarlowCondensed_600SemiBold',
};

/** Type scale (pt) after the classic 12 · 14 · 16 · 18 · 21 · 24 · 36 · 48 ladder. */
export const TS = {
  caption: 12,
  small: 14,
  body: 16,
  lead: 18,
  title: 21,
  h2: 24,
  h1: 36,
  hero: 48,
};

export const S = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 28 };
export const R = { card: 24, hero: 28, tile: 14, block: 7, pill: 999 };

/** [lighter end, saturated end]; blocks are drawn light at the top. */
export const GRAD: Record<WorkoutType, [string, string]> = {
  easy: ['#C2E534', '#27B24A'],
  long: ['#A47CFF', '#6A3FD9'],
  tempo: ['#FFD23F', '#FF8A00'],
  intervals: ['#FF9A3D', '#E5311B'],
  fartlek: ['#FFB13D', '#F2453D'],
  racePace: ['#6EC3FF', '#1F63F0'],
  recovery: ['#8EEAD8', '#12A594'],
  timeTrial: ['#FF8A9B', '#D6264A'],
  swim: ['#67E8F9', '#0891B2'],
  bike: ['#F5A3F7', '#B5179E'],
  brick: ['#F5A3F7', '#22A04B'],
  gym: ['#FFE14D', '#F5B800'],
  race: ['#3A3D45', '#000000'],
};

/** Deeper versions for large surfaces with white text (hero cards, headers, badges). */
export const HERO_GRAD: Record<WorkoutType, [string, string]> = {
  easy: ['#139A44', '#5DB52A'],
  long: ['#5530C9', '#8A5BFF'],
  tempo: ['#EC6300', '#FF9A1F'],
  intervals: ['#CC2512', '#FF6630'],
  fartlek: ['#D93636', '#FF8340'],
  racePace: ['#1448D0', '#3D9BFF'],
  recovery: ['#0B8577', '#33BFA9'],
  timeTrial: ['#B81D3D', '#F2506A'],
  swim: ['#0E7490', '#22B8D6'],
  bike: ['#9D157F', '#D946C9'],
  brick: ['#A21C8C', '#159A44'],
  gym: ['#D49B00', '#FFC21A'],
  race: ['#000000', '#33363E'],
};

export const TYPE_COLOR: Record<WorkoutType, string> = Object.fromEntries(
  Object.entries(GRAD).map(([k, v]) => [k, v[1]]),
) as Record<WorkoutType, string>;

export const TYPE_LABEL: Record<WorkoutType, string> = {
  easy: 'Easy run',
  long: 'Long run',
  tempo: 'Tempo',
  intervals: 'Intervals',
  fartlek: 'Fartlek',
  racePace: 'Race pace',
  recovery: 'Recovery',
  timeTrial: 'Time trial',
  swim: 'Swim',
  bike: 'Bike',
  brick: 'Brick',
  gym: 'Gym',
  race: 'Race',
};

type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];

export const TYPE_ICON: Record<WorkoutType, IconName> = {
  easy: 'run',
  long: 'road-variant',
  tempo: 'speedometer-medium',
  intervals: 'lightning-bolt',
  fartlek: 'shuffle-variant',
  racePace: 'bullseye-arrow',
  recovery: 'leaf',
  timeTrial: 'timer-outline',
  swim: 'swim',
  bike: 'bike',
  brick: 'bike-fast',
  gym: 'dumbbell',
  race: 'flag-checkered',
};

/** Activities that were not part of the plan (a run on a rest day): grey, whatever the sport. */
export const EXTRA_GRAD: [string, string] = ['#A1A4AB', '#6B6F78'];
export const SPORT_ICON: Record<Sport, IconName> = { run: 'run', bike: 'bike', swim: 'swim', gym: 'dumbbell' };
export const SPORT_NAME: Record<Sport, string> = { run: 'Run', bike: 'Ride', swim: 'Swim', gym: 'Gym' };

/** Order of blocks in stacked charts, bottom to top (as in the plan overview). */
export const STACK_ORDER: WorkoutType[] = ['long', 'race', 'brick', 'gym', 'bike', 'timeTrial', 'intervals', 'racePace', 'fartlek', 'tempo', 'recovery', 'easy'];

export const ZONE_GRAD: Record<Zone, [string, string]> = {
  recovery: ['#C9F2E9', '#8EDBC9'],
  jog: ['#E3E6EA', '#C9CDD4'],
  walk: ['#ECEEF1', '#D6D9DF'],
  trial: ['#FF8A9B', '#D6264A'],
  // Bike zones share the run colour for the same effort.
  pRecovery: ['#C9F2E9', '#8EDBC9'],
  pEndurance: GRAD.easy,
  pTempo: ['#9BE7C4', '#16A37F'],
  pSweetSpot: ['#FFE08A', '#FFB020'],
  pThreshold: GRAD.tempo,
  pVo2: GRAD.intervals,
  pRace: GRAD.racePace,
  // Swim zones
  sEasy: ['#CFFAFE', '#67E8F9'],
  sSteady: GRAD.swim,
  sCss: GRAD.tempo,
  sFast: GRAD.intervals,
  sRace: GRAD.racePace,
  sDrill: ['#E9D5FF', '#A78BFA'],
  rest: ['#ECEEF1', '#D6D9DF'],
  gym: GRAD.gym,
  easy: GRAD.easy,
  steady: ['#9BE7C4', '#16A37F'],
  marathon: GRAD.racePace,
  half: ['#5BB0FF', '#1A4FD6'],
  threshold: GRAD.tempo,
  tenK: GRAD.fartlek,
  fiveK: ['#FF7A59', '#D8261B'],
  interval: GRAD.intervals,
  repetition: ['#FF8FC4', '#C71F75'],
};

/** Relative effort, used for bar heights in the workout structure chart. */
export const ZONE_LEVEL: Record<Zone, number> = {
  walk: 0.7,
  trial: 6.4,
  pRecovery: 1.4,
  pEndurance: 2.4,
  pTempo: 3.6,
  pSweetSpot: 4.6,
  pThreshold: 5.6,
  pVo2: 6.8,
  pRace: 4.0,
  sEasy: 1.8,
  sSteady: 2.8,
  sCss: 5.4,
  sFast: 6.6,
  sRace: 4.2,
  sDrill: 2.0,
  rest: 0.6,
  gym: 5,
  jog: 1,
  recovery: 1.6,
  easy: 2.4,
  steady: 3.4,
  marathon: 4.4,
  half: 5,
  threshold: 5.6,
  tenK: 6,
  fiveK: 6.6,
  interval: 7,
  repetition: 7.6,
};

export const PHASE_LABEL: Record<Phase, string> = {
  base: 'Base',
  build: 'Build',
  peak: 'Peak',
  taper: 'Taper',
};
