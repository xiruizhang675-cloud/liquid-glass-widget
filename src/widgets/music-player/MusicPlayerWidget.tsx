import React, { useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Disc3,
  Maximize2,
  Minimize2,
  Music2,
  Pause,
  Play,
  Radio,
  SkipBack,
  SkipForward,
  Sparkles,
} from 'lucide-react';
import {
  mediaNext,
  mediaPrevious,
  mediaSeek,
  mediaSelectSource,
  mediaTogglePlayPause,
} from '../../core/mediaBridge';
import type { WidgetRenderProps } from '../../core/widgetRegistry';
import { formatTimeMs, useMediaPlayer } from './useMediaPlayer';

export const MusicPlayerWidget: React.FC<WidgetRenderProps> = ({
  viewMode,
  useLightText,
  onSetViewMode,
  onTriggerRipple,
}) => {
  const { snapshot, livePosMs, setLivePosMs, accentRgb } = useMediaPlayer();
  const [scrubbingMs, setScrubbingMs] = useState<number | null>(null);
  const barRef = useRef<HTMLDivElement>(null);

  const isPlaying = snapshot.status === 'playing';
  const displayedPos = scrubbingMs ?? livePosMs;
  const progressPct =
    snapshot.durationMs > 0
      ? Math.min(100, Math.max(0, (displayedPos / snapshot.durationMs) * 100))
      : 0;

  const textPrimary = useLightText ? 'text-white' : 'text-slate-900';
  const textSecondary = useLightText ? 'text-white/72' : 'text-slate-700/85';
  const textMuted = useLightText ? 'text-white/50' : 'text-slate-600/70';

  const iconBtn = useLightText
    ? 'text-white/85 hover:text-white hover:bg-white/16 active:scale-92'
    : 'text-slate-800/85 hover:text-slate-950 hover:bg-slate-900/12 active:scale-92';

  const primaryPlayBtn = useLightText
    ? 'bg-white/90 text-slate-950 hover:bg-white shadow-[0_4px_16px_rgba(255,255,255,0.28)] active:scale-92'
    : 'bg-slate-900 text-white hover:bg-slate-800 shadow-[0_4px_14px_rgba(15,23,42,0.25)] active:scale-92';

  const pillSurface = useLightText
    ? 'bg-white/12 border-white/20 text-white/85 hover:bg-white/20'
    : 'bg-slate-900/10 border-slate-900/15 text-slate-800 hover:bg-slate-900/16';

  const pillActive = useLightText
    ? 'bg-white/90 border-white text-slate-950 font-semibold'
    : 'bg-slate-900 border-slate-900 text-white font-semibold';

  const computeSeekFromPointer = (clientX: number): number => {
    if (!barRef.current || snapshot.durationMs <= 0) return 0;
    const rect = barRef.current.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return ratio * snapshot.durationMs;
  };

  const handleProgressPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!snapshot.canSeek || snapshot.durationMs <= 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const ms = computeSeekFromPointer(e.clientX);
    setScrubbingMs(ms);
  };

  const handleProgressPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (scrubbingMs === null) return;
    e.stopPropagation();
    setScrubbingMs(computeSeekFromPointer(e.clientX));
  };

  const handleProgressPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (scrubbingMs === null) return;
    e.stopPropagation();
    const finalMs = computeSeekFromPointer(e.clientX);
    setScrubbingMs(null);
    setLivePosMs(finalMs);
    void mediaSeek(finalMs);
  };

  const handlePlayPause = (e: React.MouseEvent) => {
    e.stopPropagation();
    onTriggerRipple(e.clientX, e.clientY, 0.9);
    void mediaTogglePlayPause();
  };

  const handlePrev = (e: React.MouseEvent) => {
    e.stopPropagation();
    onTriggerRipple(e.clientX, e.clientY, 0.65);
    void mediaPrevious();
  };

  const handleNext = (e: React.MouseEvent) => {
    e.stopPropagation();
    onTriggerRipple(e.clientX, e.clientY, 0.65);
    void mediaNext();
  };

  // =========================================================================
  // STATE 1: COMPACT PILL (微缩胶囊态)
  // =========================================================================
  if (viewMode === 'compact') {
    return (
      <div className="w-full h-full flex items-center justify-between gap-2.5 px-3.5 py-2">
        {/* Album Art + Live Ambient Halo */}
        <div className="relative w-10 h-10 shrink-0">
          <div
            className="absolute inset-0 rounded-full blur-md opacity-55 transition-colors duration-700"
            style={{ backgroundColor: `rgba(${accentRgb}, 0.65)` }}
          />
          {snapshot.coverDataUrl ? (
            <img
              src={snapshot.coverDataUrl}
              alt={snapshot.title}
              draggable={false}
              className={`relative w-10 h-10 rounded-full object-cover shadow-md border ${
                useLightText ? 'border-white/30' : 'border-slate-900/15'
              } ${isPlaying ? 'animate-[spin_18s_linear_infinite]' : ''}`}
            />
          ) : (
            <div
              className={`relative w-10 h-10 rounded-full flex items-center justify-center border ${
                useLightText
                  ? 'bg-white/15 border-white/25 text-white'
                  : 'bg-slate-900/10 border-slate-900/15 text-slate-800'
              }`}
            >
              <Disc3 className={`w-5 h-5 ${isPlaying ? 'animate-spin' : 'opacity-80'}`} />
            </div>
          )}
        </div>

        {/* Track Title & Artist */}
        <div className="flex-1 min-w-0">
          <div className={`text-[13px] font-semibold tracking-tight truncate leading-snug ${textPrimary}`}>
            {snapshot.title}
          </div>
          <div className={`text-[11px] truncate leading-tight ${textSecondary}`}>
            {snapshot.artist}
          </div>
        </div>

        {/* Compact Controls */}
        <div className="flex items-center gap-1 shrink-0" data-no-drag="true">
          <button
            onClick={handlePlayPause}
            disabled={!snapshot.hasSession}
            title={isPlaying ? '暂停' : '播放'}
            className={`w-8 h-8 rounded-full flex items-center justify-center transition ${primaryPlayBtn} ${
              !snapshot.hasSession ? 'opacity-45 cursor-not-allowed' : ''
            }`}
          >
            {isPlaying ? (
              <Pause className="w-3.5 h-3.5 fill-current" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
            )}
          </button>
          <button
            onClick={handleNext}
            disabled={!snapshot.canNext}
            title="下一首"
            className={`w-7 h-7 rounded-full flex items-center justify-center transition ${iconBtn} ${
              !snapshot.canNext ? 'opacity-35 cursor-not-allowed' : ''
            }`}
          >
            <SkipForward className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onSetViewMode('normal');
            }}
            title="展开为标准卡片"
            className={`w-7 h-7 rounded-full flex items-center justify-center transition ${iconBtn}`}
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  // =========================================================================
  // STATE 2 & 3: NORMAL CARD (标准卡片) & EXPANDED CARD (展开态)
  // =========================================================================
  const isExpanded = viewMode === 'expanded';

  return (
    <div className="relative w-full h-full flex flex-col justify-between px-4.5 py-4 overflow-hidden">
      {/* Subtle Living Album-Art Ambient Glow inside the Glass Card */}
      <div
        className="pointer-events-none absolute -top-10 -left-10 w-44 h-44 rounded-full blur-3xl opacity-28 transition-colors duration-700"
        style={{ backgroundColor: `rgb(${accentRgb})` }}
      />

      {/* Top Row: Album Cover + Track Metadata + Morph Controls */}
      <div className="relative flex items-center gap-3.5">
        {/* Cover Art Squircle */}
        <div className="relative w-[62px] h-[62px] shrink-0">
          <div
            className="absolute inset-1 rounded-2xl blur-md opacity-55 transition-colors duration-700"
            style={{ backgroundColor: `rgba(${accentRgb}, 0.7)` }}
          />
          {snapshot.coverDataUrl ? (
            <img
              src={snapshot.coverDataUrl}
              alt={snapshot.title}
              draggable={false}
              className={`relative w-[62px] h-[62px] rounded-[16px] object-cover shadow-lg border transition-transform duration-300 ${
                useLightText ? 'border-white/30' : 'border-slate-900/15'
              } ${isPlaying ? 'scale-100' : 'scale-[0.95] opacity-90'}`}
            />
          ) : (
            <div
              className={`relative w-[62px] h-[62px] rounded-[16px] flex items-center justify-center border ${
                useLightText
                  ? 'bg-white/14 border-white/25 text-white/85'
                  : 'bg-slate-900/10 border-slate-900/15 text-slate-800'
              }`}
            >
              <Music2 className="w-6 h-6 opacity-80" />
            </div>
          )}
        </div>

        {/* Title / Artist / Source Pill */}
        <div className="flex-1 min-w-0 pr-1">
          <div className="flex items-center gap-1.5 mb-0.5">
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border ${pillSurface}`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  isPlaying
                    ? 'bg-emerald-400 shadow-[0_0_6px_#34d399]'
                    : snapshot.hasSession
                      ? 'bg-amber-300'
                      : 'bg-white/40'
                }`}
              />
              {snapshot.sourceName}
            </span>
            {isPlaying && (
              <div className="flex items-end gap-[2px] h-3 ml-0.5" aria-hidden="true">
                <span
                  className="w-[2.5px] rounded-full animate-[eqBounce_0.75s_ease-in-out_infinite]"
                  style={{ height: '65%', backgroundColor: `rgb(${accentRgb})` }}
                />
                <span
                  className="w-[2.5px] rounded-full animate-[eqBounce_0.55s_ease-in-out_0.15s_infinite]"
                  style={{ height: '100%', backgroundColor: `rgb(${accentRgb})` }}
                />
                <span
                  className="w-[2.5px] rounded-full animate-[eqBounce_0.85s_ease-in-out_0.3s_infinite]"
                  style={{ height: '48%', backgroundColor: `rgb(${accentRgb})` }}
                />
              </div>
            )}
          </div>

          <div className={`text-[15px] font-semibold tracking-tight truncate leading-snug ${textPrimary}`}>
            {snapshot.title}
          </div>
          <div className={`text-[12px] truncate leading-snug ${textSecondary}`}>
            {snapshot.artist}
            {snapshot.album && snapshot.album !== snapshot.title ? ` · ${snapshot.album}` : ''}
          </div>
        </div>

        {/* Top-Right Morph Controls */}
        <div className="flex flex-col items-center gap-1 shrink-0 self-start" data-no-drag="true">
          <button
            onClick={(e) => {
              e.stopPropagation();
              onSetViewMode('compact');
            }}
            title="收起为微缩胶囊"
            className={`w-6 h-6 rounded-full flex items-center justify-center transition ${iconBtn}`}
          >
            <Minimize2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onSetViewMode(isExpanded ? 'normal' : 'expanded');
            }}
            title={isExpanded ? '收起音源列表' : '展开多音源与扩展视图'}
            className={`w-6 h-6 rounded-full flex items-center justify-center transition ${iconBtn}`}
          >
            {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Middle Row: Scrubbable Progress Bar + Transport Controls */}
      <div className="relative flex flex-col gap-2 mt-2" data-no-drag="true">
        {/* Progress Bar */}
        <div className="flex items-center gap-2">
          <span className={`text-[10px] font-mono tabular-nums w-8 ${textMuted}`}>
            {snapshot.durationMs > 0 ? formatTimeMs(displayedPos) : '--:--'}
          </span>

          <div
            ref={barRef}
            onPointerDown={handleProgressPointerDown}
            onPointerMove={handleProgressPointerMove}
            onPointerUp={handleProgressPointerUp}
            className={`group relative flex-1 h-4 flex items-center ${
              snapshot.canSeek ? 'cursor-pointer' : 'cursor-default'
            }`}
          >
            <div
              className={`w-full h-[4.5px] rounded-full overflow-hidden transition-all group-hover:h-[6px] ${
                useLightText ? 'bg-white/20' : 'bg-slate-900/15'
              }`}
            >
              <div
                className="h-full rounded-full transition-[width] duration-150"
                style={{
                  width: `${progressPct}%`,
                  background: `linear-gradient(90deg, rgba(${accentRgb}, 0.95), ${
                    useLightText ? 'rgba(255,255,255,0.95)' : 'rgba(15,23,42,0.85)'
                  })`,
                }}
              />
            </div>
          </div>

          <span className={`text-[10px] font-mono tabular-nums w-8 text-right ${textMuted}`}>
            {snapshot.durationMs > 0 ? formatTimeMs(snapshot.durationMs) : '--:--'}
          </span>
        </div>

        {/* Transport Buttons */}
        <div className="flex items-center justify-center gap-4">
          <button
            onClick={handlePrev}
            disabled={!snapshot.canPrevious}
            title="上一首"
            className={`w-8 h-8 rounded-full flex items-center justify-center transition ${iconBtn} ${
              !snapshot.canPrevious ? 'opacity-30 cursor-not-allowed' : ''
            }`}
          >
            <SkipBack className="w-4 h-4 fill-current" />
          </button>

          <button
            onClick={handlePlayPause}
            disabled={!snapshot.hasSession}
            title={isPlaying ? '暂停' : '播放'}
            className={`w-9 h-9 rounded-full flex items-center justify-center transition ${primaryPlayBtn} ${
              !snapshot.hasSession ? 'opacity-45 cursor-not-allowed' : ''
            }`}
          >
            {isPlaying ? (
              <Pause className="w-4 h-4 fill-current" />
            ) : (
              <Play className="w-4 h-4 fill-current ml-0.5" />
            )}
          </button>

          <button
            onClick={handleNext}
            disabled={!snapshot.canNext}
            title="下一首"
            className={`w-8 h-8 rounded-full flex items-center justify-center transition ${iconBtn} ${
              !snapshot.canNext ? 'opacity-30 cursor-not-allowed' : ''
            }`}
          >
            <SkipForward className="w-4 h-4 fill-current" />
          </button>
        </div>
      </div>

      {/* Expanded Section: Multi-Source SMTC Switcher & Extension Slot Preview */}
      {isExpanded && (
        <div
          className={`relative mt-2.5 pt-2.5 border-t flex flex-col gap-2 ${
            useLightText ? 'border-white/15' : 'border-slate-900/12'
          }`}
          data-no-drag="true"
        >
          {/* Active SMTC Sources */}
          <div className="flex items-center justify-between gap-2">
            <span className={`text-[10px] font-semibold uppercase tracking-wider flex items-center gap-1 ${textMuted}`}>
              <Radio className="w-3 h-3" />
              媒体播放源 ({snapshot.sources.length})
            </span>
            {snapshot.sources.length > 0 && (
              <button
                onClick={() => void mediaSelectSource(null)}
                className={`text-[10px] underline-offset-2 hover:underline ${textSecondary}`}
              >
                自动跟随当前播放
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {snapshot.sources.length === 0 ? (
              <span className={`text-[11px] ${textMuted}`}>
                暂未检测到活跃媒体会话（开始播放音乐或视频后自动出现）
              </span>
            ) : (
              snapshot.sources.map((src) => (
                <button
                  key={src.id}
                  onClick={() => void mediaSelectSource(src.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] border shrink-0 flex items-center gap-1.5 transition ${
                    src.isActive ? pillActive : pillSurface
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      src.status === 'playing' ? 'bg-emerald-400' : 'bg-current opacity-40'
                    }`}
                  />
                  {src.displayName}
                </button>
              ))
            )}
          </div>

          {/* Phase 2 Modular Extension Slots Preview */}
          <div className={`flex items-center justify-between text-[10px] pt-1 ${textMuted}`}>
            <span className="flex items-center gap-1">
              <Sparkles className="w-3 h-3 opacity-80" />
              插件扩展槽（Phase 2 就绪）
            </span>
            <span>Codex / Antigravity · To-Do · 电量</span>
          </div>
        </div>
      )}
    </div>
  );
};
