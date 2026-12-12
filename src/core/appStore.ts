import { create } from 'zustand';
import {
  DEFAULT_GLASS_PARAMS,
  GLASS_PRESETS,
  type EngineMode,
  type GlassParams,
  type GlassStats,
} from './glassTypes';
import {
  persistAppConfig,
  pushGlassParams,
  setAlwaysOnTop,
  type AppConfig,
  type LayoutDirection,
} from './glassBridge';
import type { WidgetViewMode } from './widgetRegistry';

interface AppStoreState {
  hydrated: boolean;
  glass: GlassParams;
  activePreset: string;
  alwaysOnTop: boolean;
  viewMode: WidgetViewMode;
  agentViewMode: WidgetViewMode;
  showMusic: boolean;
  showAgents: boolean;
  layoutDirection: LayoutDirection;
  activeWidget: string;
  satelliteFused: boolean;
  settingsOpen: boolean;
  advancedSlidersOpen: boolean;
  stats: GlassStats;

  hydrate: (cfg: AppConfig) => void;
  setGlassField: <K extends keyof GlassParams>(key: K, value: GlassParams[K]) => void;
  setEngineMode: (mode: EngineMode) => void;
  applyPreset: (presetId: string) => void;
  setAlwaysOnTopState: (topmost: boolean) => void;
  setViewMode: (mode: WidgetViewMode) => void;
  cycleViewMode: () => void;
  setAgentViewMode: (mode: WidgetViewMode) => void;
  cycleAgentViewMode: () => void;
  setShowMusic: (show: boolean) => void;
  setShowAgents: (show: boolean) => void;
  setLayoutDirection: (dir: LayoutDirection) => void;
  setActiveWidget: (id: string) => void;
  toggleSatelliteFused: () => void;
  setSettingsOpen: (open: boolean) => void;
  toggleSettingsOpen: () => void;
  toggleAdvancedSliders: () => void;
  setStats: (stats: GlassStats) => void;
  saveNow: () => void;
}

let saveTimer: number | null = null;

function parseViewMode(raw: string | undefined): WidgetViewMode {
  return raw === 'compact' || raw === 'normal' || raw === 'expanded' ? raw : 'normal';
}

function schedulePersist(getState: () => AppStoreState) {
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer);
  }
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    const s = getState();
    if (!s.hydrated) return;
    void persistAppConfig({
      glass: {
        ...s.glass,
        screenshotMode: false,
      },
      activePreset: s.activePreset,
      alwaysOnTop: s.alwaysOnTop,
      viewMode: s.viewMode,
      agentViewMode: s.agentViewMode,
      showMusic: s.showMusic,
      showAgents: s.showAgents,
      layoutDirection: s.layoutDirection,
      activeWidget: s.activeWidget,
      satelliteFused: s.satelliteFused,
      windowX: null,
      windowY: null,
    });
  }, 350);
}

export const useAppStore = create<AppStoreState>((set, get) => ({
  hydrated: false,
  glass: DEFAULT_GLASS_PARAMS,
  activePreset: 'classic',
  alwaysOnTop: true,
  viewMode: 'normal',
  agentViewMode: 'normal',
  showMusic: true,
  showAgents: true,
  layoutDirection: 'vertical',
  activeWidget: 'music-player',
  satelliteFused: false,
  settingsOpen: false,
  advancedSlidersOpen: false,
  stats: {
    mode: 'liquid',
    fps: 0,
    activeGpuName: 'Initializing...',
    avgLuminance: 0.32,
    isDarkBackdrop: true,
    monitorWidth: 0,
    monitorHeight: 0,
    captureActive: false,
    screenshotMode: false,
    lastError: null,
  },

  hydrate: (cfg) => {
    const showMusic = cfg.showMusic ?? true;
    const showAgents = cfg.showAgents ?? true;
    set({
      hydrated: true,
      glass: { ...DEFAULT_GLASS_PARAMS, ...cfg.glass, screenshotMode: false },
      activePreset: cfg.activePreset || 'classic',
      alwaysOnTop: cfg.alwaysOnTop,
      viewMode: parseViewMode(cfg.viewMode),
      agentViewMode: parseViewMode(cfg.agentViewMode),
      // Guarantee at least one card is visible
      showMusic: showMusic || !showAgents,
      showAgents,
      layoutDirection: cfg.layoutDirection === 'horizontal' ? 'horizontal' : 'vertical',
      activeWidget: cfg.activeWidget || 'music-player',
      satelliteFused: cfg.satelliteFused ?? false,
    });
  },

  setGlassField: (key, value) => {
    const nextGlass = { ...get().glass, [key]: value };
    set({ glass: nextGlass });
    void pushGlassParams(nextGlass);
    schedulePersist(get);
  },

  setEngineMode: (mode) => {
    const nextGlass = { ...get().glass, mode };
    set({ glass: nextGlass });
    void pushGlassParams(nextGlass);
    schedulePersist(get);
  },

  applyPreset: (presetId) => {
    const preset = GLASS_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const nextGlass: GlassParams = { ...get().glass, ...preset.values };
    set({ activePreset: presetId, glass: nextGlass });
    void pushGlassParams(nextGlass);
    schedulePersist(get);
  },

  setAlwaysOnTopState: (topmost) => {
    set({ alwaysOnTop: topmost });
    void setAlwaysOnTop(topmost);
    schedulePersist(get);
  },

  setViewMode: (viewMode) => {
    set({ viewMode });
    schedulePersist(get);
  },

  cycleViewMode: () => {
    const cur = get().viewMode;
    const next: WidgetViewMode =
      cur === 'compact' ? 'normal' : cur === 'normal' ? 'expanded' : 'compact';
    set({ viewMode: next });
    schedulePersist(get);
  },

  setAgentViewMode: (agentViewMode) => {
    set({ agentViewMode });
    schedulePersist(get);
  },

  cycleAgentViewMode: () => {
    const cur = get().agentViewMode;
    const next: WidgetViewMode =
      cur === 'compact' ? 'normal' : cur === 'normal' ? 'expanded' : 'compact';
    set({ agentViewMode: next });
    schedulePersist(get);
  },

  setShowMusic: (show) => {
    // Prevent hiding both cards at once
    if (!show && !get().showAgents) return;
    set({ showMusic: show });
    schedulePersist(get);
  },

  setShowAgents: (show) => {
    if (!show && !get().showMusic) return;
    set({ showAgents: show });
    schedulePersist(get);
  },

  setLayoutDirection: (layoutDirection) => {
    set({ layoutDirection });
    schedulePersist(get);
  },

  setActiveWidget: (activeWidget) => {
    set({ activeWidget });
    schedulePersist(get);
  },

  toggleSatelliteFused: () => {
    set({ satelliteFused: !get().satelliteFused });
    schedulePersist(get);
  },

  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  toggleSettingsOpen: () => set({ settingsOpen: !get().settingsOpen }),
  toggleAdvancedSliders: () => set({ advancedSlidersOpen: !get().advancedSlidersOpen }),

  setStats: (stats) => set({ stats }),

  saveNow: () => schedulePersist(get),
}));
