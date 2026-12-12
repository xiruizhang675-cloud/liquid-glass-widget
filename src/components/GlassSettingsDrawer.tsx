import React from 'react';
import {
  Bot,
  Camera,
  ChevronDown,
  ChevronUp,
  Columns2,
  Cpu,
  Droplets,
  Layers,
  Music2,
  Pin,
  PinOff,
  Power,
  Rows2,
  SlidersHorizontal,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import { closeApp } from '../core/glassBridge';
import { GLASS_PRESETS } from '../core/glassTypes';
import { useAppStore } from '../core/appStore';

interface GlassSettingsDrawerProps {
  useLightText: boolean;
}

export const GlassSettingsDrawer: React.FC<GlassSettingsDrawerProps> = ({ useLightText }) => {
  const {
    glass,
    activePreset,
    alwaysOnTop,
    showMusic,
    showAgents,
    layoutDirection,
    advancedSlidersOpen,
    stats,
    setEngineMode,
    applyPreset,
    setGlassField,
    setAlwaysOnTopState,
    setShowMusic,
    setShowAgents,
    setLayoutDirection,
    toggleAdvancedSliders,
    setSettingsOpen,
  } = useAppStore();

  const isLiquid = glass.mode === 'liquid';
  const bothVisible = showMusic && showAgents;

  const textPrimary = useLightText ? 'text-white' : 'text-slate-900';
  const textSecondary = useLightText ? 'text-white/75' : 'text-slate-700/85';
  const textMuted = useLightText ? 'text-white/52' : 'text-slate-600/72';

  const chipIdle = useLightText
    ? 'bg-white/11 hover:bg-white/20 border-white/18 text-white/90'
    : 'bg-slate-900/8 hover:bg-slate-900/16 border-slate-900/15 text-slate-800';
  const chipActive = useLightText
    ? 'bg-white/92 text-slate-950 border-white shadow-sm font-semibold'
    : 'bg-slate-900 text-white border-slate-900 shadow-sm font-semibold';

  const divider = useLightText ? 'border-white/14' : 'border-slate-900/12';

  return (
    <div className="w-full h-full px-5 py-4 flex flex-col justify-between overflow-hidden" data-no-drag="true">
      {/* Header: Engine Switcher + Window Controls */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          {/* Engine Mode Segmented Control */}
          <div
            className={`inline-flex p-0.5 rounded-full border ${
              useLightText ? 'bg-black/22 border-white/16' : 'bg-slate-900/10 border-slate-900/15'
            }`}
          >
            <button
              onClick={() => setEngineMode('liquid')}
              className={`px-3 py-1 rounded-full text-[11px] font-semibold flex items-center gap-1.5 transition ${
                isLiquid ? chipActive : textSecondary
              }`}
            >
              <Droplets className="w-3 h-3" />
              Liquid 真折射
            </button>
            <button
              onClick={() => setEngineMode('eco')}
              className={`px-3 py-1 rounded-full text-[11px] font-semibold flex items-center gap-1.5 transition ${
                !isLiquid ? chipActive : textSecondary
              }`}
            >
              <Zap className="w-3 h-3" />
              Eco 低负载
            </button>
          </div>
        </div>

        {/* Utility Actions */}
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setAlwaysOnTopState(!alwaysOnTop)}
            title={alwaysOnTop ? '当前置顶，点击取消置顶' : '当前普通层级，点击置顶'}
            className={`w-7 h-7 rounded-full border flex items-center justify-center transition ${
              alwaysOnTop ? chipActive : chipIdle
            }`}
          >
            {alwaysOnTop ? <Pin className="w-3.5 h-3.5" /> : <PinOff className="w-3.5 h-3.5" />}
          </button>
          <button
            onClick={() => setSettingsOpen(false)}
            title="收起设置面板"
            className={`w-7 h-7 rounded-full border flex items-center justify-center transition ${chipIdle}`}
          >
            <X className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => void closeApp()}
            title="退出 LiquidGlassWidget"
            className={`w-7 h-7 rounded-full border flex items-center justify-center transition ${
              useLightText
                ? 'bg-rose-500/20 hover:bg-rose-500/35 border-rose-300/30 text-rose-100'
                : 'bg-rose-500/15 hover:bg-rose-500/25 border-rose-600/25 text-rose-700'
            }`}
          >
            <Power className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Liquid True-Refraction 4 Official Presets */}
      <div className={`mt-2 ${!isLiquid ? 'opacity-45 pointer-events-none' : ''}`}>
        <div className="flex items-center justify-between mb-1.5">
          <span className={`text-[11px] font-semibold flex items-center gap-1.5 ${textPrimary}`}>
            <Sparkles className="w-3.5 h-3.5 opacity-85" />
            Liquid 真折射 · 材质预设
          </span>
          <span className={`text-[10px] ${textMuted}`}>
            {isLiquid ? '实时物理光学折射 · 自动保存' : '切换到 Liquid 真折射后可调'}
          </span>
        </div>

        <div className="grid grid-cols-4 gap-2">
          {GLASS_PRESETS.map((preset) => {
            const active = activePreset === preset.id && isLiquid;
            return (
              <button
                key={preset.id}
                onClick={() => applyPreset(preset.id)}
                className={`py-1.5 px-2.5 rounded-2xl border text-[12px] text-center transition ${
                  active ? chipActive : chipIdle
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Widget Modules & Multi-Card Layout Row */}
      <div className="flex items-center justify-between gap-2 mt-2">
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setShowMusic(!showMusic)}
            disabled={showMusic && !showAgents}
            title={showMusic && !showAgents ? '至少保留一个小组件显示' : '显示 / 隐藏音乐播放器卡片'}
            className={`px-2.5 py-1 rounded-full text-[11px] border flex items-center gap-1 transition ${
              showMusic ? chipActive : chipIdle
            } ${showMusic && !showAgents ? 'opacity-80 cursor-default' : ''}`}
          >
            <Music2 className="w-3 h-3" />
            音乐播放器
          </button>
          <button
            onClick={() => setShowAgents(!showAgents)}
            disabled={showAgents && !showMusic}
            title={showAgents && !showMusic ? '至少保留一个小组件显示' : '显示 / 隐藏 AI Agent 额度卡片'}
            className={`px-2.5 py-1 rounded-full text-[11px] border flex items-center gap-1 transition ${
              showAgents ? chipActive : chipIdle
            } ${showAgents && !showMusic ? 'opacity-80 cursor-default' : ''}`}
          >
            <Bot className="w-3 h-3" />
            AI 额度 (AGY/Codex)
          </button>
        </div>

        {bothVisible && (
          <div className="flex items-center gap-1">
            <button
              onClick={() => setLayoutDirection('vertical')}
              title="双玻璃卡片纵向堆叠"
              className={`px-2 py-1 rounded-full text-[10.5px] border flex items-center gap-1 transition ${
                layoutDirection === 'vertical' ? chipActive : chipIdle
              }`}
            >
              <Rows2 className="w-3 h-3" />
              纵向堆叠
            </button>
            <button
              onClick={() => setLayoutDirection('horizontal')}
              title="双玻璃卡片横向并排"
              className={`px-2 py-1 rounded-full text-[10.5px] border flex items-center gap-1 transition ${
                layoutDirection === 'horizontal' ? chipActive : chipIdle
              }`}
            >
              <Columns2 className="w-3 h-3" />
              横向并排
            </button>
          </div>
        )}
      </div>

      {/* Feature Toggles + Expand Advanced Sliders */}
      <div className="flex items-center justify-between gap-2 mt-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            onClick={() => setGlassField('adaptiveTint', !glass.adaptiveTint)}
            title="根据背景壁纸/窗口明暗自动切换深浅文字与玻璃通透度"
            className={`px-2.5 py-1 rounded-full text-[11px] border flex items-center gap-1 transition ${
              glass.adaptiveTint ? chipActive : chipIdle
            }`}
          >
            <Layers className="w-3 h-3" />
            明暗自适应
          </button>
          <button
            onClick={() => setGlassField('screenshotMode', !glass.screenshotMode)}
            disabled={!isLiquid}
            title="冻结当前折射背景并暂时关闭防捕获，方便用微信/系统截图分享"
            className={`px-2.5 py-1 rounded-full text-[11px] border flex items-center gap-1 transition ${
              glass.screenshotMode && isLiquid ? chipActive : chipIdle
            } ${!isLiquid ? 'opacity-40 cursor-not-allowed' : ''}`}
          >
            <Camera className="w-3 h-3" />
            {glass.screenshotMode ? '已冻结可截屏' : '截屏模式'}
          </button>
        </div>

        <button
          onClick={toggleAdvancedSliders}
          disabled={!isLiquid}
          className={`px-2.5 py-1 rounded-full text-[11px] border flex items-center gap-1 shrink-0 transition ${
            advancedSlidersOpen && isLiquid ? chipActive : chipIdle
          } ${!isLiquid ? 'opacity-40 cursor-not-allowed' : ''}`}
        >
          <SlidersHorizontal className="w-3 h-3" />
          高级微调
          {advancedSlidersOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        </button>
      </div>

      {/* Collapsible Advanced Optical Sliders */}
      {advancedSlidersOpen && (
        <div
          className={`grid grid-cols-4 gap-x-4 gap-y-2 mt-2 pt-2 border-t ${divider} ${
            !isLiquid ? 'opacity-40 pointer-events-none' : ''
          }`}
        >
          <OpticSlider
            label="折射强度"
            value={glass.refraction}
            min={0}
            max={2}
            step={0.05}
            display={glass.refraction.toFixed(2)}
            useLightText={useLightText}
            onChange={(v) => setGlassField('refraction', v)}
          />
          <OpticSlider
            label="棱镜色散"
            value={glass.dispersion}
            min={0}
            max={2}
            step={0.05}
            display={glass.dispersion.toFixed(2)}
            useLightText={useLightText}
            onChange={(v) => setGlassField('dispersion', v)}
          />
          <OpticSlider
            label="动态模糊"
            value={glass.blurRadius}
            min={0}
            max={20}
            step={0.5}
            display={`${glass.blurRadius.toFixed(1)}px`}
            useLightText={useLightText}
            onChange={(v) => setGlassField('blurRadius', v)}
          />
          <OpticSlider
            label="弧面宽度"
            value={glass.bevelWidth}
            min={8}
            max={44}
            step={1}
            display={`${glass.bevelWidth.toFixed(0)}px`}
            useLightText={useLightText}
            onChange={(v) => setGlassField('bevelWidth', v)}
          />
          <OpticSlider
            label="菲涅尔高光"
            value={glass.specular}
            min={0}
            max={2}
            step={0.05}
            display={glass.specular.toFixed(2)}
            useLightText={useLightText}
            onChange={(v) => setGlassField('specular', v)}
          />
          <OpticSlider
            label="色彩通透"
            value={glass.vibrancy}
            min={0.8}
            max={1.7}
            step={0.02}
            display={glass.vibrancy.toFixed(2)}
            useLightText={useLightText}
            onChange={(v) => setGlassField('vibrancy', v)}
          />
          <OpticSlider
            label="融合半径"
            value={glass.smoothK}
            min={0}
            max={46}
            step={1}
            display={`${glass.smoothK.toFixed(0)}px`}
            useLightText={useLightText}
            onChange={(v) => setGlassField('smoothK', v)}
          />
          <OpticSlider
            label="阴影深度"
            value={glass.shadowStrength}
            min={0}
            max={1.5}
            step={0.05}
            display={glass.shadowStrength.toFixed(2)}
            useLightText={useLightText}
            onChange={(v) => setGlassField('shadowStrength', v)}
          />
        </div>
      )}

      {/* Compact Telemetry Footer */}
      <div className={`flex items-center justify-between text-[10px] mt-2 pt-2 border-t ${divider} ${textSecondary}`}>
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="flex items-center gap-1.5 font-medium shrink-0">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isLiquid
                  ? stats.captureActive
                    ? 'bg-emerald-400 shadow-[0_0_6px_#34d399]'
                    : stats.screenshotMode
                      ? 'bg-amber-400'
                      : 'bg-rose-400'
                  : 'bg-sky-400'
              }`}
            />
            {isLiquid ? (stats.screenshotMode ? '截屏冻结' : `${stats.fps.toFixed(0)} FPS`) : 'Eco 低负载'}
          </span>
          <span className="flex items-center gap-1 truncate">
            <Cpu className="w-3 h-3 shrink-0 opacity-75" />
            <span className="truncate">{stats.activeGpuName}</span>
          </span>
        </div>

        <span className={`shrink-0 ${textMuted}`}>
          {stats.lastError ? stats.lastError : `背景亮度 ${Math.round(stats.avgLuminance * 100)}%`}
        </span>
      </div>
    </div>
  );
};

interface OpticSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  useLightText: boolean;
  onChange: (value: number) => void;
}

const OpticSlider: React.FC<OpticSliderProps> = ({
  label,
  value,
  min,
  max,
  step,
  display,
  useLightText,
  onChange,
}) => (
  <div className="flex flex-col gap-0.5">
    <div className="flex items-center justify-between text-[10px]">
      <span className={useLightText ? 'text-white/85 font-medium' : 'text-slate-800 font-medium'}>
        {label}
      </span>
      <span className={`font-mono ${useLightText ? 'text-white/60' : 'text-slate-600'}`}>{display}</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className={`glass-slider ${useLightText ? 'bg-white/25' : 'bg-slate-900/20'}`}
    />
  </div>
);
