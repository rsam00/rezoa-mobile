import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import AdBanner from '../../components/AdBanner';
import LanguageDropdown from '../../components/LanguageDropdown';
import TopNavigation from '../../components/TopNavigation';
import { mapStationRow, Station, useData } from '../../contexts/DataContext';
import { useFavorites } from '../../contexts/FavoritesContext';
import { usePlayer } from '../../contexts/PlayerContext';
import { storage, supabase } from '../../lib/supabase';

const CARD_GAP = 12;
const RECENT_SEARCHES_KEY = '@rezoa_recent_searches_v1';
const FALLBACK_ICON = require('../../assets/images/app-icon-primary.png');

type QuickFilterId =
  | 'all'
  | 'favorites'
  | 'haiti'
  | 'usa'
  | 'france'
  | 'news'
  | 'kompa'
  | 'gospel'
  | 'pop'
  | 'sports';

const QUICK_FILTERS: { id: QuickFilterId; label: string; icon?: keyof typeof Ionicons.glyphMap }[] = [
  { id: 'all', label: 'All' },
  { id: 'favorites', label: 'Favorites', icon: 'heart' },
  { id: 'haiti', label: 'Haiti' },
  { id: 'usa', label: 'USA' },
  { id: 'france', label: 'France' },
  { id: 'news', label: 'News' },
  { id: 'kompa', label: 'Kompa' },
  { id: 'gospel', label: 'Gospel' },
  { id: 'pop', label: 'Pop' },
  { id: 'sports', label: 'Sports' },
];

type SortMode = 'popular' | 'az';

interface StationCardProps {
  item: Station;
  isFavorite: boolean;
  isStationPlaying: boolean;
  isLoading: boolean;
  onPress: () => void;
  onToggleFavorite: () => void;
  onPlayPause: () => void;
}

const StationCard = React.memo(function StationCard({
  item,
  isFavorite,
  isStationPlaying,
  isLoading,
  onPress,
  onToggleFavorite,
  onPlayPause,
}: StationCardProps) {
  const [imgError, setImgError] = useState(false);
  const logoUri =
    !imgError && item.logo
      ? item.logo.startsWith('http')
        ? item.logo
        : `https:${item.logo}`
      : null;

  return (
    <TouchableOpacity
      style={[
        styles.cardContainer,
        { flex: 1 },
        isStationPlaying && styles.cardContainerActive,
      ]}
      onPress={onPress}
      activeOpacity={0.88}
    >
      <View style={[styles.imageContainer, { aspectRatio: 1 / 0.82 }]}>
        <Image
          source={logoUri ? { uri: logoUri } : FALLBACK_ICON}
          style={styles.stationLogo}
          contentFit="contain"
          cachePolicy="memory-disk"
          transition={150}
          onError={() => setImgError(true)}
        />

        {/* Favorite Button (Top Right) */}
        <TouchableOpacity
          style={styles.floatingHeart}
          onPress={onToggleFavorite}
          activeOpacity={0.75}
          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
        >
          <Ionicons
            name={isFavorite ? 'heart' : 'heart-outline'}
            size={18}
            color={isFavorite ? '#ef4444' : '#fff'}
          />
        </TouchableOpacity>

        {/* Play Button Overlay (Bottom Right of Image) */}
        <TouchableOpacity
          style={[styles.floatingPlay, isStationPlaying && styles.floatingPlayActive]}
          onPress={onPlayPause}
          disabled={isLoading}
          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
        >
          {isLoading ? (
            <ActivityIndicator size="small" color="#fff" />
          ) : (
            <Ionicons
              name={isStationPlaying ? 'pause' : 'play'}
              size={15}
              color="#fff"
              style={isStationPlaying ? undefined : { marginLeft: 2 }}
            />
          )}
        </TouchableOpacity>
      </View>

      <View style={styles.infoContainer}>
        <Text style={styles.cardTitle} numberOfLines={1}>
          {item.name}
        </Text>
        <Text style={styles.cardSubtitle} numberOfLines={1}>
          {[item.city, item.department, item.country].filter(Boolean).join(', ') || 'Online Radio'}
        </Text>
        <Text style={styles.cardMeta} numberOfLines={1}>
          {item.frequency || (item.tag && item.tag[0]) || 'Live Stream'}
        </Text>
      </View>
    </TouchableOpacity>
  );
});

export default function ExploreScreen() {
  return <ExploreScreenContent />;
}

function ExploreScreenContent() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const isLandscape = screenWidth > screenHeight;
  const numColumns = isLandscape ? 4 : 2;
  const { stations, loading: dataLoading, recordClick } = useData();
  const { favorites, toggleFavorite } = useFavorites();
  const { playerState, playStation, pause } = usePlayer();
  const router = useRouter();

  const { q: initialQuery, filter: initialFilter } = useLocalSearchParams<{ q?: string; filter?: string }>();
  const [search, setSearch] = useState(initialQuery || '');
  const [debouncedSearch, setDebouncedSearch] = useState(initialQuery || '');
  const [activeChip, setActiveChip] = useState<QuickFilterId>(
    (initialFilter as QuickFilterId) || 'all'
  );
  const [sortMode, setSortMode] = useState<SortMode>('popular');
  const [rpcResults, setRpcResults] = useState<Station[] | null>(null);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    try {
      const raw = storage.getString(RECENT_SEARCHES_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    if (typeof initialFilter === 'string' && QUICK_FILTERS.some(f => f.id === initialFilter)) {
      setActiveChip(initialFilter as QuickFilterId);
      setSearch('');
      setDebouncedSearch('');
    } else if (typeof initialQuery === 'string') {
      setSearch(initialQuery);
      setDebouncedSearch(initialQuery);
      setActiveChip('all');
    }
  }, [initialQuery, initialFilter]);

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearch(search);
    }, 250);
    return () => clearTimeout(handler);
  }, [search]);

  // Server-side indexed search via Postgres search_stations() RPC (pg_trgm + GIN)
  useEffect(() => {
    const q = debouncedSearch.trim();
    if (q.length < 2 || activeChip === 'favorites') {
      setRpcResults(null);
      return;
    }

    let cancelled = false;

    const countryMap: Partial<Record<QuickFilterId, string>> = {
      haiti: 'Haiti',
      usa: 'United States',
      france: 'France',
    };
    const countryFilter = countryMap[activeChip] ?? null;

    (async () => {
      try {
        const { data, error } = await supabase.rpc('search_stations', {
          query_text: q,
          country_filter: countryFilter,
          lim: 80,
          off: 0,
        });
        if (cancelled) return;
        if (error || !Array.isArray(data)) {
          setRpcResults(null);
          return;
        }
        setRpcResults(data.map(mapStationRow));
      } catch {
        if (!cancelled) setRpcResults(null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [debouncedSearch, activeChip]);

  const saveRecentSearch = useCallback((term: string) => {
    const clean = term.trim();
    if (clean.length < 2) return;
    setRecentSearches(prev => {
      const next = [clean, ...prev.filter(x => x.toLowerCase() !== clean.toLowerCase())].slice(0, 5);
      try {
        storage.set(RECENT_SEARCHES_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const clearRecentSearches = useCallback(() => {
    setRecentSearches([]);
    storage.remove(RECENT_SEARCHES_KEY);
  }, []);

  // Pre-normalize searchable fields once when stations load
  const indexedStations = useMemo(() => {
    return stations.map((s) => ({
      station: s,
      popScore: (s.favoriteCount || 0) * 3 + (s.clickCount || 0),
      sName: s.name?.toLowerCase() || '',
      sCity: s.city?.toLowerCase() || '',
      sCountry: s.country?.toLowerCase() || '',
      sDept: s.department?.toLowerCase() || '',
      sLang: s.language?.toLowerCase() || '',
      sFreq: s.frequency?.toLowerCase() || '',
      sDesc: s.description?.toLowerCase() || '',
      sTags: (s.tag || []).map((tg: string) => tg.toLowerCase()),
    }));
  }, [stations]);

  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);

  const filteredStations = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();

    // Prefer indexed Postgres search_stations() results when a search query is active
    if (q.length >= 2 && rpcResults !== null && activeChip !== 'favorites') {
      let list = rpcResults;
      if (activeChip === 'news') {
        list = list.filter(s => (s.tag || []).some(tg => /news|talk/i.test(tg)) || /news/i.test(s.description || ''));
      } else if (activeChip === 'kompa') {
        list = list.filter(s => (s.tag || []).some(tg => /kompa|latin/i.test(tg)) || /kompa/i.test(`${s.name} ${s.description || ''}`));
      } else if (activeChip === 'gospel') {
        list = list.filter(s => (s.tag || []).some(tg => /gospel|christian|religious/i.test(tg)) || /christian|evangelique/i.test(s.description || ''));
      } else if (activeChip === 'pop') {
        list = list.filter(s => (s.tag || []).some(tg => /pop|hits/i.test(tg)));
      } else if (activeChip === 'sports') {
        list = list.filter(s => (s.tag || []).some(tg => /sport/i.test(tg)) || /sport/i.test(s.name));
      }
      if (sortMode === 'az') {
        return [...list].sort((a, b) => a.name.localeCompare(b.name));
      }
      return list;
    }

    // 1. Apply quick filter chip first
    let pool = indexedStations;
    if (activeChip === 'favorites') {
      pool = pool.filter(idx => favoriteSet.has(idx.station.id));
    } else if (activeChip === 'haiti') {
      pool = pool.filter(idx => idx.sCountry.includes('haiti'));
    } else if (activeChip === 'usa') {
      pool = pool.filter(idx => idx.sCountry.includes('united states') || idx.sCountry === 'usa' || idx.sCountry === 'us');
    } else if (activeChip === 'france') {
      pool = pool.filter(idx => idx.sCountry.includes('france'));
    } else if (activeChip === 'news') {
      pool = pool.filter(idx => idx.sTags.some(tg => tg.includes('news') || tg.includes('talk')) || idx.sDesc.includes('news'));
    } else if (activeChip === 'kompa') {
      pool = pool.filter(idx => idx.sTags.some(tg => tg.includes('kompa') || tg.includes('latin')) || idx.sDesc.includes('kompa') || idx.sName.includes('kompa'));
    } else if (activeChip === 'gospel') {
      pool = pool.filter(idx => idx.sTags.some(tg => tg.includes('gospel') || tg.includes('christian') || tg.includes('religious')) || idx.sDesc.includes('christian') || idx.sDesc.includes('evangelique'));
    } else if (activeChip === 'pop') {
      pool = pool.filter(idx => idx.sTags.some(tg => tg.includes('pop') || tg.includes('hits')));
    } else if (activeChip === 'sports') {
      pool = pool.filter(idx => idx.sTags.some(tg => tg.includes('sport')) || idx.sName.includes('sport'));
    }

    // 2. If search query is present (offline/fallback), score & rank by relevance
    if (q) {
      const terms = q.split(/\s+/).filter(Boolean);
      const scored: { station: Station; score: number }[] = [];

      for (const idx of pool) {
        let score = 0;
        if (idx.sName === q) score += 1000;
        else if (idx.sName.startsWith(q)) score += 500;

        let allTermsMatched = true;
        for (const term of terms) {
          let termMatched = false;
          if (idx.sName.includes(term)) { score += 100; termMatched = true; }
          if (idx.sCity.includes(term)) { score += 80; termMatched = true; }
          if (idx.sFreq && idx.sFreq.includes(term)) { score += 80; termMatched = true; }
          if (idx.sDept.includes(term)) { score += 60; termMatched = true; }
          if (idx.sCountry.includes(term)) { score += 40; termMatched = true; }
          if (idx.sLang.includes(term)) { score += 30; termMatched = true; }
          if (idx.sTags.some((tg: string) => tg.includes(term))) { score += 50; termMatched = true; }
          if (idx.sDesc.includes(term)) { score += 10; termMatched = true; }
          if (!termMatched) {
            allTermsMatched = false;
            break;
          }
        }

        if (allTermsMatched && score > 0) {
          scored.push({ station: idx.station, score: score + Math.min(idx.popScore, 50) });
        }
      }

      scored.sort((a, b) => b.score - a.score);
      return scored.map(item => item.station);
    }

    // 3. No search query -> sort by Popular or A–Z
    const sorted = [...pool];
    if (sortMode === 'az') {
      sorted.sort((a, b) => a.station.name.localeCompare(b.station.name));
    } else {
      sorted.sort((a, b) => (b.popScore - a.popScore) || a.station.name.localeCompare(b.station.name));
    }
    return sorted.map(idx => idx.station);
  }, [debouncedSearch, indexedStations, activeChip, favoriteSet, sortMode, rpcResults]);

  const exploreData = useMemo(() => {
    const data: any[] = [];
    const rows: Station[][] = [];

    for (let i = 0; i < filteredStations.length; i += numColumns) {
      rows.push(filteredStations.slice(i, i + numColumns));
    }

    // Reduced ad density: insert 1 banner every 6 rows (12 stations) instead of every 3 rows
    rows.forEach((row, index) => {
      if (index > 0 && index % 6 === 0) {
        data.push({ id: `ad-${index}`, isAd: true });
      }
      data.push({ id: `row-${index}`, items: row });
    });

    return data;
  }, [filteredStations, numColumns]);

  const handleToggleFavorite = useCallback((id: string) => {
    toggleFavorite(id);
  }, [toggleFavorite]);

  const handleClearAll = useCallback(() => {
    setSearch('');
    setDebouncedSearch('');
    setActiveChip('all');
  }, []);

  const renderExploreItem = useCallback(({ item }: any) => {
    if (item.isAd) {
      return (
        <View style={{ paddingHorizontal: 15, marginVertical: 8, marginBottom: 16 }}>
          <AdBanner unitId="ca-app-pub-3065572808298366/7436803122" />
        </View>
      );
    }

    return (
      <View style={{ flexDirection: 'row', paddingHorizontal: 15, gap: CARD_GAP, marginBottom: 14 }}>
        {item.items.map((station: Station) => {
          const isFavorite = favoriteSet.has(station.id);
          const isStationPlaying = playerState.isPlaying && playerState.currentStation?.id === station.id;
          const isLoading = playerState.isLoading && playerState.currentStation?.id === station.id;

          const handlePlayPause = async () => {
            if (isStationPlaying) {
              await pause();
            } else {
              recordClick(station.id);
              await playStation(station);
            }
          };

          return (
            <StationCard
              key={station.id}
              item={station}
              isFavorite={isFavorite}
              isStationPlaying={isStationPlaying}
              isLoading={isLoading}
              onPress={() => {
                if (debouncedSearch.trim()) saveRecentSearch(debouncedSearch);
                recordClick(station.id);
                router.push({ pathname: '/station-details', params: { id: station.id } });
              }}
              onToggleFavorite={() => handleToggleFavorite(station.id)}
              onPlayPause={handlePlayPause}
            />
          );
        })}
        {item.items.length < numColumns &&
          Array.from({ length: numColumns - item.items.length }).map((_, idx) => (
            <View key={`spacer-${idx}`} style={{ flex: 1 }} />
          ))}
      </View>
    );
  }, [
    favoriteSet,
    playerState.isPlaying,
    playerState.isLoading,
    playerState.currentStation?.id,
    router,
    handleToggleFavorite,
    pause,
    playStation,
    recordClick,
    numColumns,
    debouncedSearch,
    saveRecentSearch,
  ]);

  if (dataLoading) {
    return (
      <View
        style={[
          styles.container,
          { paddingTop: isLandscape ? insets.top + 10 : insets.top + 70 },
          isLandscape ? { marginLeft: 200 + Math.max(0, insets.left) } : {},
        ]}
      >
        <ActivityIndicator size="large" color="#a78bfa" style={{ marginTop: 40 }} />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <TopNavigation rightComponent={<LanguageDropdown />} />
      <View
        style={
          isLandscape
            ? { marginLeft: 200 + Math.max(0, insets.left), flex: 1, paddingTop: insets.top }
            : { flex: 1, width: '100%', paddingTop: insets.top + 60 }
        }
      >
        {/* Search Bar with Cross-Platform Clear Button */}
        <View style={styles.searchHeader}>
          <View style={styles.searchBarContainer}>
            <Ionicons name="search" size={18} color="#a78bfa" style={styles.searchLeadingIcon} />
            <TextInput
              style={styles.searchBar}
              placeholder={t('explore.searchPlaceholder')}
              placeholderTextColor="#71717a"
              value={search}
              onChangeText={setSearch}
              onSubmitEditing={() => saveRecentSearch(search)}
              returnKeyType="search"
              autoCorrect={false}
              autoCapitalize="none"
            />
            {search.length > 0 && (
              <TouchableOpacity
                onPress={() => {
                  setSearch('');
                  setDebouncedSearch('');
                }}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                style={styles.clearBtn}
              >
                <Ionicons name="close-circle" size={20} color="#71717a" />
              </TouchableOpacity>
            )}
          </View>

          {/* Quick Filter Chips */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipsRow}
          >
            {QUICK_FILTERS.map(chip => {
              const active = activeChip === chip.id;
              return (
                <TouchableOpacity
                  key={chip.id}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() => setActiveChip(chip.id)}
                  activeOpacity={0.8}
                >
                  {chip.icon && (
                    <Ionicons
                      name={chip.icon}
                      size={13}
                      color={active ? '#fff' : '#ef4444'}
                    />
                  )}
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {chip.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {/* Recent Searches (when search input is empty) */}
          {!search.trim() && recentSearches.length > 0 && (
            <View style={styles.recentRow}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.recentScroll}
              >
                <Ionicons name="time-outline" size={13} color="#71717a" style={{ marginRight: 2 }} />
                {recentSearches.map(term => (
                  <TouchableOpacity
                    key={term}
                    style={styles.recentPill}
                    onPress={() => {
                      setSearch(term);
                      setDebouncedSearch(term);
                    }}
                  >
                    <Text style={styles.recentPillText}>{term}</Text>
                  </TouchableOpacity>
                ))}
                <TouchableOpacity onPress={clearRecentSearches} style={{ paddingHorizontal: 4 }}>
                  <Text style={styles.clearRecentText}>Clear</Text>
                </TouchableOpacity>
              </ScrollView>
            </View>
          )}

          {/* Result Count + Sort Toggle */}
          <View style={styles.metaBar}>
            <Text style={styles.resultCount}>
              {filteredStations.length.toLocaleString()} {filteredStations.length === 1 ? 'station' : 'stations'}
            </Text>
            {!debouncedSearch.trim() && (
              <TouchableOpacity
                style={styles.sortButton}
                onPress={() => setSortMode(prev => (prev === 'popular' ? 'az' : 'popular'))}
                activeOpacity={0.75}
              >
                <Ionicons name="swap-vertical" size={14} color="#a78bfa" />
                <Text style={styles.sortButtonText}>
                  {sortMode === 'popular' ? 'Popular' : 'A–Z'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        <FlatList
          data={exploreData}
          keyExtractor={item => item.id}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{
            paddingBottom: 120,
            paddingTop: 4,
            paddingRight: isLandscape ? Math.max(0, insets.right) : 0,
            flexGrow: 1,
          }}
          renderItem={renderExploreItem}
          initialNumToRender={8}
          maxToRenderPerBatch={8}
          windowSize={5}
          removeClippedSubviews
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <Ionicons name="radio-outline" size={44} color="#52525b" />
              <Text style={styles.emptyTitle}>No stations found</Text>
              <Text style={styles.emptySubtitle}>
                {debouncedSearch.trim()
                  ? `No results match "${debouncedSearch.trim()}"`
                  : activeChip === 'favorites'
                    ? 'Tap the heart on any station to save it to Favorites.'
                    : 'Try adjusting your search or filter.'}
              </Text>
              {(debouncedSearch.trim() || activeChip !== 'all') && (
                <TouchableOpacity style={styles.emptyResetBtn} onPress={handleClearAll}>
                  <Text style={styles.emptyResetText}>Clear Filters</Text>
                </TouchableOpacity>
              )}
            </View>
          }
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: 'black',
  },
  searchHeader: {
    backgroundColor: 'black',
    paddingBottom: 8,
    zIndex: 10,
  },
  searchBarContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#18181b',
    marginHorizontal: 15,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 46,
    borderWidth: 1,
    borderColor: '#27272a',
  },
  searchLeadingIcon: {
    marginRight: 8,
  },
  searchBar: {
    flex: 1,
    color: '#fff',
    fontSize: 15,
    height: '100%',
  },
  clearBtn: {
    paddingLeft: 8,
  },
  chipsRow: {
    paddingHorizontal: 15,
    paddingTop: 10,
    gap: 8,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 18,
    backgroundColor: '#18181b',
    borderWidth: 1,
    borderColor: '#27272a',
  },
  chipActive: {
    backgroundColor: '#7c3aed',
    borderColor: '#a78bfa',
  },
  chipText: {
    color: '#d4d4d8',
    fontSize: 12,
    fontWeight: '700',
  },
  chipTextActive: {
    color: '#fff',
  },
  recentRow: {
    paddingTop: 8,
  },
  recentScroll: {
    paddingHorizontal: 15,
    alignItems: 'center',
    gap: 6,
  },
  recentPill: {
    backgroundColor: 'rgba(255,255,255,0.06)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  recentPillText: {
    color: '#a1a1aa',
    fontSize: 11,
    fontWeight: '600',
  },
  clearRecentText: {
    color: '#71717a',
    fontSize: 11,
    fontWeight: '600',
  },
  metaBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 2,
  },
  resultCount: {
    color: '#71717a',
    fontSize: 12,
    fontWeight: '600',
  },
  sortButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: 'rgba(167, 139, 250, 0.1)',
  },
  sortButtonText: {
    color: '#a78bfa',
    fontSize: 12,
    fontWeight: '700',
  },
  cardContainer: {
    backgroundColor: '#141418',
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#27272a',
  },
  cardContainerActive: {
    borderColor: '#a78bfa',
  },
  imageContainer: {
    width: '100%',
    backgroundColor: '#1c1c22',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
    position: 'relative',
  },
  stationLogo: {
    width: '100%',
    height: '100%',
  },
  floatingHeart: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  floatingPlay: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(124, 58, 237, 0.9)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  floatingPlayActive: {
    backgroundColor: '#a78bfa',
  },
  infoContainer: {
    padding: 11,
    minHeight: 74,
    justifyContent: 'space-between',
  },
  cardTitle: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
  },
  cardSubtitle: {
    color: '#a1a1aa',
    fontSize: 11,
    marginTop: 2,
  },
  cardMeta: {
    color: '#a78bfa',
    fontSize: 11,
    fontWeight: '600',
    marginTop: 4,
  },
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    paddingTop: 60,
  },
  emptyTitle: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '700',
    marginTop: 12,
  },
  emptySubtitle: {
    color: '#a1a1aa',
    fontSize: 13,
    textAlign: 'center',
    marginTop: 6,
  },
  emptyResetBtn: {
    marginTop: 18,
    backgroundColor: '#7c3aed',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
  },
  emptyResetText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 13,
  },
});
