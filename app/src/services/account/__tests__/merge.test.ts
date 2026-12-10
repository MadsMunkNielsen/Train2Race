import { describe, expect, it } from 'vitest';
import type { SyncedState } from '@/store/appStore';
import { changedParts, rebase } from '../merge';

const profile = { own: {} };
const state = (patch: object = {}): SyncedState =>
  ({
    planInput: { profile, adjustments: [], moves: {}, createdAt: '2026-12-01', custom: [{ id: 'c-1' }] },
    skipped: {},
    done: {},
    indoor: {},
    suggestions: [],
    watch: { provider: 'garmin', connected: true, autoSync: true, records: {} },
    ...patch,
  }) as unknown as SyncedState;

describe('two people changing one plan', () => {
  it('names what changed, one field of the plan at a time', () => {
    const a = state();
    expect(changedParts(a, { ...a })).toEqual([]);
    expect(changedParts(a, { ...a, done: { 'c-1': true } })).toEqual(['done']);
    expect(changedParts(a, { ...a, watch: { ...a.watch, records: {} } })).toEqual(['watch']);
    expect(changedParts(a, { ...a, planInput: { ...a.planInput!, custom: [] } })).toEqual(['planInput.custom']);
    expect(changedParts(a, { ...a, planInput: { ...a.planInput!, eased: ['c-1'] } })).toEqual(['planInput.eased']);
    // New settings or a new plan: the plan as a whole.
    expect(changedParts(a, { ...a, planInput: { ...a.planInput!, profile: { ...a.planInput!.profile } } })).toEqual(['planInput']);
    expect(changedParts(a, { ...a, planInput: undefined })).toEqual(['planInput']);
  });

  it("keeps the coach's new sessions and the athlete's ticked-off, eased session when both saved", () => {
    const start = state();
    const coach = { ...start, planInput: { ...start.planInput!, custom: [{ id: 'c-1' }, { id: 'c-2' }] } } as SyncedState;
    const athlete = { ...start, done: { 'c-1': true }, planInput: { ...start.planInput!, eased: ['c-1'] } };
    const merged = rebase(coach, athlete, changedParts(start, athlete));
    expect(merged.planInput!.custom).toEqual([{ id: 'c-1' }, { id: 'c-2' }]);
    expect(merged.planInput!.eased).toEqual(['c-1']);
    expect(merged.done).toEqual({ 'c-1': true });
    // The other save is left as it was.
    expect(coach.planInput!.eased).toBeUndefined();
  });

  it("drops a change to a plan that was deleted meanwhile, but keeps a new plan", () => {
    const start = state();
    const deleted = state({ planInput: undefined });
    const edited = { ...start, planInput: { ...start.planInput!, custom: [] } };
    expect(rebase(deleted, edited, ['planInput.custom']).planInput).toBeUndefined();
    expect(rebase(deleted, edited, ['planInput']).planInput).toBe(edited.planInput);
  });
});
