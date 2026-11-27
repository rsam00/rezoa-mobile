import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import * as Notifications from 'expo-notifications';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Modal,
  Pressable,
  SafeAreaView,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import LanguageDropdown from '../components/LanguageDropdown';
import TopNavigation from '../components/TopNavigation';
import { useAuth } from '../contexts/AuthContext';
import { useCustomRadios } from '../contexts/CustomRadioContext';
import { useData } from '../contexts/DataContext';
import { usePlayer } from '../contexts/PlayerContext';
import { storage } from '../lib/supabase';
import { calculateProgramProgress, getCurrentProgram, getHaitiTime } from '../utils/timeUtils';

const FALLBACK_ICON = require('../assets/images/app-icon-primary.png');
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DISPLAY_DAY_ORDER = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const REMINDER_KEY_PREFIX = '@rezoa_prog_reminder_';

function groupSchedulesByDay(schedules: { startTime: string; endTime: string; days: string[] }[]) {
  const map = new Map<string, { startMin: number; label: string }[]>();

  for (const sch of schedules) {
    const [sh, sm = '0'] = (sch.startTime || '0:0').split(':');
    const startMin = (parseInt(sh, 10) || 0) * 60 + (parseInt(sm, 10) || 0);
    const label = `${String(sch.startTime)} – ${String(sch.endTime)}`;

    for (const rawDay of Array.isArray(sch.days) ? sch.days : []) {
      const norm = String(rawDay).trim().toLowerCase().slice(0, 3);
      const canonical = DISPLAY_DAY_ORDER.find(d => d.toLowerCase().slice(0, 3) === norm);
      if (!canonical) continue;

      const list = map.get(canonical) || [];
      if (!list.some(item => item.label === label)) {
        list.push({ startMin, label });
        map.set(canonical, list);
      }
    }
  }

  return DISPLAY_DAY_ORDER
    .filter(day => map.has(day))
    .map(day => ({
      day,
      short: day.slice(0, 3),
      slots: (map.get(day) || []).sort((a, b) => a.startMin - b.startMin).map(s => s.label),
    }));
}

type AnimatedCardProps = React.PropsWithChildren<{
  onPress: () => void;
  style?: any;
}>;

function AnimatedCard({ children, onPress, style }: AnimatedCardProps) {
  const scale = useRef(new Animated.Value(1)).current;
  return (
    <Pressable
      onPressIn={() => Animated.spring(scale, { toValue: 0.97, useNativeDriver: true }).start()}
      onPressOut={() => Animated.spring(scale, { toValue: 1, useNativeDriver: true }).start()}
      onPress={onPress}
      accessibilityRole="button"
      accessible={true}
    >
      <Animated.View style={[style, { transform: [{ scale }] }]}>{children}</Animated.View>
    </Pressable>
  );
}

function summarizeDays(days?: string[]): string {
  if (!Array.isArray(days) || days.length === 0) return '';
  if (days.length === 7) return 'Every Day';
  const norm = days.map(d => d.trim().toLowerCase().slice(0, 3));
  const weekdays = ['mon', 'tue', 'wed', 'thu', 'fri'];
  if (norm.length === 5 && weekdays.every(w => norm.includes(w))) return 'Mon – Fri';
  if (norm.length === 6 && !norm.includes('sun')) return 'Mon – Sat';
  if (norm.length === 2 && norm.includes('sat') && norm.includes('sun')) return 'Weekends';
  return days.map(d => d.trim().slice(0, 3)).join(' • ');
}

function getNextAiringInfo(schedules?: { startTime: string; endTime: string; days: string[] }[]) {
  if (!Array.isArray(schedules) || schedules.length === 0) return null;
  const haiti = getHaitiTime();
  const todayIdx = DAY_NAMES.indexOf(haiti.day);
  if (todayIdx < 0) return null;

  const nowMinutes = haiti.hours * 60 + haiti.minutes;
  let bestDeltaMin = Infinity;
  let bestLabel = '';

  for (const sch of schedules) {
    const [sh, sm = '0'] = (sch.startTime || '0:0').split(':');
    const startMin = (parseInt(sh, 10) || 0) * 60 + (parseInt(sm, 10) || 0);
    const daySet = new Set((sch.days || []).map(d => d.trim().toLowerCase().slice(0, 3)));

    for (let offset = 0; offset < 7; offset++) {
      const checkIdx = (todayIdx + offset) % 7;
      const checkShort = DAY_NAMES[checkIdx].toLowerCase().slice(0, 3);
      if (!daySet.has(checkShort)) continue;

      const delta = offset * 1440 + (startMin - nowMinutes);
      if (delta > 0 && delta < bestDeltaMin) {
        bestDeltaMin = delta;
        bestLabel = offset === 0 ? `Today at ${sch.startTime}` : offset === 1 ? `Tomorrow at ${sch.startTime}` : `${DAY_NAMES[checkIdx].slice(0, 3)} at ${sch.startTime}`;
      }
    }
  }

  if (!Number.isFinite(bestDeltaMin)) return null;
  const hrs = Math.floor(bestDeltaMin / 60);
  const mins = bestDeltaMin % 60;
  const countdown =
    hrs >= 24
      ? bestLabel
      : hrs > 0
        ? `Airs in ${hrs}h ${mins}m`
        : `Airs in ${mins}m`;

  return {
    deltaMinutes: bestDeltaMin,
    nextDate: new Date(Date.now() + bestDeltaMin * 60_000),
    countdown,
    label: bestLabel,
  };
}

export default function ProgramDetailsScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams();
  const programId = Array.isArray(id) ? id[0] : id;
  const { programs, stations, recordProgramClick } = useData();
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;
  const heroHeight = isLandscape ? height * 0.72 : 310;
  const router = useRouter();
  const { user } = useAuth();
  const { customRadios, canUseCustomRadio, addProgramToMix } = useCustomRadios();
  const { playStation, playerState, pause } = usePlayer();
  const [showAddToMixModal, setShowAddToMixModal] = useState(false);

  const program = useMemo(() => programs.find(p => p.id === programId), [programs, programId]);
  const station = useMemo(
    () => (program ? stations.find(s => s.id === program.stationId) ?? null : null),
    [program, stations]
  );

  const [reminderId, setReminderId] = useState<string | null>(() => {
    if (!programId) return null;
    return storage.getString(`${REMINDER_KEY_PREFIX}${programId}`) ?? null;
  });

  useEffect(() => {
    if (program) {
      recordProgramClick(program.id);
    }
  }, [program, recordProgramClick]);

  const isStationPlaying = Boolean(station && playerState.isPlaying && playerState.currentStation?.id === station.id);
  const isStationLoading = Boolean(station && playerState.isLoading && playerState.currentStation?.id === station.id);

  const isProgramLive = useMemo(() => {
    if (!program) return false;
    return Boolean(getCurrentProgram([program as any], program.stationId));
  }, [program]);

  const liveProgress = useMemo(
    () => (program && isProgramLive ? calculateProgramProgress(program as any) : 0),
    [program, isProgramLive]
  );

  const nextAiring = useMemo(
    () => (program && !isProgramLive ? getNextAiringInfo(program.schedules) : null),
    [program, isProgramLive]
  );

  const groupedSchedules = useMemo(
    () => (Array.isArray(program?.schedules) ? groupSchedulesByDay(program.schedules) : []),
    [program?.schedules]
  );

  const todayName = useMemo(() => getHaitiTime().day, []);

  const handleToggleReminder = async () => {
    if (!program) return;
    const storageKey = `${REMINDER_KEY_PREFIX}${program.id}`;

    if (reminderId) {
      try {
        await Notifications.cancelScheduledNotificationAsync(reminderId);
      } catch {
        // Already fired or cancelled
      }
      storage.remove(storageKey);
      setReminderId(null);
      return;
    }

    if (!nextAiring) {
      Alert.alert('Schedule Unavailable', 'No upcoming broadcast time found for this show.');
      return;
    }

    try {
      const { status: existingStatus } = await Notifications.getPermissionsAsync();
      let finalStatus = existingStatus;
      if (existingStatus !== 'granted') {
        const { status } = await Notifications.requestPermissionsAsync();
        finalStatus = status;
      }

      if (finalStatus !== 'granted') {
        Alert.alert('Notifications Disabled', 'Please enable notifications in your device settings to set show reminders.');
        return;
      }

      // Notify 5 minutes before airtime (or in 10 seconds if airing within 5 minutes)
      const fireTimeMs = Math.max(Date.now() + 10_000, nextAiring.nextDate.getTime() - 5 * 60_000);
      const scheduledId = await Notifications.scheduleNotificationAsync({
        content: {
          title: `${program.name} starts soon`,
          body: station ? `Tune in live on ${station.name}` : 'Your radio show is about to start on Rezoa.',
          sound: true,
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: new Date(fireTimeMs),
        },
      });

      storage.set(storageKey, scheduledId);
      setReminderId(scheduledId);
      Alert.alert('Reminder Set', `We'll remind you 5 minutes before ${program.name} (${nextAiring.label}).`);
    } catch {
      Alert.alert('Reminder Error', 'Unable to schedule notification on this device.');
    }
  };

  const handleShare = async () => {
    if (!program) return;
    const firstSch = program.schedules?.[0];
    const scheduleStr = firstSch ? ` (${summarizeDays(firstSch.days)} ${firstSch.startTime}–${firstSch.endTime})` : '';
    try {
      await Share.share({
        message: `Check out "${program.name}"${station ? ` on ${station.name}` : ''}${scheduleStr} — listen live on Rezoa Radio!`,
      });
    } catch {
      // User dismissed share sheet
    }
  };

  if (!program) {
    return (
      <SafeAreaView style={styles.container}>
        <TouchableOpacity style={styles.notFoundBack} onPress={() => router.back()}>
          <Ionicons name="arrow-back" size={22} color="#fff" />
          <Text style={styles.notFoundBackText}>Back</Text>
        </TouchableOpacity>
        <Text style={[styles.programTitle, { marginTop: 40 }]}>{t('program.notFound')}</Text>
      </SafeAreaView>
    );
  }

  const logoSource =
    typeof station?.logo === 'string' && station.logo.trim()
      ? { uri: station.logo.startsWith('http') ? station.logo : `https:${station.logo}` }
      : FALLBACK_ICON;

  const hasPoster = typeof program.poster === 'string' && program.poster.trim() !== '';
  const posterSource = hasPoster
    ? { uri: program.poster!.startsWith('http') ? program.poster! : `https:${program.poster!}` }
    : logoSource;

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ headerShown: false }} />
      <LinearGradient colors={['#1e1b4b', '#09090b', '#000000']} locations={[0, 0.45, 1]} style={StyleSheet.absoluteFill} />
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
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 150 }}
        style={isLandscape ? { marginLeft: 200 + Math.max(0, insets.left) } : undefined}
      >
        {/* Seamless Hero Poster Section (no hard horizontal color seam) */}
        <View style={[styles.heroRoot, { height: heroHeight }]}>
          <Image
            source={posterSource}
            style={StyleSheet.absoluteFill}
            blurRadius={26}
            contentFit="cover"
            cachePolicy="memory-disk"
          />
          <LinearGradient
            colors={['rgba(30,27,75,0.25)', 'rgba(18,16,42,0.72)', 'transparent']}
            style={StyleSheet.absoluteFill}
          />
          <LinearGradient
            colors={['transparent', 'rgba(9,9,11,0.92)']}
            locations={[0.45, 1]}
            style={StyleSheet.absoluteFill}
          />

          <View style={[styles.posterWrapper, { paddingTop: Math.max(insets.top, 20) + 54 }]}>
            {hasPoster ? (
              <View style={styles.posterContainer}>
                <Image
                  source={posterSource}
                  style={styles.mainPoster}
                  contentFit="contain"
                  cachePolicy="memory-disk"
                  transition={150}
                />
              </View>
            ) : (
              <View style={styles.fallbackContainer}>
                <Image
                  source={logoSource}
                  style={styles.fallbackLogo}
                  contentFit="contain"
                  cachePolicy="memory-disk"
                />
              </View>
            )}
          </View>
        </View>

        {/* Content Section */}
        <View style={[styles.infoContent, { maxWidth: 800, alignSelf: 'center', width: '100%' }]}>
          {/* Live Badge or Next Airing Pill */}
          <View style={styles.statusPillRow}>
            {isProgramLive ? (
              <View style={styles.liveBadgeWrapper}>
                <View style={styles.liveIndicator} />
                <Text style={styles.liveNowText}>LIVE NOW</Text>
              </View>
            ) : nextAiring ? (
              <View style={styles.upcomingBadge}>
                <Ionicons name="time-outline" size={13} color="#a78bfa" />
                <Text style={styles.upcomingBadgeText}>{nextAiring.countdown}</Text>
              </View>
            ) : null}
          </View>

          <Text style={styles.programTitle}>{String(program.name)}</Text>

          {program.host ? (
            <View style={styles.hostRow}>
              <Text style={styles.hostLabel}>{t('program.hostedBy')}</Text>
              <Text style={styles.hostName}>{String(program.host).toUpperCase()}</Text>
            </View>
          ) : null}

          {isProgramLive && (
            <View style={styles.liveProgressTrack}>
              <View style={[styles.liveProgressFill, { width: `${Math.round(liveProgress * 100)}%` }]} />
            </View>
          )}

          {program.description ? (
            <Text style={styles.programDescription}>{String(program.description)}</Text>
          ) : null}

          {/* Primary Action Bar (always provides an action whether live or upcoming) */}
          <View style={styles.actionRow}>
            {isProgramLive && station ? (
              <TouchableOpacity
                style={[styles.primaryActionBtn, isStationPlaying && styles.primaryActionBtnActive]}
                onPress={async () => {
                  if (isStationPlaying) await pause();
                  else await playStation(station);
                }}
                activeOpacity={0.85}
              >
                {isStationLoading ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <View style={styles.actionBtnInner}>
                    <Ionicons
                      name={isStationPlaying ? 'pause' : 'play'}
                      size={18}
                      color="#fff"
                      style={{ marginRight: 8 }}
                    />
                    <Text style={styles.listenLiveText}>
                      {isStationPlaying ? t('home.pause') : t('home.listenLive')}
                    </Text>
                  </View>
                )}
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={[styles.primaryActionBtn, reminderId ? styles.reminderActiveBtn : undefined]}
                onPress={handleToggleReminder}
                activeOpacity={0.85}
              >
                <View style={styles.actionBtnInner}>
                  <Ionicons
                    name={reminderId ? 'notifications' : 'notifications-outline'}
                    size={18}
                    color="#fff"
                    style={{ marginRight: 8 }}
                  />
                  <Text style={styles.listenLiveText}>
                    {reminderId ? 'REMINDER SET' : 'REMIND ME'}
                  </Text>
                </View>
              </TouchableOpacity>
            )}

            {!isProgramLive && station && (
              <TouchableOpacity
                style={styles.secondarySquareBtn}
                onPress={async () => {
                  if (isStationPlaying) await pause();
                  else await playStation(station);
                }}
                activeOpacity={0.8}
              >
                <Ionicons name={isStationPlaying ? 'pause' : 'radio-outline'} size={21} color="#fff" />
              </TouchableOpacity>
            )}

            <TouchableOpacity style={styles.secondarySquareBtn} onPress={handleShare} activeOpacity={0.8}>
              <Ionicons name="share-outline" size={20} color="#fff" />
            </TouchableOpacity>
          </View>

          {/* Add to Custom Radio Action (Signed-In Only) */}
          {Array.isArray(program.schedules) && program.schedules.length > 0 && (
            <TouchableOpacity
              style={styles.addToMixBtn}
              activeOpacity={0.8}
              onPress={() => {
                if (!canUseCustomRadio) {
                  Alert.alert('Sign In Required', 'Sign in to add shows to your Custom Radio.', [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Sign In', onPress: () => router.push('/login') },
                  ]);
                  return;
                }
                if (customRadios.length === 0) {
                  router.push('/custom-radio-editor');
                  return;
                }
                setShowAddToMixModal(true);
              }}
            >
              <Ionicons name="add-circle-outline" size={18} color="#a78bfa" />
              <Text style={styles.addToMixBtnText}>Add to Custom Radio</Text>
              {!canUseCustomRadio && <Ionicons name="lock-closed-outline" size={14} color="#71717a" />}
            </TouchableOpacity>
          )}

          {/* Adaptive Schedule Section: 7-day pills for 1-2 slots, compact grouped card for 3+ slots */}
          <Text style={styles.sectionHeader}>{t('program.schedule')}</Text>
          {Array.isArray(program.schedules) && program.schedules.length > 0 ? (
            program.schedules.length <= 2 ? (
              <View style={styles.scheduleGrid}>
                {program.schedules.map((sch, idx) => {
                  const activeDayShorts = new Set(
                    (Array.isArray(sch?.days) ? sch.days : []).map((d: string) =>
                      String(d).trim().toLowerCase().slice(0, 3)
                    )
                  );
                  return (
                    <View key={idx} style={styles.scheduleBadge}>
                      <View style={styles.scheduleTopRow}>
                        <Text style={styles.scheduleSummaryText}>{summarizeDays(sch?.days)}</Text>
                        <Text style={styles.scheduleTimeBadge}>
                          {String(sch?.startTime)} – {String(sch?.endTime)}
                        </Text>
                      </View>
                      <View style={styles.dayPillsRow}>
                        {DAY_NAMES.map((dayName, dIdx) => {
                          const isActive = activeDayShorts.has(dayName.toLowerCase().slice(0, 3));
                          return (
                            <View key={dayName} style={[styles.dayPill, isActive && styles.dayPillActive]}>
                              <Text style={[styles.dayPillText, isActive && styles.dayPillTextActive]}>
                                {DAY_LETTERS[dIdx]}
                              </Text>
                            </View>
                          );
                        })}
                      </View>
                    </View>
                  );
                })}
              </View>
            ) : (
              <View style={styles.compactScheduleCard}>
                {groupedSchedules.map((row, idx) => {
                  const isToday = row.day.toLowerCase() === todayName.toLowerCase();
                  return (
                    <View
                      key={row.day}
                      style={[
                        styles.compactScheduleRow,
                        idx < groupedSchedules.length - 1 && styles.compactScheduleRowBorder,
                      ]}
                    >
                      <View style={[styles.compactDayBadge, isToday && styles.compactDayBadgeToday]}>
                        <Text style={[styles.compactDayText, isToday && styles.compactDayTextToday]}>
                          {row.short}
                        </Text>
                      </View>
                      <View style={styles.compactSlotsWrap}>
                        {row.slots.map(slot => (
                          <View key={slot} style={styles.compactTimeChip}>
                            <Text style={styles.compactTimeText}>{slot}</Text>
                          </View>
                        ))}
                      </View>
                    </View>
                  );
                })}
              </View>
            )
          ) : (
            <Text style={styles.emptyText}>{t('program.scheduleComingSoon')}</Text>
          )}

          {/* Airing On Station Card */}
          {station ? (
            <>
              <Text style={styles.sectionHeader}>{t('program.airingOn')}</Text>
              <AnimatedCard
                style={styles.stationGlassCard}
                onPress={() => router.push({ pathname: '/station-details', params: { id: station.id } })}
              >
                <View style={styles.miniStationLogoBox}>
                  <Image
                    source={logoSource}
                    style={styles.miniStationLogo}
                    contentFit="contain"
                    cachePolicy="memory-disk"
                  />
                </View>
                <View style={styles.miniStationDetail}>
                  <Text style={styles.miniStationName} numberOfLines={1}>
                    {String(station.name)}
                  </Text>
                  <Text style={styles.miniStationFreq} numberOfLines={1}>
                    {[station.frequency, station.city, station.country].filter(Boolean).join(' • ') || 'Live Radio'}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={20} color="#71717a" />
              </AnimatedCard>
            </>
          ) : null}
        </View>
      </ScrollView>

      {/* Quick Add to Custom Radio Modal */}
      <Modal
        visible={showAddToMixModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowAddToMixModal(false)}
      >
        <TouchableWithoutFeedback onPress={() => setShowAddToMixModal(false)}>
          <View style={styles.mixModalOverlay}>
            <TouchableWithoutFeedback onPress={() => {}}>
              <View style={styles.mixModalCard}>
                <Text style={styles.mixModalTitle}>Add to Custom Radio</Text>
                {customRadios.map(mix => (
                  <TouchableOpacity
                    key={mix.id}
                    style={styles.mixModalOption}
                    onPress={async () => {
                      setShowAddToMixModal(false);
                      const res = await addProgramToMix(mix.id, program.id, program.stationId);
                      if (res.ok) {
                        Alert.alert('Added!', `"${program.name}" was added to "${mix.name}".`);
                      } else {
                        Alert.alert('Schedule Conflict', res.reason || 'Could not add show.');
                      }
                    }}
                  >
                    <View style={[styles.mixModalDot, { backgroundColor: mix.accentColor || '#7c3aed' }]} />
                    <Text style={styles.mixModalOptionText} numberOfLines={1}>{mix.name}</Text>
                    <Text style={styles.mixModalCount}>{mix.items.length} shows</Text>
                  </TouchableOpacity>
                ))}
                <TouchableOpacity
                  style={styles.mixModalCreateBtn}
                  onPress={() => {
                    setShowAddToMixModal(false);
                    router.push('/custom-radio-editor');
                  }}
                >
                  <Ionicons name="add" size={16} color="#a78bfa" />
                  <Text style={styles.mixModalCreateText}>Create New Custom Radio</Text>
                </TouchableOpacity>
              </View>
            </TouchableWithoutFeedback>
          </View>
        </TouchableWithoutFeedback>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000',
  },
  notFoundBack: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 20,
    paddingTop: 50,
  },
  notFoundBackText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  heroRoot: {
    width: '100%',
    position: 'relative',
    overflow: 'hidden',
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
  posterWrapper: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingBottom: 16,
  },
  posterContainer: {
    width: '100%',
    height: '100%',
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  mainPoster: {
    width: '100%',
    height: '100%',
  },
  fallbackContainer: {
    width: 168,
    height: 168,
    borderRadius: 24,
    backgroundColor: 'rgba(255,255,255,0.08)',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    overflow: 'hidden',
    padding: 16,
  },
  fallbackLogo: {
    width: '100%',
    height: '100%',
  },
  infoContent: {
    paddingHorizontal: 20,
    paddingTop: 10,
  },
  statusPillRow: {
    alignItems: 'center',
    marginBottom: 10,
  },
  liveBadgeWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ef4444',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 14,
  },
  liveIndicator: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#fff',
    marginRight: 6,
  },
  liveNowText: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  upcomingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(167, 139, 250, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.35)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 14,
  },
  upcomingBadgeText: {
    color: '#e4e4e7',
    fontSize: 12,
    fontWeight: '700',
  },
  programTitle: {
    color: '#fff',
    fontSize: 28,
    fontWeight: '900',
    textAlign: 'center',
    letterSpacing: -0.3,
    marginBottom: 6,
  },
  hostRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    marginBottom: 14,
  },
  hostLabel: {
    color: 'rgba(255,255,255,0.45)',
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1.5,
  },
  hostName: {
    color: '#a78bfa',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  liveProgressTrack: {
    height: 4,
    width: '100%',
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderRadius: 2,
    overflow: 'hidden',
    marginTop: 6,
    marginBottom: 18,
  },
  liveProgressFill: {
    height: '100%',
    backgroundColor: '#a78bfa',
    borderRadius: 2,
  },
  programDescription: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 20,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 6,
    marginBottom: 28,
  },
  primaryActionBtn: {
    flex: 1,
    height: 52,
    borderRadius: 14,
    backgroundColor: '#7c3aed',
    justifyContent: 'center',
    alignItems: 'center',
  },
  primaryActionBtnActive: {
    backgroundColor: '#6d28d9',
  },
  reminderActiveBtn: {
    backgroundColor: '#15803d',
  },
  actionBtnInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  listenLiveText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '900',
    letterSpacing: 1,
  },
  secondarySquareBtn: {
    width: 52,
    height: 52,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  sectionHeader: {
    color: 'rgba(255,255,255,0.45)',
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 2.2,
    marginBottom: 12,
  },
  scheduleGrid: {
    gap: 12,
    marginBottom: 28,
  },
  scheduleBadge: {
    backgroundColor: '#141418',
    borderRadius: 14,
    padding: 15,
    borderWidth: 1,
    borderColor: '#27272a',
  },
  scheduleTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  scheduleSummaryText: {
    color: '#a78bfa',
    fontSize: 13,
    fontWeight: '700',
  },
  scheduleTimeBadge: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '800',
  },
  dayPillsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
  },
  dayPill: {
    flex: 1,
    height: 30,
    borderRadius: 8,
    backgroundColor: '#1f1f26',
    justifyContent: 'center',
    alignItems: 'center',
  },
  dayPillActive: {
    backgroundColor: 'rgba(124, 58, 237, 0.35)',
    borderWidth: 1,
    borderColor: '#a78bfa',
  },
  dayPillText: {
    color: '#71717a',
    fontSize: 12,
    fontWeight: '700',
  },
  dayPillTextActive: {
    color: '#fff',
  },
  compactScheduleCard: {
    backgroundColor: '#141418',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#27272a',
    marginBottom: 28,
  },
  compactScheduleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    gap: 12,
  },
  compactScheduleRowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)',
  },
  compactDayBadge: {
    width: 48,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: '#1f1f26',
    alignItems: 'center',
  },
  compactDayBadgeToday: {
    backgroundColor: 'rgba(124, 58, 237, 0.35)',
    borderWidth: 1,
    borderColor: '#a78bfa',
  },
  compactDayText: {
    color: '#a1a1aa',
    fontSize: 12,
    fontWeight: '800',
    textTransform: 'uppercase',
  },
  compactDayTextToday: {
    color: '#fff',
  },
  compactSlotsWrap: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  compactTimeChip: {
    backgroundColor: 'rgba(255,255,255,0.06)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  compactTimeText: {
    color: '#f4f4f5',
    fontSize: 13,
    fontWeight: '600',
  },
  stationGlassCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 16,
    backgroundColor: '#141418',
    borderWidth: 1,
    borderColor: '#27272a',
    width: '100%',
  },
  miniStationLogoBox: {
    width: 48,
    height: 48,
    borderRadius: 10,
    backgroundColor: '#fff',
    padding: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  miniStationLogo: {
    width: '100%',
    height: '100%',
  },
  miniStationDetail: {
    flex: 1,
    marginLeft: 14,
  },
  miniStationName: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  miniStationFreq: {
    color: '#a1a1aa',
    fontSize: 12,
    marginTop: 2,
  },
  emptyText: {
    color: 'rgba(255,255,255,0.35)',
    fontStyle: 'italic',
    marginBottom: 28,
  },
  addToMixBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: 'rgba(124, 58, 237, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.3)',
    marginTop: -16,
    marginBottom: 26,
  },
  addToMixBtnText: {
    color: '#d8b4fe',
    fontSize: 13,
    fontWeight: '700',
  },
  mixModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  mixModalCard: {
    width: '100%',
    maxWidth: 330,
    backgroundColor: '#18181b',
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  mixModalTitle: {
    color: '#fff',
    fontSize: 17,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 14,
  },
  mixModalOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.04)',
    marginBottom: 8,
  },
  mixModalDot: { width: 10, height: 10, borderRadius: 5 },
  mixModalOptionText: { flex: 1, color: '#fff', fontSize: 14, fontWeight: '600' },
  mixModalCount: { color: '#71717a', fontSize: 12 },
  mixModalCreateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    marginTop: 4,
  },
  mixModalCreateText: { color: '#a78bfa', fontSize: 13, fontWeight: '700' },
});
