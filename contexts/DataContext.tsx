import React, { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef } from 'react';
import { supabase, storage } from '../lib/supabase';

// Types matched to Supabase schema
export interface Station {
  id: string;
  name: string;
  logo: string;
  streamUrl: string;
  website?: string;
  city?: string;
  country?: string;
  department?: string;
  language?: string;
  description?: string;
  frequency?: string;
  tag?: string[];
  favoriteCount?: number;
  clickCount?: number;
  createdAt?: string;
  streams?: { url: string; bitrate: number; format: string; label: string }[];
}

export interface Program {
  id: string;
  stationId: string;
  name: string;
  host?: string;
  poster?: string;
  description?: string;
  schedules: { startTime: string; endTime: string; days: string[] }[];
  clickCount?: number;
  createdAt?: string;
}

interface DataContextType {
  stations: Station[];
  programs: Program[];
  loading: boolean;
  isReady: boolean;
  refreshData: () => Promise<void>;
  getProgramsForStation: (stationId: string) => Program[];
  recordClick: (stationId: string) => Promise<void>;
  recordProgramClick: (programId: string) => Promise<void>;
}

export function mapStationRow(s: any): Station {
  return {
    ...s,
    streamUrl: s.stream_url,
    department: s.department,
    tag: s.tags || [],
    favoriteCount: s.favorite_count || 0,
    clickCount: s.click_count || 0,
    createdAt: s.created_at,
    description: s.description || '',
    streams: s.streams || [],
  };
}

const DataContext = createContext<DataContextType | undefined>(undefined);

const CACHE_KEYS = {
  STATIONS: '@rezoa_stations_v4',
  PROGRAMS: '@rezoa_programs_v4',
  LAST_SYNC: '@rezoa_last_sync_ts_v4',
};

const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const CLICK_COOLDOWN_MS = 60 * 1000; // 1 minute per station/program

interface DataState {
  stations: Station[];
  programs: Program[];
  loading: boolean;
  isReady: boolean;
}

type DataAction =
  | { type: 'LOAD_CACHE'; stations: Station[]; programs: Program[]; doneLoading?: boolean }
  | { type: 'LOAD_NETWORK'; stations: Station[]; programs: Program[] }
  | { type: 'MARK_READY' }
  | { type: 'SET_LOADING'; loading: boolean };

const initialState: DataState = {
  stations: [],
  programs: [],
  loading: true,
  isReady: false,
};

function dataReducer(state: DataState, action: DataAction): DataState {
  switch (action.type) {
    case 'LOAD_CACHE':
      return {
        ...state,
        stations: action.stations,
        programs: action.programs,
        isReady: true,
        loading: action.doneLoading ? false : state.loading,
      };
    case 'LOAD_NETWORK':
      return { stations: action.stations, programs: action.programs, isReady: true, loading: false };
    case 'MARK_READY':
      return { ...state, isReady: true, loading: false };
    case 'SET_LOADING':
      return { ...state, loading: action.loading };
    default:
      return state;
  }
}

export function DataProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(dataReducer, initialState);
  const lastClickRef = useRef<Map<string, number>>(new Map());

  const performNetworkFetch = useCallback(async (cachedStations?: Station[], cachedPrograms?: Program[], lastSyncMs?: number) => {
    try {
      const fieldsS = 'id, name, logo, stream_url, city, country, department, tags, favorite_count, click_count, created_at, description, frequency, streams';
      const fieldsP = 'id, name, station_id, poster, schedules, click_count, created_at';

      const fetchAll = async (table: string, fields: string, updatedAfterIso?: string) => {
        let allData: any[] = [];
        let from = 0;
        const limit = 1000; // Supabase default max page size — 5x fewer sequential round-trips
        let hasMore = true;

        while (hasMore) {
          let query = supabase
            .from(table)
            .select(fields)
            .range(from, from + limit - 1);

          if (updatedAfterIso) {
            query = query.gt('updated_at', updatedAfterIso);
          }

          const { data, error } = await query;
          if (error) throw error;

          if (data && data.length > 0) {
            allData = allData.concat(data);
            from += limit;
            if (data.length < limit) {
              hasMore = false;
            }
          } else {
            hasMore = false;
          }
        }
        return allData;
      };

      const mapProgramRow = (p: any): Program => ({
        ...p,
        stationId: p.station_id,
        clickCount: p.click_count || 0,
        createdAt: p.created_at,
      });

      let mappedS: Station[] | null = null;
      let mappedP: Program[] | null = null;

      // Attempt fast delta sync when we already have cached catalog + last sync timestamp
      if (cachedStations && cachedStations.length > 0 && cachedPrograms && lastSyncMs) {
        try {
          const iso = new Date(lastSyncMs).toISOString();
          const [deltaS, deltaP] = await Promise.all([
            fetchAll('stations', fieldsS, iso),
            fetchAll('programs', fieldsP, iso),
          ]);

          const sMap = new Map(cachedStations.map(s => [s.id, s]));
          for (const row of deltaS) {
            const mapped = mapStationRow(row);
            sMap.set(mapped.id, mapped);
          }

          const pMap = new Map(cachedPrograms.map(p => [p.id, p]));
          for (const row of deltaP) {
            const mapped = mapProgramRow(row);
            pMap.set(mapped.id, mapped);
          }

          mappedS = Array.from(sMap.values());
          mappedP = Array.from(pMap.values());
        } catch {
          // Graceful fallback to full sync if updated_at column is not yet deployed
        }
      }

      if (!mappedS || !mappedP) {
        // Fast cold-start bootstrap via CDN-cached `catalog-home` Edge Function (~55 KB, 1 round-trip)
        const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL || '';
        const supabaseKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '';
        if (supabaseUrl && !cachedStations?.length) {
          try {
            const ctrl = new AbortController();
            const t = setTimeout(() => ctrl.abort(), 4500);
            const res = await fetch(`${supabaseUrl}/functions/v1/catalog-home`, {
              method: 'GET',
              signal: ctrl.signal,
              headers: supabaseKey ? { apikey: supabaseKey } : undefined,
            });
            clearTimeout(t);
            if (res.ok) {
              const boot = await res.json();
              if (Array.isArray(boot?.stations) && boot.stations.length > 0 && Array.isArray(boot?.programs)) {
                dispatch({
                  type: 'LOAD_CACHE',
                  stations: boot.stations.map(mapStationRow),
                  programs: boot.programs.map(mapProgramRow),
                  doneLoading: true,
                });
              }
            }
          } catch {
            // Graceful fallback to direct PostgREST sync if Edge Function is not yet deployed
          }
        }

        try {
          const [sData, pData] = await Promise.all([
            fetchAll('stations', fieldsS),
            fetchAll('programs', fieldsP),
          ]);
          mappedS = sData.map(mapStationRow);
          mappedP = pData.map(mapProgramRow);
        } catch (err) {
          console.error('--- SUPABASE ERROR ---', err);
          dispatch({ type: 'MARK_READY' });
          return;
        }
      }

      dispatch({ type: 'LOAD_NETWORK', stations: mappedS, programs: mappedP });

      try {
        storage.set(CACHE_KEYS.STATIONS, JSON.stringify(mappedS));
        storage.set(CACHE_KEYS.PROGRAMS, JSON.stringify(mappedP));
        storage.set(CACHE_KEYS.LAST_SYNC, Date.now());
      } catch (e) {
        console.warn('--- MMKV SAVE ERROR ---', e);
      }
    } catch {
      console.error('--- NETWORK CRASHED ---');
      dispatch({ type: 'MARK_READY' });
    }
  }, []);

  useEffect(() => {
    const startup = async () => {
      let hasFreshCache = false;
      let parsedS: Station[] | undefined;
      let parsedP: Program[] | undefined;
      let lastSync = 0;

      try {
        const cachedS = storage.getString(CACHE_KEYS.STATIONS);
        const cachedP = storage.getString(CACHE_KEYS.PROGRAMS);
        lastSync = storage.getNumber(CACHE_KEYS.LAST_SYNC) ?? 0;
        const isFresh = Date.now() - lastSync < CACHE_TTL_MS;

        if (cachedS && cachedP) {
          try {
            const s = JSON.parse(cachedS);
            const p = JSON.parse(cachedP);
            if (Array.isArray(s) && Array.isArray(p) && s.length > 0) {
              parsedS = s;
              parsedP = p;
              hasFreshCache = isFresh;
              dispatch({ type: 'LOAD_CACHE', stations: s, programs: p, doneLoading: isFresh });
            }
          } catch {
            console.warn('--- CACHE PARSE ERROR ---');
          }
        }
      } catch {
        console.warn('--- STORAGE READ ERROR ---');
      }

      // Skip network sync if cache is still within TTL; otherwise try delta sync first
      if (!hasFreshCache) {
        await performNetworkFetch(parsedS, parsedP, lastSync || undefined);
      }
    };

    startup();
  }, [performNetworkFetch]);

  const recordClick = useCallback(async (stationId: string) => {
    const key = `s:${stationId}`;
    const now = Date.now();
    if (now - (lastClickRef.current.get(key) ?? 0) < CLICK_COOLDOWN_MS) return;
    lastClickRef.current.set(key, now);
    try {
      await supabase.rpc('increment_station_click', { station_id_param: stationId });
    } catch {
      console.warn('--- CLICK RECORD ERROR ---');
    }
  }, []);

  const recordProgramClick = useCallback(async (programId: string) => {
    const key = `p:${programId}`;
    const now = Date.now();
    if (now - (lastClickRef.current.get(key) ?? 0) < CLICK_COOLDOWN_MS) return;
    lastClickRef.current.set(key, now);
    try {
      await supabase.rpc('increment_program_click', { program_id_param: programId });
    } catch {
      console.warn('--- PROG CLICK ERROR ---');
    }
  }, []);

  // Pre-index programs by stationId for O(1) lookups instead of O(N) .filter() scans
  const programsByStationMap = useMemo(() => {
    const map = new Map<string, Program[]>();
    for (const p of state.programs) {
      const existing = map.get(p.stationId);
      if (existing) existing.push(p);
      else map.set(p.stationId, [p]);
    }
    return map;
  }, [state.programs]);

  const getProgramsForStation = useCallback(
    (id: string) => programsByStationMap.get(id) ?? [],
    [programsByStationMap]
  );

  const contextValue = useMemo(() => ({
    stations: state.stations,
    programs: state.programs,
    loading: state.loading,
    isReady: state.isReady,
    refreshData: performNetworkFetch,
    getProgramsForStation,
    recordClick,
    recordProgramClick,
  }), [state, performNetworkFetch, getProgramsForStation, recordClick, recordProgramClick]);

  return (
    <DataContext.Provider value={contextValue}>
      {children}
    </DataContext.Provider>
  );
}

export const useData = () => {
  const context = useContext(DataContext);
  if (!context) return {
    isReady: false,
    loading: true,
    stations: [],
    programs: [],
    refreshData: async () => {},
    getProgramsForStation: () => [],
    recordClick: async () => {},
    recordProgramClick: async () => {},
  };
  return context;
};
