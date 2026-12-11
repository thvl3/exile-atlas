import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type Page = 'overview' | 'guide' | 'tree' | 'points' | 'skills' | 'review' | 'pob' | 'settings';
export type TreeKind = 'regular' | 'ascendancy';

export const guidanceLabels = {
  tree: 'Show on passive tree',
  ascendancy: 'Show on Ascendancy tree',
  skills: 'Open skills',
  guide: 'Open guide',
  points: 'Review point budgets',
} as const;

type TreeFocus = { id: number };

interface Preferences {
  page: Page;
  treeKind: TreeKind;
  treeFocus: TreeFocus | null;
  collapsed: boolean;
  reducedMotion: boolean;
  go: (page: Page) => void;
  openGuidance: (destination: string, targetId?: number | null) => void;
  setTreeKind: (treeKind: TreeKind) => void;
  consumeTreeFocus: (request: TreeFocus) => void;
  toggleSidebar: () => void;
  setReducedMotion: (reducedMotion: boolean) => void;
}

export const usePreferences = create<Preferences>()(persist((set) => ({
  page: 'overview',
  treeKind: 'regular',
  treeFocus: null,
  collapsed: false,
  reducedMotion: false,
  go: (page) => set({ page, treeFocus: null }),
  openGuidance: (destination, targetId) => {
    if (destination === 'tree' || destination === 'ascendancy') {
      set({
        page: 'tree',
        treeKind: destination === 'tree' ? 'regular' : 'ascendancy',
        treeFocus: targetId == null ? null : { id: targetId },
      });
    } else if (destination === 'skills' || destination === 'guide' || destination === 'points' || destination === 'pob') {
      set({ page: destination, treeFocus: null });
    }
  },
  setTreeKind: (treeKind) => set({ treeKind, treeFocus: null }),
  consumeTreeFocus: (request) => set((state) => state.treeFocus === request ? { treeFocus: null } : state),
  toggleSidebar: () => set(({ collapsed }) => ({ collapsed: !collapsed })),
  setReducedMotion: (reducedMotion) => set({ reducedMotion }),
}), {
  name: 'exile-atlas:workspace',
  partialize: ({ page, treeKind, collapsed, reducedMotion }) => ({ page, treeKind, collapsed, reducedMotion }),
}));
