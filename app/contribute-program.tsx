import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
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
import { useContributions } from '../contexts/ContributionsContext';
import { useData } from '../contexts/DataContext';
import { isSafeStreamUrl } from '../lib/edgeStreamClient';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
const WEEKEND = ['Saturday', 'Sunday'];
const HOURS = Array.from({ length: 24 }, (_, i) => i.toString().padStart(2, '0'));
const MINUTES = ['00', '15', '30', '45'];
const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export default function ContributeProgramScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;
  const { stationId } = useLocalSearchParams();
  const resolvedStationId = Array.isArray(stationId) ? stationId[0] : stationId;
  const { stations } = useData();
  const station = useMemo(
    () => stations.find(s => s.id === resolvedStationId),
    [stations, resolvedStationId]
  );
  const router = useRouter();
  const { user } = useAuth();
  const { addContribution: submitProgram } = useContributions();

  const [name, setName] = useState('');
  const [host, setHost] = useState('');
  const [description, setDescription] = useState('');
  const [poster, setPoster] = useState('');
  const [posterError, setPosterError] = useState(false);
  const [schedules, setSchedules] = useState([
    { startTime: '09:00', endTime: '10:00', days: [...WEEKDAYS] },
  ]);
  const [submitting, setSubmitting] = useState(false);

  // Time picker modal state
  const [timePickerTarget, setTimePickerTarget] = useState<{
    slotIndex: number;
    field: 'startTime' | 'endTime';
  } | null>(null);
  const [pickedHour, setPickedHour] = useState('09');
  const [pickedMinute, setPickedMinute] = useState('00');

  const openTimePicker = (slotIndex: number, field: 'startTime' | 'endTime') => {
    const currentVal = schedules[slotIndex][field] || '09:00';
    const [h = '09', m = '00'] = currentVal.split(':');
    setPickedHour(HOURS.includes(h) ? h : '09');
    setPickedMinute(MINUTES.includes(m) ? m : '00');
    setTimePickerTarget({ slotIndex, field });
  };

  const confirmTimePick = () => {
    if (!timePickerTarget) return;
    const { slotIndex, field } = timePickerTarget;
    const next = [...schedules];
    next[slotIndex] = { ...next[slotIndex], [field]: `${pickedHour}:${pickedMinute}` };
    setSchedules(next);
    setTimePickerTarget(null);
  };

  const toggleDay = (index: number, day: string) => {
    const next = [...schedules];
    const days = next[index].days;
    next[index] = {
      ...next[index],
      days: days.includes(day) ? days.filter(d => d !== day) : [...days, day],
    };
    setSchedules(next);
  };

  const applyDayPreset = (index: number, preset: string[]) => {
    const next = [...schedules];
    next[index] = { ...next[index], days: [...preset] };
    setSchedules(next);
  };

  const addScheduleSlot = () => {
    setSchedules([...schedules, { startTime: '12:00', endTime: '13:00', days: [...WEEKDAYS] }]);
  };

  const removeScheduleSlot = (index: number) => {
    if (schedules.length > 1) {
      setSchedules(schedules.filter((_, i) => i !== index));
    }
  };

  const trimmedPoster = poster.trim();
  const isPosterValidUrl = trimmedPoster.length > 0 && isSafeStreamUrl(trimmedPoster);

  const handleSubmit = async () => {
    if (!user) {
      Alert.alert('Login Required', 'Please sign in to contribute a program.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign In', onPress: () => router.push('/login') },
      ]);
      return;
    }

    if (name.trim().length < 2) {
      Alert.alert('Program Name Required', 'Please enter a program name (at least 2 characters).');
      return;
    }

    if (trimmedPoster && !isPosterValidUrl) {
      Alert.alert('Invalid Poster URL', 'Poster URL must be a valid public http:// or https:// address.');
      return;
    }

    for (let i = 0; i < schedules.length; i++) {
      const slot = schedules[i];
      if (!TIME_REGEX.test(slot.startTime) || !TIME_REGEX.test(slot.endTime)) {
        Alert.alert('Invalid Time', `Slot ${i + 1} must have valid 24-hour times (HH:MM).`);
        return;
      }
      if (slot.startTime === slot.endTime) {
        Alert.alert('Invalid Time Range', `Slot ${i + 1} start and end times cannot be identical.`);
        return;
      }
      if (slot.days.length === 0) {
        Alert.alert('Select Days', `Please select at least one day for Slot ${i + 1}.`);
        return;
      }
    }

    try {
      setSubmitting(true);
      await submitProgram({
        stationId: resolvedStationId as string,
        name: name.trim(),
        host: host.trim() || undefined,
        description: description.trim() || undefined,
        poster: trimmedPoster || undefined,
        schedules,
      });
      Alert.alert(t('contribute.success'), 'Your submission has been sent for review.', [
        { text: 'OK', onPress: () => router.back() },
      ]);
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'Failed to save contribution.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!station) return null;

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ headerShown: false }} />
      <LinearGradient colors={['#1e1b4b', '#09090b', '#000']} locations={[0, 0.4, 1]} style={StyleSheet.absoluteFill} />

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

      {isLandscape && <TopNavigation rightComponent={<LanguageDropdown />} />}

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[{ flex: 1 }, isLandscape && { marginLeft: 200 + Math.max(0, insets.left) }]}
      >
        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            { paddingTop: Math.max(insets.top, 20) + 56, maxWidth: 800, alignSelf: 'center', width: '100%' },
          ]}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.stationBanner}>
            <Text style={styles.contributingTo}>{t('contribute.contributingTo')}</Text>
            <Text style={styles.stationName}>{station.name}</Text>
          </View>

          {/* Upfront Sign-In Banner for Guests */}
          {!user && (
            <View style={styles.authBanner}>
              <Ionicons name="lock-closed-outline" size={18} color="#a78bfa" />
              <Text style={styles.authBannerText}>Sign in required to submit a program.</Text>
              <TouchableOpacity style={styles.authBannerBtn} onPress={() => router.push('/login')}>
                <Text style={styles.authBannerBtnText}>Sign In</Text>
              </TouchableOpacity>
            </View>
          )}

          <View style={styles.section}>
            <Text style={styles.label}>{t('contribute.programName')}</Text>
            <TextInput
              style={styles.input}
              placeholder={t('contribute.programNamePlaceholder')}
              placeholderTextColor="#71717a"
              value={name}
              onChangeText={setName}
              maxLength={150}
            />
          </View>

          <View style={styles.section}>
            <Text style={styles.label}>{t('contribute.hostName')}</Text>
            <TextInput
              style={styles.input}
              placeholder={t('contribute.hostNamePlaceholder')}
              placeholderTextColor="#71717a"
              value={host}
              onChangeText={setHost}
              maxLength={100}
            />
          </View>

          <View style={styles.section}>
            <Text style={styles.label}>{t('contribute.description')}</Text>
            <TextInput
              style={[styles.input, styles.textArea]}
              placeholder={t('contribute.descriptionPlaceholder')}
              placeholderTextColor="#71717a"
              multiline
              numberOfLines={4}
              value={description}
              onChangeText={setDescription}
              maxLength={1000}
            />
          </View>

          <View style={styles.section}>
            <Text style={styles.label}>{t('contribute.poster')}</Text>
            <TextInput
              style={styles.input}
              placeholder={t('contribute.posterPlaceholder')}
              placeholderTextColor="#71717a"
              value={poster}
              onChangeText={val => {
                setPoster(val);
                setPosterError(false);
              }}
              autoCapitalize="none"
              keyboardType="url"
            />
            {isPosterValidUrl && (
              <View style={styles.posterPreviewRow}>
                {!posterError ? (
                  <Image
                    source={{ uri: trimmedPoster }}
                    style={styles.posterPreviewImg}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                    onError={() => setPosterError(true)}
                  />
                ) : (
                  <View style={styles.posterPreviewError}>
                    <Ionicons name="alert-circle-outline" size={16} color="#f87171" />
                    <Text style={styles.posterPreviewErrorText}>Unable to load image preview</Text>
                  </View>
                )}
              </View>
            )}
          </View>

          {/* Schedule Slots */}
          <View style={styles.section}>
            <View style={styles.sectionHeaderRow}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={[styles.label, { marginBottom: 0 }]}>{t('contribute.schedule')}</Text>
                <Text style={styles.tzHint}>HT / EST (24h)</Text>
              </View>
              <TouchableOpacity onPress={addScheduleSlot} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Text style={styles.addSlotButton}>{t('contribute.addSlot')}</Text>
              </TouchableOpacity>
            </View>

            {schedules.map((sch, idx) => (
              <View key={idx} style={styles.scheduleSlot}>
                <View style={styles.slotHeader}>
                  <Text style={styles.slotLabel}>
                    {t('contribute.slot')} {idx + 1}
                  </Text>
                  {schedules.length > 1 && (
                    <TouchableOpacity onPress={() => removeScheduleSlot(idx)}>
                      <Text style={styles.removeSlotText}>Remove</Text>
                    </TouchableOpacity>
                  )}
                </View>

                {/* Tap-to-Pick Time Buttons */}
                <View style={styles.timeRow}>
                  <View style={styles.timeInputContainer}>
                    <Text style={styles.timeLabel}>{t('contribute.start')}</Text>
                    <TouchableOpacity
                      style={styles.timePickerBtn}
                      onPress={() => openTimePicker(idx, 'startTime')}
                      activeOpacity={0.8}
                    >
                      <Ionicons name="time-outline" size={15} color="#a78bfa" />
                      <Text style={styles.timePickerText}>{sch.startTime}</Text>
                    </TouchableOpacity>
                  </View>

                  <View style={styles.timeInputContainer}>
                    <Text style={styles.timeLabel}>{t('contribute.end')}</Text>
                    <TouchableOpacity
                      style={styles.timePickerBtn}
                      onPress={() => openTimePicker(idx, 'endTime')}
                      activeOpacity={0.8}
                    >
                      <Ionicons name="time-outline" size={15} color="#a78bfa" />
                      <Text style={styles.timePickerText}>{sch.endTime}</Text>
                    </TouchableOpacity>
                  </View>
                </View>

                {/* 1-Tap Day Presets */}
                <View style={styles.presetsRow}>
                  <TouchableOpacity style={styles.presetChip} onPress={() => applyDayPreset(idx, DAYS)}>
                    <Text style={styles.presetChipText}>Every Day</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.presetChip} onPress={() => applyDayPreset(idx, WEEKDAYS)}>
                    <Text style={styles.presetChipText}>Mon–Fri</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.presetChip} onPress={() => applyDayPreset(idx, WEEKEND)}>
                    <Text style={styles.presetChipText}>Weekends</Text>
                  </TouchableOpacity>
                </View>

                {/* 3-Letter Day Chips */}
                <View style={styles.daysRow}>
                  {DAYS.map(day => {
                    const active = sch.days.includes(day);
                    return (
                      <TouchableOpacity
                        key={day}
                        onPress={() => toggleDay(idx, day)}
                        style={[styles.dayButton, active && styles.dayButtonActive]}
                        activeOpacity={0.8}
                      >
                        <Text style={[styles.dayText, active && styles.dayTextActive]}>
                          {day.slice(0, 3)}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            ))}
          </View>

          {/* Visible Gradient Submit Button */}
          <TouchableOpacity
            style={[styles.mainSubmitButton, (submitting || !user) && { opacity: 0.65 }]}
            onPress={handleSubmit}
            disabled={submitting}
            activeOpacity={0.85}
          >
            <LinearGradient
              colors={['#a78bfa', '#7c3aed']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={StyleSheet.absoluteFill}
            />
            {submitting ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Ionicons name="send" size={16} color="#fff" />
                <Text style={styles.mainSubmitButtonText}>{t('contribute.submit')}</Text>
              </View>
            )}
          </TouchableOpacity>

          <Text style={styles.moderationNote}>
            Submissions are reviewed by our team before appearing in the Radio Guide.
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Tap-to-Select 24h Time Picker Modal */}
      <Modal
        visible={!!timePickerTarget}
        transparent
        animationType="fade"
        onRequestClose={() => setTimePickerTarget(null)}
      >
        <TouchableWithoutFeedback onPress={() => setTimePickerTarget(null)}>
          <View style={styles.modalOverlay}>
            <TouchableWithoutFeedback onPress={() => {}}>
              <View style={styles.timeModalCard}>
                <Text style={styles.timeModalTitle}>
                  Select {timePickerTarget?.field === 'startTime' ? 'Start' : 'End'} Time
                </Text>
                <Text style={styles.timeModalPreview}>
                  {pickedHour}:{pickedMinute}
                </Text>

                <Text style={styles.pickerSubLabel}>HOUR (24H)</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pickerStrip}>
                  {HOURS.map(h => (
                    <TouchableOpacity
                      key={h}
                      style={[styles.pickerPill, pickedHour === h && styles.pickerPillActive]}
                      onPress={() => setPickedHour(h)}
                    >
                      <Text style={[styles.pickerPillText, pickedHour === h && styles.pickerPillTextActive]}>{h}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>

                <Text style={styles.pickerSubLabel}>MINUTE</Text>
                <View style={styles.minuteRow}>
                  {MINUTES.map(m => (
                    <TouchableOpacity
                      key={m}
                      style={[styles.minutePill, pickedMinute === m && styles.pickerPillActive]}
                      onPress={() => setPickedMinute(m)}
                    >
                      <Text style={[styles.pickerPillText, pickedMinute === m && styles.pickerPillTextActive]}>:{m}</Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <View style={styles.modalActions}>
                  <TouchableOpacity style={styles.modalCancelBtn} onPress={() => setTimePickerTarget(null)}>
                    <Text style={styles.modalCancelText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.modalConfirmBtn} onPress={confirmTimePick}>
                    <Text style={styles.modalConfirmText}>Apply</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </TouchableWithoutFeedback>
          </View>
        </TouchableWithoutFeedback>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  floatingHeader: { position: 'absolute', zIndex: 100 },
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
  scrollContent: { padding: 20, paddingBottom: 150 },
  stationBanner: { marginBottom: 16, alignItems: 'center' },
  contributingTo: { color: '#a1a1aa', fontSize: 10, fontWeight: '900', letterSpacing: 2, marginBottom: 4 },
  stationName: { color: '#fff', fontSize: 24, fontWeight: '900', textAlign: 'center' },
  authBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(124, 58, 237, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.35)',
    borderRadius: 12,
    padding: 12,
    marginBottom: 18,
  },
  authBannerText: { flex: 1, color: '#e4e4e7', fontSize: 12, fontWeight: '600' },
  authBannerBtn: {
    backgroundColor: '#7c3aed',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  authBannerBtnText: { color: '#fff', fontSize: 12, fontWeight: '800' },
  section: { marginBottom: 16 },
  sectionHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  label: { color: '#a1a1aa', fontSize: 11, fontWeight: '800', letterSpacing: 1.2, marginBottom: 6 },
  tzHint: { color: '#71717a', fontSize: 10, fontWeight: '700' },
  input: {
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    color: '#fff',
    fontSize: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  textArea: { height: 84, textAlignVertical: 'top' },
  posterPreviewRow: { marginTop: 10 },
  posterPreviewImg: { width: 72, height: 72, borderRadius: 10, backgroundColor: '#18181b' },
  posterPreviewError: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  posterPreviewErrorText: { color: '#f87171', fontSize: 12 },
  scheduleSlot: {
    backgroundColor: '#141418',
    borderRadius: 14,
    padding: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#27272a',
  },
  slotHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  slotLabel: { color: '#a78bfa', fontSize: 13, fontWeight: '700' },
  removeSlotText: { color: '#f87171', fontSize: 12, fontWeight: '600' },
  addSlotButton: { color: '#a78bfa', fontSize: 12, fontWeight: '800' },
  timeRow: { flexDirection: 'row', gap: 12, marginBottom: 12 },
  timeInputContainer: { flex: 1 },
  timeLabel: { color: '#71717a', fontSize: 10, fontWeight: '800', marginBottom: 5 },
  timePickerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#09090b',
    borderRadius: 10,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#27272a',
  },
  timePickerText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  presetsRow: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  presetChip: {
    backgroundColor: 'rgba(167, 139, 250, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.28)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
  },
  presetChipText: { color: '#d8b4fe', fontSize: 11, fontWeight: '700' },
  daysRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 4 },
  dayButton: {
    flex: 1,
    height: 34,
    borderRadius: 8,
    backgroundColor: '#1f1f26',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#27272a',
  },
  dayButtonActive: { backgroundColor: '#7c3aed', borderColor: '#a78bfa' },
  dayText: { color: '#a1a1aa', fontSize: 11, fontWeight: '700' },
  dayTextActive: { color: '#fff' },
  mainSubmitButton: {
    height: 52,
    borderRadius: 14,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 8,
  },
  mainSubmitButtonText: { color: '#fff', fontSize: 15, fontWeight: '900', letterSpacing: 1.2 },
  moderationNote: {
    color: '#71717a',
    fontSize: 12,
    textAlign: 'center',
    marginTop: 12,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  timeModalCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: '#18181b',
    borderRadius: 18,
    padding: 20,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  timeModalTitle: { color: '#d4d4d8', fontSize: 15, fontWeight: '700', textAlign: 'center' },
  timeModalPreview: {
    color: '#a78bfa',
    fontSize: 34,
    fontWeight: '900',
    textAlign: 'center',
    marginVertical: 10,
  },
  pickerSubLabel: { color: '#71717a', fontSize: 10, fontWeight: '800', letterSpacing: 1.2, marginTop: 8, marginBottom: 8 },
  pickerStrip: { gap: 8, paddingBottom: 4 },
  pickerPill: {
    width: 44,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#27272a',
    justifyContent: 'center',
    alignItems: 'center',
  },
  minuteRow: { flexDirection: 'row', gap: 8 },
  minutePill: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#27272a',
    justifyContent: 'center',
    alignItems: 'center',
  },
  pickerPillActive: { backgroundColor: '#7c3aed' },
  pickerPillText: { color: '#d4d4d8', fontSize: 14, fontWeight: '700' },
  pickerPillTextActive: { color: '#fff' },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 20 },
  modalCancelBtn: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#27272a',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalCancelText: { color: '#d4d4d8', fontWeight: '700' },
  modalConfirmBtn: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#7c3aed',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalConfirmText: { color: '#fff', fontWeight: '800' },
});
