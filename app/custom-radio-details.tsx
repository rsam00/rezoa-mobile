import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../contexts/AuthContext';
import { useCustomRadios } from '../contexts/CustomRadioContext';
import { Program, Station, useData } from '../contexts/DataContext';
import { usePlayer } from '../contexts/PlayerContext';
import { groupMixLineupByDay, resolveActiveMixSlot } from '../utils/mixScheduleUtils';
import { calculateProgramProgress, getHaitiTime } from '../utils/timeUtils';

export default function CustomRadioDetailsScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const mixId = Array.isArray(id) ? id[0] : id;

  const { user } = useAuth();
  const { stations, programs } = useData();
  const { customRadios, canUseCustomRadio, deleteCustomRadio } = useCustomRadios();
  const { playerState, playCustomRadio, pause } = usePlayer();
  const [tick, setTick] = useState(0);
  const [selectedDay, setSelectedDay] = useState<string>('TODAY');

  useEffect(() => {
    if (!canUseCustomRadio) {
      router.replace('/login');
    }
  }, [canUseCustomRadio, router]);

  useEffect(() => {
    const interval = setInterval(() => setTick(t => t + 1), 30_000);
    return () => clearInterval(interval);
  }, []);

  const mix = useMemo(() => customRadios.find(r => r.id === mixId) ?? null, [customRadios, mixId]);

  const stationsMap = useMemo(() => {
    const m = new Map<string, Station>();
    for (const s of stations) m.set(s.id, s);
    return m;
  }, [stations]);

  const programsMap = useMemo(() => {
    const m = new Map<string, Program>();
    for (const p of programs) m.set(p.id, p);
    return m;
  }, [programs]);

  const mixPrograms = useMemo(
    () => (mix ? mix.items.map(it => programsMap.get(it.programId)).filter((p): p is Program => Boolean(p)) : []),
    [mix, programsMap]
  );

  const resolvedSlot = useMemo(() => {
    void tick;
    if (!mix) return null;
    return resolveActiveMixSlot(mix, programsMap, stationsMap);
  }, [mix, programsMap, stationsMap, tick]);

  const groupedLineup = useMemo(
    () => (mix ? groupMixLineupByDay(mix.items, programsMap, stationsMap) : []),
    [mix, programsMap, stationsMap]
  );

  const todayName = useMemo(() => getHaitiTime().day, []);

  const visibleLineup = useMemo(() => {
    if (selectedDay === 'ALL') return groupedLineup;
    const targetDay = selectedDay === 'TODAY' ? todayName : selectedDay;
    const match = groupedLineup.filter(row => row.day.toLowerCase() === targetDay.toLowerCase());
    return match.length > 0 ? match : groupedLineup;
  }, [groupedLineup, selectedDay, todayName]);

  if (!canUseCustomRadio || !mix) {
    return (
      <View style={styles.container}>
        <Stack.Screen options={{ headerShown: false }} />
        <TouchableOpacity style={[styles.backStandalone, { top: Math.max(insets.top, 20) }]} onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={24} color="#fff" />
        </TouchableOpacity>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
          <Text style={{ color: '#a1a1aa', fontSize: 16 }}>Custom radio not found.</Text>
        </View>
      </View>
    );
  }

  const accentColor = mix.accentColor || '#7c3aed';
  const isThisMixPlaying = playerState.activeMix?.id === mix.id && playerState.isPlaying;
  const isThisMixLoading = playerState.activeMix?.id === mix.id && playerState.isLoading;
  const liveProgress = resolvedSlot?.activeProgram ? calculateProgramProgress(resolvedSlot.activeProgram as any) : 0;

  const handleDelete = () => {
    Alert.alert('Delete Custom Radio', `Delete "${mix.name}"? This cannot be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await deleteCustomRadio(mix.id);
          router.back();
        },
      },
    ]);
  };

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ headerShown: false }} />
      <LinearGradient
        colors={[mix.accentColor || '#7c3aed', '#121024', '#000000']}
        locations={[0, 0.35, 0.72]}
        style={StyleSheet.absoluteFill}
      />

      <View style={[styles.topBar, { paddingTop: Math.max(insets.top, 16) + 4 }]}>
        <TouchableOpacity style={styles.iconBtn} onPress={() => router.back()}>
          <BlurView intensity={40} tint="dark" style={StyleSheet.absoluteFill} />
          <Ionicons name="chevron-back" size={22} color="#fff" />
        </TouchableOpacity>

        <View style={{ flexDirection: 'row', gap: 10 }}>
          <TouchableOpacity
            style={styles.iconBtn}
            onPress={() => router.push({ pathname: '/custom-radio-editor', params: { id: mix.id } })}
          >
            <BlurView intensity={40} tint="dark" style={StyleSheet.absoluteFill} />
            <Ionicons name="create-outline" size={20} color="#fff" />
          </TouchableOpacity>
          <TouchableOpacity style={styles.iconBtn} onPress={handleDelete}>
            <BlurView intensity={40} tint="dark" style={StyleSheet.absoluteFill} />
            <Ionicons name="trash-outline" size={20} color="#f87171" />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <View style={styles.heroBlock}>
          <View style={[styles.mixAvatar, { backgroundColor: mix.accentColor || '#7c3aed' }]}>
            <Ionicons name="radio" size={40} color="#fff" />
          </View>
          <Text style={styles.mixTitle}>{mix.name}</Text>
          <Text style={styles.mixSubtitle}>
            Custom Radio • {mixPrograms.length} {mixPrograms.length === 1 ? 'show' : 'shows'}
          </Text>

          <TouchableOpacity
            style={[styles.playButton, isThisMixPlaying && { backgroundColor: accentColor }]}
            onPress={async () => {
              if (isThisMixPlaying) await pause();
              else await playCustomRadio(mix);
            }}
            activeOpacity={0.88}
          >
            {isThisMixLoading ? (
              <ActivityIndicator color={isThisMixPlaying ? '#fff' : '#000'} />
            ) : (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Ionicons
                  name={isThisMixPlaying ? 'pause' : 'play'}
                  size={18}
                  color={isThisMixPlaying ? '#fff' : '#000'}
                />
                <Text style={[styles.playButtonText, { color: isThisMixPlaying ? '#fff' : '#000' }]}>
                  {isThisMixPlaying ? 'PAUSE CUSTOM RADIO' : 'PLAY CUSTOM RADIO'}
                </Text>
              </View>
            )}
          </TouchableOpacity>
        </View>

        {/* Now Airing / Next Up Card */}
        {resolvedSlot && (
          <View style={styles.statusCard}>
            {resolvedSlot.activeProgram ? (
              <>
                <View style={styles.statusHeader}>
                  <View style={styles.liveBadge}>
                    <View style={styles.liveDot} />
                    <Text style={styles.liveBadgeText}>ON AIR NOW</Text>
                  </View>
                  <Text style={styles.statusStation}>{resolvedSlot.activeStation?.name}</Text>
                </View>
                <Text style={styles.statusShowTitle}>{resolvedSlot.activeProgram.name}</Text>
                <View style={styles.progressTrack}>
                  <View
                    style={[
                      styles.progressFill,
                      { width: `${Math.round(liveProgress * 100)}%`, backgroundColor: accentColor },
                    ]}
                  />
                </View>
              </>
            ) : resolvedSlot.isFallback && resolvedSlot.activeStation ? (
              <>
                <Text style={[styles.statusKicker, { color: accentColor }]}>BETWEEN SHOWS • FALLBACK STATION</Text>
                <Text style={styles.statusShowTitle}>{resolvedSlot.activeStation.name}</Text>
              </>
            ) : (
              <>
                <Text style={[styles.statusKicker, { color: accentColor }]}>NO SHOW AIRING RIGHT NOW</Text>
                <Text style={styles.statusEmptyText}>
                  Add a fallback station in Edit if you want continuous music between shows.
                </Text>
              </>
            )}

            {resolvedSlot.nextProgram && resolvedSlot.nextStartLabel && (
              <View style={styles.upNextRow}>
                <Ionicons name="time-outline" size={14} color={accentColor} />
                <Text style={styles.upNextText} numberOfLines={1}>
                  Up next: {resolvedSlot.nextProgram.name} ({resolvedSlot.nextStartLabel})
                </Text>
              </View>
            )}
          </View>
        )}

        {/* Weekly Lineup with Day Filter Pills */}
        <View style={styles.lineupHeaderRow}>
          <Text style={styles.sectionHeader}>WEEKLY LINEUP</Text>
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.dayPillsRow}
          style={{ marginBottom: 12 }}
        >
          {[
            { key: 'TODAY', label: `Today (${todayName.slice(0, 3)})` },
            ...groupedLineup
              .filter(r => r.day.toLowerCase() !== todayName.toLowerCase())
              .map(r => ({ key: r.day, label: r.short })),
            { key: 'ALL', label: 'All' },
          ].map(pill => {
            const active = selectedDay === pill.key;
            return (
              <TouchableOpacity
                key={pill.key}
                style={[
                  styles.dayPill,
                  active && { backgroundColor: accentColor, borderColor: accentColor },
                ]}
                onPress={() => setSelectedDay(pill.key)}
                activeOpacity={0.8}
              >
                <Text style={[styles.dayPillText, active && styles.dayPillTextActive]}>
                  {pill.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        <View style={styles.lineupCard}>
          {visibleLineup.map((row, idx) => {
            const isToday = row.day.toLowerCase() === todayName.toLowerCase();
            return (
              <View
                key={row.day}
                style={[styles.lineupRow, idx < visibleLineup.length - 1 && styles.lineupRowBorder]}
              >
                <View
                  style={[
                    styles.dayBadge,
                    isToday && { backgroundColor: `${accentColor}33`, borderWidth: 1, borderColor: accentColor },
                  ]}
                >
                  <Text style={[styles.dayBadgeText, isToday && styles.dayBadgeTextToday]}>{row.short}</Text>
                </View>
                <View style={{ flex: 1, gap: 10 }}>
                  {row.entries.map((entry, i) => {
                    const isEntryLive =
                      isToday &&
                      resolvedSlot?.activeProgram?.id === entry.program.id &&
                      (() => {
                        const haiti = getHaitiTime();
                        const nowMin = haiti.hours * 60 + haiti.minutes;
                        const [sStr, eStr] = entry.timeRange.split('–');
                        const [sh, sm = '0'] = (sStr || '').split(':');
                        const [eh, em = '0'] = (eStr || '').split(':');
                        const startMin = (parseInt(sh, 10) || 0) * 60 + (parseInt(sm, 10) || 0);
                        const endMin = (parseInt(eh, 10) || 0) * 60 + (parseInt(em, 10) || 0);
                        return endMin > startMin
                          ? nowMin >= startMin && nowMin < endMin
                          : nowMin >= startMin || nowMin < endMin;
                      })();

                    return (
                      <TouchableOpacity
                        key={`${entry.program.id}-${i}`}
                        style={isEntryLive ? [styles.entryLiveBox, { borderColor: `${accentColor}80` }] : undefined}
                        onPress={() => router.push({ pathname: '/program-details', params: { id: entry.program.id } })}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <Text style={styles.entryTitle} numberOfLines={1}>{entry.program.name}</Text>
                          {isEntryLive && (
                            <View style={styles.entryLivePill}>
                              <Text style={styles.entryLivePillText}>LIVE</Text>
                            </View>
                          )}
                        </View>
                        <Text style={styles.entryMeta} numberOfLines={1}>
                          {entry.timeRange} • {entry.station?.name || 'Radio'}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  backStandalone: { position: 'absolute', left: 16, zIndex: 20, padding: 8 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  scrollContent: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 150 },
  heroBlock: { alignItems: 'center', marginTop: 4, marginBottom: 24 },
  mixAvatar: {
    width: 84,
    height: 84,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 14,
  },
  mixTitle: { color: '#fff', fontSize: 26, fontWeight: '900', textAlign: 'center' },
  mixSubtitle: { color: '#d4d4d8', fontSize: 13, fontWeight: '600', marginTop: 4, marginBottom: 18 },
  playButton: {
    width: '100%',
    height: 52,
    borderRadius: 14,
    backgroundColor: '#fff',
    justifyContent: 'center',
    alignItems: 'center',
  },
  playButtonActive: { backgroundColor: '#7c3aed' },
  playButtonText: { fontSize: 14, fontWeight: '900', letterSpacing: 0.8 },
  statusCard: {
    backgroundColor: '#141418',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#27272a',
    marginBottom: 24,
  },
  statusHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#ef4444',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#fff' },
  liveBadgeText: { color: '#fff', fontSize: 10, fontWeight: '800' },
  statusStation: { color: '#a1a1aa', fontSize: 12, fontWeight: '600' },
  statusKicker: { color: '#a78bfa', fontSize: 10, fontWeight: '800', letterSpacing: 1.2, marginBottom: 4 },
  statusShowTitle: { color: '#fff', fontSize: 18, fontWeight: '800', marginBottom: 10 },
  statusEmptyText: { color: '#a1a1aa', fontSize: 13, marginBottom: 10 },
  progressTrack: { height: 4, backgroundColor: 'rgba(255,255,255,0.14)', borderRadius: 2, overflow: 'hidden', marginBottom: 10 },
  progressFill: { height: '100%', backgroundColor: '#a78bfa' },
  upNextRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  upNextText: { color: '#d4d4d8', fontSize: 12, fontWeight: '600', flex: 1 },
  sectionHeader: { color: '#71717a', fontSize: 11, fontWeight: '900', letterSpacing: 2, marginBottom: 10 },
  lineupHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  dayPillsRow: { gap: 8, paddingRight: 10 },
  dayPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#141418',
    borderWidth: 1,
    borderColor: '#27272a',
  },
  dayPillText: { color: '#a1a1aa', fontSize: 12, fontWeight: '700' },
  dayPillTextActive: { color: '#fff' },
  entryLiveBox: {
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
  },
  entryLivePill: {
    backgroundColor: '#ef4444',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  entryLivePillText: { color: '#fff', fontSize: 9, fontWeight: '900', letterSpacing: 0.6 },
  lineupCard: {
    backgroundColor: '#141418',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#27272a',
  },
  lineupRow: { flexDirection: 'row', paddingVertical: 12, gap: 12, alignItems: 'flex-start' },
  lineupRowBorder: { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' },
  dayBadge: { width: 46, paddingVertical: 5, borderRadius: 8, backgroundColor: '#1f1f26', alignItems: 'center' },
  dayBadgeToday: { backgroundColor: 'rgba(124, 58, 237, 0.35)', borderWidth: 1, borderColor: '#a78bfa' },
  dayBadgeText: { color: '#a1a1aa', fontSize: 11, fontWeight: '800', textTransform: 'uppercase' },
  dayBadgeTextToday: { color: '#fff' },
  entryTitle: { color: '#fff', fontSize: 14, fontWeight: '700' },
  entryMeta: { color: '#a1a1aa', fontSize: 12, marginTop: 2 },
});
