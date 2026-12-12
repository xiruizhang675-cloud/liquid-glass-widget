export type EngineMode = 'liquid' | 'eco';

export interface SdfShape {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  elevation: number;
  active: boolean;
  detached?: boolean;
}

export interface GlassParams {
  mode: EngineMode;
  refraction: number;
  dispersion: number;
  blurRadius: number;
  bevelWidth: number;
  specular: number;
  tintAlpha: number;
  vibrancy: number;
  smoothK: number;
  shadowStrength: number;
  adaptiveTint: boolean;
  screenshotMode: boolean;
  shapes: SdfShape[];
}

export interface GlassStats {
  mode: EngineMode;
  fps: number;
  activeGpuName: string;
  avgLuminance: number;
  isDarkBackdrop: boolean;
  monitorWidth: number;
  monitorHeight: number;
  captureActive: boolean;
  screenshotMode: boolean;
  lastError: string | null;
}

export interface GlassPreset {
  id: string;
  label: string;
  values: Partial<GlassParams>;
}

export const GLASS_PRESETS: GlassPreset[] = [
  {
    id: 'classic',
    label: 'Apple 经典',
    values: {
      refraction: 1.05,
      dispersion: 0.90,
      blurRadius: 5.5,
      bevelWidth: 24,
      specular: 1.10,
      tintAlpha: 0.11,
      vibrancy: 1.24,
      smoothK: 26,
      shadowStrength: 0.90,
    },
  },
  {
    id: 'crystal',
    label: '清透水晶',
    values: {
      refraction: 1.35,
      dispersion: 1.15,
      blurRadius: 1.8,
      bevelWidth: 26,
      specular: 1.35,
      tintAlpha: 0.05,
      vibrancy: 1.18,
      smoothK: 28,
      shadowStrength: 0.85,
    },
  },
  {
    id: 'frosted',
    label: '丝绒磨砂',
    values: {
      refraction: 0.72,
      dispersion: 0.45,
      blurRadius: 13.5,
      bevelWidth: 20,
      specular: 0.85,
      tintAlpha: 0.18,
      vibrancy: 1.32,
      smoothK: 22,
      shadowStrength: 0.95,
    },
  },
  {
    id: 'prism',
    label: '极客棱镜',
    values: {
      refraction: 1.65,
      dispersion: 1.75,
      blurRadius: 3.0,
      bevelWidth: 32,
      specular: 1.45,
      tintAlpha: 0.06,
      vibrancy: 1.35,
      smoothK: 34,
      shadowStrength: 1.0,
    },
  },
];

export const DEFAULT_GLASS_PARAMS: GlassParams = {
  mode: 'liquid',
  refraction: 1.05,
  dispersion: 0.90,
  blurRadius: 5.5,
  bevelWidth: 24,
  specular: 1.10,
  tintAlpha: 0.11,
  vibrancy: 1.24,
  smoothK: 26,
  shadowStrength: 0.90,
  adaptiveTint: true,
  screenshotMode: false,
  shapes: [
    { x: 34, y: 26, width: 388, height: 158, radius: 34, elevation: 1.08, active: true, detached: false },
  ],
};
