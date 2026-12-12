import React, { useState } from 'react';
import {
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Maximize2,
  Minimize2,
  RefreshCw,
  Sparkles,
  Zap,
} from 'lucide-react';
import {
  formatCountdown,
  triggerAgentsRefresh,
  type AgentRunState,
  type AgentStatus,
  type QuotaBucket,
} from '../../core/agentBridge';
import type { WidgetRenderProps } from '../../core/widgetRegistry';
import { useAgents } from './useAgents';

function quotaBarGradient(pct: number): string {
  if (pct < 15) return 'linear-gradient(90deg, #fb7185, #f43f5e)';
  if (pct < 35) return 'linear-gradient(90deg, #fbbf24, #fb923c)';
  return 'linear-gradient(90deg, #34d399, #38bdf8)';
}

function quotaTextColor(pct: number, useLightText: boolean): string {
  if (pct < 15) return useLightText ? 'text-rose-300' : 'text-rose-600';
  if (pct < 35) return useLightText ? 'text-amber-300' : 'text-amber-600';
  return useLightText ? 'text-emerald-300' : 'text-emerald-700';
}

function runStateMeta(state: AgentRunState): { label: string; dotClass: string; pulse: boolean } {
  switch (state) {
    case 'running':
      return {
        label: '运行中',
        dotClass: 'bg-sky-400 shadow-[0_0_8px_#38bdf8]',
        pulse: true,
      };
    case 'waiting_approval':
      return {
        label: '等你审批',
        dotClass: 'bg-amber-400 shadow-[0_0_9px_#fbbf24]',
        pulse: true,
      };
    case 'done':
      return {
        label: '已完成',
        dotClass: 'bg-emerald-400 shadow-[0_0_8px_#34d399]',
        pulse: false,
      };
    case 'error':
      return {
        label: '异常',
        dotClass: 'bg-rose-400 shadow-[0_0_8px_#fb7185]',
        pulse: false,
      };
    case 'idle':
    default:
      return {
        label: '就绪',
        dotClass: 'bg-emerald-400/75',
        pulse: false,
      };
  }
}

function pickBucket(agent: AgentStatus, groupHint: string | null, window: string): QuotaBucket | undefined {
  if (groupHint) {
    const exact = agent.buckets.find(
      (b) => b.group.toLowerCase().includes(groupHint) && b.window === window,
    );
    if (exact) return exact;
  }
  return agent.buckets.find((b) => b.window === window);
}

function formatPct(pct: number | undefined): string {
  if (pct === undefined) return '--';
  return `${Math.round(pct)}%`;
}

function buildHookSnippet(provider: 'codex' | 'antigravity', port: number): string {
  const url = `http://127.0.0.1:${port}/v1/agent/event`;
  const cmd = (state: string) =>
    `powershell -NoProfile -WindowStyle Hidden -Command "try { Invoke-RestMethod -Method Post -Uri '${url}' -ContentType 'application/json' -Body '{\\"provider\\":\\"${provider}\\",\\"state\\":\\"${state}\\"}' | Out-Null } catch {}"`;

  if (provider === 'codex') {
    return JSON.stringify(
      {
        hooks: {
          UserPromptSubmit: [{ type: 'command', command: cmd('running') }],
          PermissionRequest: [{ type: 'command', command: cmd('waiting_approval') }],
          Stop: [{ type: 'command', command: cmd('done') }],
        },
      },
      null,
      2,
    );
  }
  return JSON.stringify(
    {
      hooks: {
        PreToolUse: [{ type: 'command', command: cmd('running') }],
        PostToolUse: [{ type: 'command', command: cmd('idle') }],
      },
    },
    null,
    2,
  );
}

export const AiAgentHubWidget: React.FC<WidgetRenderProps> = ({
  viewMode,
  useLightText,
  onSetViewMode,
  onTriggerRipple,
}) => {
  const { snapshot, nowSec } = useAgents();
  const [copiedKey, setCopiedKey] = useState<'codex' | 'antigravity' | null>(null);

  const { antigravity: agy, codex } = snapshot;

  const agyGem5h = pickBucket(agy, 'gemini', '5h');
  const agyGemWk = pickBucket(agy, 'gemini', 'weekly');
  const agy3p5h = pickBucket(agy, 'claude', '5h');
  const agy3pWk = pickBucket(agy, 'claude', 'weekly');
  const codex5h = pickBucket(codex, null, '5h');
  const codexWk = pickBucket(codex, null, 'weekly');

  const textPrimary = useLightText ? 'text-white' : 'text-slate-900';
  const textSecondary = useLightText ? 'text-white/74' : 'text-slate-700/85';
  const textMuted = useLightText ? 'text-white/52' : 'text-slate-600/72';

  const iconBtn = useLightText
    ? 'text-white/80 hover:text-white hover:bg-white/16 active:scale-92'
    : 'text-slate-800/80 hover:text-slate-950 hover:bg-slate-900/12 active:scale-92';

  const badgeSurface = useLightText
    ? 'bg-white/11 border-white/18 text-white/85'
    : 'bg-slate-900/8 border-slate-900/14 text-slate-800';

  const trackBg = useLightText ? 'bg-white/16' : 'bg-slate-900/14';
  const divider = useLightText ? 'border-white/14' : 'border-slate-900/12';

  const handleRefresh = (e: React.MouseEvent) => {
    e.stopPropagation();
    onTriggerRipple(e.clientX, e.clientY, 0.8);
    void triggerAgentsRefresh();
  };

  const handleCopyHook = (provider: 'codex' | 'antigravity') => {
    const snippet = buildHookSnippet(provider, snapshot.webhookPort);
    void navigator.clipboard.writeText(snippet).then(() => {
      setCopiedKey(provider);
      window.setTimeout(() => setCopiedKey(null), 1800);
    });
  };

  // =========================================================================
  // STATE 1: COMPACT PILL (微缩胶囊态 — 300 × 64)
  // =========================================================================
  if (viewMode === 'compact') {
    const agyMeta = runStateMeta(agy.runState);
    const codexMeta = runStateMeta(codex.runState);

    return (
      <div className="w-full h-full flex items-center justify-between gap-2 px-3.5 py-2">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          {/* Antigravity Mini Readout */}
          <div className="flex flex-col min-w-0">
            <div className="flex items-center gap-1.5">
              <span className={`w-1.5 h-1.5 rounded-full ${agyMeta.dotClass} ${agyMeta.pulse ? 'animate-pulse' : ''}`} />
              <span className={`text-[10px] font-semibold tracking-wide ${textSecondary}`}>AGY</span>
            </div>
            <div className="flex items-baseline gap-1 mt-0.5 font-mono text-[12px] font-semibold tabular-nums">
              <span className={agyGem5h ? quotaTextColor(agyGem5h.remainingPercent, useLightText) : textMuted}>
                {formatPct(agyGem5h?.remainingPercent)}
              </span>
              <span className={`text-[10px] ${textMuted}`}>/</span>
              <span className={agyGemWk ? quotaTextColor(agyGemWk.remainingPercent, useLightText) : textMuted}>
                {formatPct(agyGemWk?.remainingPercent)}
              </span>
            </div>
          </div>

          <div className={`w-px h-7 ${useLightText ? 'bg-white/15' : 'bg-slate-900/15'}`} />

          {/* Codex Mini Readout */}
          <div className="flex flex-col min-w-0">
            <div className="flex items-center gap-1.5">
              <span className={`w-1.5 h-1.5 rounded-full ${codexMeta.dotClass} ${codexMeta.pulse ? 'animate-pulse' : ''}`} />
              <span className={`text-[10px] font-semibold tracking-wide ${textSecondary}`}>Codex</span>
            </div>
            <div className="flex items-baseline gap-1 mt-0.5 font-mono text-[12px] font-semibold tabular-nums">
              <span className={codex5h ? quotaTextColor(codex5h.remainingPercent, useLightText) : textMuted}>
                {formatPct(codex5h?.remainingPercent)}
              </span>
              <span className={`text-[10px] ${textMuted}`}>/</span>
              <span className={codexWk ? quotaTextColor(codexWk.remainingPercent, useLightText) : textMuted}>
                {formatPct(codexWk?.remainingPercent)}
              </span>
            </div>
          </div>
        </div>

        {/* Compact Actions */}
        <div className="flex items-center gap-1 shrink-0" data-no-drag="true">
          <button
            onClick={handleRefresh}
            title="立即刷新额度"
            className={`w-7 h-7 rounded-full flex items-center justify-center transition ${iconBtn}`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${snapshot.refreshing ? 'animate-spin' : ''}`} />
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
  // STATE 2 & 3: NORMAL CARD (388 × 158) & EXPANDED CARD (412 × 284)
  // =========================================================================
  const isExpanded = viewMode === 'expanded';
  const agyMeta = runStateMeta(agy.runState);
  const codexMeta = runStateMeta(codex.runState);

  return (
    <div className="relative w-full h-full flex flex-col justify-between px-4.5 py-3.5 overflow-hidden">
      {/* Dual Subtle Ambient Aura (Violet for Antigravity, Teal for Codex) */}
      <div
        className="pointer-events-none absolute -top-10 -left-8 w-40 h-40 rounded-full blur-3xl opacity-22"
        style={{ backgroundColor: 'rgb(139, 92, 246)' }}
      />
      <div
        className="pointer-events-none absolute -bottom-10 -right-8 w-40 h-40 rounded-full blur-3xl opacity-20"
        style={{ backgroundColor: 'rgb(20, 184, 166)' }}
      />

      {/* Header */}
      <div className="relative flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div
            className={`w-6 h-6 rounded-lg flex items-center justify-center border shrink-0 ${
              useLightText
                ? 'bg-white/14 border-white/22 text-white'
                : 'bg-slate-900/10 border-slate-900/15 text-slate-800'
            }`}
          >
            <Bot className="w-3.5 h-3.5" />
          </div>
          <span className={`text-[13px] font-semibold tracking-tight ${textPrimary}`}>
            AI Agent 额度
          </span>
          {snapshot.refreshing && (
            <span className={`text-[10px] ${textMuted}`}>同步中…</span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0" data-no-drag="true">
          <button
            onClick={handleRefresh}
            title="立即刷新 Antigravity 与 Codex 额度"
            className={`w-6 h-6 rounded-full flex items-center justify-center transition ${iconBtn}`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${snapshot.refreshing ? 'animate-spin' : ''}`} />
          </button>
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
            title={isExpanded ? '收起详细分组' : '展开全部模型分组与 Hook 接入'}
            className={`w-6 h-6 rounded-full flex items-center justify-center transition ${iconBtn}`}
          >
            {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Main 2-Row Quota Summary */}
      <div className="relative flex flex-col gap-2.5 mt-2">
        {/* ROW 1: ANTIGRAVITY */}
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <Sparkles className={`w-3 h-3 shrink-0 ${useLightText ? 'text-violet-300' : 'text-violet-600'}`} />
              <span className={`text-[12px] font-semibold ${textPrimary}`}>Antigravity</span>
              <span
                className={`inline-flex items-center gap-1 px-1.5 py-[1px] rounded-full text-[9.5px] border ${badgeSurface}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${agyMeta.dotClass} ${agyMeta.pulse ? 'animate-pulse' : ''}`} />
                {agyMeta.label}
              </span>
            </div>

            {!isExpanded && agy3p5h && (
              <span className={`text-[10px] font-mono ${textMuted}`}>
                Claude/GPT {formatPct(agy3p5h.remainingPercent)}
              </span>
            )}
            {agy.error && agy.buckets.length === 0 && (
              <span className={`text-[10px] truncate max-w-[160px] ${useLightText ? 'text-rose-300' : 'text-rose-600'}`}>
                {agy.error}
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <QuotaBar
              label="Gemini 5h"
              bucket={agyGem5h}
              nowSec={nowSec}
              useLightText={useLightText}
              trackBg={trackBg}
            />
            <QuotaBar
              label="Gemini 周"
              bucket={agyGemWk}
              nowSec={nowSec}
              useLightText={useLightText}
              trackBg={trackBg}
            />
          </div>

          {isExpanded && (agy3p5h || agy3pWk) && (
            <div className="grid grid-cols-2 gap-2.5 mt-1">
              <QuotaBar
                label="Claude/GPT 5h"
                bucket={agy3p5h}
                nowSec={nowSec}
                useLightText={useLightText}
                trackBg={trackBg}
              />
              <QuotaBar
                label="Claude/GPT 周"
                bucket={agy3pWk}
                nowSec={nowSec}
                useLightText={useLightText}
                trackBg={trackBg}
              />
            </div>
          )}
        </div>

        {/* ROW 2: CODEX */}
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <Zap className={`w-3 h-3 shrink-0 ${useLightText ? 'text-teal-300' : 'text-teal-600'}`} />
              <span className={`text-[12px] font-semibold ${textPrimary}`}>Codex</span>
              {codex.planLabel && (
                <span className={`px-1.5 py-[1px] rounded-full text-[9.5px] border ${badgeSurface}`}>
                  {codex.planLabel}
                </span>
              )}
              <span
                className={`inline-flex items-center gap-1 px-1.5 py-[1px] rounded-full text-[9.5px] border ${badgeSurface}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${codexMeta.dotClass} ${codexMeta.pulse ? 'animate-pulse' : ''}`} />
                {codexMeta.label}
              </span>
            </div>

            {codex.resetCredits !== null && codex.resetCredits > 0 ? (
              <span className={`text-[10px] ${textMuted}`}>
                重置卡 ×{codex.resetCredits}
              </span>
            ) : codex.error && codex.buckets.length === 0 ? (
              <span className={`text-[10px] truncate max-w-[160px] ${useLightText ? 'text-rose-300' : 'text-rose-600'}`}>
                {codex.error}
              </span>
            ) : null}
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <QuotaBar
              label="Codex 5h"
              bucket={codex5h}
              nowSec={nowSec}
              useLightText={useLightText}
              trackBg={trackBg}
            />
            <QuotaBar
              label="Codex 周"
              bucket={codexWk}
              nowSec={nowSec}
              useLightText={useLightText}
              trackBg={trackBg}
            />
          </div>
        </div>
      </div>

      {/* Expanded Footer: Local Webhook Status & One-Click Hook Snippets */}
      {isExpanded && (
        <div
          className={`relative mt-2.5 pt-2 border-t flex flex-col gap-1.5 ${divider}`}
          data-no-drag="true"
        >
          <div className="flex items-center justify-between text-[10px]">
            <span className={`flex items-center gap-1.5 ${textSecondary}`}>
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  snapshot.webhookListening ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              实时状态总线 127.0.0.1:{snapshot.webhookPort}
            </span>
            <span className={textMuted}>每 90s 自动刷新</span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => handleCopyHook('codex')}
              className={`flex-1 py-1 px-2 rounded-xl border text-[10.5px] flex items-center justify-center gap-1 transition ${badgeSurface} hover:brightness-110`}
            >
              {copiedKey === 'codex' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              {copiedKey === 'codex' ? '已复制 Codex Hook' : '复制 Codex Hook 配置'}
            </button>
            <button
              onClick={() => handleCopyHook('antigravity')}
              className={`flex-1 py-1 px-2 rounded-xl border text-[10.5px] flex items-center justify-center gap-1 transition ${badgeSurface} hover:brightness-110`}
            >
              {copiedKey === 'antigravity' ? (
                <Check className="w-3 h-3 text-emerald-400" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
              {copiedKey === 'antigravity' ? '已复制 AGY Hook' : '复制 AGY Hook 配置'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

interface QuotaBarProps {
  label: string;
  bucket: QuotaBucket | undefined;
  nowSec: number;
  useLightText: boolean;
  trackBg: string;
}

const QuotaBar: React.FC<QuotaBarProps> = ({ label, bucket, nowSec, useLightText, trackBg }) => {
  const pct = bucket?.remainingPercent;
  const countdown = bucket ? formatCountdown(bucket.resetsAtUnix, nowSec) : '';

  return (
    <div className="flex flex-col gap-1 min-w-0">
      <div className="flex items-center justify-between gap-1 text-[10.5px] leading-none">
        <span className={`truncate ${useLightText ? 'text-white/75' : 'text-slate-700/85'}`}>
          {label}
        </span>
        <span className="flex items-center gap-1 shrink-0 font-mono tabular-nums">
          {countdown && (
            <span className={`text-[9.5px] ${useLightText ? 'text-white/48' : 'text-slate-500'}`}>
              {countdown}
            </span>
          )}
          <span
            className={`font-semibold ${
              pct !== undefined
                ? quotaTextColor(pct, useLightText)
                : useLightText
                  ? 'text-white/45'
                  : 'text-slate-500'
            }`}
          >
            {formatPct(pct)}
          </span>
        </span>
      </div>
      <div className={`w-full h-[5px] rounded-full overflow-hidden ${trackBg}`}>
        <div
          className="h-full rounded-full transition-[width] duration-500"
          style={{
            width: `${pct !== undefined ? Math.max(2, pct) : 0}%`,
            background: pct !== undefined ? quotaBarGradient(pct) : 'transparent',
          }}
        />
      </div>
    </div>
  );
};
