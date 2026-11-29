import { BadRequestException } from '@nestjs/common';

/**
 * Video de un producto o material: un enlace de YouTube, Vimeo, TikTok o
 * Instagram (no se suben archivos: el negocio pega el enlace). Se guarda el
 * enlace normalizado a su forma canónica; la tienda arma el reproductor
 * incrustado oficial de cada plataforma a partir del id (nunca incrusta una
 * URL arbitraria). Mismo criterio en el frontend (product-video.ts).
 */
export type VideoProvider = 'youtube' | 'vimeo' | 'tiktok' | 'instagram';

export interface ParsedVideo {
  provider: VideoProvider;
  id: string;
  /** Enlace canónico que se guarda. */
  url: string;
}

export const VIDEO_URL_MAX = 300;

const YT_ID = /^[A-Za-z0-9_-]{11}$/;

export function parseVideoUrl(raw: unknown): ParsedVideo | null {
  const text = String(raw ?? '').trim();
  if (!text || text.length > VIDEO_URL_MAX) return null;
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase().replace(/^(www\.|m\.)/, '');
  const parts = u.pathname.split('/').filter(Boolean);

  // YouTube: watch?v=ID, youtu.be/ID, /shorts/ID, /embed/ID, /live/ID
  if (host === 'youtube.com' || host === 'music.youtube.com' || host === 'youtube-nocookie.com') {
    const id = u.searchParams.get('v') || (['shorts', 'embed', 'live', 'v'].includes(parts[0]) ? parts[1] : null);
    return id && YT_ID.test(id) ? { provider: 'youtube', id, url: `https://www.youtube.com/watch?v=${id}` } : null;
  }
  if (host === 'youtu.be') {
    const id = parts[0];
    return id && YT_ID.test(id) ? { provider: 'youtube', id, url: `https://www.youtube.com/watch?v=${id}` } : null;
  }
  // Vimeo: vimeo.com/ID o player.vimeo.com/video/ID
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const id = parts.find((p) => /^\d{5,12}$/.test(p));
    return id ? { provider: 'vimeo', id, url: `https://vimeo.com/${id}` } : null;
  }
  // TikTok: tiktok.com/@usuario/video/ID (los enlaces cortos vm.tiktok.com no traen el id)
  if (host === 'tiktok.com') {
    const i = parts.indexOf('video');
    const id = i >= 0 ? parts[i + 1] : null;
    const user = parts.find((p) => p.startsWith('@')) || '@video';
    return id && /^\d{8,25}$/.test(id) ? { provider: 'tiktok', id, url: `https://www.tiktok.com/${user}/video/${id}` } : null;
  }
  // Instagram: /reel/ID, /reels/ID, /p/ID, /tv/ID
  if (host === 'instagram.com') {
    const i = parts.findIndex((p) => ['reel', 'reels', 'p', 'tv'].includes(p));
    const id = i >= 0 ? parts[i + 1] : null;
    const kind = parts[i] === 'p' ? 'p' : 'reel';
    return id && /^[A-Za-z0-9_-]{5,40}$/.test(id) ? { provider: 'instagram', id, url: `https://www.instagram.com/${kind}/${id}/` } : null;
  }
  return null;
}

/** Normaliza `strVideoUrl` del DTO de crear/editar (si vino) antes de guardarlo. */
export function applyVideoUrl<T>(dto: T): T {
  const d = dto as any;
  if (d && typeof d === 'object' && 'strVideoUrl' in d) d.strVideoUrl = normalizeVideoUrl(d.strVideoUrl);
  return dto;
}

/**
 * Valor a guardar: null si viene vacío; el enlace canónico si es válido.
 * undefined (no vino el campo) se devuelve tal cual para no tocar lo guardado.
 */
export function normalizeVideoUrl(raw: unknown): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || String(raw).trim() === '') return null;
  const parsed = parseVideoUrl(raw);
  if (!parsed) {
    throw new BadRequestException('El enlace del video no es válido. Usa un enlace de YouTube, Vimeo, TikTok o Instagram.');
  }
  return parsed.url;
}
