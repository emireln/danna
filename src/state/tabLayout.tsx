// The tab layout on the page: under the screen, or as a column of icons at the left. The choice is saved on the profile,
// in the account or on this device when there is no account (see lib/tabLayout.ts), so the page follows the profile.
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { DEFAULT_TAB_LAYOUT, tabLayoutOf } from '../lib/tabLayout';
import type { TabLayout } from '../lib/types';
import { useAppData } from './appData';

interface TabLayoutValue {
  layout: TabLayout;
  /** Saves the layout to the profile. It rejects when the save fails, so the caller can tell the learner. */
  setLayout: (next: TabLayout) => Promise<void>;
}

// Without a provider (a page rendered on its own, or a test) the tabs stay where the default puts them.
const FALLBACK: TabLayoutValue = { layout: DEFAULT_TAB_LAYOUT, setLayout: async () => undefined };

const TabLayoutContext = createContext<TabLayoutValue | null>(null);

export function TabLayoutProvider({ children }: { children: ReactNode }) {
  const { profile, patchProfile } = useAppData();
  const layout = tabLayoutOf(profile);
  const setLayout = useCallback((next: TabLayout) => patchProfile({ tab_layout: next }).then(() => undefined), [patchProfile]);
  const value = useMemo(() => ({ layout, setLayout }), [layout, setLayout]);
  return <TabLayoutContext.Provider value={value}>{children}</TabLayoutContext.Provider>;
}

export function useTabLayout(): TabLayoutValue {
  return useContext(TabLayoutContext) ?? FALLBACK;
}
