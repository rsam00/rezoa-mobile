import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Linking,
  Pressable,
  SafeAreaView,
  ScrollView,
  Share,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import LanguageDropdown from '../components/LanguageDropdown';
import TopNavigation from '../components/TopNavigation';
import { useContributions } from '../contexts/ContributionsContext';
import { useData } from '../contexts/DataContext';
import { useFavorites } from '../contexts/FavoritesContext';
import { usePlayer } from '../contexts/PlayerContext';
import { isSafeStreamUrl } from '../lib/edgeStreamClient';
import { calculateProgramProgress, getCurrentProgram, getHaitiTime } from '../utils/timeUtils';

const FALLBACK_ICON = require('../assets/images/app-icon-primary.png');

type AnimatedCardProps = React.PropsWithChildren<{
  onPress: () => void;
  style?: any;
}>;

// Fixed: destructure `style` out so it is NOT applied to both Pressable and Animated.View (no double box)
function AnimatedCard({ children, onPress, style }: AnimatedCardProps) {
  const scale = useRef(new Animated.Value(1)).current;
  return (
    <Pressable
      onPressIn={() => Animated.spring(scale, { toValue: 0.98, useNativeDriver: true }).start()}
      onPressOut={() => Animated.spring(scale, { toValue: 1, useNativeDriver: true }).start()}
      onPress={onPress}
    >
      <Animated.View style={[style, { transform: [{ scale }] }]}>{children}</Animated.View>
    </Pressable>
  );
}

function formatDaysLabel(days?: string[]): string {
  if (!Array.isArray(days) || days.length === 0) return '';
  if (days.length === 7) return 'Daily';
  const norm = days.map(d => d.trim().slice(0, 3));
  const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  if (norm.length === 5 && weekdays.every(w => norm.some(n => n.toLowerCase() === w.toLowerCase()))) {
    return 'Mon–Fri';
  }
  if (norm.length === 6 && !norm.some(n => n.toLowerCase() === 'sun')) {
    return 'Mon–Sat';
  }
  return norm.join(', ');
}

function parseStartMinutes(prog: any): number {
  const start = prog?.schedules?.[0]?.startTime;
  if (typeof start !== 'string') return 9999;
  const [h, m = '0'] = start.split(':');
  return (parseInt(h, 10) || 0) * 60 + (parseInt(m, 10) || 0);
}

const ProgramCard = React.memo(function ProgramCard({
  item,
  isLiveNow,
  onPress,
  fallbackLogo,
}: {
  item: any;
  isLiveNow: boolean;
  onPress: () => void;
  fallbackLogo: any;
}) {
  const [imgError, setImgError] = useState(false);
  const firstSch = item.schedules?.[0];
  const daysText = formatDaysLabel(firstSch?.days);
  const timeText = firstSch ? `${firstSch.startTime} - ${firstSch.endTime}` : '';
  const scheduleSummary = [daysText, timeText].filter(Boolean).join(' • ');

  return (
    <AnimatedCard
      style={[styles.programCard, isLiveNow && styles.programCardLive]}
      onPress={onPress}
    >
      <View style={styles.programPoster}>
        <Image
          source={item.poster && !imgError ? { uri: item.poster } : fallbackLogo}
          style={{ width: '100%', height: '100%' }}
          contentFit="contain"
          cachePolicy="memory-disk"
          transition={150}
          onError={() => setImgError(true)}
        />
      </View>

      <View style={styles.programInfo}>
        <View style={styles.programNameRow}>
          <Text style={styles.programName} numberOfLines={1}>
            {item.name}
          </Text>
          {isLiveNow && (
            <View style={styles.liveBadge}>
              <Text style={styles.liveBadgeText}>LIVE</Text>
            </View>
          )}
          {item.status === 'pending' && (
            <View style={[styles.liveBadge, { backgroundColor: '#fbbf24' }]}>
              <Text style={[styles.liveBadgeText, { color: '#000' }]}>PENDING</Text>
            </View>
          )}
        </View>

        {!!scheduleSummary && (
          <Text style={styles.programTime} numberOfLines={1}>
            {scheduleSummary}
          </Text>
        )}

        {!!item.host && (
          <Text style={styles.programHost} numberOfLines={1}>
            Host: {item.host}
          </Text>
        )}
      </View>

      <Ionicons name="chevron-forward" size={18} color="#71717a" />
    </AnimatedCard>
  );
});

export default function StationDetailsScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const isLandscape = screenWidth > screenHeight;
  const { id } = useLocalSearchParams();
  const stationId = Array.isArray(id) ? id[0] : id;
  const { stations, getProgramsForStation, recordClick, recordProgramClick } = useData();
  const { getContributionsForStation } = useContributions();
  const { favorites, toggleFavorite } = useFavorites();
  const { playerState, playStation, pause } = usePlayer();
  const router = useRouter();

  const [scheduleFilter, setScheduleFilter] = useState<'all' | 'today'>('all');

  const station = useMemo(
    () => stations.find(s => s.id === stationId),
    [stations, stationId]
  );

  useEffect(() => {
    if (station) {
      recordClick(station.id);
    }
  }, [station, recordClick]);

  const haitiNow = useMemo(() => getHaitiTime(), []);

  const stationPrograms = useMemo(() => {
    if (!stationId) return [];
    const localContribs = getContributionsForStation(stationId);
    const staticProgs = getProgramsForStation(stationId);
    const merged = [...localContribs, ...staticProgs];

    const todayLower = haitiNow.day.toLowerCase();

    const withLive = merged.map(prog => ({
      prog,
      isLiveNow: Boolean(getCurrentProgram([prog as any], stationId, haitiNow)),
      airsToday: Array.isArray(prog.schedules) && prog.schedules.some((sch: any) =>
        Array.isArray(sch.days) && sch.days.some((d: string) => d.trim().toLowerCase() === todayLower)
      ),
      startMin: parseStartMinutes(prog),
    }));

    // Sort: LIVE first, then chronologically by startTime
    withLive.sort((a, b) => {
      if (a.isLiveNow && !b.isLiveNow) return -1;
      if (!a.isLiveNow && b.isLiveNow) return 1;
      return a.startMin - b.startMin;
    });

    return withLive;
  }, [stationId, getContributionsForStation, getProgramsForStation, haitiNow]);

  const liveProgramEntry = useMemo(
    () => stationPrograms.find(entry => entry.isLiveNow) ?? null,
    [stationPrograms]
  );

  const liveProgress = useMemo(
    () => (liveProgramEntry ? calculateProgramProgress(liveProgramEntry.prog as any) : 0),
    [liveProgramEntry]
  );

  const visiblePrograms = useMemo(() => {
    if (scheduleFilter === 'today') {
      return stationPrograms.filter(entry => entry.airsToday || entry.isLiveNow);
    }
    return stationPrograms;
  }, [stationPrograms, scheduleFilter]);

  const isFavorite = Boolean(station && favorites.includes(station.id));
  const isStationPlaying = Boolean(station && playerState.isPlaying && playerState.currentStation?.id === station.id);
  const isStationLoading = Boolean(station && playerState.isLoading && playerState.currentStation?.id === station.id);

  const handleShare = async () => {
    if (!station) return;
    try {
      await Share.share({
        message: `Listen to ${station.name}${station.frequency ? ` (${station.frequency})` : ''} live on Rezoa Radio!`,
      });
    } catch {
      // User dismissed share sheet
    }
  };

  const handleOpenWebsite = async () => {
    if (!station?.website) return;
    const url = station.website.startsWith('http') ? station.website : `https://${station.website}`;
    if (isSafeStreamUrl(url)) {
      await Linking.openURL(url).catch(() => {});
    }
  };

  if (!station) {
    return (
      <SafeAreaView style={styles.container}>
        <TouchableOpacity style={styles.backButtonInline} onPress={() => router.back()}>
          <Ionicons name="arrow-back" size={24} color="white" />
          <Text style={styles.backButtonText}>Back</Text>
        </TouchableOpacity>
        <Text style={[styles.stationName, { marginTop: 40, textAlign: 'center' }]}>Station not found</Text>
      </SafeAreaView>
    );
  }

  const logoSource = station.logo
    ? { uri: station.logo.startsWith('http') ? station.logo : `https:${station.logo}` }
    : FALLBACK_ICON;

  const hasTags = Array.isArray(station.tag) && station.tag.length > 0;
  const locationText = [station.city, station.department, station.country].filter(Boolean).join(', ');

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ headerShown: false }} />
      <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />

      {isLandscape && <TopNavigation />}

      <View
        style={[
          styles.floatingHeader,
          { top: Math.max(insets.top, 15) },
          isLandscape ? { left: 200 + Math.max(insets.left, 15) } : { left: Math.max(insets.left, 15) },
        ]}
      >
        <TouchableOpacity style={styles.floatingBackButton} onPress={() => router.back()}>
          <BlurView intensity={40} tint="dark" style={StyleSheet.absoluteFill} />
          <Ionicons name="chevron-back" size={24} color="#fff" />
        </TouchableOpacity>
      </View>

      {!isLandscape && (
        <View
          style={[
            styles.floatingHeader,
            { top: Math.max(insets.top, 15), left: undefined, right: Math.max(insets.right, 15) },
          ]}
        >
          <LanguageDropdown />
        </View>
      )}

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        style={isLandscape ? { marginLeft: 200 + Math.max(0, insets.left) } : undefined}
      >
        {/* Compact, well-proportioned Hero */}
        <View style={[styles.heroSection, { paddingTop: Math.max(insets.top, 20) + 64 }]}>
          <Image
            source={logoSource}
            style={styles.heroBg}
            blurRadius={24}
            contentFit="cover"
            cachePolicy="memory-disk"
          />
          <LinearGradient
            colors={['rgba(0,0,0,0.35)', 'rgba(0,0,0,0.75)', '#000000']}
            locations={[0, 0.65, 1]}
            style={StyleSheet.absoluteFill}
          />

          <View style={styles.heroContent}>
            <View style={styles.stationHeader}>
              <View style={styles.logoRing}>
                <Image
                  source={logoSource}
                  style={styles.stationLogo}
                  contentFit="contain"
                  cachePolicy="memory-disk"
                />
              </View>
              <View style={styles.stationText}>
                <Text style={styles.stationName} numberOfLines={2}>
                  {station.name}
                </Text>
                {!!locationText && (
                  <Text style={styles.stationMeta} numberOfLines={1}>
                    {locationText}
                  </Text>
                )}
                <Text style={styles.stationFrequency}>
                  {station.frequency || 'Streaming Live'}
                </Text>
              </View>
            </View>

            <View style={[styles.heroActions, isLandscape && { justifyContent: 'flex-start' }]}>
              <TouchableOpacity
                style={[
                  styles.mainPlayButton,
                  isStationPlaying && styles.playingButton,
                  isLandscape && { flex: 0, width: 240 },
                ]}
                onPress={async () => {
                  if (isStationPlaying) await pause();
                  else await playStation(station);
                }}
                activeOpacity={0.88}
              >
                {isStationLoading ? (
                  <ActivityIndicator color={isStationPlaying ? '#fff' : '#000'} />
                ) : (
                  <View style={styles.buttonContent}>
                    <Ionicons
                      name={isStationPlaying ? 'pause' : 'play'}
                      size={18}
                      color={isStationPlaying ? '#fff' : '#000'}
                      style={{ marginRight: 8 }}
                    />
                    <Text style={[styles.playButtonText, { color: isStationPlaying ? '#fff' : '#000' }]}>
                      {isStationPlaying ? t('station.pause') : t('station.listen')}
                    </Text>
                  </View>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.favButtonCircle, isFavorite && styles.favButtonCircleActive]}
                onPress={() => toggleFavorite(station.id)}
                activeOpacity={0.8}
              >
                <Ionicons
                  name={isFavorite ? 'heart' : 'heart-outline'}
                  size={22}
                  color={isFavorite ? '#ef4444' : '#fff'}
                />
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.favButtonCircle}
                onPress={handleShare}
                activeOpacity={0.8}
              >
                <Ionicons name="share-outline" size={21} color="#fff" />
              </TouchableOpacity>
            </View>
          </View>
        </View>

        <View style={styles.detailsBody}>
          {/* On Air Now Highlight Card */}
          {liveProgramEntry && (
            <TouchableOpacity
              style={styles.onAirCard}
              activeOpacity={0.85}
              onPress={() => {
                recordProgramClick(liveProgramEntry.prog.id);
                router.push({ pathname: '/program-details', params: { id: liveProgramEntry.prog.id } });
              }}
            >
              <View style={styles.onAirTopRow}>
                <View style={styles.onAirBadge}>
                  <View style={styles.onAirDot} />
                  <Text style={styles.onAirBadgeText}>ON AIR NOW</Text>
                </View>
                {liveProgramEntry.prog.schedules?.[0] && (
                  <Text style={styles.onAirTime}>
                    {liveProgramEntry.prog.schedules[0].startTime} – {liveProgramEntry.prog.schedules[0].endTime}
                  </Text>
                )}
              </View>
              <Text style={styles.onAirTitle} numberOfLines={1}>
                {liveProgramEntry.prog.name}
              </Text>
              <View style={styles.onAirProgressTrack}>
                <View style={[styles.onAirProgressFill, { width: `${Math.round(liveProgress * 100)}%` }]} />
              </View>
            </TouchableOpacity>
          )}

          {/* Tappable Genre Tags + Optional Website Link */}
          {(hasTags || !!station.website) && (
            <View style={styles.tagStrip}>
              {station.tag?.map(tag => (
                <TouchableOpacity
                  key={tag}
                  style={styles.tag}
                  activeOpacity={0.75}
                  onPress={() => router.push({ pathname: '/(tabs)/explore', params: { q: tag } })}
                >
                  <Text style={styles.tagText}>{tag}</Text>
                </TouchableOpacity>
              ))}
              {!!station.website && (
                <TouchableOpacity
                  style={styles.websitePill}
                  activeOpacity={0.75}
                  onPress={handleOpenWebsite}
                >
                  <Ionicons name="globe-outline" size={14} color="#a78bfa" />
                  <Text style={styles.websitePillText}>Website</Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          <Text style={styles.description}>
            {station.description ||
              `Welcome to ${station.name}. Streaming live from ${locationText || 'Haiti'}.`}
          </Text>

          {/* Radio Schedule */}
          <View style={styles.programSection}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>{t('station.schedule')}</Text>
              <TouchableOpacity
                onPress={() => router.push({ pathname: '/contribute-program', params: { stationId: station.id } })}
              >
                <Text style={styles.addLink}>{t('station.addProgram')}</Text>
              </TouchableOpacity>
            </View>

            {stationPrograms.length > 0 && (
              <View style={styles.scheduleFilterRow}>
                <TouchableOpacity
                  style={[styles.filterPill, scheduleFilter === 'all' && styles.filterPillActive]}
                  onPress={() => setScheduleFilter('all')}
                >
                  <Text style={[styles.filterPillText, scheduleFilter === 'all' && styles.filterPillTextActive]}>
                    All ({stationPrograms.length})
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.filterPill, scheduleFilter === 'today' && styles.filterPillActive]}
                  onPress={() => setScheduleFilter('today')}
                >
                  <Text style={[styles.filterPillText, scheduleFilter === 'today' && styles.filterPillTextActive]}>
                    Today ({haitiNow.day.slice(0, 3)})
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {visiblePrograms.length > 0 ? (
              <View style={isLandscape ? { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' } : undefined}>
                {visiblePrograms.map(({ prog, isLiveNow }) => (
                  <View key={prog.id} style={isLandscape ? { width: '48%' } : { width: '100%' }}>
                    <ProgramCard
                      item={prog}
                      isLiveNow={isLiveNow}
                      fallbackLogo={logoSource}
                      onPress={() => {
                        recordProgramClick(prog.id);
                        router.push({ pathname: '/program-details', params: { id: prog.id } });
                      }}
                    />
                  </View>
                ))}
              </View>
            ) : (
              <View style={styles.emptyState}>
                <Ionicons name="calendar-outline" size={28} color="#52525b" style={{ marginBottom: 8 }} />
                <Text style={styles.emptyText}>
                  {scheduleFilter === 'today' && stationPrograms.length > 0
                    ? `No programs scheduled for ${haitiNow.day}.`
                    : t('station.noPrograms')}
                </Text>
              </View>
            )}
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'black' },
  scrollContent: { paddingBottom: 130 },
  heroSection: {
    width: '100%',
    position: 'relative',
    overflow: 'hidden',
    paddingBottom: 24,
  },
  heroBg: { ...StyleSheet.absoluteFillObject },
  heroContent: {
    paddingHorizontal: 20,
    maxWidth: 900,
    width: '100%',
  },
  floatingHeader: {
    position: 'absolute',
    zIndex: 100,
  },
  floatingBackButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.35)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  backButtonInline: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 15,
    marginTop: 40,
    gap: 10,
  },
  backButtonText: { color: 'white', fontSize: 18, fontWeight: 'bold' },
  stationHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginBottom: 18,
  },
  logoRing: {
    width: 88,
    height: 88,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.09)',
    padding: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  stationLogo: { width: '100%', height: '100%' },
  stationText: { flex: 1 },
  stationName: { color: 'white', fontSize: 26, fontWeight: '900', letterSpacing: -0.4 },
  stationMeta: { color: 'rgba(255,255,255,0.72)', fontSize: 14, fontWeight: '600', marginTop: 3 },
  stationFrequency: { color: '#a78bfa', fontSize: 13, fontWeight: '700', marginTop: 3 },
  heroActions: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  mainPlayButton: {
    flex: 1,
    backgroundColor: '#fff',
    height: 52,
    borderRadius: 14,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
  },
  playingButton: { backgroundColor: '#7c3aed' },
  buttonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
  playButtonText: { fontWeight: '900', fontSize: 15, letterSpacing: 0.8 },
  favButtonCircle: {
    width: 52,
    height: 52,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.12)',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  favButtonCircleActive: {
    backgroundColor: 'rgba(239, 68, 68, 0.16)',
    borderColor: 'rgba(239, 68, 68, 0.4)',
  },
  detailsBody: {
    paddingHorizontal: 20,
    paddingTop: 12,
    backgroundColor: 'black',
  },
  onAirCard: {
    backgroundColor: 'rgba(109, 40, 217, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.45)',
    borderRadius: 16,
    padding: 14,
    marginBottom: 18,
  },
  onAirTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  onAirBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#ef4444',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 4,
  },
  onAirDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#fff' },
  onAirBadgeText: { color: '#fff', fontSize: 10, fontWeight: '800', letterSpacing: 0.5 },
  onAirTime: { color: '#d4d4d8', fontSize: 12, fontWeight: '600' },
  onAirTitle: { color: '#fff', fontSize: 17, fontWeight: '800', marginBottom: 10 },
  onAirProgressTrack: {
    height: 4,
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderRadius: 2,
    overflow: 'hidden',
  },
  onAirProgressFill: { height: '100%', backgroundColor: '#a78bfa', borderRadius: 2 },
  tagStrip: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 },
  tag: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 18,
    backgroundColor: '#18181b',
    borderWidth: 1,
    borderColor: '#27272a',
  },
  tagText: { color: '#d4d4d8', fontSize: 12, fontWeight: '600' },
  websitePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 18,
    backgroundColor: 'rgba(167, 139, 250, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.35)',
  },
  websitePillText: { color: '#a78bfa', fontSize: 12, fontWeight: '700' },
  description: { color: '#d4d4d8', fontSize: 15, lineHeight: 23, marginBottom: 24 },
  programSection: { marginTop: 4 },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  sectionTitle: { color: 'white', fontSize: 20, fontWeight: '900', letterSpacing: -0.3 },
  addLink: { color: '#a78bfa', fontSize: 13, fontWeight: '700' },
  scheduleFilterRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  filterPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: '#18181b',
    borderWidth: 1,
    borderColor: '#27272a',
  },
  filterPillActive: {
    backgroundColor: 'rgba(124, 58, 237, 0.25)',
    borderColor: '#a78bfa',
  },
  filterPillText: { color: '#a1a1aa', fontSize: 12, fontWeight: '700' },
  filterPillTextActive: { color: '#fff' },
  programCard: {
    flexDirection: 'row',
    backgroundColor: '#141418',
    borderRadius: 16,
    padding: 12,
    marginBottom: 10,
    alignItems: 'center',
    gap: 14,
    borderWidth: 1,
    borderColor: '#27272a',
  },
  programCardLive: {
    borderColor: '#a78bfa',
    backgroundColor: 'rgba(109, 40, 217, 0.16)',
  },
  programPoster: {
    width: 60,
    height: 60,
    borderRadius: 12,
    backgroundColor: '#1f1f26',
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  programInfo: { flex: 1 },
  programNameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  programName: { color: 'white', fontSize: 16, fontWeight: '700', flexShrink: 1 },
  liveBadge: { backgroundColor: '#ef4444', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  liveBadgeText: { color: 'white', fontSize: 10, fontWeight: '900' },
  programTime: { color: '#a1a1aa', fontSize: 12, marginTop: 4 },
  programHost: { color: '#71717a', fontSize: 12, marginTop: 2 },
  emptyState: {
    padding: 32,
    alignItems: 'center',
    backgroundColor: '#141418',
    borderRadius: 18,
    borderStyle: 'dashed',
    borderWidth: 1,
    borderColor: '#27272a',
  },
  emptyText: { color: '#71717a', fontSize: 13, textAlign: 'center' },
});
