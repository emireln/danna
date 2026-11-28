// Where the tabs sit for a profile. Danna keeps them under the screen, as they always were, or as a column of icons at the
// left. A profile with no layout, or with one this app does not draw (the title bar, which Botdanna has), keeps them under
// the screen.
import type { TabLayout } from './types';

export const DEFAULT_TAB_LAYOUT: TabLayout = 'bottom';

export function tabLayoutOf(profile: { tab_layout?: unknown } | null | undefined): TabLayout {
  return profile?.tab_layout === 'sidebar' ? 'sidebar' : DEFAULT_TAB_LAYOUT;
}
