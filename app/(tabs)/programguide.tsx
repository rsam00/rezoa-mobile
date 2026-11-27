import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Location from 'expo-location';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  SharedValue,
  scrollTo,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import AdBanner from '../../components/AdBanner';
import LanguageDropdown from '../../components/LanguageDropdown';
import TopNavigation from '../../components/TopNavigation';
import { Program, Station, useData } from '../../contexts/DataContext';
import { useFavorites } from '../../contexts/FavoritesContext';
import { usePlayer } from '../../contexts/PlayerContext';
import { getHaitiTime } from '../../utils/timeUtils';

const ReanimatedFlatList = Animated.createAnimatedComponent(FlatList);

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_SHORT = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const CELL_WIDTH = 180; // Wider cells so 30-min shows (90px) remain readable
const STATION_ROW_HEIGHT = 88;
const TIME_ROW_HEIGHT = 44;
const LEFT_COLUMN_WIDTH = 96;
const TOTAL_TIMELINE_WIDTH = 24 * CELL_WIDTH;
const FALLBACK_ICON = require('../../assets/images/app-icon-primary.png');

interface ProgramBlock {
  program: Program;
  startMinute: number;
  endMinute: number;
  duration: number;
  isCurrent: boolean;
}

function formatMinutes(totalMin: number): string {
  const clamped = totalMin >= 1440 ? 0 : totalMin;
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
}

function getBlocksForDay(programs: Program[], dayName: string, haiti: ReturnType<typeof getHaitiTime>): ProgramBlock[] {
  const normDay = dayName.toLowerCase().slice(0, 3);
  const blocks: ProgramBlock[] = [];

  const haitiDayNorm = haiti.day.toLowerCase().slice(0, 3);
  const isTargetDayHaitiToday = haitiDayNorm === normDay;
  const currentTotalMinutes = haiti.hours * 60 + haiti.minutes;

  for (const program of programs) {
    if (!Array.isArray(program.schedules)) continue;
    for (const sch of program.schedules) {
      const schDays = (sch.days || []).map(d => d.trim().toLowerCase().slice(0, 3));
      if (!schDays.includes(normDay)) continue;

      const [startH, startM = '0'] = (sch.startTime || '0:0').split(':');
      const [endH, endM = '0'] = (sch.endTime || '0:0').split(':');
      const start = parseInt(startH, 10) * 60 + parseInt(startM, 10);
      const end = parseInt(endH, 10) * 60 + parseInt(endM, 10);

      if (end > start) {
        blocks.push({ program, startMinute: start, endMinute: end, duration: end - start, isCurrent: false });
      } else if (end < start) {
        blocks.push({ program, startMinute: start, endMinute: 1440, duration: 1440 - start, isCurrent: false });
      }
    }
  }

  blocks.sort((a, b) => a.startMinute - b.startMinute);

  for (let i = 0; i < blocks.length - 1; i++) {
    const current = blocks[i];
    const next = blocks[i + 1];
    if (current.endMinute > next.startMinute) {
      current.endMinute = next.startMinute;
      current.duration = current.endMinute - current.startMinute;
    }
  }

  return blocks.filter(block => {
    if (block.duration <= 0) return false;
    block.isCurrent =
      isTargetDayHaitiToday &&
      currentTotalMinutes >= block.startMinute &&
      currentTotalMinutes < block.endMinute;
    return true;
  });
}

const GENRE_MAPPING: Record<string, string[]> = {
  Pop: ['pop', 'pop music', 'top 40', 'contemporary hits'],
  Rock: ['rock', 'hard rock', 'indie rock'],
  'Classic Rock': ['classic rock', 'classic hits'],
  'Alternative / Indie': ['alternative', 'alternative rock', 'indie', 'adult album alternative'],
  Country: ['country', 'classic country', 'americana'],
  Classical: ['classical', 'classical music'],
  'Jazz & Blues': ['jazz', 'smooth jazz', 'blues'],
  'Hip Hop & R&B': ['hip hop', 'hip-hop', 'hiphop', 'rap', 'rnb', 'r&b', 'soul', 'funk'],
  'Electronic & Dance': ['electronic', 'electronica', 'dance', 'house', 'disco'],
  'Chill & Ambient': ['chillout', 'ambient', 'downtempo', 'lounge'],
  'Latin & Caribbean': ['regional mexican', 'banda', 'reggae', 'kompa'],
  'Folk & Acoustic': ['folk', 'bluegrass'],
  'World Music': ['world music'],
  News: ['news', 'local news', 'information'],
  'Talk Radio': ['talk', 'talk radio', 'conservative talk', 'news talk'],
  Sports: ['sports', 'sport'],
  'Public Radio': ['public radio', 'npr', 'pri', 'bbc', 'apm'],
  'College & Community': ['community radio', 'college radio', 'university radio', 'freeform'],
  'Christian & Gospel': ['christian', 'christian contemporary', 'gospel', 'religious'],
  Oldies: ['oldies'],
  '60s': ['60s'],
  '70s': ['70s'],
  '80s': ['80s', "80's"],
  '90s': ['90s'],
  Holiday: ['christmas music', 'christmas'],
};

const GENRES = ['All', ...Object.keys(GENRE_MAPPING)];
type FilterType = 'Country' | 'Department' | 'City' | 'Genre' | null;

// ─── Hoisted Memoized Sub-Components (prevents unmount/remount on every tick) ──

const AnimatedEqualizer = React.memo(function AnimatedEqualizer() {
  const bar1 = useSharedValue(4);
  const bar2 = useSharedValue(4);
  const bar3 = useSharedValue(4);

  useEffect(() => {
    bar1.value = withRepeat(withSequence(withTiming(12, { duration: 400 }), withTiming(4, { duration: 400 })), -1, true);
    bar2.value = withDelay(200, withRepeat(withSequence(withTiming(14, { duration: 350 }), withTiming(4, { duration: 350 })), -1, true));
    bar3.value = withDelay(400, withRepeat(withSequence(withTiming(10, { duration: 300 }), withTiming(4, { duration: 300 })), -1, true));
  }, [bar1, bar2, bar3]);

  const style1 = useAnimatedStyle(() => ({ height: bar1.value }));
  const style2 = useAnimatedStyle(() => ({ height: bar2.value }));
  const style3 = useAnimatedStyle(() => ({ height: bar3.value }));

  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: 14, marginTop: 4 }}>
      <Animated.View style={[{ width: 3, backgroundColor: '#a78bfa', borderRadius: 2 }, style1]} />
      <Animated.View style={[{ width: 3, backgroundColor: '#a78bfa', borderRadius: 2 }, style2]} />
      <Animated.View style={[{ width: 3, backgroundColor: '#a78bfa', borderRadius: 2 }, style3]} />
    </View>
  );
});

interface StickyBlockContentProps {
  title: string;
  timeRange: string;
  blockLeft: number;
  blockWidth: number;
  isCurrent: boolean;
  scrollX: SharedValue<number>;
}

// Keeps long program titles visible at the left edge of the viewport while scrolling
const StickyBlockContent = React.memo(function StickyBlockContent({
  title,
  timeRange,
  blockLeft,
  blockWidth,
  isCurrent,
  scrollX,
}: StickyBlockContentProps) {
  const stickyStyle = useAnimatedStyle(() => {
    const maxShift = Math.max(0, blockWidth - 130);
    if (maxShift <= 0) return { transform: [{ translateX: 0 }] };
    const rawShift = scrollX.value - blockLeft;
    const clamped = Math.max(0, Math.min(rawShift, maxShift));
    return { transform: [{ translateX: clamped }] };
  });

  return (
    <Animated.View style={[styles.blockTextWrap, isCurrent && styles.blockTextWrapLive, stickyStyle]}>
      <Text style={styles.programName} numberOfLines={1}>
        {title}
      </Text>
      <Text style={styles.programTime} numberOfLines={1}>
        {timeRange}
      </Text>
    </Animated.View>
  );
});

interface UnscheduledRowProps {
  station: Station;
  isPlaying: boolean;
  scrollX: SharedValue<number>;
  viewportWidth: number;
  onTogglePlay: (station: Station) => void;
  onOpenStation: (stationId: string) => void;
}

// Replaces dead black rows with a sleek sticky "24/7 Live Radio" interactive bar
const UnscheduledLiveBar = React.memo(function UnscheduledLiveBar({
  station,
  isPlaying,
  scrollX,
  viewportWidth,
  onTogglePlay,
  onOpenStation,
}: UnscheduledRowProps) {
  const barWidth = Math.max(200, viewportWidth - 16);
  const stickyStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: scrollX.value + 8 }],
  }));

  return (
    <Animated.View style={[styles.unscheduledBar, { width: barWidth }, isPlaying && styles.unscheduledBarActive, stickyStyle]}>
      <TouchableOpacity
        style={styles.unscheduledTextArea}
        onPress={() => onOpenStation(station.id)}
        activeOpacity={0.8}
      >
        <View style={styles.unscheduledLiveRow}>
          <View style={[styles.miniDot, isPlaying && { backgroundColor: '#22c55e' }]} />
          <Text style={styles.unscheduledTitle} numberOfLines={1}>
            24/7 Live Radio
          </Text>
        </View>
        <Text style={styles.unscheduledMeta} numberOfLines={1}>
          {[station.city, station.country, station.frequency].filter(Boolean).join(' • ') || 'Tap to listen live'}
        </Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={[styles.livePlayButtonInline, isPlaying && styles.livePlayButtonActive]}
        onPress={() => onTogglePlay(station)}
        activeOpacity={0.8}
      >
        <Ionicons
          name={isPlaying ? 'pause' : 'play'}
          size={15}
          color="#fff"
          style={isPlaying ? undefined : { marginLeft: 1.5 }}
        />
      </TouchableOpacity>
    </Animated.View>
  );
});

interface ProgramRowProps {
  station: Station;
  blocks: ProgramBlock[];
  isPlaying: boolean;
  scrollX: SharedValue<number>;
  viewportWidth: number;
  onTogglePlay: (station: Station) => void;
  onOpenProgram: (programId: string) => void;
  onOpenStation: (stationId: string) => void;
}

const ProgramRow = React.memo(function ProgramRow({
  station,
  blocks,
  isPlaying,
  scrollX,
  viewportWidth,
  onTogglePlay,
  onOpenProgram,
  onOpenStation,
}: ProgramRowProps) {
  if (blocks.length === 0) {
    return (
      <View style={styles.programRow}>
        <UnscheduledLiveBar
          station={station}
          isPlaying={isPlaying}
          scrollX={scrollX}
          viewportWidth={viewportWidth}
          onTogglePlay={onTogglePlay}
          onOpenStation={onOpenStation}
        />
      </View>
    );
  }

  return (
    <View style={styles.programRow}>
      {blocks.map((block, i) => {
        const blockLeft = (block.startMinute / 60) * CELL_WIDTH;
        const blockWidth = Math.max(40, (block.duration / 60) * CELL_WIDTH - 4);
        const timeRange = `${formatMinutes(block.startMinute)} - ${formatMinutes(block.endMinute)}`;

        return (
          <TouchableOpacity
            key={`${block.program.id}-${i}`}
            activeOpacity={0.82}
            style={[
              styles.programBlock,
              {
                left: blockLeft,
                width: blockWidth,
                backgroundColor: block.isCurrent ? 'rgba(109, 40, 217, 0.24)' : '#18181b',
              },
              block.isCurrent && styles.currentProgramBlock,
            ]}
            onPress={() => onOpenProgram(block.program.id)}
          >
            <StickyBlockContent
              title={block.program.name}
              timeRange={timeRange}
              blockLeft={blockLeft}
              blockWidth={blockWidth}
              isCurrent={block.isCurrent}
              scrollX={scrollX}
            />
            {block.isCurrent && (
              <TouchableOpacity
                style={[styles.livePlayButton, isPlaying && styles.livePlayButtonActive]}
                onPress={() => onTogglePlay(station)}
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
              >
                <Ionicons
                  name={isPlaying ? 'pause' : 'play'}
                  size={14}
                  color="#fff"
                  style={isPlaying ? undefined : { marginLeft: 1.5 }}
                />
              </TouchableOpacity>
            )}
          </TouchableOpacity>
        );
      })}
    </View>
  );
});

// ─── Main Screen ──────────────────────────────────────────────────────────────

export default function ProgramGuideScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;
  const router = useRouter();
  const { playStation, playerState, pause } = usePlayer();
  const { stations, programs, loading: dataLoading, recordProgramClick } = useData();
  const { favorites } = useFavorites();
  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);

  const initialHaiti = useMemo(() => getHaitiTime(), []);
  const [selectedDay, setSelectedDay] = useState<number>(() => {
    const idx = DAY_NAMES.indexOf(initialHaiti.day);
    return idx >= 0 ? idx : new Date().getDay();
  });
  const [haitiNow, setHaitiNow] = useState(initialHaiti);

  const [selectedCountry, setSelectedCountry] = useState<string>('All');
  const [selectedDepartment, setSelectedDepartment] = useState<string>('All');
  const [selectedCity, setSelectedCity] = useState<string>('All');
  const [selectedGenre, setSelectedGenre] = useState<string>('All');
  const [scheduledOnly, setScheduledOnly] = useState<boolean>(false);
  const [favoritesOnly, setFavoritesOnly] = useState<boolean>(false);
  const [activeFilter, setActiveFilter] = useState<FilterType>(null);
  const [filterSearch, setFilterSearch] = useState<string>('');
  const [showFiltersMenu, setShowFiltersMenu] = useState(false);
  const [locationDetected, setLocationDetected] = useState(false);

  const todayIndex = useMemo(() => {
    const idx = DAY_NAMES.indexOf(haitiNow.day);
    return idx >= 0 ? idx : new Date().getDay();
  }, [haitiNow.day]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (selectedCountry !== 'All') count++;
    if (selectedDepartment !== 'All') count++;
    if (selectedCity !== 'All') count++;
    if (selectedGenre !== 'All') count++;
    if (scheduledOnly) count++;
    if (favoritesOnly) count++;
    return count;
  }, [selectedCountry, selectedDepartment, selectedCity, selectedGenre, scheduledOnly, favoritesOnly]);

  const availableCountries = useMemo(() => {
    const set = new Set<string>();
    stations.forEach(s => s.country && set.add(s.country));
    return ['All', ...Array.from(set).sort()];
  }, [stations]);

  const availableDepartments = useMemo(() => {
    const set = new Set<string>();
    stations.forEach(s => {
      if ((selectedCountry === 'All' || s.country === selectedCountry) && s.department) {
        set.add(s.department);
      }
    });
    return ['All', ...Array.from(set).sort()];
  }, [stations, selectedCountry]);

  const availableCities = useMemo(() => {
    const set = new Set<string>();
    stations.forEach(s => {
      if (
        (selectedCountry === 'All' || s.country === selectedCountry) &&
        (selectedDepartment === 'All' || s.department === selectedDepartment) &&
        s.city
      ) {
        set.add(s.city);
      }
    });
    return ['All', ...Array.from(set).sort()];
  }, [stations, selectedCountry, selectedDepartment]);

  useEffect(() => {
    if (dataLoading || stations.length === 0 || locationDetected) return;

    const detectLocation = async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status === 'granted') {
          const location = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low });
          const geocode = await Location.reverseGeocodeAsync({
            latitude: location.coords.latitude,
            longitude: location.coords.longitude,
          });

          if (geocode && geocode.length > 0) {
            const place = geocode[0];
            const userCountry = place.country;
            const userRegion = place.region;
            const userCity = place.city;

            if (userCountry && availableCountries.includes(userCountry)) {
              setSelectedCountry(userCountry);
              const validDepartments = new Set<string>();
              const validCities = new Set<string>();
              stations.forEach(s => {
                if (s.country === userCountry && s.department) validDepartments.add(s.department);
                if (s.country === userCountry && s.department === userRegion && s.city) validCities.add(s.city);
              });
              if (userRegion && validDepartments.has(userRegion)) setSelectedDepartment(userRegion);
              if (userCity && validCities.has(userCity)) setSelectedCity(userCity);
            }
            setLocationDetected(true);
            return;
          }
        }
      } catch {
        // Fallback to HTTPS IP geolocation below
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const response = await fetch('https://ipwho.is/', { signal: controller.signal });
        const data = await response.json();
        if (data.success && availableCountries.includes(data.country)) {
          setSelectedCountry(data.country);
          const validDepartments = new Set<string>();
          const validCities = new Set<string>();
          stations.forEach(s => {
            if (s.country === data.country && s.department) validDepartments.add(s.department);
            if (s.country === data.country && s.department === data.region && s.city) validCities.add(s.city);
          });
          if (data.region && validDepartments.has(data.region)) setSelectedDepartment(data.region);
          if (data.city && validCities.has(data.city)) setSelectedCity(data.city);
        }
      } catch {
        // Silent fallback to 'All'
      } finally {
        clearTimeout(timeout);
        setLocationDetected(true);
      }
    };

    detectLocation();
  }, [dataLoading, stations, availableCountries, locationDetected]);

  const handleResetFilters = () => {
    setSelectedCountry('All');
    setSelectedDepartment('All');
    setSelectedCity('All');
    setSelectedGenre('All');
    setScheduledOnly(false);
    setFavoritesOnly(false);
    setActiveFilter(null);
    setFilterSearch('');
  };

  const leftRef = useAnimatedRef<FlatList>();
  const rightRef = useAnimatedRef<FlatList>();
  const horizontalScrollRef = useAnimatedRef<Animated.ScrollView>();
  const dayScrollRef = useRef<ScrollView>(null);

  const isScrollingLeft = useSharedValue(false);
  const isScrollingRight = useSharedValue(false);
  const scrollX = useSharedValue(0);
  const currentLineX = useSharedValue(0);

  const timelineViewportWidth = Math.max(200, width - LEFT_COLUMN_WIDTH - (isLandscape ? 200 + Math.max(0, insets.left) : 0));

  useEffect(() => {
    currentLineX.value = (haitiNow.hours * 60 + haitiNow.minutes) * (CELL_WIDTH / 60);
  }, [haitiNow, currentLineX]);

  const horizontalScrollHandler = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollX.value = event.contentOffset.x;
    },
  });

  const liveDotStyle = useAnimatedStyle(() => {
    const isVisible =
      currentLineX.value >= scrollX.value &&
      currentLineX.value <= scrollX.value + timelineViewportWidth;
    return {
      opacity: withTiming(isVisible ? 1 : 0.35, { duration: 300 }),
    };
  });

  useEffect(() => {
    const interval = setInterval(() => setHaitiNow(getHaitiTime()), 30_000);
    return () => clearInterval(interval);
  }, []);

  const scrollToNow = useCallback(() => {
    const now = getHaitiTime();
    const idx = DAY_NAMES.indexOf(now.day);
    if (idx !== -1) {
      setSelectedDay(idx);
      dayScrollRef.current?.scrollTo({ x: Math.max(0, idx * 46 - 40), animated: true });
    }
    const currentMinutes = now.hours * 60 + now.minutes;
    const targetX = (currentMinutes / 60) * CELL_WIDTH - timelineViewportWidth * 0.35;
    horizontalScrollRef.current?.scrollTo({ x: Math.max(0, targetX), animated: true });
  }, [horizontalScrollRef, timelineViewportWidth]);

  useFocusEffect(
    useCallback(() => {
      if (!dataLoading) {
        const timer = setTimeout(scrollToNow, 250);
        return () => clearTimeout(timer);
      }
    }, [dataLoading, scrollToNow])
  );

  const programsByStation = useMemo(() => {
    const grouped: Record<string, Program[]> = {};
    for (const p of programs) {
      if (!grouped[p.stationId]) grouped[p.stationId] = [];
      grouped[p.stationId].push(p);
    }
    return grouped;
  }, [programs]);

  // Precompute schedule blocks once per day/tick instead of inside every row render
  const blocksByStation = useMemo(() => {
    const dayName = DAY_NAMES[selectedDay] || 'Sunday';
    const map: Record<string, ProgramBlock[]> = {};
    for (const stationId of Object.keys(programsByStation)) {
      map[stationId] = getBlocksForDay(programsByStation[stationId], dayName, haitiNow);
    }
    return map;
  }, [programsByStation, selectedDay, haitiNow]);

  const filteredStations = useMemo(() => {
    let active = stations.filter(s => s.name && s.streamUrl);
    if (selectedCountry !== 'All') active = active.filter(s => s.country === selectedCountry);
    if (selectedDepartment !== 'All') active = active.filter(s => s.department === selectedDepartment);
    if (selectedCity !== 'All') active = active.filter(s => s.city === selectedCity);
    if (selectedGenre !== 'All') {
      const mappedTags = GENRE_MAPPING[selectedGenre] || [selectedGenre.toLowerCase()];
      const genreLower = selectedGenre.toLowerCase();
      active = active.filter(s => {
        if (s.name.toLowerCase().includes(genreLower)) return true;
        if (s.tag && s.tag.length > 0) {
          const stationTags = s.tag.map(tg => tg.toLowerCase());
          return mappedTags.some(mapped => stationTags.includes(mapped) || stationTags.some(tg => tg.includes(mapped)));
        }
        return false;
      });
    }
    if (scheduledOnly) {
      active = active.filter(s => (blocksByStation[s.id]?.length ?? 0) > 0);
    }
    if (favoritesOnly) {
      active = active.filter(s => favoriteSet.has(s.id));
    }

    active.sort((a, b) => {
      const aHas = (blocksByStation[a.id]?.length ?? 0) > 0;
      const bHas = (blocksByStation[b.id]?.length ?? 0) > 0;
      if (aHas && !bHas) return -1;
      if (!aHas && bHas) return 1;

      const aScore = (a.favoriteCount || 0) * 3 + (a.clickCount || 0);
      const bScore = (b.favoriteCount || 0) * 3 + (b.clickCount || 0);
      if (bScore !== aScore) return bScore - aScore;

      return a.name.localeCompare(b.name);
    });

    return active;
  }, [stations, selectedCountry, selectedDepartment, selectedCity, selectedGenre, scheduledOnly, favoritesOnly, favoriteSet, blocksByStation]);

  const onLeftScroll = useAnimatedScrollHandler({
    onBeginDrag: () => { isScrollingLeft.value = true; isScrollingRight.value = false; },
    onEndDrag: () => { isScrollingLeft.value = false; },
    onMomentumBegin: () => { isScrollingLeft.value = true; isScrollingRight.value = false; },
    onMomentumEnd: () => { isScrollingLeft.value = false; },
    onScroll: (event) => {
      if (isScrollingLeft.value) {
        scrollTo(rightRef, 0, event.contentOffset.y, false);
      }
    },
  });

  const onRightScroll = useAnimatedScrollHandler({
    onBeginDrag: () => { isScrollingRight.value = true; isScrollingLeft.value = false; },
    onEndDrag: () => { isScrollingRight.value = false; },
    onMomentumBegin: () => { isScrollingRight.value = true; isScrollingLeft.value = false; },
    onMomentumEnd: () => { isScrollingRight.value = false; },
    onScroll: (event) => {
      if (isScrollingRight.value) {
        scrollTo(leftRef, 0, event.contentOffset.y, false);
      }
    },
  });

  const handleTogglePlay = useCallback(async (station: Station) => {
    if (playerState.isPlaying && playerState.currentStation?.id === station.id) {
      await pause();
    } else {
      await playStation(station);
    }
  }, [playerState.isPlaying, playerState.currentStation?.id, pause, playStation]);

  const handleOpenStation = useCallback((stationId: string) => {
    router.push({ pathname: '/station-details', params: { id: stationId } });
  }, [router]);

  const handleOpenProgram = useCallback((programId: string) => {
    recordProgramClick(programId);
    router.push({ pathname: '/program-details', params: { id: programId } });
  }, [recordProgramClick, router]);

  const getRowLayout = useCallback((_data: any, index: number) => ({
    length: STATION_ROW_HEIGHT,
    offset: STATION_ROW_HEIGHT * index,
    index,
  }), []);

  const renderLogoColumnItem = useCallback(({ item }: { item: Station }) => {
    const isPlaying = playerState.isPlaying && playerState.currentStation?.id === item.id;
    const logoUri = item.logo ? (item.logo.startsWith('http') ? item.logo : `https:${item.logo}`) : null;
    return (
      <View style={[styles.logoCell, isPlaying && styles.logoCellActive]}>
        <Pressable
          onPress={() => handleOpenStation(item.id)}
          style={({ pressed }) => [styles.logoContainer, pressed && { opacity: 0.7 }]}
        >
          <View style={styles.logoBox}>
            <Image
              source={logoUri ? { uri: logoUri } : FALLBACK_ICON}
              style={styles.logo}
              contentFit="contain"
              cachePolicy="memory-disk"
            />
          </View>
          {isPlaying ? (
            <AnimatedEqualizer />
          ) : (
            <Text style={styles.stationNameMini} numberOfLines={1}>
              {item.name}
            </Text>
          )}
        </Pressable>
      </View>
    );
  }, [playerState.isPlaying, playerState.currentStation?.id, handleOpenStation]);

  const renderTimelineRow = useCallback(({ item }: { item: Station }) => (
    <ProgramRow
      station={item}
      blocks={blocksByStation[item.id] || []}
      isPlaying={Boolean(playerState.isPlaying && playerState.currentStation?.id === item.id)}
      scrollX={scrollX}
      viewportWidth={timelineViewportWidth}
      onTogglePlay={handleTogglePlay}
      onOpenProgram={handleOpenProgram}
      onOpenStation={handleOpenStation}
    />
  ), [
    blocksByStation,
    playerState.isPlaying,
    playerState.currentStation?.id,
    scrollX,
    timelineViewportWidth,
    handleTogglePlay,
    handleOpenProgram,
    handleOpenStation,
  ]);

  if (dataLoading) {
    return (
      <View style={[styles.container, { paddingTop: insets.top }]}>
        <ActivityIndicator size="large" color="#a78bfa" style={{ marginTop: 40 }} />
      </View>
    );
  }

  const nowX = (haitiNow.hours * 60 + haitiNow.minutes) * (CELL_WIDTH / 60);
  const nowLabel = `${haitiNow.hours.toString().padStart(2, '0')}:${haitiNow.minutes.toString().padStart(2, '0')}`;
  const isViewingToday = selectedDay === todayIndex;

  return (
    <View style={styles.container}>
      <TopNavigation rightComponent={<LanguageDropdown />} />

      <View
        style={[
          { flex: 1 },
          isLandscape ? { marginLeft: 200 + Math.max(0, insets.left), paddingRight: Math.max(0, insets.right) } : {},
        ]}
      >
        <View
          style={[
            styles.headerContainer,
            { paddingTop: isLandscape ? Math.max(16, insets.top) : insets.top + 56, paddingHorizontal: isLandscape ? 32 : 16 },
          ]}
        >
          <Text style={styles.headerTitle}>{t('guide.title')}</Text>
          <Text style={styles.headerCount}>{filteredStations.length} stations</Text>
        </View>

        {/* Controls Strip: Filters (with badge) | Days | LIVE button */}
        <View style={styles.dayStripContainer}>
          <TouchableOpacity
            style={[styles.filtersButton, activeFilterCount > 0 && styles.filtersButtonActive]}
            onPress={() => setShowFiltersMenu(true)}
          >
            <Ionicons name="options-outline" size={16} color={activeFilterCount > 0 ? '#a78bfa' : '#d4d4d8'} />
            <Text style={[styles.filtersButtonText, activeFilterCount > 0 && { color: '#a78bfa' }]}>
              {t('guide.filters')}
            </Text>
            {activeFilterCount > 0 && (
              <View style={styles.filterBadge}>
                <Text style={styles.filterBadgeText}>{activeFilterCount}</Text>
              </View>
            )}
          </TouchableOpacity>

          <ScrollView
            ref={dayScrollRef}
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flex: 1 }}
            contentContainerStyle={styles.dayStrip}
          >
            {DAY_SHORT.map((day, i) => (
              <TouchableOpacity
                key={day}
                onPress={() => setSelectedDay(i)}
                style={[styles.dayTab, selectedDay === i && styles.activeDayTab]}
              >
                <Text style={[styles.dayText, selectedDay === i && styles.activeDayText]}>
                  {t(`days.${day.toLowerCase()}`)}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          <TouchableOpacity style={styles.liveNowButton} onPress={scrollToNow}>
            <Animated.View style={[styles.liveDot, liveDotStyle]} />
            <Text style={styles.liveNowText}>{t('guide.live')}</Text>
          </TouchableOpacity>
        </View>

        {/* 2D Synchronized EPG Grid */}
        <View style={{ flex: 1, flexDirection: 'row' }}>
          {/* Left Sticky Station Column */}
          <View style={{ width: LEFT_COLUMN_WIDTH }}>
            <View style={[styles.timeHeader, { height: TIME_ROW_HEIGHT }]}>
              <Text style={styles.tzLabel}>HT / EST</Text>
            </View>
            <ReanimatedFlatList
              ref={leftRef}
              data={filteredStations}
              extraData={`${playerState.currentStation?.id}-${playerState.isPlaying}`}
              keyExtractor={(item: any) => item.id}
              renderItem={renderLogoColumnItem as any}
              contentContainerStyle={{ paddingBottom: 110 }}
              showsVerticalScrollIndicator={false}
              scrollEventThrottle={16}
              onScroll={onLeftScroll}
              getItemLayout={getRowLayout}
              initialNumToRender={8}
              windowSize={5}
              maxToRenderPerBatch={6}
              removeClippedSubviews
            />
          </View>

          {/* Right Horizontal Timeline */}
          <Animated.ScrollView
            ref={horizontalScrollRef}
            horizontal
            showsHorizontalScrollIndicator={false}
            scrollEventThrottle={16}
            onScroll={horizontalScrollHandler}
          >
            <View style={{ width: TOTAL_TIMELINE_WIDTH }}>
              <View style={[styles.timeRow, { height: TIME_ROW_HEIGHT }]}>
                {HOURS.map(hour => (
                  <View key={hour} style={[styles.timeCell, { width: CELL_WIDTH }]}>
                    <Text style={styles.timeText}>{`${hour.toString().padStart(2, '0')}:00`}</Text>
                  </View>
                ))}
                {isViewingToday && (
                  <View style={[styles.nowTimePill, { left: Math.max(0, nowX - 22) }]}>
                    <Text style={styles.nowTimePillText}>{nowLabel}</Text>
                  </View>
                )}
              </View>

              <ReanimatedFlatList
                ref={rightRef}
                data={filteredStations}
                extraData={`${playerState.currentStation?.id}-${playerState.isPlaying}-${selectedDay}`}
                keyExtractor={(item: any) => item.id}
                renderItem={renderTimelineRow as any}
                contentContainerStyle={{ paddingBottom: 110 }}
                showsVerticalScrollIndicator={false}
                scrollEventThrottle={16}
                onScroll={onRightScroll}
                getItemLayout={getRowLayout}
                initialNumToRender={8}
                windowSize={5}
                maxToRenderPerBatch={6}
                removeClippedSubviews
              />
            </View>

            {/* Red "now" line — ONLY rendered on today's tab */}
            {isViewingToday && (
              <View
                pointerEvents="none"
                style={[styles.currentTimeIndicator, { left: nowX, top: TIME_ROW_HEIGHT }]}
              />
            )}
          </Animated.ScrollView>
        </View>

        {/* Single viewport-aligned AdBanner (replaces 4x banners per ad row inside horizontal scroll) */}
        <View style={[styles.bottomAdWrapper, { paddingBottom: Math.max(insets.bottom, 6) }]}>
          <AdBanner type="banner" unitId="ca-app-pub-3065572808298366/4531825225" />
        </View>
      </View>

      {/* Unified Filter Bottom Sheet (Main View + In-Sheet Searchable Drill-Down) */}
      <Modal
        visible={showFiltersMenu}
        animationType="slide"
        transparent
        onRequestClose={() => {
          if (activeFilter) {
            setActiveFilter(null);
            setFilterSearch('');
          } else {
            setShowFiltersMenu(false);
          }
        }}
      >
        <View style={styles.sheetOverlay}>
          <TouchableWithoutFeedback
            onPress={() => {
              setActiveFilter(null);
              setFilterSearch('');
              setShowFiltersMenu(false);
            }}
          >
            <View style={styles.modalBackdrop} />
          </TouchableWithoutFeedback>

          <View style={[styles.sheetContent, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
            <View style={styles.sheetHandle} />

            {!activeFilter ? (
              <>
                <View style={styles.sheetHeader}>
                  <Text style={styles.modalTitle}>{t('guide.filters')}</Text>
                  <TouchableOpacity
                    style={styles.sheetCloseBtn}
                    onPress={() => setShowFiltersMenu(false)}
                  >
                    <Ionicons name="close" size={20} color="#fff" />
                  </TouchableOpacity>
                </View>

                <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 460 }}>
                  {/* Quick Switches */}
                  <View style={styles.sheetCard}>
                    <View style={styles.toggleRow}>
                      <View style={{ flex: 1, paddingRight: 12 }}>
                        <Text style={styles.toggleTitle}>Scheduled Shows Only</Text>
                        <Text style={styles.toggleSub}>Hide 24/7 stations without show schedules</Text>
                      </View>
                      <Switch
                        value={scheduledOnly}
                        onValueChange={setScheduledOnly}
                        trackColor={{ false: '#3f3f46', true: '#7c3aed' }}
                        thumbColor="#fff"
                      />
                    </View>
                    <View style={[styles.toggleRow, { borderBottomWidth: 0 }]}>
                      <View style={{ flex: 1, paddingRight: 12 }}>
                        <Text style={styles.toggleTitle}>Favorites Only</Text>
                        <Text style={styles.toggleSub}>
                          {favorites.length > 0
                            ? `Show only your ${favorites.length} saved ${favorites.length === 1 ? 'station' : 'stations'}`
                            : 'No favorite stations saved yet'}
                        </Text>
                      </View>
                      <Switch
                        value={favoritesOnly}
                        onValueChange={setFavoritesOnly}
                        trackColor={{ false: '#3f3f46', true: '#7c3aed' }}
                        thumbColor="#fff"
                      />
                    </View>
                  </View>

                  {/* Country 1-Tap Chips */}
                  <View style={styles.sheetSection}>
                    <View style={styles.sheetSectionHeader}>
                      <Text style={styles.sheetSectionLabel}>{t('guide.country').toUpperCase()}</Text>
                      {availableCountries.length > 5 && (
                        <TouchableOpacity
                          onPress={() => {
                            setFilterSearch('');
                            setActiveFilter('Country');
                          }}
                        >
                          <Text style={styles.sheetMoreLink}>All ({availableCountries.length - 1}) ›</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                    <View style={styles.chipWrap}>
                      {['All', 'Haiti', 'USA', 'United States', 'France', 'Canada']
                        .filter(c => c === 'All' || availableCountries.includes(c))
                        .concat(
                          selectedCountry !== 'All' &&
                            !['Haiti', 'USA', 'United States', 'France', 'Canada'].includes(selectedCountry)
                            ? [selectedCountry]
                            : []
                        )
                        .map(country => {
                          const active = selectedCountry === country;
                          const label =
                            country === 'All'
                              ? t('guide.all')
                              : country === 'United States'
                                ? 'USA'
                                : country;
                          return (
                            <TouchableOpacity
                              key={country}
                              style={[styles.filterChip, active && styles.filterChipActive]}
                              onPress={() => {
                                setSelectedCountry(country);
                                setSelectedDepartment('All');
                                setSelectedCity('All');
                              }}
                              activeOpacity={0.8}
                            >
                              <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                                {label}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                    </View>
                  </View>

                  {/* Scoped Department & City Drill-Down (shown once a Country is selected) */}
                  {selectedCountry !== 'All' &&
                    (availableDepartments.length > 1 || availableCities.length > 1) && (
                      <View style={styles.sheetCard}>
                        {availableDepartments.length > 1 && (
                          <TouchableOpacity
                            style={[
                              styles.drillRow,
                              availableCities.length <= 1 && { borderBottomWidth: 0 },
                            ]}
                            onPress={() => {
                              setFilterSearch('');
                              setActiveFilter('Department');
                            }}
                            activeOpacity={0.75}
                          >
                            <View style={styles.drillRowLeft}>
                              <Ionicons name="map-outline" size={17} color="#a78bfa" />
                              <Text style={styles.drillLabel}>
                                {selectedCountry === 'United States' || selectedCountry === 'USA'
                                  ? t('guide.state')
                                  : t('guide.department')}
                              </Text>
                            </View>
                            <View style={styles.drillRowRight}>
                              <Text style={styles.drillValue} numberOfLines={1}>
                                {selectedDepartment === 'All' ? t('guide.all') : selectedDepartment}
                              </Text>
                              <Ionicons name="chevron-forward" size={16} color="#71717a" />
                            </View>
                          </TouchableOpacity>
                        )}
                        {availableCities.length > 1 && (
                          <TouchableOpacity
                            style={[styles.drillRow, { borderBottomWidth: 0 }]}
                            onPress={() => {
                              setFilterSearch('');
                              setActiveFilter('City');
                            }}
                            activeOpacity={0.75}
                          >
                            <View style={styles.drillRowLeft}>
                              <Ionicons name="location-outline" size={17} color="#a78bfa" />
                              <Text style={styles.drillLabel}>{t('guide.city')}</Text>
                            </View>
                            <View style={styles.drillRowRight}>
                              <Text style={styles.drillValue} numberOfLines={1}>
                                {selectedCity === 'All' ? t('guide.all') : selectedCity}
                              </Text>
                              <Ionicons name="chevron-forward" size={16} color="#71717a" />
                            </View>
                          </TouchableOpacity>
                        )}
                      </View>
                    )}

                  {/* Genre 1-Tap Chips */}
                  <View style={styles.sheetSection}>
                    <View style={styles.sheetSectionHeader}>
                      <Text style={styles.sheetSectionLabel}>{t('guide.genre').toUpperCase()}</Text>
                      {GENRES.length > 7 && (
                        <TouchableOpacity
                          onPress={() => {
                            setFilterSearch('');
                            setActiveFilter('Genre');
                          }}
                        >
                          <Text style={styles.sheetMoreLink}>More ›</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                    <View style={styles.chipWrap}>
                      {(() => {
                        const preferred = ['All', 'News', 'Kompa', 'Gospel', 'Pop', 'Sports', 'Talk'].filter(
                          g => g === 'All' || GENRES.includes(g)
                        );
                        const base = preferred.length >= 4 ? preferred : GENRES.slice(0, 7);
                        return selectedGenre !== 'All' && !base.includes(selectedGenre)
                          ? [...base, selectedGenre]
                          : base;
                      })()
                        .map(genre => {
                          const active = selectedGenre === genre;
                          return (
                            <TouchableOpacity
                              key={genre}
                              style={[styles.filterChip, active && styles.filterChipActive]}
                              onPress={() => setSelectedGenre(genre)}
                              activeOpacity={0.8}
                            >
                              <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                                {genre === 'All' ? t('guide.all') : genre}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                    </View>
                  </View>
                </ScrollView>

                {/* Live Result Count Footer */}
                <View style={styles.sheetFooter}>
                  {activeFilterCount > 0 && (
                    <TouchableOpacity style={styles.sheetResetBtn} onPress={handleResetFilters}>
                      <Text style={styles.sheetResetText}>Reset</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={styles.sheetApplyBtn}
                    onPress={() => setShowFiltersMenu(false)}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.sheetApplyText}>
                      Show {filteredStations.length}{' '}
                      {filteredStations.length === 1 ? 'Station' : 'Stations'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : (
              /* In-Sheet Searchable Sub-View (Country / Department / City / Genre) */
              <>
                <View style={styles.sheetHeader}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                    <TouchableOpacity
                      style={styles.sheetCloseBtn}
                      onPress={() => {
                        setActiveFilter(null);
                        setFilterSearch('');
                      }}
                    >
                      <Ionicons name="chevron-back" size={20} color="#fff" />
                    </TouchableOpacity>
                    <Text style={styles.modalTitle} numberOfLines={1}>
                      {t('guide.select')}{' '}
                      {activeFilter === 'Department' &&
                      (selectedCountry === 'USA' || selectedCountry === 'United States')
                        ? t('guide.state')
                        : t(`guide.${activeFilter.toLowerCase()}`)}
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={styles.sheetCloseBtn}
                    onPress={() => {
                      setActiveFilter(null);
                      setFilterSearch('');
                      setShowFiltersMenu(false);
                    }}
                  >
                    <Ionicons name="close" size={20} color="#fff" />
                  </TouchableOpacity>
                </View>

                <View style={styles.sheetSearchBox}>
                  <Ionicons name="search" size={16} color="#a78bfa" />
                  <TextInput
                    style={styles.sheetSearchInput}
                    placeholder={`Search ${activeFilter.toLowerCase()}...`}
                    placeholderTextColor="#71717a"
                    value={filterSearch}
                    onChangeText={setFilterSearch}
                    autoCorrect={false}
                  />
                  {filterSearch.length > 0 && (
                    <TouchableOpacity onPress={() => setFilterSearch('')}>
                      <Ionicons name="close-circle" size={18} color="#71717a" />
                    </TouchableOpacity>
                  )}
                </View>

                <FlatList
                  style={{ maxHeight: 380 }}
                  data={(
                    activeFilter === 'Country'
                      ? availableCountries
                      : activeFilter === 'Department'
                        ? availableDepartments
                        : activeFilter === 'City'
                          ? availableCities
                          : GENRES
                  ).filter(item => {
                    const q = filterSearch.trim().toLowerCase();
                    if (!q) return true;
                    const display = item === 'United States' ? 'usa united states' : item.toLowerCase();
                    return display.includes(q);
                  })}
                  keyExtractor={item => item}
                  renderItem={({ item }) => {
                    const isSelected =
                      (activeFilter === 'Country' && selectedCountry === item) ||
                      (activeFilter === 'Department' && selectedDepartment === item) ||
                      (activeFilter === 'City' && selectedCity === item) ||
                      (activeFilter === 'Genre' && selectedGenre === item);

                    return (
                      <TouchableOpacity
                        style={styles.subOptionRow}
                        onPress={() => {
                          if (activeFilter === 'Country') {
                            setSelectedCountry(item);
                            setSelectedDepartment('All');
                            setSelectedCity('All');
                          } else if (activeFilter === 'Department') {
                            setSelectedDepartment(item);
                            setSelectedCity('All');
                          } else if (activeFilter === 'City') {
                            setSelectedCity(item);
                          } else if (activeFilter === 'Genre') {
                            setSelectedGenre(item);
                          }
                          setActiveFilter(null);
                          setFilterSearch('');
                        }}
                      >
                        <Text
                          style={[
                            styles.modalOptionText,
                            isSelected && { color: '#a78bfa', fontWeight: '700' },
                          ]}
                        >
                          {item === 'All' ? t('guide.all') : item === 'United States' ? 'USA' : item}
                        </Text>
                        {isSelected && <Ionicons name="checkmark" size={18} color="#a78bfa" />}
                      </TouchableOpacity>
                    );
                  }}
                />
              </>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'black' },
  headerContainer: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingBottom: 10,
  },
  headerTitle: {
    fontSize: 26,
    fontWeight: '800',
    color: '#fff',
    letterSpacing: -0.3,
  },
  headerCount: {
    fontSize: 12,
    color: '#a1a1aa',
    fontWeight: '600',
  },
  dayStripContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#27272a',
    backgroundColor: 'black',
  },
  filtersButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRightWidth: 1,
    borderRightColor: '#27272a',
  },
  filtersButtonActive: {
    backgroundColor: 'rgba(167, 139, 250, 0.08)',
  },
  filtersButtonText: { color: '#d4d4d8', fontWeight: '700', fontSize: 12 },
  filterBadge: {
    backgroundColor: '#7c3aed',
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  filterBadgeText: { color: '#fff', fontSize: 10, fontWeight: '800' },
  dayStrip: { paddingLeft: 14, paddingRight: 10, paddingVertical: 10, gap: 14 },
  dayTab: { paddingBottom: 4, paddingHorizontal: 2 },
  activeDayTab: { borderBottomWidth: 2, borderBottomColor: '#a78bfa' },
  dayText: { color: '#a1a1aa', fontWeight: '700', fontSize: 12 },
  activeDayText: { color: '#fff' },
  liveNowButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255,255,255,0.08)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    marginLeft: 6,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#ef4444',
  },
  liveNowText: { color: '#fff', fontWeight: '800', fontSize: 11, letterSpacing: 0.4 },
  timeHeader: {
    backgroundColor: '#09090b',
    borderRightWidth: 1,
    borderBottomWidth: 1,
    borderColor: '#27272a',
    justifyContent: 'center',
    alignItems: 'center',
  },
  tzLabel: {
    color: '#71717a',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  logoCell: {
    height: STATION_ROW_HEIGHT,
    width: LEFT_COLUMN_WIDTH,
    justifyContent: 'center',
    alignItems: 'center',
    borderRightWidth: 1,
    borderBottomWidth: 1,
    borderColor: '#27272a',
    backgroundColor: '#09090b',
    paddingHorizontal: 6,
  },
  logoCellActive: {
    backgroundColor: 'rgba(124, 58, 237, 0.14)',
  },
  logoContainer: { alignItems: 'center', gap: 4, width: '100%' },
  logoBox: {
    width: 68,
    height: 44,
    borderRadius: 6,
    backgroundColor: '#18181b',
    padding: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  logo: { width: '100%', height: '100%' },
  stationNameMini: { color: '#d4d4d8', fontSize: 10, fontWeight: '600', textAlign: 'center' },
  timeRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#27272a',
    backgroundColor: '#09090b',
    position: 'relative',
  },
  timeCell: {
    justifyContent: 'center',
    paddingLeft: 8,
    borderLeftWidth: 1,
    borderLeftColor: 'rgba(255,255,255,0.06)',
  },
  timeText: { color: '#a1a1aa', fontSize: 12, fontWeight: '700' },
  nowTimePill: {
    position: 'absolute',
    bottom: 6,
    backgroundColor: '#ef4444',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    zIndex: 20,
  },
  nowTimePillText: {
    color: '#fff',
    fontSize: 10,
    fontWeight: '800',
  },
  programRow: {
    height: STATION_ROW_HEIGHT,
    width: TOTAL_TIMELINE_WIDTH,
    borderBottomWidth: 1,
    borderBottomColor: '#27272a',
    position: 'relative',
    justifyContent: 'center',
  },
  programBlock: {
    position: 'absolute',
    top: 6,
    bottom: 6,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#27272a',
    overflow: 'hidden',
  },
  currentProgramBlock: {
    borderColor: '#a78bfa',
    borderWidth: 1.5,
  },
  blockTextWrap: {
    maxWidth: '100%',
  },
  blockTextWrapLive: {
    paddingRight: 36,
  },
  programName: { color: '#fff', fontSize: 13, fontWeight: '700' },
  programTime: { color: '#a1a1aa', fontSize: 11, marginTop: 3 },
  livePlayButton: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    backgroundColor: '#7c3aed',
    width: 28,
    height: 28,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  livePlayButtonInline: {
    backgroundColor: 'rgba(124, 58, 237, 0.85)',
    width: 30,
    height: 30,
    borderRadius: 15,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 10,
  },
  livePlayButtonActive: {
    backgroundColor: '#a78bfa',
  },
  unscheduledBar: {
    height: STATION_ROW_HEIGHT - 14,
    borderRadius: 10,
    backgroundColor: '#121216',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
  },
  unscheduledBarActive: {
    backgroundColor: 'rgba(109, 40, 217, 0.2)',
    borderColor: '#a78bfa',
  },
  unscheduledTextArea: {
    flex: 1,
    justifyContent: 'center',
  },
  unscheduledLiveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  miniDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#a78bfa',
  },
  unscheduledTitle: {
    color: '#e4e4e7',
    fontSize: 13,
    fontWeight: '700',
  },
  unscheduledMeta: {
    color: '#71717a',
    fontSize: 11,
    marginTop: 2,
  },
  currentTimeIndicator: {
    position: 'absolute',
    bottom: 0,
    width: 2,
    backgroundColor: '#ef4444',
    zIndex: 999,
    elevation: 999,
  },
  bottomAdWrapper: {
    paddingHorizontal: 12,
    paddingTop: 4,
    backgroundColor: '#000',
    borderTopWidth: 1,
    borderTopColor: '#27272a',
  },
  sheetOverlay: { flex: 1, justifyContent: 'flex-end' },
  modalBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.68)' },
  sheetContent: {
    backgroundColor: '#121218',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 18,
    paddingTop: 10,
    width: '100%',
    maxWidth: 540,
    alignSelf: 'center',
    borderTopWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  sheetHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#3f3f46',
    alignSelf: 'center',
    marginBottom: 12,
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  sheetCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#1f1f28',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalTitle: { color: '#fff', fontSize: 18, fontWeight: '800' },
  sheetCard: {
    backgroundColor: '#181820',
    borderRadius: 14,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: '#27272a',
    marginBottom: 16,
  },
  toggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)',
  },
  toggleTitle: { color: '#fff', fontSize: 14, fontWeight: '700' },
  toggleSub: { color: '#a1a1aa', fontSize: 11, marginTop: 2 },
  sheetSection: { marginBottom: 16 },
  sheetSectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  sheetSectionLabel: { color: '#71717a', fontSize: 11, fontWeight: '900', letterSpacing: 1.4 },
  sheetMoreLink: { color: '#a78bfa', fontSize: 12, fontWeight: '700' },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  filterChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#181820',
    borderWidth: 1,
    borderColor: '#27272a',
  },
  filterChipActive: {
    backgroundColor: '#7c3aed',
    borderColor: '#7c3aed',
  },
  filterChipText: { color: '#d4d4d8', fontSize: 13, fontWeight: '600' },
  filterChipTextActive: { color: '#fff', fontWeight: '700' },
  drillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)',
  },
  drillRowLeft: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  drillRowRight: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '55%' },
  drillLabel: { color: '#fff', fontSize: 14, fontWeight: '600' },
  drillValue: { color: '#a78bfa', fontSize: 13, fontWeight: '700' },
  sheetFooter: {
    flexDirection: 'row',
    gap: 10,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.08)',
  },
  sheetResetBtn: {
    paddingHorizontal: 18,
    height: 48,
    borderRadius: 12,
    backgroundColor: '#1f1f28',
    borderWidth: 1,
    borderColor: '#3f3f46',
    justifyContent: 'center',
    alignItems: 'center',
  },
  sheetResetText: { color: '#e4e4e7', fontSize: 14, fontWeight: '700' },
  sheetApplyBtn: {
    flex: 1,
    height: 48,
    borderRadius: 12,
    backgroundColor: '#7c3aed',
    justifyContent: 'center',
    alignItems: 'center',
  },
  sheetApplyText: { color: '#fff', fontSize: 14, fontWeight: '800' },
  sheetSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#181820',
    borderWidth: 1,
    borderColor: '#27272a',
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 42,
    marginBottom: 10,
  },
  sheetSearchInput: { flex: 1, color: '#fff', fontSize: 14 },
  subOptionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)',
  },
  modalOptionText: { color: '#fff', fontSize: 15 },
});
