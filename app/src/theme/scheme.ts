import { create } from 'zustand';
import { currentScheme } from './index';
import type { Scheme } from './index';

/** Re-renders whoever calls useScheme() when the colour scheme changes. */
export const useSchemeStore = create<{ scheme: Scheme }>(() => ({ scheme: currentScheme() }));

/** Call in every screen (and layout) so it redraws with the new colours. */
export function useScheme(): Scheme {
  return useSchemeStore((s) => s.scheme);
}
