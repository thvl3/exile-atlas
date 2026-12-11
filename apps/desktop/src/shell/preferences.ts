import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type Page = 'overview' | 'guide' | 'tree' | 'skills' | 'settings';

interface Preferences {
  page: Page;
  collapsed: boolean;
  reducedMotion: boolean;
  go: (page: Page) => void;
  toggleSidebar: () => void;
  setReducedMotion: (reducedMotion: boolean) => void;
}

export const usePreferences = create<Preferences>()(persist((set) => ({
  page: 'guide',
  collapsed: false,
  reducedMotion: false,
  go: (page) => set({ page }),
  toggleSidebar: () => set(({ collapsed }) => ({ collapsed: !collapsed })),
  setReducedMotion: (reducedMotion) => set({ reducedMotion }),
}), {
  name: 'exile-atlas:workspace',
  partialize: ({ page, collapsed, reducedMotion }) => ({ page, collapsed, reducedMotion }),
}));
