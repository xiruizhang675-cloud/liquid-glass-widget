import type React from 'react';

export type WidgetViewMode = 'compact' | 'normal' | 'expanded';

export interface WidgetLayoutSpec {
  width: number;
  height: number;
  radius: number;
}

export interface WidgetRenderProps {
  viewMode: WidgetViewMode;
  useLightText: boolean;
  isLiquid: boolean;
  settingsOpen: boolean;
  onSetViewMode: (mode: WidgetViewMode) => void;
  onCycleViewMode: () => void;
  onToggleSettings: () => void;
  onTriggerRipple: (x: number, y: number, strength?: number) => void;
}

export interface WidgetPlugin {
  id: string;
  name: string;
  shortName: string;
  description: string;
  status: 'active' | 'planned';
  accentColor: string;
  getLayout: (mode: WidgetViewMode) => WidgetLayoutSpec;
  render: (props: WidgetRenderProps) => React.ReactNode;
}

class WidgetRegistryImpl {
  private plugins = new Map<string, WidgetPlugin>();

  register(plugin: WidgetPlugin) {
    this.plugins.set(plugin.id, plugin);
  }

  get(id: string): WidgetPlugin | undefined {
    return this.plugins.get(id);
  }

  getAll(): WidgetPlugin[] {
    return Array.from(this.plugins.values());
  }

  getActive(): WidgetPlugin[] {
    return this.getAll().filter((p) => p.status === 'active');
  }
}

export const widgetRegistry = new WidgetRegistryImpl();
