import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useIsFocused } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import AdBanner from '../../components/AdBanner';
import HomeSkeleton from '../../components/HomeSkeleton';
import LanguageDropdown from '../../components/LanguageDropdown';
import TopNavigation from '../../components/TopNavigation';
import { Program, Station, useData } from '../../contexts/DataContext';
import { useAuth } from '../../contexts/AuthContext';
import { useCustomRadios } from '../../contexts/CustomRadioContext';
import { useFavorites } from '../../contexts/FavoritesContext';
import { useHistory } from '../../contexts/HistoryContext';
import { usePlayer } from '../../contexts/PlayerContext';
import { calculateProgramProgress, getCurrentProgram, getHaitiTime } from '../../utils/timeUtils';

const CARD_WIDTH = 152;
const CARD_MARGIN_RIGHT = 12;
const CARD_STRIDE = CARD_WIDTH + CARD_MARGIN_RIGHT;
const HERO_ROTATION_INTERVAL = 10000;
const HERO_MANUAL_TIMEOUT = 30000;
const FALLBACK_ICON = require('../../assets/images/app-icon-primary.png');

const DISCOVERY_CHIPS = [
  { id: 'news', label: 'News', icon: 'newspaper-outline' as const, query: 'news' },
  { id: 'kompa', label: 'Kompa', icon: 'musical-notes-outline' as const, query: 'kompa' },
  { id: 'gospel', label: 'Gospel', icon: 'heart-outline' as const, query: 'gospel' },
  { id: 'pop', label: 'Pop', icon: 'disc-outline' as const, query: 'pop' },
  { id: 'talk', label: 'Talk', icon: 'mic-outline' as const, query: 'talk' },
  { id: 'sports', label: 'Sports', icon: 'football-outline' as const, query: 'sports' },
  { id: 'haiti', label: 'Haiti', icon: 'globe-outline' as const, query: 'haiti' },
];

function getSafeUri(uri: any): string | null {
  if (typeof uri !== 'string') return null;
  const trimmed = uri.trim();
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined') return null;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  return `https://${trimmed}`;
}

interface CarouselCardProps {
  item: Station;
  isPlaying: boolean;
  isLoading: boolean;
  onOpenStation: (station: Station) => void;
  onQuickPlay: (station: Station) => void;
}

const CarouselCard = React.memo(function CarouselCard({
  item,
  isPlaying,
  isLoading,
  onOpenStation,
  onQuickPlay,
}: CarouselCardProps) {
  const [imgError, setImgError] = useState(false);
  const safeLogo = getSafeUri(item.logo);
  const subtitle = item.city || item.country || (item.tag && item.tag[0]) || item.frequency || '';

  return (
    <TouchableOpacity
      style={styles.stationCard}
      onPress={() => onOpenStation(item)}
      activeOpacity={0.85}
    >
      <View style={styles.stationArtBox}>
        <Image
          source={safeLogo && !imgError ? { uri: safeLogo } : FALLBACK_ICON}
          style={styles.thumbImage}
          contentFit="contain"
          cachePolicy="memory-disk"
          transition={150}
          onError={() => setImgError(true)}
        />
        <TouchableOpacity
          style={[styles.quickPlayBtn, isPlaying && styles.quickPlayBtnActive]}
          onPress={() => onQuickPlay(item)}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          activeOpacity={0.8}
        >
          {isLoading ? (
            <ActivityIndicator size="small" color="#fff" />
          ) : (
            <Ionicons
              name={isPlaying ? 'pause' : 'play'}
              size={14}
              color="#fff"
              style={isPlaying ? undefined : { marginLeft: 1.5 }}
            />
          )}
        </TouchableOpacity>
      </View>
      <Text style={styles.cardTitle} numberOfLines={1}>
        {item.name}
      </Text>
      {!!subtitle && (
        <Text style={styles.cardSubtitle} numberOfLines={1}>
          {subtitle}
        </Text>
      )}
    </TouchableOpacity>
  );
});

interface ProgramCardProps {
  item: Program;
  station?: Station;
  rank: number;
  onOpenProgram: (program: Program) => void;
}

const ProgramCard = React.memo(function ProgramCard({
  item,
  station,
  rank,
  onOpenProgram,
}: ProgramCardProps) {
  const [imgError, setImgError] = useState(false);
  const safeStationLogo = getSafeUri(station?.logo);
  const safePoster = getSafeUri(item.poster);
  const fallbackSource = safeStationLogo ? { uri: safeStationLogo } : FALLBACK_ICON;

  return (
    <TouchableOpacity
      style={styles.stationCard}
      onPress={() => onOpenProgram(item)}
      activeOpacity={0.85}
    >
      <View style={styles.stationArtBox}>
        <Text style={styles.rankNumberThumb}>{rank + 1}</Text>
        <Image
          source={safePoster && !imgError ? { uri: safePoster } : fallbackSource}
          style={styles.thumbImage}
          contentFit="contain"
          cachePolicy="memory-disk"
          transition={150}
          onError={() => setImgError(true)}
        />
      </View>
      <Text style={styles.cardTitle} numberOfLines={1}>
        {item.name}
      </Text>
      <Text style={styles.cardSubtitle} numberOfLines={1}>
        {station?.name || item.host || ''}
      </Text>
    </TouchableOpacity>
  );
});

type HomeSection =
  | { id: string; kind: 'custom-radios' }
  | { id: string; kind: 'stations'; title: string; data: Station[]; seeAllQuery?: string }
  | { id: string; kind: 'programs'; title: string; data: Program[] }
  | { id: string; kind: 'ad'; unitId: string };

export default function HomeScreenContent() {
  const { t } = useTranslation();
  const { isReady, stations, programs, recordClick, recordProgramClick } = useData();
  const { height: screenHeight, width: screenWidth } = useWindowDimensions();
  const isLandscape = screenWidth > screenHeight;
  const heroHeight = isLandscape ? screenHeight * 0.68 : Math.min(screenHeight * 0.44, 390);
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();

  const { user } = useAuth();
  const { customRadios, canUseCustomRadio } = useCustomRadios();
  const { favorites, toggleFavorite } = useFavorites();
  const { playStation, playCustomRadio, playerState, pause } = usePlayer();
  const { history } = useHistory();
  const router = useRouter();

  const [currentHeroIndex, setCurrentHeroIndex] = useState(0);
  const [selectedHero, setSelectedHero] = useState<{ station: Station; program?: Program | null } | null>(null);
  // Minute-level clock tick so "LIVE NOW" & hero progress bar stay accurate while open
  const [timeTick, setTimeTick] = useState(() => Math.floor(Date.now() / 60000));

  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  useEffect(() => {
    if (!isFocused) return;
    setTimeTick(Math.floor(Date.now() / 60000));
    const interval = setInterval(() => {
      setTimeTick(Math.floor(Date.now() / 60000));
    }, 60000);
    return () => clearInterval(interval);
  }, [isFocused]);

  // O(1) station lookup map shared by all sections
  const stationMap = useMemo(() => {
    const map = new Map<string, Station>();
    for (const s of stations) map.set(s.id, s);
    return map;
  }, [stations]);

  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);

  const liveNow = useMemo(() => {
    void timeTick; // Re-evaluate every minute
    const nowHaiti = getHaitiTime();
    const results: { program: Program; station: Station }[] = [];
    for (const p of programs) {
      const station = stationMap.get(p.stationId);
      if (!station) continue;
      if (getCurrentProgram([p], p.stationId, nowHaiti)) {
        results.push({ program: p, station });
        if (results.length >= 10) break;
      }
    }
    return results;
  }, [programs, stationMap, timeTick]);

  useEffect(() => {
    if (!isFocused || liveNow.length <= 1 || playerState.isPlaying || selectedHero) return;
    const timer = setInterval(() => {
      setCurrentHeroIndex(prev => (prev + 1) % liveNow.length);
    }, HERO_ROTATION_INTERVAL);
    return () => clearInterval(timer);
  }, [isFocused, liveNow.length, playerState.isPlaying, selectedHero]);

  useEffect(() => {
    if (!selectedHero) return;
    const timer = setTimeout(() => setSelectedHero(null), HERO_MANUAL_TIMEOUT);
    return () => clearTimeout(timer);
  }, [selectedHero]);

  const currentStationId = playerState.currentStation?.id ?? null;

  const featuredItem = useMemo(() => {
    void timeTick;
    if (selectedHero) return selectedHero;
    if (currentStationId) {
      const station = stationMap.get(currentStationId) ?? null;
      const program = station ? getCurrentProgram(programs, station.id) : null;
      return { station, program: program ?? null };
    }
    if (liveNow.length > 0) {
      const safeIndex = currentHeroIndex % liveNow.length;
      return liveNow[safeIndex];
    }
    if (stations.length === 0) return { station: null, program: null };
    return { station: stations[0], program: null };
  }, [selectedHero, liveNow, currentHeroIndex, currentStationId, stationMap, programs, stations, timeTick]);

  const heroProgress = useMemo(() => {
    void timeTick;
    if (!featuredItem?.program) return null;
    return calculateProgramProgress(featuredItem.program);
  }, [featuredItem?.program, timeTick]);

  // Single-pass station categorization (eliminates 8+ repeated scans over the catalog)
  const categorized = useMemo(() => {
    const news: Station[] = [];
    const faith: Station[] = [];
    const music: Station[] = [];
    const morning: Station[] = [];
    const midday: Station[] = [];
    const evening: Station[] = [];
    const lateNight: Station[] = [];

    for (const s of stations) {
      const desc = typeof s.description === 'string' ? s.description.toLowerCase() : '';
      const name = typeof s.name === 'string' ? s.name.toLowerCase() : '';
      const tags = Array.isArray(s.tag)
        ? s.tag.filter((x): x is string => typeof x === 'string').map(x => x.toLowerCase())
        : [];

      const isNews = tags.some(tg => tg.includes('news') || tg.includes('talk')) || desc.includes('news');
      if (isNews && news.length < 15) news.push(s);

      const isFaith =
        tags.some(tg =>
          tg.includes('gospel') ||
          tg.includes('christian') ||
          tg.includes('religious') ||
          tg.includes('worship') ||
          tg.includes('catholic')
        ) ||
        desc.includes('christian') ||
        desc.includes('gospel') ||
        desc.includes('evangelique') ||
        desc.includes('évangélique') ||
        name.includes('radio 4veh') ||
        name.includes('lumiere');
      if (isFaith && faith.length < 15) faith.push(s);

      const isMusic =
        tags.some(tg => tg.includes('pop') || tg.includes('music') || tg.includes('kompa') || tg.includes('jazz') || tg.includes('hip hop')) ||
        desc.includes('music') ||
        desc.includes('kompa');
      if (isMusic && music.length < 15) music.push(s);

      if (isNews && morning.length < 12) morning.push(s);
      if (tags.some(tg => tg.includes('pop') || tg.includes('hits') || tg.includes('kompa')) && midday.length < 12) {
        midday.push(s);
      }
      if (
        (desc.includes('entertainment') || tags.some(tg => tg.includes('kompa') || tg.includes('latin') || tg.includes('dance') || tg.includes('pop'))) &&
        evening.length < 12
      ) {
        evening.push(s);
      }
      if (
        (desc.includes('smooth') || tags.some(tg => tg.includes('chill') || tg.includes('jazz') || tg.includes('ambient') || tg.includes('classical'))) &&
        lateNight.length < 12
      ) {
        lateNight.push(s);
      }
    }

    const hours = new Date().getHours();
    let temporalTitle = t('home.morningBoost');
    let temporalData = morning;
    if (hours >= 11 && hours < 17) {
      temporalTitle = t('home.midDayMix');
      temporalData = midday.length > 0 ? midday : music.slice(0, 12);
    } else if (hours >= 17 && hours < 23) {
      temporalTitle = t('home.eveningVibes');
      temporalData = evening.length > 0 ? evening : music.slice(0, 12);
    } else if (hours >= 23 || hours < 6) {
      temporalTitle = t('home.lateNightRadio');
      temporalData = lateNight.length > 0 ? lateNight : music.slice(0, 12);
    }

    // Weighted popularity: favorites + listens
    const popular = [...stations]
      .sort((a, b) => ((b.favoriteCount || 0) * 3 + (b.clickCount || 0)) - ((a.favoriteCount || 0) * 3 + (a.clickCount || 0)))
      .slice(0, 15);

    const justAdded = [...stations]
      .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
      .slice(0, 15);

    return { news, faith, music, temporalTitle, temporalData, popular, justAdded };
  }, [stations, t]);

  const recentlyPlayed = useMemo(
    () => history.map(id => stationMap.get(id)).filter((s): s is Station => Boolean(s)),
    [history, stationMap]
  );

  const favoriteStations = useMemo(
    () => favorites.map(id => stationMap.get(id)).filter((s): s is Station => Boolean(s)),
    [favorites, stationMap]
  );

  const trendingShows = useMemo(
    () => [...programs].sort((a, b) => (b.clickCount || 0) - (a.clickCount || 0)).slice(0, 15),
    [programs]
  );

  // Build virtualized vertical section list (every section guarded by data.length > 0)
  const sections = useMemo<HomeSection[]>(() => {
    const list: HomeSection[] = [];

    if (recentlyPlayed.length > 0) {
      list.push({ id: 'recent', kind: 'stations', title: t('home.jumpBackIn'), data: recentlyPlayed });
    }

    // Custom Radios section (signed-in mixes carousel, or compact Sign-In promo for guests)
    list.push({ id: 'custom-radios', kind: 'custom-radios' });

    if (favoriteStations.length > 0) {
      list.push({ id: 'favorites', kind: 'stations', title: t('home.topMix'), data: favoriteStations });
    }
    if (categorized.popular.length > 0) {
      list.push({ id: 'popular', kind: 'stations', title: t('home.popularRadios'), data: categorized.popular, seeAllQuery: '' });
    }

    // Place first ad AFTER the first content row so users immediately see stations below the Hero
    list.push({ id: 'ad-1', kind: 'ad', unitId: 'ca-app-pub-3065572808298366/5880178874' });

    if (trendingShows.length > 0) {
      list.push({ id: 'trending', kind: 'programs', title: t('home.trendingShows'), data: trendingShows });
    }
    if (categorized.temporalData.length > 0) {
      list.push({ id: 'temporal', kind: 'stations', title: categorized.temporalTitle, data: categorized.temporalData });
    }
    if (categorized.news.length > 0) {
      list.push({ id: 'news', kind: 'stations', title: t('home.newsTalk'), data: categorized.news, seeAllQuery: 'news' });
    }

    list.push({ id: 'ad-2', kind: 'ad', unitId: 'ca-app-pub-3065572808298366/5880178874' });

    if (categorized.faith.length > 0) {
      list.push({ id: 'faith', kind: 'stations', title: t('home.inspirationalFaith'), data: categorized.faith, seeAllQuery: 'gospel' });
    }
    if (categorized.music.length > 0) {
      list.push({ id: 'music', kind: 'stations', title: t('home.globalMusicMix'), data: categorized.music, seeAllQuery: 'music' });
    }
    if (categorized.justAdded.length > 0) {
      list.push({ id: 'just-added', kind: 'stations', title: t('home.justAdded'), data: categorized.justAdded, seeAllQuery: '' });
    }

    return list;
  }, [recentlyPlayed, favoriteStations, categorized, trendingShows, t]);

  // Stable callbacks so React.memo on cards actually prevents re-renders
  const handleOpenStation = useCallback((station: Station) => {
    recordClick(station.id);
    router.push({ pathname: '/station-details', params: { id: station.id } });
  }, [recordClick, router]);

  const handleQuickPlay = useCallback(async (station: Station) => {
    if (playerState.currentStation?.id === station.id && playerState.isPlaying) {
      await pause();
    } else {
      recordClick(station.id);
      await playStation(station);
    }
  }, [playerState.currentStation?.id, playerState.isPlaying, pause, playStation, recordClick]);

  const handleOpenProgram = useCallback((program: Program) => {
    recordProgramClick(program.id);
    router.push({ pathname: '/program-details', params: { id: program.id } });
  }, [recordProgramClick, router]);

  const navigateToDetails = useCallback(() => {
    const { station, program } = featuredItem;
    if (program) {
      router.push({ pathname: '/program-details', params: { id: program.id } });
    } else if (station) {
      router.push({ pathname: '/station-details', params: { id: station.id } });
    }
  }, [featuredItem, router]);

  const handleSeeAll = useCallback((query?: string) => {
    router.push({ pathname: '/(tabs)/explore', params: query ? { q: query } : {} });
  }, [router]);

  const getCardLayout = useCallback((_data: any, index: number) => ({
    length: CARD_STRIDE,
    offset: CARD_STRIDE * index,
    index,
  }), []);

  const renderStationCard = useCallback(({ item }: { item: Station }) => {
    const isCurrent = playerState.currentStation?.id === item.id;
    return (
      <CarouselCard
        item={item}
        isPlaying={Boolean(isCurrent && playerState.isPlaying)}
        isLoading={Boolean(isCurrent && playerState.isLoading)}
        onOpenStation={handleOpenStation}
        onQuickPlay={handleQuickPlay}
      />
    );
  }, [playerState.currentStation?.id, playerState.isPlaying, playerState.isLoading, handleOpenStation, handleQuickPlay]);

  const renderProgramCard = useCallback(({ item, index }: { item: Program; index: number }) => (
    <ProgramCard
      item={item}
      rank={index}
      station={stationMap.get(item.stationId)}
      onOpenProgram={handleOpenProgram}
    />
  ), [stationMap, handleOpenProgram]);

  const heroArtSource = useMemo(() => {
    const poster = getSafeUri(featuredItem?.program?.poster);
    if (poster) return { uri: poster };
    const logo = getSafeUri(featuredItem?.station?.logo);
    if (logo) return { uri: logo };
    return FALLBACK_ICON;
  }, [featuredItem?.program?.poster, featuredItem?.station?.logo]);

  const isHeroPlaying = Boolean(
    featuredItem?.station &&
    playerState.isPlaying &&
    playerState.currentStation?.id === featuredItem.station.id
  );
  const isHeroLoading = Boolean(
    featuredItem?.station &&
    playerState.isLoading &&
    playerState.currentStation?.id === featuredItem.station.id
  );
  const isHeroFavorite = Boolean(featuredItem?.station && favoriteSet.has(featuredItem.station.id));

  const renderHeader = useCallback(() => (
    <View>
      {featuredItem?.station && (
        <TouchableOpacity
          style={[styles.heroContainer, { height: heroHeight }]}
          onPress={navigateToDetails}
          activeOpacity={0.92}
        >
          {/* Softly blurred ambient backdrop (fixes double-ghosted logo artifact) */}
          <Image
            source={heroArtSource}
            style={styles.heroImage}
            contentFit="cover"
            blurRadius={28}
            cachePolicy="memory-disk"
          />

          {/* Smooth multi-stop gradient into the black page canvas */}
          <LinearGradient
            colors={['rgba(0,0,0,0.25)', 'rgba(0,0,0,0.55)', '#000000']}
            locations={[0, 0.55, 1]}
            style={StyleSheet.absoluteFill}
          />

          {/* Crisp foreground station/program artwork */}
          <View style={styles.heroForegroundContainer}>
            <Image
              source={heroArtSource}
              style={styles.heroImageForeground}
              contentFit="contain"
              cachePolicy="memory-disk"
              transition={200}
            />
          </View>

          <View style={styles.heroContent}>
            <Text style={styles.heroTitle} numberOfLines={2}>
              {featuredItem.program ? featuredItem.program.name : (featuredItem.station?.name || 'Unknown')}
            </Text>

            <View style={styles.heroBadges}>
              <View style={[styles.badge, !featuredItem.program && styles.badgeRadio]}>
                <View style={styles.liveDot} />
                <Text style={styles.badgeText}>
                  {featuredItem.program ? t('home.liveNow') : t('home.liveRadio')}
                </Text>
              </View>
              <Text style={styles.heroMeta} numberOfLines={1}>
                {featuredItem.program
                  ? `${t('home.on')} ${featuredItem.station?.name || 'Radio'}`
                  : ([featuredItem.station?.city, featuredItem.station?.department, featuredItem.station?.country].filter(Boolean).join(', ') || 'Haiti')}
              </Text>
            </View>

            {/* Live program progress bar */}
            {heroProgress !== null && (
              <View style={styles.heroProgressTrack}>
                <View style={[styles.heroProgressFill, { width: `${Math.round(heroProgress * 100)}%` }]} />
              </View>
            )}

            <View style={styles.heroActions}>
              <TouchableOpacity
                style={styles.playButtonMain}
                onPress={() => featuredItem.station && handleQuickPlay(featuredItem.station)}
                activeOpacity={0.85}
              >
                {isHeroLoading ? (
                  <ActivityIndicator size="small" color="#000" />
                ) : (
                  <Ionicons name={isHeroPlaying ? 'pause' : 'play'} size={16} color="#000" />
                )}
                <Text style={styles.playButtonText}>
                  {isHeroPlaying ? t('home.pause') : t('home.listenLive')}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.infoButton}
                onPress={navigateToDetails}
                activeOpacity={0.85}
              >
                <Ionicons name="information-circle-outline" size={17} color="#fff" />
                <Text style={styles.infoButtonText}>{t('home.moreInfo')}</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.favoriteButtonHero}
                onPress={() => featuredItem.station && toggleFavorite(featuredItem.station.id)}
                activeOpacity={0.8}
              >
                <Ionicons
                  name={isHeroFavorite ? 'heart' : 'heart-outline'}
                  size={22}
                  color={isHeroFavorite ? '#ef4444' : '#fff'}
                />
              </TouchableOpacity>
            </View>

            {/* Subtle carousel pagination dots for rotating live shows */}
            {liveNow.length > 1 && !currentStationId && !selectedHero && (
              <View style={styles.heroDotsRow}>
                {liveNow.slice(0, 6).map((entry, idx) => (
                  <TouchableOpacity
                    key={entry.program.id}
                    onPress={() => setCurrentHeroIndex(idx)}
                    hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
                  >
                    <View
                      style={[
                        styles.heroDot,
                        idx === currentHeroIndex % liveNow.length && styles.heroDotActive,
                      ]}
                    />
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>
        </TouchableOpacity>
      )}

      {/* Quick Discovery Chips */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipsContainer}
      >
        {DISCOVERY_CHIPS.map(chip => (
          <TouchableOpacity
            key={chip.id}
            style={styles.chip}
            onPress={() => handleSeeAll(chip.query)}
            activeOpacity={0.8}
          >
            <Ionicons name={chip.icon} size={14} color="#a78bfa" />
            <Text style={styles.chipText}>{chip.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
    </View>
  ), [
    featuredItem,
    heroHeight,
    heroArtSource,
    heroProgress,
    isHeroPlaying,
    isHeroLoading,
    isHeroFavorite,
    liveNow,
    currentHeroIndex,
    currentStationId,
    selectedHero,
    navigateToDetails,
    handleQuickPlay,
    toggleFavorite,
    handleSeeAll,
    t,
  ]);

  const renderSection = useCallback(({ item }: { item: HomeSection }) => {
    if (item.kind === 'custom-radios') {
      if (!canUseCustomRadio) {
        return (
          <View style={styles.sectionBlock}>
            <TouchableOpacity
              style={styles.customRadioPromoCard}
              onPress={() => router.push('/login')}
              activeOpacity={0.88}
            >
              <LinearGradient
                colors={['rgba(124, 58, 237, 0.28)', 'rgba(30, 27, 75, 0.55)']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={StyleSheet.absoluteFill}
              />
              <View style={styles.customRadioPromoIcon}>
                <Ionicons name="radio" size={22} color="#a78bfa" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.customRadioPromoTitle}>Build Your Custom Radio</Text>
                <Text style={styles.customRadioPromoSub}>
                  Sign in to combine shows from different stations into one auto-switching radio.
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#a78bfa" />
            </TouchableOpacity>
          </View>
        );
      }

      return (
        <View style={styles.sectionBlock}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionTitle}>My Custom Radios</Text>
            <TouchableOpacity
              onPress={() => router.push('/custom-radio-editor')}
              style={styles.seeAllButton}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons name="add" size={16} color="#a78bfa" />
              <Text style={styles.seeAllText}>New</Text>
            </TouchableOpacity>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.carouselPadding}>
            {customRadios.map(mix => {
              const isMixPlaying = playerState.activeMix?.id === mix.id && playerState.isPlaying;
              return (
                <TouchableOpacity
                  key={mix.id}
                  style={styles.stationCard}
                  onPress={() => router.push({ pathname: '/custom-radio-details', params: { id: mix.id } })}
                  activeOpacity={0.85}
                >
                  <View style={[styles.customMixArtBox, { borderColor: mix.accentColor || '#7c3aed' }]}>
                    <LinearGradient
                      colors={[mix.accentColor || '#7c3aed', '#18181b']}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 1 }}
                      style={StyleSheet.absoluteFill}
                    />
                    <Ionicons name="radio" size={32} color="#fff" />
                    <TouchableOpacity
                      style={[styles.quickPlayBtn, isMixPlaying && styles.quickPlayBtnActive]}
                      onPress={() => (isMixPlaying ? pause() : playCustomRadio(mix))}
                    >
                      <Ionicons
                        name={isMixPlaying ? 'pause' : 'play'}
                        size={14}
                        color="#fff"
                        style={isMixPlaying ? undefined : { marginLeft: 1.5 }}
                      />
                    </TouchableOpacity>
                  </View>
                  <Text style={styles.cardTitle} numberOfLines={1}>{mix.name}</Text>
                  <Text style={styles.cardSubtitle} numberOfLines={1}>
                    {mix.items.length} {mix.items.length === 1 ? 'show' : 'shows'}
                  </Text>
                </TouchableOpacity>
              );
            })}

            <TouchableOpacity
              style={styles.stationCard}
              onPress={() => router.push('/custom-radio-editor')}
              activeOpacity={0.85}
            >
              <View style={styles.createMixBox}>
                <Ionicons name="add-circle-outline" size={32} color="#a78bfa" />
                <Text style={styles.createMixText}>Create Radio</Text>
              </View>
            </TouchableOpacity>
          </ScrollView>
        </View>
      );
    }

    if (item.kind === 'ad') {
      return (
        <View style={styles.adWrapper}>
          <AdBanner unitId={item.unitId} />
        </View>
      );
    }

    if (item.kind === 'programs') {
      return (
        <View style={styles.sectionBlock}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionTitle}>{item.title}</Text>
          </View>
          <FlatList
            data={item.data}
            keyExtractor={p => `trending-${p.id}`}
            renderItem={renderProgramCard}
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.carouselPadding}
            getItemLayout={getCardLayout}
            initialNumToRender={4}
            maxToRenderPerBatch={5}
            windowSize={3}
            nestedScrollEnabled
          />
        </View>
      );
    }

    return (
      <View style={styles.sectionBlock}>
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionTitle}>{item.title}</Text>
          {item.seeAllQuery !== undefined && (
            <TouchableOpacity
              onPress={() => handleSeeAll(item.seeAllQuery)}
              style={styles.seeAllButton}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Text style={styles.seeAllText}>See All</Text>
              <Ionicons name="chevron-forward" size={14} color="#a78bfa" />
            </TouchableOpacity>
          )}
        </View>
        <FlatList
          data={item.data}
          keyExtractor={s => `${item.id}-${s.id}`}
          renderItem={renderStationCard}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.carouselPadding}
          getItemLayout={getCardLayout}
          initialNumToRender={4}
          maxToRenderPerBatch={5}
          windowSize={3}
          nestedScrollEnabled
        />
      </View>
    );
  }, [renderStationCard, renderProgramCard, getCardLayout, handleSeeAll, user, customRadios, playerState.activeMix?.id, playerState.isPlaying, pause, playCustomRadio, router]);

  if (!isReady) {
    return <HomeSkeleton />;
  }

  return (
    <View style={styles.container}>
      <TopNavigation rightComponent={<LanguageDropdown />} />

      <FlatList
        data={sections}
        keyExtractor={item => item.id}
        renderItem={renderSection}
        ListHeaderComponent={renderHeader}
        showsVerticalScrollIndicator={false}
        initialNumToRender={4}
        maxToRenderPerBatch={4}
        windowSize={5}
        removeClippedSubviews
        contentContainerStyle={{
          paddingBottom: 140,
          paddingTop: isLandscape ? insets.top : insets.top + 56,
          paddingRight: isLandscape ? Math.max(0, insets.right) : 0,
        }}
        style={isLandscape ? { marginLeft: 200 + Math.max(0, insets.left) } : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: 'black',
  },
  heroContainer: {
    width: '100%',
    position: 'relative',
    overflow: 'hidden',
  },
  heroImage: {
    ...StyleSheet.absoluteFillObject,
    width: '100%',
    height: '100%',
    opacity: 0.7,
  },
  heroForegroundContainer: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    paddingTop: 24,
    paddingBottom: 145,
  },
  heroImageForeground: {
    width: '72%',
    height: '100%',
  },
  heroContent: {
    position: 'absolute',
    bottom: 14,
    left: 16,
    right: 16,
    zIndex: 10,
  },
  heroTitle: {
    color: '#fff',
    fontSize: 24,
    fontWeight: '900',
    marginBottom: 6,
    letterSpacing: -0.3,
  },
  heroBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#ef4444',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4,
    marginRight: 10,
  },
  badgeRadio: {
    backgroundColor: '#6d28d9',
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#fff',
  },
  badgeText: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  heroMeta: {
    flex: 1,
    color: 'rgba(255,255,255,0.88)',
    fontSize: 15,
    fontWeight: '600',
  },
  heroProgressTrack: {
    height: 3,
    width: '100%',
    backgroundColor: 'rgba(255,255,255,0.2)',
    borderRadius: 2,
    overflow: 'hidden',
    marginBottom: 12,
  },
  heroProgressFill: {
    height: '100%',
    backgroundColor: '#a78bfa',
    borderRadius: 2,
  },
  heroActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  playButtonMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#fff',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 8,
  },
  playButtonText: {
    color: '#000',
    fontWeight: '800',
    fontSize: 13,
    letterSpacing: 0.4,
  },
  infoButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  infoButtonText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 13,
  },
  favoriteButtonHero: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.12)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  heroDotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 12,
  },
  heroDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.3)',
  },
  heroDotActive: {
    width: 18,
    backgroundColor: '#a78bfa',
  },
  chipsContainer: {
    paddingHorizontal: 15,
    paddingTop: 10,
    paddingBottom: 6,
    gap: 8,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#18181b',
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.25)',
  },
  chipText: {
    color: '#f4f4f5',
    fontSize: 13,
    fontWeight: '600',
  },
  sectionBlock: {
    marginTop: 22,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 15,
    marginBottom: 12,
  },
  sectionTitle: {
    color: '#fff',
    fontSize: 19,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  seeAllButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  seeAllText: {
    color: '#a78bfa',
    fontSize: 13,
    fontWeight: '700',
  },
  carouselPadding: {
    paddingHorizontal: 15,
  },
  stationCard: {
    width: CARD_WIDTH,
    marginRight: CARD_MARGIN_RIGHT,
  },
  stationArtBox: {
    width: CARD_WIDTH,
    height: 104,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#18181b',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    padding: 10,
    position: 'relative',
  },
  thumbImage: {
    width: '100%',
    height: '100%',
  },
  quickPlayBtn: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(0,0,0,0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  quickPlayBtnActive: {
    backgroundColor: '#7c3aed',
    borderColor: '#a78bfa',
  },
  cardTitle: {
    color: '#f4f4f5',
    fontSize: 13,
    fontWeight: '700',
    marginTop: 7,
  },
  cardSubtitle: {
    color: '#a1a1aa',
    fontSize: 11,
    marginTop: 2,
  },
  rankNumberThumb: {
    position: 'absolute',
    left: 6,
    bottom: -14,
    fontSize: 64,
    fontWeight: '900',
    color: 'rgba(167,139,250,0.18)',
    zIndex: 0,
  },
  adWrapper: {
    paddingHorizontal: 15,
    marginTop: 22,
  },
  customRadioPromoCard: {
    marginHorizontal: 15,
    borderRadius: 16,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.35)',
  },
  customRadioPromoIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: 'rgba(124, 58, 237, 0.25)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  customRadioPromoTitle: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '800',
  },
  customRadioPromoSub: {
    color: '#d4d4d8',
    fontSize: 12,
    marginTop: 2,
    lineHeight: 17,
  },
  customMixArtBox: {
    width: CARD_WIDTH,
    height: 104,
    borderRadius: 12,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    position: 'relative',
  },
  createMixBox: {
    width: CARD_WIDTH,
    height: 104,
    borderRadius: 12,
    backgroundColor: '#141418',
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: 'rgba(167, 139, 250, 0.4)',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  createMixText: {
    color: '#a78bfa',
    fontSize: 12,
    fontWeight: '700',
  },
});
