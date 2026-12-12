import { widgetRegistry } from '../core/widgetRegistry';
import { AiAgentHubWidget } from './ai-agent-hub/AiAgentHubWidget';
import { MusicPlayerWidget } from './music-player/MusicPlayerWidget';

let registered = false;

export function registerBuiltinWidgets() {
  if (registered) return;
  registered = true;

  // Built-in Plugin #1: Windows SMTC Music Player (Active)
  widgetRegistry.register({
    id: 'music-player',
    name: '音乐播放器 (SMTC)',
    shortName: '音乐',
    description: '实时联动 Windows 系统所有播放器（网易云 / Spotify / QQ 音乐 / 浏览器）',
    status: 'active',
    accentColor: '#73c8ff',
    getLayout: (mode) => {
      switch (mode) {
        case 'compact':
          return { width: 300, height: 64, radius: 32 };
        case 'expanded':
          return { width: 412, height: 256, radius: 32 };
        case 'normal':
        default:
          return { width: 388, height: 158, radius: 34 };
      }
    },
    render: (props) => <MusicPlayerWidget {...props} />,
  });

  // Built-in Plugin #2: AI Agent Hub — Antigravity & Codex (Active)
  widgetRegistry.register({
    id: 'ai-agent-hub',
    name: 'AI Agent 额度与状态',
    shortName: 'AI 额度',
    description: '实时追踪 Antigravity 与 Codex 剩余额度、重置倒计时与工作状态',
    status: 'active',
    accentColor: '#a78bfa',
    getLayout: (mode) => {
      switch (mode) {
        case 'compact':
          return { width: 300, height: 64, radius: 32 };
        case 'expanded':
          return { width: 412, height: 288, radius: 32 };
        case 'normal':
        default:
          return { width: 388, height: 158, radius: 34 };
      }
    },
    render: (props) => <AiAgentHubWidget {...props} />,
  });

  // Registered Extension Slot Manifests (Phase 3 Ready)
  widgetRegistry.register({
    id: 'todo-list',
    name: '轻待办清单',
    shortName: 'To-Do',
    description: '桌面液态玻璃待办事项，支持快速勾选与本地持久化',
    status: 'planned',
    accentColor: '#34d399',
    getLayout: () => ({ width: 360, height: 196, radius: 30 }),
    render: () => null,
  });

  widgetRegistry.register({
    id: 'system-battery',
    name: '电量与硬件状态',
    shortName: '电量',
    description: '笔记本电池电量、充电功率与 GPU 模式监控',
    status: 'planned',
    accentColor: '#fbbf24',
    getLayout: () => ({ width: 280, height: 96, radius: 32 }),
    render: () => null,
  });
}
