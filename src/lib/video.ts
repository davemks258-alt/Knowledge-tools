export type VideoPlatform = 'youtube' | 'bilibili';

export interface ParsedVideo {
  platform: VideoPlatform;
  videoId: string;
  canonicalUrl: string;
  label: string;
}

/** Accepts full YouTube watch/youtu.be/shorts/embed links and Bilibili BV links. */
export function parseVideoUrl(input: string): ParsedVideo | null {
  const raw = input.trim();
  if (!raw) return null;
  const bv = raw.match(/BV[0-9A-Za-z]{10}/);
  if (bv && /bilibili\.com|b23\.tv|^BV/i.test(raw)) {
    const videoId = bv[0];
    return {
      platform: 'bilibili',
      videoId,
      canonicalUrl: `https://www.bilibili.com/video/${videoId}/`,
      label: 'B 站',
    };
  }
  try {
    const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const u = new URL(withScheme);
    const host = u.hostname.replace(/^www\.|^m\./i, '').toLowerCase();
    let id = '';
    if (host === 'youtu.be') {
      id = u.pathname.split('/').filter(Boolean)[0] ?? '';
    } else if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'music.youtube.com') {
      if (u.pathname === '/watch') id = u.searchParams.get('v') ?? '';
      else if (u.pathname.startsWith('/embed/') || u.pathname.startsWith('/shorts/') || u.pathname.startsWith('/live/')) id = u.pathname.split('/')[2] ?? '';
    }
    if (/^[A-Za-z0-9_-]{11}$/.test(id)) {
      return {
        platform: 'youtube',
        videoId: id,
        canonicalUrl: `https://www.youtube.com/watch?v=${id}`,
        label: 'YouTube',
      };
    }
  } catch {
    return null;
  }
  return null;
}

export function buildVideoEmbedUrl(platform: VideoPlatform, videoId: string, startSec = 0): string {
  const start = Math.max(0, Math.floor(startSec || 0));
  if (platform === 'youtube') {
    return `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?enablejsapi=1&rel=0&start=${start}`;
  }
  return `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(videoId)}&page=1&high_quality=1&danmaku=0&autoplay=0&t=${start}`;
}

/** Strict mm:ss (both 00–59) or hh:mm:ss (hours 1–99, mm/ss 00–59). */
export function parseTimestamp(input: string): number | null {
  const text = input.trim();
  let m = text.match(/^([0-5]\d):([0-5]\d)$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = text.match(/^(\d{1,2}):([0-5]\d):([0-5]\d)$/);
  if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return null;
}

export function formatTimestamp(totalSeconds: number): string {
  const sec = Math.max(0, Math.floor(totalSeconds || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
