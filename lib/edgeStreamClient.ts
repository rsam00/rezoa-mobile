/**
 * edgeStreamClient.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Lightweight client for the `resolve-stream` Supabase Edge Function.
 * Replaces client-side Zeno SSE, XHR ICY probing, and .m3u/.pls parsing
 * with a CDN-cached (15s) server-side Edge Function call.
 */

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || '';
const SUPABASE_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '';
const EDGE_TIMEOUT_MS = 6_000;

export type StreamProtocol = 'ICY' | 'HLS' | 'DASH' | 'UNKNOWN';

export interface StreamInfo {
  protocol: StreamProtocol;
  icyName: string | null;
  icyGenre: string | null;
  icyBitrate: string | null;
  icySampleRate: string | null;
  icyMetaInt: number | null;
  icyUrl: string | null;
  icyPub: boolean | null;
  icyAudioInfo: string | null;
  nowPlaying: string | null;
  nowPlayingUrl: string | null;
  metadataSource: 'zeno-api' | 'icy-headers' | 'none';
  resolvedUrl: string | null;
  contentType: string | null;
  server: string | null;
}

function emptyInfo(url: string): StreamInfo {
  return {
    protocol: 'UNKNOWN',
    resolvedUrl: url,
    contentType: null,
    server: null,
    icyName: null,
    icyGenre: null,
    icyBitrate: null,
    icySampleRate: null,
    icyMetaInt: null,
    icyUrl: null,
    icyPub: null,
    icyAudioInfo: null,
    nowPlaying: null,
    nowPlayingUrl: null,
    metadataSource: 'none',
  };
}

/**
 * Validates that a URL uses http/https and does not target loopback or private networks.
 */
export function isSafeStreamUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      !host ||
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('169.254.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function isPlaylistUrl(url: string): boolean {
  const lower = url.split('?')[0].toLowerCase();
  return lower.endsWith('.m3u') || lower.endsWith('.pls');
}

async function callResolveStream(
  url: string,
  metadataOnly = false
): Promise<Partial<StreamInfo> | null> {
  if (!SUPABASE_URL || !isSafeStreamUrl(url)) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), EDGE_TIMEOUT_MS);

  try {
    const endpoint = `${SUPABASE_URL}/functions/v1/resolve-stream?url=${encodeURIComponent(url)}${metadataOnly ? '&metadataOnly=1' : ''}`;
    const res = await fetch(endpoint, {
      method: 'GET',
      signal: controller.signal,
      headers: SUPABASE_KEY ? { apikey: SUPABASE_KEY } : undefined,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Resolves .m3u / .pls playlist URLs via the `resolve-stream` Edge Function.
 * Passes direct stream URLs through with zero extra network latency.
 */
export async function resolveStreamUrl(url: string): Promise<string> {
  if (!url || !isSafeStreamUrl(url) || !isPlaylistUrl(url)) {
    return url;
  }
  const data = await callResolveStream(url, false);
  if (data?.resolvedUrl && isSafeStreamUrl(data.resolvedUrl)) {
    return data.resolvedUrl;
  }
  return url;
}

/**
 * Fetches CDN-cached stream metadata (Zeno.fm / ICY headers) via Edge Function.
 */
export async function probeStream(streamUrl: string): Promise<StreamInfo> {
  const data = await callResolveStream(streamUrl, false);
  if (!data) return emptyInfo(streamUrl);
  return { ...emptyInfo(streamUrl), ...data };
}

/**
 * Lightweight metadata-only refresh for Zeno.fm now-playing track polling.
 */
export async function refreshZenoNowPlaying(streamUrl: string): Promise<string | null> {
  const data = await callResolveStream(streamUrl, true);
  return typeof data?.nowPlaying === 'string' && data.nowPlaying.trim()
    ? data.nowPlaying.trim()
    : null;
}
