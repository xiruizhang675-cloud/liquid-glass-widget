import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export type PlaybackStatus = 'playing' | 'paused' | 'stopped' | 'idle';

export interface MediaSourceInfo {
  id: string;
  displayName: string;
  status: PlaybackStatus;
  isActive: boolean;
}

export interface MediaSnapshot {
  hasSession: boolean;
  sourceId: string;
  sourceName: string;
  title: string;
  artist: string;
  album: string;
  coverDataUrl: string | null;
  status: PlaybackStatus;
  positionMs: number;
  durationMs: number;
  timestampMs: number;
  canPlayPause: boolean;
  canNext: boolean;
  canPrevious: boolean;
  canSeek: boolean;
  sources: MediaSourceInfo[];
}

export const EMPTY_MEDIA_SNAPSHOT: MediaSnapshot = {
  hasSession: false,
  sourceId: '',
  sourceName: '等待播放',
  title: '暂无媒体播放',
  artist: '打开网易云 / Spotify / QQ音乐 / 浏览器即可联动',
  album: '',
  coverDataUrl: null,
  status: 'idle',
  positionMs: 0,
  durationMs: 0,
  timestampMs: Date.now(),
  canPlayPause: false,
  canNext: false,
  canPrevious: false,
  canSeek: false,
  sources: [],
};

export async function fetchMediaSnapshot(): Promise<MediaSnapshot> {
  return invoke<MediaSnapshot>('media_get_snapshot');
}

export async function mediaTogglePlayPause(): Promise<void> {
  return invoke('media_toggle_play_pause');
}

export async function mediaNext(): Promise<void> {
  return invoke('media_next');
}

export async function mediaPrevious(): Promise<void> {
  return invoke('media_previous');
}

export async function mediaSeek(positionMs: number): Promise<void> {
  return invoke('media_seek', { positionMs: Math.round(positionMs) });
}

export async function mediaSelectSource(sourceId: string | null): Promise<void> {
  return invoke('media_select_source', { sourceId });
}

export async function mediaRefresh(): Promise<void> {
  return invoke('media_refresh');
}

export function subscribeMedia(onUpdate: (snap: MediaSnapshot) => void): Promise<() => void> {
  return listen<MediaSnapshot>('provider://media', (e) => onUpdate(e.payload));
}
