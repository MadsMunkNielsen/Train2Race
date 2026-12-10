import type { PlanInput, SyncedState } from '@/store/appStore';

// One plan can change in several places: the athlete's phones and their coach's. A phone saves only
// if nobody saved since it last loaded. When someone did, it takes that save and puts back the
// parts it changed itself, so a coach's new sessions and the athlete's ticked-off run both stay.
// Parts: 'done', 'skipped', 'indoor', 'gymLog', 'links', 'suggestions', 'watch', 'planInput' (a new plan or new
// settings), or one field of the plan such as 'planInput.custom' (the built sessions).
// ponytail: when both sides change the same part (both edit sessions at once), this phone's copy wins.

const TOP = ['skipped', 'done', 'indoor', 'gymLog', 'links', 'suggestions'] as const;

/** The parts of the saved state that differ between two versions of it. */
export function changedParts(a: SyncedState, b: SyncedState): string[] {
  const parts: string[] = TOP.filter((k) => a[k] !== b[k]);
  const wa = a.watch;
  const wb = b.watch;
  if (wa.provider !== wb.provider || wa.connected !== wb.connected || wa.autoSync !== wb.autoSync || wa.records !== wb.records) parts.push('watch');
  const pa = a.planInput;
  const pb = b.planInput;
  if (pa !== pb) {
    if (!pa || !pb || pa.profile !== pb.profile) parts.push('planInput');
    else for (const k of new Set([...Object.keys(pa), ...Object.keys(pb)]) as Set<keyof PlanInput>) if (pa[k] !== pb[k]) parts.push(`planInput.${k}`);
  }
  return parts;
}

/** Someone else's save with this phone's changed parts on top. */
export function rebase(theirs: SyncedState, mine: SyncedState, parts: Iterable<string>): SyncedState {
  const out: SyncedState = { ...theirs, planInput: theirs.planInput && { ...theirs.planInput } };
  for (const part of parts) {
    const [key, field] = part.split('.') as [keyof SyncedState, keyof PlanInput | undefined];
    if (!field) (out as unknown as Record<string, unknown>)[key] = mine[key];
    // A change to a plan that was deleted meanwhile is dropped with it.
    else if (out.planInput && mine.planInput) (out.planInput as unknown as Record<string, unknown>)[field] = mine.planInput[field];
  }
  return out;
}
