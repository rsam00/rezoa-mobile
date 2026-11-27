import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { supabase, storage } from '../lib/supabase';
import { useAuth } from './AuthContext';

interface HistoryContextType {
  history: string[];
  addToHistory: (stationId: string) => Promise<void>;
  clearHistory: () => Promise<void>;
  syncing: boolean;
}

const HistoryContext = createContext<HistoryContextType | undefined>(undefined);

export const HistoryProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [history, setHistory] = useState<string[]>([]);
  const [syncing, setSyncing] = useState(false);
  const { user } = useAuth();

  const loadLocal = useCallback(() => {
    const data = storage.getString('playbackHistory');
    if (data) {
      try {
        setHistory(JSON.parse(data));
      } catch {
        setHistory([]);
      }
    } else {
      setHistory([]);
    }
  }, []);

  const syncWithCloud = useCallback(async () => {
    if (!user) return;
    setSyncing(true);
    try {
      const { data: cloudHistory, error } = await supabase
        .from('user_history')
        .select('station_id')
        .eq('user_id', user.id)
        .order('played_at', { ascending: false })
        .limit(15);

      if (error) throw error;

      const cloudIds = cloudHistory.map(h => h.station_id);
      const localData = storage.getString('playbackHistory');
      const localIds: string[] = localData ? JSON.parse(localData) : [];

      const combinedIds = Array.from(new Set([...localIds, ...cloudIds])).slice(0, 15);
      setHistory(combinedIds);
      storage.remove('playbackHistory');
    } catch (e) {
      console.error('Error syncing history:', e);
    } finally {
      setSyncing(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      syncWithCloud();
    } else {
      setHistory([]);
      loadLocal();
    }
  }, [user, syncWithCloud, loadLocal]);

  const addToHistory = useCallback(async (stationId: string) => {
    setHistory(prev => {
      const filtered = prev.filter(id => id !== stationId);
      const newHistory = [stationId, ...filtered].slice(0, 15);
      if (!user) {
        storage.set('playbackHistory', JSON.stringify(newHistory));
      }
      return newHistory;
    });

    if (user) {
      try {
        await supabase
          .from('user_history')
          .insert({ user_id: user.id, station_id: stationId });
      } catch (e) {
        console.error('Error adding to cloud history:', e);
      }
    }
  }, [user]);

  const clearHistory = useCallback(async () => {
    setHistory([]);
    storage.remove('playbackHistory');

    if (user) {
      try {
        await supabase
          .from('user_history')
          .delete()
          .eq('user_id', user.id);
      } catch (e) {
        console.error('Error clearing cloud history:', e);
      }
    }
  }, [user]);

  const contextValue = useMemo(
    () => ({ history, addToHistory, clearHistory, syncing }),
    [history, addToHistory, clearHistory, syncing]
  );

  return (
    <HistoryContext.Provider value={contextValue}>
      {children}
    </HistoryContext.Provider>
  );
};

export const useHistory = () => {
  const context = useContext(HistoryContext);
  if (!context) {
    throw new Error('useHistory must be used within a HistoryProvider');
  }
  return context;
};
