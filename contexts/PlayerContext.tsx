import React, { createContext, useContext, useEffect, useRef, useState, useMemo, useCallback } from 'react';
import TrackPlayer, {
  AppKilledPlaybackBehavior,
  Capability,
  State,
  usePlaybackState,
  useTrackPlayerEvents,
  Event,
  Track,
  TrackType,
} from 'react-native-track-player';
import * as Network from 'expo-network';
import { AppState } from 'react-native';
import { useData } from './DataContext';
import { useHistory } from './HistoryContext';
import { isSafeStreamUrl, probeStream, resolveStreamUrl, StreamInfo } from '../lib/edgeStreamClient';
import { CustomRadio, ResolvedMixSlot, resolveActiveMixSlot } from '../utils/mixScheduleUtils';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface PlayableStation {
  id: string;
  name: string;
  streamUrl: string;
  logo?: string;
  streams?: { url: string; bitrate: number; format: string; label: string }[];
}

interface PlayOptions {
  forceReload?: boolean;
  qualityOverride?: 'auto' | string;
  preserveMix?: boolean;
}

interface PlayerState {
  isPlaying: boolean;
  isLoading: boolean;
  isReconnecting: boolean;
  currentStation: PlayableStation | null;
  activeStreamUrl: string | null;
  streamInfo: StreamInfo | null;
  error: string | null;
  preferredQuality: 'auto' | string;
  sleepTimerEndsAt: number | null;
  activeMix: CustomRadio | null;
  activeMixSlot: ResolvedMixSlot | null;
}

interface PlayerContextType {
  playerState: PlayerState;
  playStation: (station: PlayableStation, options?: PlayOptions) => Promise<void>;
  playCustomRadio: (mix: CustomRadio) => Promise<void>;
  switchQuality: (quality: 'auto' | string) => Promise<void>;
  pause: () => Promise<void>;
  stop: () => Promise<void>;
  retry: () => Promise<void>;
  refreshNowPlayingTitle: (title: string) => void;
  setPreferredQuality: (quality: 'auto' | string) => void;
  setSleepTimer: (minutes: number | null) => void;
}

const MAX_RETRIES = 3;
const LIVE_STALE_PAUSE_MS = 15_000; // Reload live edge if paused > 15s
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// ─── Context default ─────────────────────────────────────────────────────────

const PlayerContext = createContext<PlayerContextType>({
  playerState: {
    isPlaying: false,
    isLoading: false,
    isReconnecting: false,
    currentStation: null,
    activeStreamUrl: null,
    streamInfo: null,
    error: null,
    preferredQuality: 'auto',
    sleepTimerEndsAt: null,
    activeMix: null,
    activeMixSlot: null,
  },
  playStation: async () => {},
  playCustomRadio: async () => {},
  switchQuality: async () => {},
  pause: async () => {},
  stop: async () => {},
  retry: async () => {},
  refreshNowPlayingTitle: () => {},
  setPreferredQuality: () => {},
  setSleepTimer: () => {},
});

// ─── Helpers ─────────────────────────────────────────────────────────────────

function normalizeArtwork(logo?: string): string | undefined {
  if (!logo || !logo.trim()) return undefined;
  const trimmed = logo.trim();
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  return `https://${trimmed}`;
}

function buildCandidateUrls(
  station: PlayableStation,
  quality: 'auto' | string,
  isCellular: boolean
): string[] {
  const candidates: string[] = [];
  const pushUnique = (u?: string) => {
    if (u && u.trim() && !candidates.includes(u.trim())) {
      candidates.push(u.trim());
    }
  };

  if (station.streams && station.streams.length > 0) {
    const sortedAsc = [...station.streams].sort((a, b) => a.bitrate - b.bitrate);
    if (quality !== 'auto') {
      const exact = sortedAsc.find(s => s.url === quality);
      if (exact) pushUnique(exact.url);
    }
    const ordered = isCellular ? sortedAsc : [...sortedAsc].reverse();
    for (const s of ordered) pushUnique(s.url);
  }

  pushUnique(station.streamUrl);
  return candidates;
}

// ─── Provider ────────────────────────────────────────────────────────────────

export const PlayerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { addToHistory } = useHistory();
  const { stations, programs } = useData();
  const [currentStation, setCurrentStation] = useState<PlayableStation | null>(null);
  const [activeStreamUrl, setActiveStreamUrl] = useState<string | null>(null);
  const [streamInfo, setStreamInfo] = useState<StreamInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [isSetup, setIsSetup] = useState(false);
  const [preferredQuality, setPreferredQuality] = useState<'auto' | string>('auto');
  const [sleepTimerEndsAt, setSleepTimerEndsAt] = useState<number | null>(null);
  const [activeMix, setActiveMix] = useState<CustomRadio | null>(null);
  const [activeMixSlot, setActiveMixSlot] = useState<ResolvedMixSlot | null>(null);

  // Concurrency & fallback tracking refs
  const playRequestIdRef = useRef(0);
  const probingForIdRef = useRef<string | null>(null);
  const currentStationRef = useRef<PlayableStation | null>(null);
  const activeMixRef = useRef<CustomRadio | null>(null);
  const mixTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const candidateUrlsRef = useRef<string[]>([]);
  const candidateIndexRef = useRef(0);
  const retryCountRef = useRef(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pausedAtRef = useRef<number | null>(null);
  const sleepTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const programsMap = useMemo(() => {
    const m = new Map<string, (typeof programs)[number]>();
    for (const p of programs) m.set(p.id, p);
    return m;
  }, [programs]);

  const stationsMap = useMemo(() => {
    const m = new Map<string, (typeof stations)[number]>();
    for (const s of stations) m.set(s.id, s);
    return m;
  }, [stations]);

  const clearMixTimer = useCallback(() => {
    if (mixTimerRef.current) {
      clearTimeout(mixTimerRef.current);
      mixTimerRef.current = null;
    }
  }, []);

  const playbackState = usePlaybackState();

  const clearRetryTimer = useCallback(() => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const setupPlayer = useCallback(async () => {
    try {
      await TrackPlayer.setupPlayer();
      await TrackPlayer.updateOptions({
        android: {
          appKilledPlaybackBehavior: AppKilledPlaybackBehavior.StopPlaybackAndRemoveNotification,
        },
        capabilities: [Capability.Play, Capability.Pause, Capability.Stop],
        compactCapabilities: [Capability.Play, Capability.Pause, Capability.Stop],
      });
      setIsSetup(true);
    } catch {
      setIsSetup(true);
    }
  }, []);

  useEffect(() => {
    setupPlayer();
    return () => {
      clearRetryTimer();
      clearMixTimer();
      if (sleepTimerRef.current) clearTimeout(sleepTimerRef.current);
    };
  }, [setupPlayer, clearRetryTimer, clearMixTimer]);

  const syncLockScreenMetadata = useCallback(async (station: PlayableStation, nowPlaying?: string | null) => {
    try {
      await TrackPlayer.updateNowPlayingMetadata({
        title: nowPlaying && nowPlaying.trim() ? nowPlaying.trim() : station.name,
        artist: nowPlaying && nowPlaying.trim() ? station.name : 'Rezoa Radio',
        artwork: normalizeArtwork(station.logo),
      });
    } catch {
      // Safe to ignore if track is not yet active
    }
  }, []);

  // Load a specific candidate URL into TrackPlayer with request-ID concurrency guard
  const loadAndPlayUrl = useCallback(async (
    station: PlayableStation,
    rawUrl: string,
    requestId: number
  ) => {
    const resolvedAudioUrl = await resolveStreamUrl(rawUrl);
    if (playRequestIdRef.current !== requestId) return; // Stale request — user switched stations

    if (!isSafeStreamUrl(resolvedAudioUrl)) {
      setError('Invalid or unsafe stream URL.');
      setIsReconnecting(false);
      return;
    }

    setActiveStreamUrl(resolvedAudioUrl);

    const track: Track = {
      id: station.id,
      url: resolvedAudioUrl,
      type: resolvedAudioUrl.toLowerCase().includes('.m3u8') ? TrackType.HLS : TrackType.Default,
      title: station.name,
      artist: 'Rezoa Radio',
      artwork: normalizeArtwork(station.logo),
      isLiveStream: true,
      userAgent: BROWSER_UA,
      headers: {
        'Icy-MetaData': '1',
        'User-Agent': BROWSER_UA,
      },
    };

    await TrackPlayer.reset();
    if (playRequestIdRef.current !== requestId) return;

    await TrackPlayer.add([track]);
    if (playRequestIdRef.current !== requestId) return;

    await TrackPlayer.play();
    setIsReconnecting(false);
    pausedAtRef.current = null;

    // Probe the ACTUAL resolved stream URL non-blocking for bitrate/protocol/Zeno metadata
    probingForIdRef.current = station.id;
    probeStream(resolvedAudioUrl).then(info => {
      if (probingForIdRef.current !== station.id || playRequestIdRef.current !== requestId) {
        return;
      }
      setStreamInfo(info);
      if (info.nowPlaying) {
        syncLockScreenMetadata(station, info.nowPlaying);
      }
    });
  }, [syncLockScreenMetadata]);

  // Listen for native ICY/HLS metadata AND playback errors (with fallback + retry)
  useTrackPlayerEvents(
    [Event.PlaybackError, Event.MetadataCommonReceived, Event.MetadataTimedReceived],
    (event) => {
      if (event.type === Event.MetadataCommonReceived || event.type === Event.MetadataTimedReceived) {
        const station = currentStationRef.current;
        if (!station) return;

        let title: string | null = null;
        if (event.type === Event.MetadataCommonReceived) {
          const meta = (event as any).metadata;
          const parts = [meta?.artist, meta?.title].filter((v: any) => typeof v === 'string' && v.trim());
          title = parts.length > 0 ? parts.join(' - ') : null;
        } else if (event.type === Event.MetadataTimedReceived) {
          const items = (event as any).metadata;
          if (Array.isArray(items) && items.length > 0) {
            const raw = items[0]?.title || items[0]?.value;
            if (typeof raw === 'string' && raw.trim()) title = raw.trim();
          }
        }

        if (title) {
          setStreamInfo(prev => ({
            protocol: prev?.protocol ?? 'ICY',
            icyName: prev?.icyName ?? null,
            icyGenre: prev?.icyGenre ?? null,
            icyBitrate: prev?.icyBitrate ?? null,
            icySampleRate: prev?.icySampleRate ?? null,
            icyMetaInt: prev?.icyMetaInt ?? null,
            icyUrl: prev?.icyUrl ?? null,
            icyPub: prev?.icyPub ?? null,
            icyAudioInfo: prev?.icyAudioInfo ?? null,
            nowPlaying: title,
            nowPlayingUrl: prev?.nowPlayingUrl ?? null,
            metadataSource: prev?.metadataSource === 'zeno-api' ? 'zeno-api' : 'icy-headers',
            resolvedUrl: prev?.resolvedUrl ?? null,
            contentType: prev?.contentType ?? null,
            server: prev?.server ?? null,
          }));
          syncLockScreenMetadata(station, title);
        }
        return;
      }

      if (event.type === Event.PlaybackError) {
        const station = currentStationRef.current;
        if (!station) return;

        console.warn('[Player] Playback error:', JSON.stringify(event));

        // 1. Try next fallback stream URL if station has multiple streams
        const nextIdx = candidateIndexRef.current + 1;
        if (nextIdx < candidateUrlsRef.current.length) {
          candidateIndexRef.current = nextIdx;
          const fallbackUrl = candidateUrlsRef.current[nextIdx];
          setIsReconnecting(true);
          setError('Switching to backup stream...');
          const reqId = playRequestIdRef.current;
          loadAndPlayUrl(station, fallbackUrl, reqId).catch(() => {
            setError('Stream unavailable. Tap retry.');
            setIsReconnecting(false);
          });
          return;
        }

        // 2. Retry with exponential backoff (1.5s -> 3s -> 6s)
        if (retryCountRef.current < MAX_RETRIES) {
          retryCountRef.current += 1;
          const delayMs = 1500 * Math.pow(2, retryCountRef.current - 1);
          setIsReconnecting(true);
          setError(`Reconnecting (${retryCountRef.current}/${MAX_RETRIES})...`);
          clearRetryTimer();
          const reqId = playRequestIdRef.current;
          retryTimerRef.current = setTimeout(() => {
            if (playRequestIdRef.current !== reqId) return;
            candidateIndexRef.current = 0;
            const url = candidateUrlsRef.current[0] || station.streamUrl;
            loadAndPlayUrl(station, url, reqId).catch(() => {
              setIsReconnecting(false);
              setError('Stream unavailable. Tap retry.');
            });
          }, delayMs);
          return;
        }

        // 3. Exhausted fallbacks & retries
        setIsReconnecting(false);
        const code = (event as any)?.code || '';
        if (code === 'android-io-bad-http-status') {
          setError('Stream unavailable. The station may be offline.');
        } else {
          setError('Connection lost. Tap retry to reconnect.');
        }
      }
    }
  );

  // Clear transient error once playback actually starts
  useEffect(() => {
    const st = (playbackState as any)?.state ?? playbackState;
    if (st === State.Playing) {
      setError(null);
      setIsReconnecting(false);
      retryCountRef.current = 0;
    }
  }, [playbackState]);

  const playStation = useCallback(async (station: PlayableStation, options?: PlayOptions) => {
    if (!isSetup) await setupPlayer();

    const forceReload = Boolean(options?.forceReload);
    const effectiveQuality = options?.qualityOverride ?? preferredQuality;
    if (options?.qualityOverride !== undefined) {
      setPreferredQuality(options.qualityOverride);
    }

    // Playing a standalone station exits Custom Radio mode unless preserveMix is set
    if (!options?.preserveMix) {
      clearMixTimer();
      activeMixRef.current = null;
      setActiveMix(null);
      setActiveMixSlot(null);
    }

    clearRetryTimer();
    setError(null);

    // Non-blocking history update
    addToHistory(station.id).catch(err => console.warn('[Player] History error:', err));

    // Same station & not forcing a quality/stream reload -> toggle play / pause
    if (!forceReload && currentStationRef.current?.id === station.id) {
      const livePlayback = await TrackPlayer.getPlaybackState();
      const state = (livePlayback as any)?.state ?? livePlayback;
      if (state === State.Playing) {
        pausedAtRef.current = Date.now();
        await TrackPlayer.pause();
        return;
      }

      // If paused for > 15s on live radio, reload live edge instead of playing stale buffer
      const pausedLongEnough =
        pausedAtRef.current !== null && Date.now() - pausedAtRef.current > LIVE_STALE_PAUSE_MS;

      if (!pausedLongEnough && state === State.Paused) {
        pausedAtRef.current = null;
        await TrackPlayer.play();
        return;
      }
    }

    // Start a fresh play request with a monotonic request ID (prevents rapid-switch race)
    const requestId = ++playRequestIdRef.current;
    currentStationRef.current = station;
    setCurrentStation(station);
    setStreamInfo(null);
    setIsReconnecting(false);
    retryCountRef.current = 0;
    candidateIndexRef.current = 0;

    try {
      let isCellular = false;
      if (effectiveQuality === 'auto' && station.streams && station.streams.length > 1) {
        try {
          const netState = await Network.getNetworkStateAsync();
          isCellular = netState.type === Network.NetworkStateType.CELLULAR;
        } catch {
          isCellular = false;
        }
      }

      if (playRequestIdRef.current !== requestId) return;

      const candidates = buildCandidateUrls(station, effectiveQuality, isCellular);
      candidateUrlsRef.current = candidates;
      const primaryUrl = candidates[0] || station.streamUrl;

      await loadAndPlayUrl(station, primaryUrl, requestId);
    } catch (err) {
      if (playRequestIdRef.current !== requestId) return;
      setError('Failed to play station. Tap retry.');
      console.warn('[Player] Playback error:', err);
    }
  }, [isSetup, setupPlayer, preferredQuality, clearRetryTimer, clearMixTimer, addToHistory, loadAndPlayUrl]);

  const scheduleNextMixTransition = useCallback((mix: CustomRadio, msUntilTransition: number | null) => {
    clearMixTimer();
    if (!msUntilTransition) return;
    // Cap timer at 15 minutes so long intervals re-evaluate cleanly without OS drift
    const delay = Math.min(msUntilTransition, 15 * 60_000);
    mixTimerRef.current = setTimeout(() => {
      const currentMix = activeMixRef.current;
      if (!currentMix || currentMix.id !== mix.id) return;
      playCustomRadioRef.current?.(currentMix);
    }, delay);
  }, [clearMixTimer]);

  const playCustomRadioRef = useRef<((mix: CustomRadio) => Promise<void>) | null>(null);

  const playCustomRadio = useCallback(async (mix: CustomRadio) => {
    clearMixTimer();
    activeMixRef.current = mix;
    setActiveMix(mix);

    const resolved = resolveActiveMixSlot(mix, programsMap, stationsMap);
    setActiveMixSlot(resolved);

    if (resolved.activeStation) {
      const isSameStation = currentStationRef.current?.id === resolved.activeStation.id;
      const livePlayback = await TrackPlayer.getPlaybackState().catch(() => null);
      const st = (livePlayback as any)?.state ?? livePlayback;
      if (!isSameStation || st !== State.Playing) {
        await playStation(resolved.activeStation, { forceReload: true, preserveMix: true });
      }
      if (resolved.activeProgram) {
        syncLockScreenMetadata(resolved.activeStation, `${mix.name} • ${resolved.activeProgram.name}`);
      } else {
        syncLockScreenMetadata(resolved.activeStation, `${mix.name} • Live`);
      }
    } else {
      // Gap with no fallback station: pause audio and display next show schedule
      try {
        await TrackPlayer.pause();
      } catch {
        // ignore
      }
      if (resolved.nextStation) {
        currentStationRef.current = resolved.nextStation;
        setCurrentStation(resolved.nextStation);
      }
      // Scheduled gap between shows is NOT a stream error — MiniPlayer reads activeMixSlot directly
      setError(null);
    }

    scheduleNextMixTransition(mix, resolved.msUntilTransition);
  }, [clearMixTimer, programsMap, stationsMap, playStation, syncLockScreenMetadata, scheduleNextMixTransition]);

  playCustomRadioRef.current = playCustomRadio;

  // Re-evaluate active Custom Radio slot when app returns to foreground
  useEffect(() => {
    const sub = AppState.addEventListener('change', nextState => {
      if (nextState === 'active' && activeMixRef.current) {
        playCustomRadioRef.current?.(activeMixRef.current);
      }
    });
    return () => sub.remove();
  }, []);

  const switchQuality = useCallback(async (quality: 'auto' | string) => {
    setPreferredQuality(quality);
    const station = currentStationRef.current;
    if (!station) return;
    // Reload seamlessly in-place without calling stop() or closing modals
    await playStation(station, { forceReload: true, qualityOverride: quality });
  }, [playStation]);

  const retry = useCallback(async () => {
    const station = currentStationRef.current;
    if (!station) return;
    await playStation(station, { forceReload: true });
  }, [playStation]);

  const pause = useCallback(async () => {
    clearRetryTimer();
    pausedAtRef.current = Date.now();
    try {
      await TrackPlayer.pause();
    } catch (err) {
      console.warn('[Player] Pause error:', err);
    }
  }, [clearRetryTimer]);

  const stop = useCallback(async () => {
    playRequestIdRef.current += 1; // Cancel any in-flight play/resolve
    clearRetryTimer();
    clearMixTimer();
    activeMixRef.current = null;
    setActiveMix(null);
    setActiveMixSlot(null);
    if (sleepTimerRef.current) {
      clearTimeout(sleepTimerRef.current);
      sleepTimerRef.current = null;
    }
    setSleepTimerEndsAt(null);
    try {
      await TrackPlayer.stop();
      await TrackPlayer.reset();
    } catch (err) {
      console.warn('[Player] Stop error:', err);
    } finally {
      probingForIdRef.current = null;
      currentStationRef.current = null;
      candidateUrlsRef.current = [];
      candidateIndexRef.current = 0;
      pausedAtRef.current = null;
      setCurrentStation(null);
      setActiveStreamUrl(null);
      setStreamInfo(null);
      setError(null);
      setIsReconnecting(false);
    }
  }, [clearRetryTimer]);

  const setSleepTimer = useCallback((minutes: number | null) => {
    if (sleepTimerRef.current) {
      clearTimeout(sleepTimerRef.current);
      sleepTimerRef.current = null;
    }
    if (!minutes || minutes <= 0) {
      setSleepTimerEndsAt(null);
      return;
    }
    const ms = minutes * 60_000;
    setSleepTimerEndsAt(Date.now() + ms);
    sleepTimerRef.current = setTimeout(() => {
      sleepTimerRef.current = null;
      setSleepTimerEndsAt(null);
      stop();
    }, ms);
  }, [stop]);

  const refreshNowPlayingTitle = useCallback((title: string) => {
    const clean = title.trim() || null;
    setStreamInfo(prev => (prev ? { ...prev, nowPlaying: clean } : prev));
    if (clean && currentStationRef.current) {
      syncLockScreenMetadata(currentStationRef.current, clean);
    }
  }, [syncLockScreenMetadata]);

  // Derived playback flags
  const currentState = (playbackState as any)?.state ?? playbackState;
  const isPlaying = currentState === State.Playing;
  const isLoading = isReconnecting || currentState === State.Loading || currentState === State.Buffering;

  const playerState = useMemo<PlayerState>(() => ({
    isPlaying,
    isLoading,
    isReconnecting,
    currentStation,
    activeStreamUrl,
    streamInfo,
    error,
    preferredQuality,
    sleepTimerEndsAt,
    activeMix,
    activeMixSlot,
  }), [
    isPlaying,
    isLoading,
    isReconnecting,
    currentStation,
    activeStreamUrl,
    streamInfo,
    error,
    preferredQuality,
    sleepTimerEndsAt,
    activeMix,
    activeMixSlot,
  ]);

  const contextValue = useMemo(
    () => ({
      playerState,
      playStation,
      playCustomRadio,
      switchQuality,
      pause,
      stop,
      retry,
      refreshNowPlayingTitle,
      setPreferredQuality,
      setSleepTimer,
    }),
    [playerState, playStation, playCustomRadio, switchQuality, pause, stop, retry, refreshNowPlayingTitle, setSleepTimer]
  );

  return (
    <PlayerContext.Provider value={contextValue}>
      {children}
    </PlayerContext.Provider>
  );
};

// ─── Hook ────────────────────────────────────────────────────────────────────

export const usePlayer = () => {
  const context = useContext(PlayerContext);
  if (!context) {
    return {
      playerState: {
        isPlaying: false,
        isLoading: false,
        isReconnecting: false,
        currentStation: null,
        activeStreamUrl: null,
        streamInfo: null,
        error: null,
        preferredQuality: 'auto',
        sleepTimerEndsAt: null,
        activeMix: null,
        activeMixSlot: null,
      },
      playStation: async () => {},
      playCustomRadio: async () => {},
      switchQuality: async () => {},
      pause: async () => {},
      stop: async () => {},
      retry: async () => {},
      refreshNowPlayingTitle: () => {},
      setPreferredQuality: () => {},
      setSleepTimer: () => {},
    };
  }
  return context;
};
