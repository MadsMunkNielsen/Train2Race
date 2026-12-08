import type { CompletedActivity, ISODate, PlannedWorkout } from '@/engine';

export type WatchProvider = 'garmin' | 'coros';

export const PROVIDER_LABEL: Record<WatchProvider, string> = {
  garmin: 'Garmin',
  coros: 'COROS',
};

export interface WatchStatus {
  connected: boolean;
  /** Permissions the user granted, e.g. Garmin's WORKOUT_IMPORT / ACTIVITY_EXPORT. */
  permissions?: string[];
}

export interface PushResult {
  /** Id of the workout on the watch platform. */
  externalId: string;
  /** Id of the calendar entry on the watch platform. */
  scheduleId: string;
  /** Set when the platform can't remove a session itself (COROS: delete it in the COROS app). */
  note?: string;
}

/**
 * Everything the app needs from a watch platform. The live implementation
 * talks to the Train2Race server (which holds the Garmin / COROS tokens); the
 * demo implementation simulates a watch on-device.
 */
export interface WatchClient {
  status(): Promise<WatchStatus>;
  /** Opens the platform's consent screen. Resolves true when the account is linked. */
  connect(): Promise<boolean>;
  disconnect(): Promise<void>;
  /** Creates or replaces the workout on the user's watch calendar. */
  upsertWorkout(workout: PlannedWorkout): Promise<PushResult>;
  deleteWorkout(workoutId: string): Promise<void>;
  /** Runs recorded on the watch since a date (inclusive). */
  fetchActivities(since: ISODate): Promise<CompletedActivity[]>;
}
