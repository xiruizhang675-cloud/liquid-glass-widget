import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export type AgentRunState = 'idle' | 'running' | 'waiting_approval' | 'done' | 'error';

export interface QuotaBucket {
  id: string;
  group: string;
  label: string;
  window: string;
  remainingPercent: number;
  resetsAtUnix: number | null;
}

export interface AgentStatus {
  id: string;
  name: string;
  installed: boolean;
  planLabel: string | null;
  resetCredits: number | null;
  runState: AgentRunState;
  taskSummary: string | null;
  stateUpdatedUnix: number;
  quotaUpdatedUnix: number | null;
  buckets: QuotaBucket[];
  error: string | null;
}

export interface AgentsSnapshot {
  antigravity: AgentStatus;
  codex: AgentStatus;
  webhookPort: number;
  webhookListening: boolean;
  refreshing: boolean;
  updatedAtUnix: number;
}

export const EMPTY_AGENTS_SNAPSHOT: AgentsSnapshot = {
  antigravity: {
    id: 'antigravity',
    name: 'Antigravity',
    installed: false,
    planLabel: null,
    resetCredits: null,
    runState: 'idle',
    taskSummary: null,
    stateUpdatedUnix: 0,
    quotaUpdatedUnix: null,
    buckets: [],
    error: null,
  },
  codex: {
    id: 'codex',
    name: 'Codex',
    installed: false,
    planLabel: null,
    resetCredits: null,
    runState: 'idle',
    taskSummary: null,
    stateUpdatedUnix: 0,
    quotaUpdatedUnix: null,
    buckets: [],
    error: null,
  },
  webhookPort: 47821,
  webhookListening: false,
  refreshing: true,
  updatedAtUnix: 0,
};

export async function fetchAgentsSnapshot(): Promise<AgentsSnapshot> {
  return invoke<AgentsSnapshot>('agents_get_snapshot');
}

export async function triggerAgentsRefresh(): Promise<void> {
  return invoke('agents_refresh');
}

export function subscribeAgents(onUpdate: (snap: AgentsSnapshot) => void): Promise<() => void> {
  return listen<AgentsSnapshot>('provider://agents', (e) => onUpdate(e.payload));
}

export function formatCountdown(resetsAtUnix: number | null, nowSec: number): string {
  if (!resetsAtUnix || resetsAtUnix <= nowSec) return '';
  const diff = Math.max(0, resetsAtUnix - nowSec);
  const days = Math.floor(diff / 86400);
  const hours = Math.floor((diff % 86400) / 3600);
  const mins = Math.floor((diff % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${Math.max(1, mins)}m`;
}
