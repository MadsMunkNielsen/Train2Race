import { Decoder, Stream } from '@garmin/fitsdk';
import { routeFromSamples, seriesFromSamples } from '../garmin/activityMapper.js';
import type { GarminSample } from '../garmin/activityMapper.js';
import type { CompletedActivity } from '../types.js';

// A watch's FIT file (COROS hands these out per activity) → the per-point data the run
// screen charts: distance, heart rate, elevation and GPS, thinned the same way as Garmin's.

type FitParts = Pick<CompletedActivity, 'series' | 'route' | 'elevationGainM' | 'maxHr' | 'calories' | 'maxSpeed'>;

const DEG = 180 / 2 ** 31; // FIT positions are semicircles

export function fromFit(bytes: Uint8Array): FitParts | undefined {
  const stream = Stream.fromByteArray(bytes);
  if (!Decoder.isFIT(stream)) return undefined;
  const { messages } = new Decoder(stream).read();
  const records = messages.recordMesgs ?? [];
  const samples: GarminSample[] = [];
  let timer = 0;
  let prev: number | undefined;
  for (const r of records) {
    if (!(r.timestamp instanceof Date)) continue;
    const t = r.timestamp.getTime() / 1000;
    // ponytail: a gap over 30 s between records counts as a pause; read timer events if a watch logs during pauses.
    if (prev !== undefined && t - prev <= 30) timer += t - prev;
    prev = t;
    samples.push({
      startTimeInSeconds: t,
      totalDistanceInMeters: r.distance,
      timerDurationInSeconds: timer,
      heartRate: r.heartRate,
      powerInWatts: r.power,
      elevationInMeters: r.enhancedAltitude ?? r.altitude,
      latitudeInDegree: r.positionLat !== undefined ? r.positionLat * DEG : undefined,
      longitudeInDegree: r.positionLong !== undefined ? r.positionLong * DEG : undefined,
    });
  }
  const s = messages.sessionMesgs?.[0];
  const out: FitParts = {
    series: seriesFromSamples(samples),
    route: routeFromSamples(samples),
    elevationGainM: s?.totalAscent,
    maxHr: s?.maxHeartRate,
    calories: s?.totalCalories,
    maxSpeed: s?.enhancedMaxSpeed ?? s?.maxSpeed,
  };
  for (const k of Object.keys(out) as (keyof FitParts)[]) if (out[k] === undefined) delete out[k];
  return Object.keys(out).length ? out : undefined;
}

/** The first web address in a tool result (COROS answers with text or JSON). */
export function firstUrl(result: unknown): string | undefined {
  const text = typeof result === 'string' ? result : JSON.stringify(result);
  return text.match(/https?:\/\/[^\s"'<>\\]+/)?.[0];
}
