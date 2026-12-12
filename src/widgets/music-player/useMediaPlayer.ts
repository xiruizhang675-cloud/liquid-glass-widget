import { useEffect, useState } from 'react';
import {
  EMPTY_MEDIA_SNAPSHOT,
  fetchMediaSnapshot,
  subscribeMedia,
  type MediaSnapshot,
} from '../../core/mediaBridge';

/** Extracts a vibrant accent RGB string from a Base64 album cover image. */
function extractCoverAccent(dataUrl: string, onColor: (rgb: string) => void) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 16;
      canvas.height = 16;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, 16, 16);
      const { data } = ctx.getImageData(0, 0, 16, 16);

      let bestR = 110;
      let bestG = 190;
      let bestB = 255;
      let bestScore = -1;

      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const sat = max === 0 ? 0 : (max - min) / max;
        const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        // Prefer vivid, mid-bright colors
        const score = sat * 1.6 + (1 - Math.abs(luma - 0.58));
        if (score > bestScore && luma > 0.16 && luma < 0.92) {
          bestScore = score;
          bestR = r;
          bestG = g;
          bestB = b;
        }
      }

      onColor(`${bestR}, ${bestG}, ${bestB}`);
    } catch {
      // ignore canvas decode errors
    }
  };
  img.src = dataUrl;
}

const fallbackCoverCache = new Map<string, string | null>();

async function lookupFallbackCover(title: string, artist: string): Promise<string | null> {
  const key = `${title}::${artist}`;
  if (fallbackCoverCache.has(key)) {
    return fallbackCoverCache.get(key) ?? null;
  }
  try {
    const cleanArtist = artist.replace(/\(.*?\)|（.*?）/g, '').trim();
    const query = `${title} ${cleanArtist}`.trim();
    if (!query) return null;
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=1`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const json = (await res.json()) as {
      results?: Array<{ artworkUrl100?: string }>;
    };
    const art100 = json.results?.[0]?.artworkUrl100;
    if (!art100) {
      fallbackCoverCache.set(key, null);
      return null;
    }
    const artHiRes = art100.replace('100x100bb', '512x512bb');
    fallbackCoverCache.set(key, artHiRes);
    return artHiRes;
  } catch {
    return null;
  }
}

export function useMediaPlayer() {
  const [snapshot, setSnapshot] = useState<MediaSnapshot>(EMPTY_MEDIA_SNAPSHOT);
  const [livePosMs, setLivePosMs] = useState(0);
  const [accentRgb, setAccentRgb] = useState('115, 200, 255');
  const [fallbackCoverUrl, setFallbackCoverUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetchMediaSnapshot().then((snap) => {
      if (active) {
        setSnapshot(snap);
        setLivePosMs(snap.positionMs);
      }
    });

    const unsubPromise = subscribeMedia((snap) => {
      if (!active) return;
      setSnapshot(snap);
      setLivePosMs(snap.positionMs);
    });

    return () => {
      active = false;
      void unsubPromise.then((u) => u());
    };
  }, []);

  // Online fallback cover lookup if SMTC truly provides no thumbnail after 900ms
  useEffect(() => {
    if (!snapshot.hasSession || snapshot.coverDataUrl || !snapshot.title) {
      setFallbackCoverUrl(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void lookupFallbackCover(snapshot.title, snapshot.artist).then((url) => {
        if (!cancelled) {
          setFallbackCoverUrl(url);
        }
      });
    }, 900);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [snapshot.hasSession, snapshot.coverDataUrl, snapshot.title, snapshot.artist]);

  const effectiveCoverUrl = snapshot.coverDataUrl ?? fallbackCoverUrl;

  // Extract dynamic accent color whenever album art changes
  useEffect(() => {
    if (effectiveCoverUrl) {
      extractCoverAccent(effectiveCoverUrl, setAccentRgb);
    } else {
      setAccentRgb('115, 200, 255');
    }
  }, [effectiveCoverUrl]);

  // Smoothly interpolate playback position while actively playing
  useEffect(() => {
    if (snapshot.status !== 'playing' || snapshot.durationMs <= 0) {
      setLivePosMs(snapshot.positionMs);
      return;
    }

    const basePos = snapshot.positionMs;
    const baseTime = performance.now();

    const timer = window.setInterval(() => {
      const elapsed = performance.now() - baseTime;
      setLivePosMs(Math.min(snapshot.durationMs, Math.max(0, basePos + elapsed)));
    }, 220);

    return () => window.clearInterval(timer);
  }, [snapshot.status, snapshot.positionMs, snapshot.durationMs, snapshot.timestampMs]);

  return {
    snapshot: effectiveCoverUrl
      ? { ...snapshot, coverDataUrl: effectiveCoverUrl }
      : snapshot,
    livePosMs,
    setLivePosMs,
    accentRgb,
  };
}

export function formatTimeMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}
