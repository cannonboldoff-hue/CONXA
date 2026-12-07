import { create } from 'zustand'
import {
  ARROW_STEP,
  INSPECTOR,
  NAV,
  PANELS_STORAGE_KEY,
  clamp,
  parsePanels,
  type PersistedPanels,
} from '@/lib/panels'
import { loadMode, saveMode, type ShellMode } from '@/lib/shellMode'
import { browserOpen, useBrowserStore } from '@/store/browserStore'

// Storage can be empty, blocked or throw (private window, cleared site data) — the shell must
// render correctly without it, so every access is wrapped.
function load(): PersistedPanels {
  try {
    return parsePanels(window.localStorage.getItem(PANELS_STORAGE_KEY))
  } catch {
    return parsePanels(null)
  }
}

function save(p: PersistedPanels) {
  try {
    window.localStorage.setItem(PANELS_STORAGE_KEY, JSON.stringify(p))
  } catch {
    /* per-viewer convenience only */
  }
}

export type SettingsTab = 'account' | 'usage' | 'impact' | 'testing' | 'archived' | 'about'

/** `group_id` wins over `group` (a name), so two groups called the same never get mixed up. */
export type WorkflowDraft = { name?: string; group?: string; group_id?: string; starting_page?: string }

type ShellState = PersistedPanels & {
  windowWidth: number
  /** Which sidebar tab the person is in; remembered between launches. */
  mode: ShellMode
  /** Last page visited in each tab (this session only), so a tab switch lands where they left off. */
  lastPath: Partial<Record<ShellMode, string>>
  setMode: (m: ShellMode) => void
  setLastPath: (m: ShellMode, path: string) => void
  searchOpen: boolean
  settingsOpen: boolean
  settingsTab: SettingsTab
  /** Prefill for the New workflow screen when a chat draft asked to "Edit details first". */
  newWorkflowDraft: WorkflowDraft | null
  setWindowWidth: (w: number) => void
  setNavWidth: (w: number) => void
  setInspectorWidth: (w: number) => void
  nudgeNav: (dir: 1 | -1) => void
  nudgeInspector: (dir: 1 | -1) => void
  resetNav: () => void
  resetInspector: () => void
  toggleNav: () => void
  toggleInspector: () => void
  setSearchOpen: (open: boolean) => void
  setSettingsOpen: (open: boolean, tab?: SettingsTab) => void
  setNewWorkflowDraft: (draft: WorkflowDraft | null) => void
}

const persisted = (s: ShellState): PersistedPanels => ({
  navWidth: s.navWidth,
  inspectorWidth: s.inspectorWidth,
  navCollapsed: s.navCollapsed,
  inspectorOpen: s.inspectorOpen,
})

export const useShellStore = create<ShellState>((set, get) => {
  const update = (patch: Partial<PersistedPanels>) => {
    set(patch)
    save(persisted(get()))
  }
  return {
    ...load(),
    windowWidth: typeof window === 'undefined' ? 1440 : window.innerWidth,
    mode: loadMode(),
    lastPath: {},
    setMode: (mode) => {
      if (get().mode === mode) return
      set({ mode })
      saveMode(mode)
    },
    setLastPath: (m, path) => set({ lastPath: { ...get().lastPath, [m]: path } }),
    searchOpen: false,
    settingsOpen: false,
    settingsTab: 'account',
    newWorkflowDraft: null,
    setWindowWidth: (windowWidth) => set({ windowWidth }),
    setNavWidth: (w) => update({ navWidth: clamp(w, NAV.min, NAV.max) }),
    setInspectorWidth: (w) => update({ inspectorWidth: clamp(w, INSPECTOR.min, INSPECTOR.max) }),
    nudgeNav: (dir) => update({ navWidth: clamp(get().navWidth + dir * ARROW_STEP, NAV.min, NAV.max) }),
    nudgeInspector: (dir) =>
      update({ inspectorWidth: clamp(get().inspectorWidth + dir * ARROW_STEP, INSPECTOR.min, INSPECTOR.max) }),
    resetNav: () => update({ navWidth: NAV.def }),
    resetInspector: () => update({ inspectorWidth: INSPECTOR.def }),
    toggleNav: () => {
      // While the browser is open navigation steps aside; the toggle brings it back (or away again)
      // for that run only, leaving the person's own setting for when the browser goes.
      const browser = useBrowserStore.getState()
      if (browserOpen(browser)) browser.setNavShown(!browser.navShown)
      else update({ navCollapsed: !get().navCollapsed })
    },
    toggleInspector: () => update({ inspectorOpen: !get().inspectorOpen }),
    setSearchOpen: (searchOpen) => set({ searchOpen }),
    setSettingsOpen: (settingsOpen, tab) => set(tab ? { settingsOpen, settingsTab: tab } : { settingsOpen }),
    setNewWorkflowDraft: (newWorkflowDraft) => set({ newWorkflowDraft }),
  }
})
