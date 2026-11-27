import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from './AuthContext';
import { isSafeStreamUrl } from '../lib/edgeStreamClient';

export interface ScheduleSlot {
  startTime: string;
  endTime: string;
  days: string[];
}

export interface Contribution {
  id: string;
  stationId: string;
  name: string;
  host?: string;
  description?: string;
  poster?: string;
  schedules: ScheduleSlot[];
  status: 'pending' | 'approved';
  createdAt: number;
}

interface ContributionsContextType {
  contributions: Contribution[];
  loading: boolean;
  addContribution: (contribution: Omit<Contribution, 'id' | 'status' | 'createdAt'>) => Promise<void>;
  getContributionsForStation: (stationId: string) => Contribution[];
}

const ContributionsContext = createContext<ContributionsContextType | undefined>(undefined);

export function ContributionsProvider({ children }: { children: React.ReactNode }) {
  const [contributions, setContributions] = useState<Contribution[]>([]);
  const [loading, setLoading] = useState(true);
  const { user } = useAuth();

  const fetchContributions = useCallback(async () => {
    try {
      setLoading(true);
      const { data, error } = await supabase
        .from('contributions')
        .select('id, station_id, name, host, description, poster, schedules, status, created_at')
        .eq('status', 'approved')
        .order('created_at', { ascending: false });

      if (error) throw error;

      if (data) {
        const mapped: Contribution[] = data.map(item => ({
          id: item.id,
          stationId: item.station_id,
          name: item.name,
          host: item.host,
          description: item.description,
          poster: item.poster,
          schedules: item.schedules,
          status: item.status,
          createdAt: new Date(item.created_at).getTime(),
        }));
        setContributions(mapped);
      }
    } catch (e) {
      console.error('Failed to fetch contributions', e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchContributions();
  }, [fetchContributions]);

  const addContribution = useCallback(async (data: Omit<Contribution, 'id' | 'status' | 'createdAt'>) => {
    if (!user) {
      throw new Error('Authentication required to submit a program contribution.');
    }

    const trimmedName = data.name.trim();
    if (trimmedName.length < 2 || trimmedName.length > 150) {
      throw new Error('Program name must be between 2 and 150 characters.');
    }

    const trimmedPoster = data.poster?.trim() || '';
    if (trimmedPoster && !isSafeStreamUrl(trimmedPoster)) {
      throw new Error('Poster URL must be a valid public http:// or https:// URL.');
    }

    const { data: inserted, error } = await supabase
      .from('contributions')
      .insert([
        {
          station_id: data.stationId,
          name: trimmedName,
          host: data.host?.trim().slice(0, 100) || null,
          description: data.description?.trim().slice(0, 1000) || null,
          poster: trimmedPoster || null,
          schedules: data.schedules,
        },
      ])
      .select('id, station_id, name, host, description, poster, schedules, status, created_at')
      .single();

    if (error) throw error;

    if (inserted) {
      const newContribution: Contribution = {
        id: inserted.id,
        stationId: inserted.station_id,
        name: inserted.name,
        host: inserted.host,
        description: inserted.description,
        poster: inserted.poster,
        schedules: inserted.schedules,
        status: inserted.status,
        createdAt: new Date(inserted.created_at).getTime(),
      };
      setContributions(prev => [newContribution, ...prev]);
    }
  }, [user]);

  const getContributionsForStation = useCallback(
    (stationId: string) => contributions.filter(c => c.stationId === stationId),
    [contributions]
  );

  const contextValue = useMemo(
    () => ({ contributions, loading, addContribution, getContributionsForStation }),
    [contributions, loading, addContribution, getContributionsForStation]
  );

  return (
    <ContributionsContext.Provider value={contextValue}>
      {children}
    </ContributionsContext.Provider>
  );
}

export function useContributions() {
  const context = useContext(ContributionsContext);
  if (context === undefined) {
    throw new Error('useContributions must be used within a ContributionsProvider');
  }
  return context;
}
