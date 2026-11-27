import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  AppState,
  Easing,
  Modal,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
  useWindowDimensions,
} from 'react-native';
import TextTicker from 'react-native-text-ticker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { useData } from '../contexts/DataContext';
import { useFavorites } from '../contexts/FavoritesContext';
import { usePlayer } from '../contexts/PlayerContext';
import AdBanner from '../components/AdBanner';
import { refreshZenoNowPlaying } from '../lib/edgeStreamClient';
import { calculateProgramProgress, getCurrentProgram, Program } from '../utils/timeUtils';

const SLEEP_OPTIONS = [
  { label: 'Off', minutes: null },
  { label: '15 minutes', minutes: 15 },
  { label: '30 minutes', minutes: 30 },
  { label: '45 minutes', minutes: 45 },
  { label: '60 minutes', minutes: 60 },
];

export default function MiniPlayer() {
  const insets = useSafeAreaInsets();
  const {
    playerState,
    playStation,
    switchQuality,
    pause,
    stop,
    retry,
    refreshNowPlayingTitle,
    setSleepTimer,
  } = usePlayer();
  const { programs } = useData();
  const { favorites, toggleFavorite } = useFavorites();

  const slideAnim = useRef(new Animated.Value(200)).current;
  const scrollAnim = useRef(new Animated.Value(0)).current;
  const [liveInfo, setLiveInfo] = useState<{ program: Program | null; progress: number }>({
    program: null,
    progress: 0,
  });
  const [isQualityMenuVisible, setQualityMenuVisible] = useState(false);
  const [isSleepMenuVisible, setSleepMenuVisible] = useState(false);
  const [isFullPlayerVisible, setFullPlayerVisible] = useState(false);
  const [appState, setAppState] = useState(AppState.currentState);
  const [sleepRemainingMin, setSleepRemainingMin] = useState<number | null>(null);
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;

  const streamInfo = playerState.streamInfo;

  // Track foreground/background state so we don't poll metadata when backgrounded
  useEffect(() => {
    const sub = AppState.addEventListener('change', nextState => setAppState(nextState));
    return () => sub.remove();
  }, []);

  // Reset modals cleanly whenever playback stops (fixes Full Player auto-reopening bug)
  useEffect(() => {
    if (!playerState.currentStation) {
      setFullPlayerVisible(false);
      setQualityMenuVisible(false);
      setSleepMenuVisible(false);
    }
  }, [playerState.currentStation]);

  // Update sleep timer countdown label every 15s when active
  useEffect(() => {
    if (!playerState.sleepTimerEndsAt) {
      setSleepRemainingMin(null);
      return;
    }
    const updateRemaining = () => {
      const rem = Math.max(1, Math.ceil((playerState.sleepTimerEndsAt! - Date.now()) / 60000));
      setSleepRemainingMin(rem);
    };
    updateRemaining();
    const interval = setInterval(updateRemaining, 15_000);
    return () => clearInterval(interval);
  }, [playerState.sleepTimerEndsAt]);

  // Periodic Zeno now-playing refresh — ONLY when actively playing & app is foregrounded
  const activeUrl = playerState.activeStreamUrl || playerState.currentStation?.streamUrl;
  const updateNowPlaying = useCallback(async () => {
    if (!activeUrl) return;
    const title = await refreshZenoNowPlaying(activeUrl);
    if (title !== null) {
      refreshNowPlayingTitle(title);
    }
  }, [activeUrl, refreshNowPlayingTitle]);

  useEffect(() => {
    if (!playerState.currentStation || !playerState.isPlaying || appState !== 'active') return;
    const interval = setInterval(updateNowPlaying, 30_000);
    return () => clearInterval(interval);
  }, [playerState.currentStation?.id, playerState.isPlaying, appState, updateNowPlaying]);

  // Update live show & progress bar every 15s
  useEffect(() => {
    if (!playerState.currentStation) return;
    const update = () => {
      const program = getCurrentProgram(programs, playerState.currentStation!.id);
      const progress = program ? calculateProgramProgress(program) : 0;
      setLiveInfo({ program: program || null, progress });
    };
    update();
    const interval = setInterval(update, 15_000);
    return () => clearInterval(interval);
  }, [playerState.currentStation, programs]);

  // Entry/exit animation
  useEffect(() => {
    Animated.timing(slideAnim, {
      toValue: playerState.currentStation ? 0 : 200,
      duration: playerState.currentStation ? 350 : 250,
      easing: playerState.currentStation ? Easing.out(Easing.back(1)) : Easing.in(Easing.ease),
      useNativeDriver: true,
    }).start();
  }, [playerState.currentStation, slideAnim]);

  // Vertical ticker animation between Station Name and Live Show / Track
  const lastProgramId = useRef<string | null>(null);
  useEffect(() => {
    if (!playerState.currentStation || playerState.error) {
      scrollAnim.setValue(0);
      lastProgramId.current = null;
      return;
    }

    const currentProgId = liveInfo.program?.id || 'live';
    if (currentProgId === lastProgramId.current) return;
    lastProgramId.current = currentProgId;

    scrollAnim.setValue(0);
    let cancelled = false;

    const startAnimation = () => {
      if (cancelled) return;
      Animated.sequence([
        Animated.delay(4000),
        Animated.timing(scrollAnim, {
          toValue: -1,
          duration: 600,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.delay(4000),
        Animated.timing(scrollAnim, {
          toValue: 0,
          duration: 600,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]).start(result => {
        if (!cancelled && result.finished) startAnimation();
      });
    };

    startAnimation();
    return () => {
      cancelled = true;
      scrollAnim.stopAnimation();
    };
  }, [liveInfo.program?.id, playerState.currentStation?.id, playerState.error, scrollAnim]);

  const subtitleText = useMemo(() => {
    const rawNowPlaying = streamInfo?.nowPlaying?.trim();
    if (rawNowPlaying && rawNowPlaying !== '-' && rawNowPlaying !== ' - ') return rawNowPlaying;
    if (liveInfo.program && liveInfo.program.name.trim() !== '-') return liveInfo.program.name;
    if (liveInfo.program?.description) return liveInfo.program.description;
    if (liveInfo.program?.host) return liveInfo.program.host;
    return 'Live Stream';
  }, [streamInfo?.nowPlaying, liveInfo.program]);

  const streamBadgeText = useMemo(() => {
    const parts: string[] = ['LIVE'];
    if (streamInfo?.icyBitrate) parts.push(`${streamInfo.icyBitrate} kbps`);
    if (streamInfo?.protocol && streamInfo.protocol !== 'UNKNOWN') parts.push(streamInfo.protocol);
    return parts.join(' • ');
  }, [streamInfo?.icyBitrate, streamInfo?.protocol]);

  if (!playerState.currentStation) return null;

  const isFavorite = favorites.includes(playerState.currentStation.id);

  const handlePlayPause = async () => {
    if (playerState.isLoading) return;
    if (playerState.error) {
      await retry();
      return;
    }
    if (playerState.isPlaying) await pause();
    else await playStation(playerState.currentStation!);
  };

  const handleStop = async () => {
    setFullPlayerVisible(false);
    await stop();
  };

  const handleSelectQuality = async (qualityUrl: string | 'auto') => {
    setQualityMenuVisible(false);
    await switchQuality(qualityUrl);
  };

  const handleShare = async () => {
    if (!playerState.currentStation) return;
    try {
      await Share.share({
        message: `Listening to ${playerState.currentStation.name} live on Rezoa Radio!`,
      });
    } catch {
      // User cancelled share sheet
    }
  };

  const getQualityBtnLabel = () => {
    if (playerState.preferredQuality === 'auto') return 'AUTO';
    const stream = playerState.currentStation?.streams?.find(s => s.url === playerState.preferredQuality);
    return stream ? `${stream.bitrate}k` : 'AUTO';
  };

  const logoSource = playerState.currentStation?.logo
    ? {
        uri: playerState.currentStation.logo.startsWith('http')
          ? playerState.currentStation.logo
          : `https:${playerState.currentStation.logo}`,
      }
    : require('../assets/images/app-icon-primary.png');

  const translateY = scrollAnim.interpolate({
    inputRange: [-1, 0],
    outputRange: [-24, 0],
  });

  const bottomPadding = isLandscape ? 0 : Math.max(insets.bottom, 8);

  return (
    <Animated.View
      style={[
        styles.container,
        isLandscape
          ? [styles.containerLandscape, { width: 200 + Math.max(0, insets.left), paddingLeft: Math.max(0, insets.left) }]
          : {},
        {
          transform: [{ translateY: slideAnim }],
          bottom: 0,
          height: isLandscape ? 120 : 64 + bottomPadding,
          paddingBottom: bottomPadding,
        },
      ]}
    >
      <View style={[styles.contentContainer, isLandscape ? styles.contentContainerLandscape : {}]}>
        <View style={[styles.mainRow, isLandscape ? styles.mainRowLandscape : {}]}>
          <TouchableOpacity
            style={[styles.leftGroup, isLandscape ? styles.leftGroupLandscape : {}]}
            activeOpacity={0.8}
            onPress={() => setFullPlayerVisible(true)}
          >
            <Image
              source={logoSource}
              style={[styles.stationLogo, isLandscape ? styles.stationLogoLandscape : {}]}
              contentFit="contain"
              cachePolicy="memory-disk"
            />
            <View style={[styles.infoSection, isLandscape ? styles.infoSectionLandscape : {}]}>
              {playerState.error ? (
                <View>
                  <Text style={styles.stationTitleCompact} numberOfLines={1}>
                    {playerState.currentStation.name}
                  </Text>
                  <Text style={styles.errorInline} numberOfLines={1}>
                    {playerState.error}
                  </Text>
                </View>
              ) : playerState.activeMix ? (
                <View>
                  <Text style={styles.stationTitleCompact} numberOfLines={1}>
                    {playerState.activeMixSlot?.activeProgram?.name ||
                      (playerState.activeMixSlot?.activeStation
                        ? playerState.currentStation.name
                        : playerState.activeMix.name)}
                  </Text>
                  <Text
                    style={[styles.mixMiniSubtitle, { color: playerState.activeMix.accentColor || '#a78bfa' }]}
                    numberOfLines={1}
                  >
                    {playerState.activeMixSlot?.activeStation
                      ? `${playerState.activeMix.name} • ${playerState.currentStation.name}`
                      : playerState.activeMixSlot?.nextProgram && playerState.activeMixSlot?.nextStartLabel
                        ? `Next: ${playerState.activeMixSlot.nextProgram.name} (${playerState.activeMixSlot.nextStartLabel})`
                        : 'Waiting for next scheduled show'}
                  </Text>
                </View>
              ) : (
                <View style={styles.scrollClip}>
                  <Animated.View style={{ transform: [{ translateY }] }}>
                    <View style={styles.textTrack}>
                      <TextTicker
                        style={styles.stationTitle}
                        scrollSpeed={40}
                        loop
                        bounce={false}
                        repeatSpacer={50}
                        marqueeDelay={2000}
                      >
                        {playerState.currentStation.name}
                      </TextTicker>
                    </View>
                    <View style={styles.textTrack}>
                      <TextTicker
                        style={styles.programTitle}
                        scrollSpeed={40}
                        loop
                        bounce={false}
                        repeatSpacer={50}
                        marqueeDelay={2000}
                      >
                        {subtitleText}
                      </TextTicker>
                    </View>
                  </Animated.View>
                </View>
              )}
            </View>
          </TouchableOpacity>

          <View style={[styles.controls, isLandscape ? styles.controlsLandscape : {}]}>
            {playerState.currentStation?.streams && playerState.currentStation.streams.length > 1 ? (
              <TouchableOpacity onPress={() => setQualityMenuVisible(true)} style={styles.qualityBtn} activeOpacity={0.7}>
                <Text style={styles.qualityText}>{getQualityBtnLabel()}</Text>
              </TouchableOpacity>
            ) : null}
            {playerState.isLoading ? (
              <ActivityIndicator size="small" color="#a78bfa" style={styles.loadingIndicator} />
            ) : playerState.error ? (
              <TouchableOpacity onPress={retry} style={styles.button} activeOpacity={0.7}>
                <Ionicons name="refresh" size={22} color="#a78bfa" />
              </TouchableOpacity>
            ) : (
              <TouchableOpacity onPress={handlePlayPause} style={styles.button} activeOpacity={0.7}>
                <Ionicons name={playerState.isPlaying ? 'pause' : 'play'} size={24} color="#fff" />
              </TouchableOpacity>
            )}
            <TouchableOpacity onPress={handleStop} style={styles.button} activeOpacity={0.7}>
              <Ionicons name="square" size={20} color="#fff" />
            </TouchableOpacity>
          </View>
        </View>

        {liveInfo.program ? (
          <View style={styles.progressContainer}>
            <View style={[styles.progressBar, { width: `${liveInfo.progress * 100}%` }]} />
          </View>
        ) : null}
      </View>

      {/* Full Player Modal */}
      <Modal
        visible={isFullPlayerVisible}
        animationType="slide"
        transparent={true}
        statusBarTranslucent={true}
        onRequestClose={() => setFullPlayerVisible(false)}
      >
        <LinearGradient
          colors={['#2e1065', '#000000']}
          style={[
            styles.fullPlayerBackground,
            {
              paddingTop: Platform.OS === 'ios' ? Math.max(insets.top, 20) : insets.top,
              paddingBottom: insets.bottom,
              paddingLeft: insets.left,
              paddingRight: insets.right,
            },
          ]}
        >
          <View style={styles.fullPlayerHeader}>
            <TouchableOpacity onPress={() => setFullPlayerVisible(false)} style={styles.fullPlayerCloseBtn}>
              <Ionicons name="chevron-down" size={24} color="#fff" />
            </TouchableOpacity>
            <View style={styles.fullPlayerHeaderCenter}>
              <Text style={styles.fullPlayerHeaderText} numberOfLines={1}>
                {playerState.activeMix ? playerState.activeMix.name : 'Now Playing'}
              </Text>
              <View style={styles.streamBadge}>
                <View style={styles.streamBadgeDot} />
                <Text style={styles.streamBadgeText}>
                  {playerState.activeMix ? `CUSTOM RADIO • ${streamBadgeText}` : streamBadgeText}
                </Text>
              </View>
            </View>
            <TouchableOpacity onPress={handleShare} style={styles.fullPlayerCloseBtn}>
              <Ionicons name="share-outline" size={20} color="#fff" />
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={[styles.fullPlayerScroll, isLandscape && styles.fullPlayerScrollLandscape]}>
            <View style={isLandscape ? styles.fullPlayerRowLandscape : {}}>
              <View style={isLandscape ? styles.fullPlayerLeftColLandscape : {}}>
                <View style={[styles.fullPlayerArtworkContainer, isLandscape ? styles.fullPlayerArtworkLandscape : {}]}>
                  <Image
                    source={
                      liveInfo.program?.poster
                        ? {
                            uri: liveInfo.program.poster.startsWith('http')
                              ? liveInfo.program.poster
                              : `https:${liveInfo.program.poster}`,
                          }
                        : logoSource
                    }
                    style={[styles.fullPlayerArtwork, isLandscape ? styles.fullPlayerArtworkImageLandscape : {}]}
                    contentFit="contain"
                    cachePolicy="memory-disk"
                  />
                </View>
                {isLandscape && (
                  <View style={styles.landscapeAdContainer}>
                    <AdBanner type="banner" unitId="ca-app-pub-3065572808298366/4611716273" />
                  </View>
                )}
              </View>

              <View style={isLandscape ? styles.fullPlayerRightColLandscape : {}}>
                <View style={styles.fullPlayerInfo}>
                  <TextTicker
                    style={styles.fullPlayerStationTitle}
                    scrollSpeed={40}
                    loop
                    bounce={false}
                    repeatSpacer={50}
                    marqueeDelay={2000}
                  >
                    {playerState.currentStation.name}
                  </TextTicker>
                  <TextTicker
                    style={styles.fullPlayerProgramTitle}
                    scrollSpeed={40}
                    loop
                    bounce={false}
                    repeatSpacer={50}
                    marqueeDelay={2000}
                  >
                    {subtitleText}
                  </TextTicker>
                  {playerState.activeMix && playerState.activeMixSlot?.nextProgram && playerState.activeMixSlot.nextStartLabel ? (
                    <Text style={styles.upNextText} numberOfLines={1}>
                      Up next: {playerState.activeMixSlot.nextProgram.name} ({playerState.activeMixSlot.nextStartLabel})
                    </Text>
                  ) : null}
                  {playerState.error ? (
                    <View style={styles.fullPlayerErrorRow}>
                      <Text style={styles.fullPlayerError} numberOfLines={2}>
                        {playerState.error}
                      </Text>
                      {!playerState.isLoading && (
                        <TouchableOpacity onPress={retry} style={styles.retryPill}>
                          <Ionicons name="refresh" size={14} color="#fff" />
                          <Text style={styles.retryPillText}>Retry</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  ) : null}
                </View>

                {liveInfo.program ? (
                  <View style={styles.fullPlayerProgressWrapper}>
                    <View style={styles.fullPlayerProgressBarContainer}>
                      <View style={[styles.fullPlayerProgressBar, { width: `${liveInfo.progress * 100}%` }]} />
                    </View>
                  </View>
                ) : null}

                {/* Primary Playback Controls */}
                <View style={styles.fullPlayerControls}>
                  <TouchableOpacity
                    onPress={() => toggleFavorite(playerState.currentStation!.id)}
                    style={styles.fullPlayerControlBtn}
                    activeOpacity={0.7}
                  >
                    <Ionicons
                      name={isFavorite ? 'heart' : 'heart-outline'}
                      size={28}
                      color={isFavorite ? '#ef4444' : '#d1d5db'}
                    />
                  </TouchableOpacity>

                  {playerState.isLoading ? (
                    <ActivityIndicator size="large" color="#a78bfa" style={styles.fullPlayerPlayPauseBtn} />
                  ) : (
                    <TouchableOpacity onPress={handlePlayPause} style={styles.fullPlayerPlayPauseBtn} activeOpacity={0.7}>
                      <Ionicons
                        name={playerState.isPlaying ? 'pause-circle' : 'play-circle'}
                        size={80}
                        color="#fff"
                      />
                    </TouchableOpacity>
                  )}

                  <TouchableOpacity onPress={handleStop} style={styles.fullPlayerControlBtn} activeOpacity={0.7}>
                    <Ionicons name="square" size={26} color="#d1d5db" />
                  </TouchableOpacity>
                </View>

                {/* Secondary Utility Row: Stream Quality + Sleep Timer */}
                <View style={styles.utilityRow}>
                  {playerState.currentStation?.streams && playerState.currentStation.streams.length > 1 ? (
                    <TouchableOpacity
                      onPress={() => setQualityMenuVisible(true)}
                      style={styles.utilityPill}
                      activeOpacity={0.75}
                    >
                      <Ionicons name="options-outline" size={16} color="#a78bfa" />
                      <Text style={styles.utilityPillText}>Quality: {getQualityBtnLabel()}</Text>
                    </TouchableOpacity>
                  ) : null}

                  <TouchableOpacity
                    onPress={() => setSleepMenuVisible(true)}
                    style={[styles.utilityPill, sleepRemainingMin !== null && styles.utilityPillActive]}
                    activeOpacity={0.75}
                  >
                    <Ionicons name="moon-outline" size={16} color="#a78bfa" />
                    <Text style={styles.utilityPillText}>
                      {sleepRemainingMin !== null ? `Sleep: ${sleepRemainingMin}m` : 'Sleep Timer'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </ScrollView>

          {!isLandscape && (
            <View style={styles.portraitAdContainer}>
              <AdBanner type="banner" unitId="ca-app-pub-3065572808298366/4611716273" />
            </View>
          )}
        </LinearGradient>
      </Modal>

      {/* Quality Selection Modal */}
      <Modal
        visible={isQualityMenuVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setQualityMenuVisible(false)}
      >
        <TouchableWithoutFeedback onPress={() => setQualityMenuVisible(false)}>
          <View style={styles.modalOverlay}>
            <TouchableWithoutFeedback onPress={() => {}}>
              <View style={styles.modalContent}>
                <Text style={styles.modalTitle}>Stream Quality</Text>
                <ScrollView style={styles.modalScroll}>
                  <TouchableOpacity
                    style={[styles.modalOption, playerState.preferredQuality === 'auto' && styles.modalOptionActive]}
                    onPress={() => handleSelectQuality('auto')}
                  >
                    <Text
                      style={[
                        styles.modalOptionText,
                        playerState.preferredQuality === 'auto' && styles.modalOptionTextActive,
                      ]}
                    >
                      Auto (Smart Selection)
                    </Text>
                  </TouchableOpacity>

                  {playerState.currentStation?.streams &&
                    [...playerState.currentStation.streams]
                      .sort((a, b) => b.bitrate - a.bitrate)
                      .map((stream, idx) => {
                        const isActive = playerState.preferredQuality === stream.url;
                        return (
                          <TouchableOpacity
                            key={`${stream.url}-${idx}`}
                            style={[styles.modalOption, isActive && styles.modalOptionActive]}
                            onPress={() => handleSelectQuality(stream.url)}
                          >
                            <Text style={[styles.modalOptionText, isActive && styles.modalOptionTextActive]}>
                              {stream.label} ({stream.bitrate}k {stream.format.toUpperCase()})
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                </ScrollView>
              </View>
            </TouchableWithoutFeedback>
          </View>
        </TouchableWithoutFeedback>
      </Modal>

      {/* Sleep Timer Modal */}
      <Modal
        visible={isSleepMenuVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setSleepMenuVisible(false)}
      >
        <TouchableWithoutFeedback onPress={() => setSleepMenuVisible(false)}>
          <View style={styles.modalOverlay}>
            <TouchableWithoutFeedback onPress={() => {}}>
              <View style={styles.modalContent}>
                <Text style={styles.modalTitle}>Sleep Timer</Text>
                {SLEEP_OPTIONS.map(opt => {
                  const isActive =
                    (opt.minutes === null && !playerState.sleepTimerEndsAt) ||
                    (opt.minutes !== null && sleepRemainingMin !== null && Math.abs(sleepRemainingMin - opt.minutes) <= 1);
                  return (
                    <TouchableOpacity
                      key={opt.label}
                      style={[styles.modalOption, isActive && styles.modalOptionActive]}
                      onPress={() => {
                        setSleepTimer(opt.minutes);
                        setSleepMenuVisible(false);
                      }}
                    >
                      <Text style={[styles.modalOptionText, isActive && styles.modalOptionTextActive]}>
                        {opt.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </TouchableWithoutFeedback>
          </View>
        </TouchableWithoutFeedback>
      </Modal>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: 0,
    right: 0,
    backgroundColor: '#0e0b1a',
    overflow: 'hidden',
    zIndex: 100,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.12)',
    justifyContent: 'center',
  },
  containerLandscape: {
    right: 'auto',
    width: 200,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.1)',
    borderRightWidth: 1,
    borderRightColor: 'rgba(255,255,255,0.1)',
    backgroundColor: '#121212',
  },
  contentContainer: {
    flex: 1,
    width: '100%',
  },
  contentContainerLandscape: {
    paddingVertical: 2,
  },
  mainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    flex: 1,
    width: '100%',
  },
  mainRowLandscape: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 0,
    paddingHorizontal: 12,
  },
  leftGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
  },
  leftGroupLandscape: {
    width: '100%',
    flex: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  infoSection: {
    flex: 1,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  infoSectionLandscape: {
    flex: 1,
    width: 'auto',
  },
  stationLogo: {
    width: 56,
    height: 40,
    borderRadius: 6,
    marginRight: 12,
  },
  stationLogoLandscape: {
    width: '30%',
    height: 44,
    borderRadius: 6,
    marginRight: 0,
    alignSelf: 'center',
  },
  scrollClip: {
    height: 24,
    overflow: 'hidden',
  },
  textTrack: {
    height: 24,
    justifyContent: 'center',
  },
  stationTitle: {
    color: '#a78bfa',
    fontSize: 15,
    fontWeight: 'bold',
    letterSpacing: 0.3,
  },
  stationTitleCompact: {
    color: '#f4f4f5',
    fontSize: 14,
    fontWeight: '700',
  },
  mixMiniSubtitle: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 1,
  },
  programTitle: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '600',
  },
  errorInline: {
    color: '#f87171',
    fontSize: 11,
    fontWeight: '600',
    marginTop: 1,
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  controlsLandscape: {
    width: '100%',
    justifyContent: 'space-evenly',
    gap: 4,
  },
  button: {
    padding: 8,
    marginLeft: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingIndicator: {
    padding: 8,
    marginLeft: 10,
  },
  progressContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 2,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  progressBar: {
    height: '100%',
    backgroundColor: '#a78bfa',
  },
  qualityBtn: {
    paddingHorizontal: 6,
    paddingVertical: 3,
    marginRight: 4,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  qualityText: {
    color: '#fff',
    fontSize: 10,
    fontWeight: 'bold',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContent: {
    width: 290,
    backgroundColor: '#18181b',
    borderRadius: 14,
    padding: 16,
    maxHeight: 420,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  modalTitle: {
    color: '#a78bfa',
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 12,
    textAlign: 'center',
  },
  modalScroll: {
    maxHeight: 300,
  },
  modalOption: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 8,
    marginBottom: 4,
  },
  modalOptionActive: {
    backgroundColor: 'rgba(167, 139, 250, 0.2)',
  },
  modalOptionText: {
    color: '#d1d5db',
    fontSize: 15,
  },
  modalOptionTextActive: {
    color: '#a78bfa',
    fontWeight: 'bold',
  },
  fullPlayerBackground: {
    flex: 1,
  },
  fullPlayerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  fullPlayerHeaderCenter: {
    alignItems: 'center',
  },
  fullPlayerCloseBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.3)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  fullPlayerHeaderText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  streamBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  streamBadgeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#ef4444',
  },
  streamBadgeText: {
    color: '#e4e4e7',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  fullPlayerScroll: {
    flexGrow: 1,
    paddingHorizontal: 24,
    justifyContent: 'center',
    paddingBottom: 24,
  },
  fullPlayerScrollLandscape: {
    paddingHorizontal: 0,
    justifyContent: 'center',
  },
  fullPlayerRowLandscape: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    paddingHorizontal: 24,
  },
  fullPlayerLeftColLandscape: {
    flex: 1,
    paddingRight: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fullPlayerRightColLandscape: {
    flex: 1,
    paddingLeft: 16,
    justifyContent: 'center',
  },
  landscapeAdContainer: {
    marginTop: 20,
    width: '100%',
    alignItems: 'center',
  },
  portraitAdContainer: {
    width: '100%',
    alignItems: 'center',
    paddingBottom: 10,
    paddingTop: 10,
  },
  fullPlayerArtworkContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 28,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.5,
    shadowRadius: 20,
    elevation: 10,
  },
  fullPlayerArtworkLandscape: {
    marginBottom: 0,
  },
  fullPlayerArtwork: {
    width: '100%',
    aspectRatio: 1,
    maxWidth: 320,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  fullPlayerArtworkImageLandscape: {
    width: 'auto',
    height: 200,
    aspectRatio: 1,
  },
  fullPlayerInfo: {
    alignItems: 'center',
    marginBottom: 24,
  },
  fullPlayerStationTitle: {
    color: '#a78bfa',
    fontSize: 26,
    fontWeight: 'bold',
    marginBottom: 6,
    textAlign: 'center',
  },
  fullPlayerProgramTitle: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '500',
    opacity: 0.85,
    textAlign: 'center',
  },
  upNextText: {
    color: '#a78bfa',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 8,
    textAlign: 'center',
  },
  fullPlayerErrorRow: {
    marginTop: 10,
    alignItems: 'center',
    gap: 8,
  },
  fullPlayerError: {
    color: '#f87171',
    fontSize: 13,
    textAlign: 'center',
  },
  retryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#7c3aed',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 16,
  },
  retryPillText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
  },
  fullPlayerProgressWrapper: {
    marginBottom: 28,
    width: '100%',
  },
  fullPlayerProgressBarContainer: {
    height: 5,
    backgroundColor: 'rgba(255,255,255,0.2)',
    borderRadius: 3,
    overflow: 'hidden',
  },
  fullPlayerProgressBar: {
    height: '100%',
    backgroundColor: '#a78bfa',
    borderRadius: 3,
  },
  fullPlayerControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-evenly',
  },
  fullPlayerControlBtn: {
    width: 56,
    height: 56,
    justifyContent: 'center',
    alignItems: 'center',
  },
  fullPlayerPlayPauseBtn: {
    width: 92,
    height: 92,
    justifyContent: 'center',
    alignItems: 'center',
  },
  utilityRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 20,
  },
  utilityPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  utilityPillActive: {
    backgroundColor: 'rgba(124, 58, 237, 0.28)',
    borderColor: '#a78bfa',
  },
  utilityPillText: {
    color: '#e4e4e7',
    fontSize: 12,
    fontWeight: '600',
  },
});
