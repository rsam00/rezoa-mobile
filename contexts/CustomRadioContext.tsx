import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { supabase, storage } from '../lib/supabase';
import { useAuth } from './AuthContext';
import { useData } from './DataContext';
import { analyzeProgramImpact, CustomRadio, CustomRadioItem } from '../utils/mixScheduleUtils';

// Dev-only guest mode so Custom Radio can be tested on emulator without signing in.
// Production builds (__DEV__ === false) strictly require authentication.
export const ALLOW_GUEST_CUSTOM_RADIO = __DEV__;
const GUEST_STORAGE_ID = 'guest_dev_test';

interface SaveCustomRadioInput {
  name: string;
  accentColor?: string;
  fallbackStationId?: string | null;
  items: CustomRadioItem[];
}

interface CustomRadioContextType {
  customRadios: CustomRadio[];
  loading: boolean;
  canUseCustomRadio: boolean;
  createCustomRadio: (input: SaveCustomRadioInput) => Promise<CustomRadio>;
  updateCustomRadio: (id: string, input: SaveCustomRadioInput) => Promise<CustomRadio>;
  deleteCustomRadio: (id: string) => Promise<void>;
  addProgramToMix: (mixId: string, programId: string, stationId: string) => Promise<{ ok: boolean; reason?: string }>;
  refreshCustomRadios: () => Promise<void>;
}

const CustomRadioContext = createContext<CustomRadioContextType | undefined>(undefined);

function cacheKeyForUser(userId: string) {
  return `@rezoa_custom_radios_${userId}`;
}

function mapRow(row: any): CustomRadio {
  return {
    id: String(row.id),
    name: row.name || 'My Custom Radio',
    accentColor: row.accent_color || '#7c3aed',
    fallbackStationId: row.fallback_station_id || null,
    items: Array.isArray(row.items) ? row.items : [],
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || new Date().toISOString(),
  };
}

export function CustomRadioProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const { programs, stations } = useData();
  const [customRadios, setCustomRadios] = useState<CustomRadio[]>([]);
  const [loading, setLoading] = useState(false);
  const canUseCustomRadio = Boolean(user || ALLOW_GUEST_CUSTOM_RADIO);
  const storageOwnerId = user?.id ?? (ALLOW_GUEST_CUSTOM_RADIO ? GUEST_STORAGE_ID : null);

  const persistCache = useCallback((userId: string, list: CustomRadio[]) => {
    try {
      storage.set(cacheKeyForUser(userId), JSON.stringify(list));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const refreshCustomRadios = useCallback(async () => {
    if (!user) {
      if (!ALLOW_GUEST_CUSTOM_RADIO) setCustomRadios([]);
      return;
    }

    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('user_custom_radios')
        .select('id, name, accent_color, fallback_station_id, items, created_at, updated_at')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });

      if (error) throw error;

      const mapped = (data || []).map(mapRow);
      setCustomRadios(mapped);
      persistCache(user.id, mapped);
    } catch (e) {
      console.warn('[CustomRadio] Failed to sync from Supabase:', e);
    } finally {
      setLoading(false);
    }
  }, [user, persistCache]);

  useEffect(() => {
    if (!storageOwnerId) {
      setCustomRadios([]);
      return;
    }

    // Load per-user (or dev-guest) MMKV cache immediately for zero-flicker startup
    try {
      const raw = storage.getString(cacheKeyForUser(storageOwnerId));
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setCustomRadios(parsed);
      } else {
        setCustomRadios([]);
      }
    } catch {
      // Ignore corrupt cache
    }

    if (user) {
      refreshCustomRadios();
    }
  }, [user, storageOwnerId, refreshCustomRadios]);

  const createCustomRadio = useCallback(async (input: SaveCustomRadioInput): Promise<CustomRadio> => {
    if (!canUseCustomRadio || !storageOwnerId) {
      throw new Error('Sign in required to create a custom radio.');
    }

    if (!user && ALLOW_GUEST_CUSTOM_RADIO) {
      const nowIso = new Date().toISOString();
      const localCreated: CustomRadio = {
        id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: input.name.trim().slice(0, 80),
        accentColor: input.accentColor || '#7c3aed',
        fallbackStationId: input.fallbackStationId || null,
        items: input.items,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      setCustomRadios(prev => {
        const next = [localCreated, ...prev];
        persistCache(storageOwnerId, next);
        return next;
      });
      return localCreated;
    }

    const payload = {
      user_id: user!.id,
      name: input.name.trim().slice(0, 80),
      accent_color: input.accentColor || '#7c3aed',
      fallback_station_id: input.fallbackStationId || null,
      items: input.items,
    };

    const { data, error } = await supabase
      .from('user_custom_radios')
      .insert([payload])
      .select('id, name, accent_color, fallback_station_id, items, created_at, updated_at')
      .single();

    if (error) throw error;

    const created = mapRow(data);
    setCustomRadios(prev => {
      const next = [created, ...prev];
      persistCache(user!.id, next);
      return next;
    });
    return created;
  }, [user, canUseCustomRadio, storageOwnerId, persistCache]);

  const updateCustomRadio = useCallback(async (id: string, input: SaveCustomRadioInput): Promise<CustomRadio> => {
    if (!canUseCustomRadio || !storageOwnerId) {
      throw new Error('Sign in required to update a custom radio.');
    }

    if (!user && ALLOW_GUEST_CUSTOM_RADIO) {
      const nowIso = new Date().toISOString();
      let updatedLocal: CustomRadio | null = null;
      setCustomRadios(prev => {
        const next = prev.map(r => {
          if (r.id !== id) return r;
          updatedLocal = {
            ...r,
            name: input.name.trim().slice(0, 80),
            accentColor: input.accentColor || '#7c3aed',
            fallbackStationId: input.fallbackStationId || null,
            items: input.items,
            updatedAt: nowIso,
          };
          return updatedLocal;
        });
        persistCache(storageOwnerId, next);
        return next;
      });
      if (!updatedLocal) throw new Error('Custom radio not found.');
      return updatedLocal;
    }

    const payload = {
      name: input.name.trim().slice(0, 80),
      accent_color: input.accentColor || '#7c3aed',
      fallback_station_id: input.fallbackStationId || null,
      items: input.items,
    };

    const { data, error } = await supabase
      .from('user_custom_radios')
      .update(payload)
      .eq('id', id)
      .eq('user_id', user!.id)
      .select('id, name, accent_color, fallback_station_id, items, created_at, updated_at')
      .single();

    if (error) throw error;

    const updated = mapRow(data);
    setCustomRadios(prev => {
      const next = prev.map(r => (r.id === id ? updated : r));
      persistCache(user!.id, next);
      return next;
    });
    return updated;
  }, [user, canUseCustomRadio, storageOwnerId, persistCache]);

  const deleteCustomRadio = useCallback(async (id: string) => {
    if (!canUseCustomRadio || !storageOwnerId) throw new Error('Sign in required.');

    if (!user && ALLOW_GUEST_CUSTOM_RADIO) {
      setCustomRadios(prev => {
        const next = prev.filter(r => r.id !== id);
        persistCache(storageOwnerId, next);
        return next;
      });
      return;
    }

    const { error } = await supabase
      .from('user_custom_radios')
      .delete()
      .eq('id', id)
      .eq('user_id', user!.id);

    if (error) throw error;

    setCustomRadios(prev => {
      const next = prev.filter(r => r.id !== id);
      persistCache(user!.id, next);
      return next;
    });
  }, [user, canUseCustomRadio, storageOwnerId, persistCache]);

  const addProgramToMix = useCallback(async (
    mixId: string,
    programId: string,
    stationId: string
  ): Promise<{ ok: boolean; reason?: string }> => {
    if (!canUseCustomRadio) return { ok: false, reason: 'Please sign in first.' };

    const mix = customRadios.find(r => r.id === mixId);
    if (!mix) return { ok: false, reason: 'Custom radio not found.' };

    const candidate = programs.find(p => p.id === programId);
    if (!candidate) return { ok: false, reason: 'Program not found.' };

    if (mix.items.some(it => it.programId === programId)) {
      return { ok: false, reason: 'This show is already in this custom radio.' };
    }

    const pMap = new Map(programs.map(p => [p.id, p]));
    const sMap = new Map(stations.map(s => [s.id, s]));
    const impact = analyzeProgramImpact(mix.items, pMap, sMap, candidate);

    if (impact.conflictingSlots.length > 0 && impact.cleanSlots.length === 0) {
      const first = impact.conflictingSlots[0];
      const existingName = first.conflictsWith[0]?.programName || 'an existing show';
      return {
        ok: false,
        reason: `Overlaps "${existingName}" (${first.dayShort} ${first.timeRange}). Edit the custom radio to resolve per-day.`,
      };
    }

    // If partial overlap, add only the non-overlapping instances automatically
    const excludedSlots =
      impact.conflictingSlots.length > 0
        ? impact.conflictingSlots.map(c => c.slotKey)
        : undefined;

    const updatedItems: CustomRadioItem[] = [
      ...mix.items,
      excludedSlots ? { programId, stationId, excludedSlots } : { programId, stationId },
    ];
    await updateCustomRadio(mix.id, {
      name: mix.name,
      accentColor: mix.accentColor,
      fallbackStationId: mix.fallbackStationId,
      items: updatedItems,
    });
    return {
      ok: true,
      reason:
        impact.conflictingSlots.length > 0
          ? `Added ${impact.cleanSlots.length} non-overlapping slots (${impact.conflictingSlots.length} skipped).`
          : undefined,
    };
  }, [canUseCustomRadio, customRadios, programs, stations, updateCustomRadio]);

  const value = useMemo(
    () => ({
      customRadios,
      loading,
      canUseCustomRadio,
      createCustomRadio,
      updateCustomRadio,
      deleteCustomRadio,
      addProgramToMix,
      refreshCustomRadios,
    }),
    [customRadios, loading, canUseCustomRadio, createCustomRadio, updateCustomRadio, deleteCustomRadio, addProgramToMix, refreshCustomRadios]
  );

  return (
    <CustomRadioContext.Provider value={value}>
      {children}
    </CustomRadioContext.Provider>
  );
}

export function useCustomRadios() {
  const ctx = useContext(CustomRadioContext);
  if (!ctx) {
    throw new Error('useCustomRadios must be used within a CustomRadioProvider');
  }
  return ctx;
}
