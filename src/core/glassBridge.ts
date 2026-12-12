import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { EngineMode, GlassParams, GlassStats, SdfShape } from './glassTypes';

export type LayoutDirection = 'vertical' | 'horizontal';

export interface AppConfig {
  glass: GlassParams;
  activePreset: string;
  alwaysOnTop: boolean;
  viewMode: 'compact' | 'normal' | 'expanded';
  agentViewMode: 'compact' | 'normal' | 'expanded';
  showMusic: boolean;
  showAgents: boolean;
  layoutDirection: LayoutDirection;
  activeWidget: string;
  satelliteFused: boolean;
  windowX: number | null;
  windowY: number | null;
}

export async function fetchAppConfig(): Promise<AppConfig> {
  return invoke<AppConfig>('get_app_config');
}

export async function persistAppConfig(config: AppConfig): Promise<void> {
  return invoke('save_app_config', { config });
}

export async function resizeStageWindow(width: number, height: number): Promise<void> {
  return invoke('resize_stage_window', { width, height });
}

export async function fetchGlassParams(): Promise<GlassParams> {
  return invoke<GlassParams>('get_glass_params');
}

export async function pushGlassParams(params: GlassParams): Promise<void> {
  return invoke('update_glass_params', { params });
}

export async function pushGlassShapes(shapes: SdfShape[]): Promise<void> {
  return invoke('update_glass_shapes', { shapes });
}

export async function triggerRipple(x: number, y: number, strength = 1.0): Promise<void> {
  return invoke('trigger_glass_ripple', { ripple: { x, y, strength } });
}

export async function fetchGlassStats(): Promise<GlassStats> {
  return invoke<GlassStats>('get_glass_stats');
}

export async function setAlwaysOnTop(alwaysOnTop: boolean): Promise<void> {
  return invoke('set_window_topmost', { alwaysOnTop });
}

export async function startWindowDrag(): Promise<void> {
  const win = getCurrentWindow();
  await win.startDragging();
}

export async function closeApp(): Promise<void> {
  const win = getCurrentWindow();
  await win.close();
}

export function subscribeGlassEvents(handlers: {
  onStats: (stats: GlassStats) => void;
  onModeChanged?: (mode: EngineMode) => void;
  onScreenshotChanged?: (enabled: boolean) => void;
  onToggleSettings?: (open: boolean) => void;
}): Promise<() => void> {
  const unlisteners: UnlistenFn[] = [];
  return Promise.all([
    listen<GlassStats>('glass://stats', (e) => handlers.onStats(e.payload)),
    listen<EngineMode>('glass://mode-changed', (e) => handlers.onModeChanged?.(e.payload)),
    listen<boolean>('glass://screenshot-changed', (e) =>
      handlers.onScreenshotChanged?.(e.payload),
    ),
    listen<boolean>('app://toggle-settings', (e) => handlers.onToggleSettings?.(e.payload)),
  ]).then((fns) => {
    unlisteners.push(...fns);
    return () => {
      for (const fn of unlisteners) fn();
    };
  });
}
