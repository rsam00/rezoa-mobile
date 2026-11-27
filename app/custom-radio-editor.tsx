import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCustomRadios } from '../contexts/CustomRadioContext';
import { Program, Station, useData } from '../contexts/DataContext';
import {
  analyzeProgramImpact,
  countProgramSlots,
  CustomRadioItem,
  groupMixLineupByDay,
  ProgramImpactAnalysis,
} from '../utils/mixScheduleUtils';
import { getHaitiTime } from '../utils/timeUtils';

const ACCENT_COLORS = ['#7c3aed', '#2563eb', '#db2777', '#059669', '#d97706', '#dc2626'];
const FALLBACK_ICON = require('../assets/images/app-icon-primary.png');
const DAY_ORDER = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const STRIP_DAYS = [
  { idx: 1, short: 'M' },
  { idx: 2, short: 'T' },
  { idx: 3, short: 'W' },
  { idx: 4, short: 'T' },
  { idx: 5, short: 'F' },
  { idx: 6, short: 'S' },
  { idx: 0, short: 'S' },
];
const DAY_LABELS: Record<string, string> = {
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat',
  sun: 'Sun',
};

function formatDaysCompact(rawDays: string[]): string {
  const unique = Array.from(
    new Set(
      rawDays
        .map(d => String(d).trim().toLowerCase().slice(0, 3))
        .filter(d => DAY_ORDER.includes(d))
    )
  ).sort((a, b) => DAY_ORDER.indexOf(a) - DAY_ORDER.indexOf(b));

  if (unique.length === 0) return '';
  if (unique.length === 7) return 'Daily';
  if (unique.length === 5 && unique[0] === 'mon' && unique[4] === 'fri') return 'Mon–Fri';
  if (unique.length === 2 && unique[0] === 'sat' && unique[1] === 'sun') return 'Sat–Sun';
  return unique.map(d => DAY_LABELS[d]).join(', ');
}

function formatProgramScheduleSummary(prog: Program, excludedSlots?: string[]): string {
  const schedules = Array.isArray(prog.schedules) ? prog.schedules : [];
  if (schedules.length === 0) return 'No schedule';

  const totalInstances = countProgramSlots(prog);
  const activeInstances = countProgramSlots(prog, excludedSlots);

  if (excludedSlots && excludedSlots.length > 0 && activeInstances < totalInstances) {
    return `${activeInstances} of ${totalInstances} slots active`;
  }

  const allDays = schedules.flatMap(s => (Array.isArray(s.days) ? s.days : []));
  const daysLabel = formatDaysCompact(allDays);

  if (schedules.length === 1) {
    const s = schedules[0];
    return [daysLabel, `${s.startTime}–${s.endTime}`].filter(Boolean).join(' • ');
  }

  return [daysLabel, `${schedules.length} slots`].filter(Boolean).join(' • ');
}

type ConflictChoice = 'keep_existing' | 'use_new';

export default function CustomRadioEditorScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const editId = Array.isArray(id) ? id[0] : id;

  const { stations, programs } = useData();
  const { customRadios, canUseCustomRadio, createCustomRadio, updateCustomRadio } = useCustomRadios();

  const existingMix = useMemo(
    () => (editId ? customRadios.find(r => r.id === editId) ?? null : null),
    [editId, customRadios]
  );

  const [name, setName] = useState(existingMix?.name || '');
  const [accentColor, setAccentColor] = useState(existingMix?.accentColor || ACCENT_COLORS[0]);
  const [fallbackStationId, setFallbackStationId] = useState<string | null>(
    existingMix?.fallbackStationId || null
  );
  const [items, setItems] = useState<CustomRadioItem[]>(existingMix?.items || []);
  const [saving, setSaving] = useState(false);

  // 2-step Station -> Show picker state
  const [showProgramPicker, setShowProgramPicker] = useState(false);
  const [selectedPickerStationId, setSelectedPickerStationId] = useState<string | null>(null);
  const [pickerSearch, setPickerSearch] = useState('');

  // Dynamic Conflict Resolver modal state
  const [resolvingCandidate, setResolvingCandidate] = useState<{
    program: Program;
    impact: ProgramImpactAnalysis;
  } | null>(null);
  const [conflictChoices, setConflictChoices] = useState<Record<string, ConflictChoice>>({});

  const [showFallbackPicker, setShowFallbackPicker] = useState(false);
  const [stationSearch, setStationSearch] = useState('');
  const [previewDay, setPreviewDay] = useState<string>('TODAY');

  useEffect(() => {
    if (!canUseCustomRadio) {
      router.replace('/login');
    }
  }, [canUseCustomRadio, router]);

  useEffect(() => {
    if (existingMix) {
      setName(existingMix.name);
      setAccentColor(existingMix.accentColor);
      setFallbackStationId(existingMix.fallbackStationId);
      setItems(existingMix.items);
    }
  }, [existingMix]);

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

  const selectedItemsWithPrograms = useMemo(
    () =>
      items
        .map(item => {
          const program = programsMap.get(item.programId);
          return program ? { item, program } : null;
        })
        .filter((x): x is { item: CustomRadioItem; program: Program } => Boolean(x)),
    [items, programsMap]
  );

  const groupedLineup = useMemo(
    () => groupMixLineupByDay(items, programsMap, stationsMap),
    [items, programsMap, stationsMap]
  );

  const todayName = useMemo(() => getHaitiTime().day, []);

  const visiblePreviewLineup = useMemo(() => {
    if (previewDay === 'ALL') return groupedLineup;
    const targetDay = previewDay === 'TODAY' ? todayName : previewDay;
    const match = groupedLineup.filter(r => r.day.toLowerCase() === targetDay.toLowerCase());
    return match.length > 0 ? match : groupedLineup;
  }, [groupedLineup, previewDay, todayName]);

  // Step 1: Stations with scheduled shows
  const stationsWithShows = useMemo(() => {
    const counts = new Map<string, number>();
    const addedCounts = new Map<string, number>();
    const addedIds = new Set(items.map(it => it.programId));

    for (const p of programs) {
      if (!Array.isArray(p.schedules) || p.schedules.length === 0) continue;
      if (!stationsMap.has(p.stationId)) continue;
      counts.set(p.stationId, (counts.get(p.stationId) || 0) + 1);
      if (addedIds.has(p.id)) {
        addedCounts.set(p.stationId, (addedCounts.get(p.stationId) || 0) + 1);
      }
    }

    const q = pickerSearch.trim().toLowerCase();
    const list: { station: Station; showCount: number; addedCount: number }[] = [];
    for (const [stationId, showCount] of counts.entries()) {
      const st = stationsMap.get(stationId);
      if (!st) continue;
      if (
        q &&
        !st.name.toLowerCase().includes(q) &&
        !(st.city || '').toLowerCase().includes(q) &&
        !(st.country || '').toLowerCase().includes(q)
      ) {
        continue;
      }
      list.push({ station: st, showCount, addedCount: addedCounts.get(stationId) || 0 });
    }

    return list.sort((a, b) => b.showCount - a.showCount || a.station.name.localeCompare(b.station.name));
  }, [programs, stationsMap, items, pickerSearch]);

  // Step 2: Shows for selected station with full slot-by-slot impact analysis
  const selectedStationShows = useMemo(() => {
    if (!selectedPickerStationId) return [];
    const st = stationsMap.get(selectedPickerStationId);
    if (!st) return [];
    const q = pickerSearch.trim().toLowerCase();

    return programs
      .filter(
        p =>
          p.stationId === selectedPickerStationId &&
          Array.isArray(p.schedules) &&
          p.schedules.length > 0
      )
      .filter(p => !q || p.name.toLowerCase().includes(q) || (p.host || '').toLowerCase().includes(q))
      .map(p => {
        const existingItem = items.find(it => it.programId === p.id);
        const impact = analyzeProgramImpact(items, programsMap, stationsMap, p);
        return {
          program: p,
          station: st,
          existingItem,
          isAdded: Boolean(existingItem),
          impact,
        };
      })
      .sort((a, b) => {
        // Added first, then clean fits, then partial overlaps, then full overlaps
        const rank = (x: typeof a) =>
          x.isAdded
            ? 0
            : x.impact.conflictingSlots.length === 0
              ? 1
              : x.impact.cleanSlots.length > 0
                ? 2
                : 3;
        return rank(a) - rank(b) || a.program.name.localeCompare(b.program.name);
      });
  }, [selectedPickerStationId, programs, stationsMap, programsMap, pickerSearch, items]);

  const filteredFallbackStations = useMemo(() => {
    const q = stationSearch.trim().toLowerCase();
    return stations
      .filter(s => s.name && s.streamUrl)
      .filter(s => !q || s.name.toLowerCase().includes(q) || (s.city || '').toLowerCase().includes(q))
      .slice(0, 60);
  }, [stations, stationSearch]);

  // Tap a show in Step 2: instant add if clean, toggle off if added, or open Conflict Resolver if overlaps exist
  const handleSelectPickerShow = (prog: Program, impact: ProgramImpactAnalysis, isAdded: boolean) => {
    if (isAdded) {
      setItems(prev => prev.filter(it => it.programId !== prog.id));
      return;
    }

    if (impact.conflictingSlots.length === 0) {
      setItems(prev => [...prev, { programId: prog.id, stationId: prog.stationId }]);
      return;
    }

    // Default each conflicting instance to 'keep_existing' when clean slots exist, else 'use_new'
    const defaultChoice: ConflictChoice = impact.cleanSlots.length > 0 ? 'keep_existing' : 'use_new';
    const initialChoices: Record<string, ConflictChoice> = {};
    for (const c of impact.conflictingSlots) {
      initialChoices[c.slotKey] = defaultChoice;
    }
    setConflictChoices(initialChoices);
    setResolvingCandidate({ program: prog, impact });
  };

  // Apply per-instance conflict resolution choices to `items`
  const applyConflictResolution = () => {
    if (!resolvingCandidate) return;
    const { program, impact } = resolvingCandidate;

    const candidateExcluded: string[] = [];
    const existingExclusions = new Map<string, Set<string>>();

    for (const c of impact.conflictingSlots) {
      const choice = conflictChoices[c.slotKey] || 'keep_existing';
      if (choice === 'keep_existing') {
        candidateExcluded.push(c.slotKey);
      } else {
        // User chose new show on this instance -> exclude colliding slot(s) from existing show(s)
        for (const ex of c.conflictsWith) {
          const set = existingExclusions.get(ex.programId) || new Set<string>();
          set.add(ex.slotKey);
          existingExclusions.set(ex.programId, set);
        }
      }
    }

    const addedSlotCount = impact.totalSlots - candidateExcluded.length;
    if (addedSlotCount <= 0) {
      setResolvingCandidate(null);
      return;
    }

    setItems(prev => {
      const next: CustomRadioItem[] = [];
      for (const it of prev) {
        if (it.programId === program.id) continue;
        const extraExcl = existingExclusions.get(it.programId);
        if (extraExcl && extraExcl.size > 0) {
          const merged = Array.from(new Set([...(it.excludedSlots || []), ...extraExcl]));
          const exProg = programsMap.get(it.programId);
          // If every single slot of the existing show was replaced, remove it cleanly
          if (exProg && countProgramSlots(exProg, merged) === 0) {
            continue;
          }
          next.push({ ...it, excludedSlots: merged });
        } else {
          next.push(it);
        }
      }

      next.push(
        candidateExcluded.length > 0
          ? { programId: program.id, stationId: program.stationId, excludedSlots: candidateExcluded }
          : { programId: program.id, stationId: program.stationId }
      );
      return next;
    });

    setResolvingCandidate(null);
  };

  // Remove a SINGLE day+time instance directly from WEEKLY SCHEDULE PREVIEW
  const handleRemoveSingleSlot = (programId: string, slotKey: string) => {
    setItems(prev => {
      const next: CustomRadioItem[] = [];
      for (const it of prev) {
        if (it.programId !== programId) {
          next.push(it);
          continue;
        }
        const merged = Array.from(new Set([...(it.excludedSlots || []), slotKey]));
        const prog = programsMap.get(programId);
        if (prog && countProgramSlots(prog, merged) === 0) {
          // Last remaining instance removed -> remove the show from the mix
          continue;
        }
        next.push({ ...it, excludedSlots: merged });
      }
      return next;
    });
  };

  const handleRemoveProgram = (programId: string) => {
    setItems(prev => prev.filter(it => it.programId !== programId));
  };

  const openShowPicker = () => {
    setSelectedPickerStationId(null);
    setPickerSearch('');
    setShowProgramPicker(true);
  };

  const closeShowPicker = () => {
    setShowProgramPicker(false);
    setSelectedPickerStationId(null);
    setPickerSearch('');
  };

  const handleSave = async () => {
    if (!canUseCustomRadio) {
      router.replace('/login');
      return;
    }
    if (name.trim().length < 2) {
      Alert.alert('Name Required', 'Please give your custom radio a name (at least 2 characters).');
      return;
    }
    if (items.length === 0) {
      Alert.alert('Add Shows', 'Please add at least one radio show to your custom radio.');
      return;
    }

    setSaving(true);
    try {
      if (existingMix) {
        await updateCustomRadio(existingMix.id, {
          name: name.trim(),
          accentColor,
          fallbackStationId,
          items,
        });
        router.back();
      } else {
        const created = await createCustomRadio({
          name: name.trim(),
          accentColor,
          fallbackStationId,
          items,
        });
        router.replace({ pathname: '/custom-radio-details', params: { id: created.id } });
      }
    } catch (err: any) {
      Alert.alert('Save Failed', err?.message || 'Could not save custom radio.');
    } finally {
      setSaving(false);
    }
  };

  // Dynamic live counts inside Conflict Resolver modal
  const resolverStats = useMemo(() => {
    if (!resolvingCandidate) return null;
    const { impact } = resolvingCandidate;
    let keptExistingCount = 0;
    let replacedCount = 0;
    const perDay: Record<number, { clean: number; replaced: number; skipped: number }> = {
      0: { clean: 0, replaced: 0, skipped: 0 },
      1: { clean: 0, replaced: 0, skipped: 0 },
      2: { clean: 0, replaced: 0, skipped: 0 },
      3: { clean: 0, replaced: 0, skipped: 0 },
      4: { clean: 0, replaced: 0, skipped: 0 },
      5: { clean: 0, replaced: 0, skipped: 0 },
      6: { clean: 0, replaced: 0, skipped: 0 },
    };

    for (const s of impact.cleanSlots) {
      perDay[s.dayIndex].clean++;
    }
    for (const c of impact.conflictingSlots) {
      const choice = conflictChoices[c.slotKey] || 'keep_existing';
      if (choice === 'use_new') {
        replacedCount++;
        perDay[c.dayIndex].replaced++;
      } else {
        keptExistingCount++;
        perDay[c.dayIndex].skipped++;
      }
    }

    return {
      addingTotal: impact.cleanSlots.length + replacedCount,
      keptExistingCount,
      replacedCount,
      perDay,
    };
  }, [resolvingCandidate, conflictChoices]);

  const fallbackStation = fallbackStationId ? stationsMap.get(fallbackStationId) : null;
  const activePickerStation = selectedPickerStationId ? stationsMap.get(selectedPickerStationId) : null;

  if (!canUseCustomRadio) return null;

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ headerShown: false }} />
      <LinearGradient
        colors={[accentColor, '#0f0d24', '#000000']}
        locations={[0, 0.3, 0.7]}
        style={StyleSheet.absoluteFill}
      />

      <View style={[styles.topBar, { paddingTop: Math.max(insets.top, 16) + 4 }]}>
        <TouchableOpacity style={styles.iconBtn} onPress={() => router.back()}>
          <BlurView intensity={40} tint="dark" style={StyleSheet.absoluteFill} />
          <Ionicons name="chevron-back" size={22} color="#fff" />
        </TouchableOpacity>
        <Text style={styles.screenTitle}>{existingMix ? 'Edit Custom Radio' : 'New Custom Radio'}</Text>
        <TouchableOpacity
          style={[styles.saveHeaderBtn, { backgroundColor: accentColor }, saving && { opacity: 0.6 }]}
          onPress={handleSave}
          disabled={saving}
        >
          {saving ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.saveHeaderText}>Save</Text>}
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Radio Name */}
        <View style={styles.section}>
          <Text style={styles.label}>CUSTOM RADIO NAME</Text>
          <TextInput
            style={styles.input}
            placeholder="e.g. My Morning News & Kompa"
            placeholderTextColor="#71717a"
            value={name}
            onChangeText={setName}
            maxLength={80}
          />
        </View>

        {/* Accent Color Swatches */}
        <View style={styles.section}>
          <Text style={styles.label}>THEME COLOR</Text>
          <View style={styles.colorRow}>
            {ACCENT_COLORS.map(color => (
              <TouchableOpacity
                key={color}
                style={[
                  styles.colorSwatch,
                  { backgroundColor: color },
                  accentColor === color && styles.colorSwatchActive,
                ]}
                onPress={() => setAccentColor(color)}
              >
                {accentColor === color && <Ionicons name="checkmark" size={16} color="#fff" />}
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* Fallback Station */}
        <View style={styles.section}>
          <Text style={styles.label}>BETWEEN-SHOWS FALLBACK STATION (OPTIONAL)</Text>
          <TouchableOpacity style={styles.selectorCard} onPress={() => setShowFallbackPicker(true)} activeOpacity={0.8}>
            <Ionicons name="radio-outline" size={18} color={accentColor} />
            <Text style={styles.selectorText} numberOfLines={1}>
              {fallbackStation ? fallbackStation.name : 'None (wait for next scheduled show)'}
            </Text>
            {fallbackStation ? (
              <TouchableOpacity
                onPress={() => setFallbackStationId(null)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close-circle" size={18} color="#71717a" />
              </TouchableOpacity>
            ) : (
              <Ionicons name="chevron-forward" size={18} color="#71717a" />
            )}
          </TouchableOpacity>
        </View>

        {/* Shows Lineup */}
        <View style={styles.section}>
          <View style={styles.sectionHeaderRow}>
            <Text style={[styles.label, { marginBottom: 0 }]}>SHOWS ({selectedItemsWithPrograms.length})</Text>
            <TouchableOpacity
              style={[styles.addShowBtn, { backgroundColor: accentColor }]}
              onPress={openShowPicker}
            >
              <Ionicons name="add" size={16} color="#fff" />
              <Text style={styles.addShowBtnText}>Add Show</Text>
            </TouchableOpacity>
          </View>

          {selectedItemsWithPrograms.length === 0 ? (
            <TouchableOpacity style={styles.emptyBox} onPress={openShowPicker} activeOpacity={0.8}>
              <Ionicons name="musical-notes-outline" size={30} color={accentColor} />
              <Text style={styles.emptyTitle}>No shows added yet</Text>
              <Text style={styles.emptySub}>
                Tap "Add Show" to pick a radio station, then choose shows (or resolve partial day overlaps).
              </Text>
            </TouchableOpacity>
          ) : (
            <View style={{ gap: 8, marginTop: 8 }}>
              {selectedItemsWithPrograms.map(({ item, program }) => {
                const st = stationsMap.get(program.stationId);
                return (
                  <View key={program.id} style={styles.selectedShowCard}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.selectedShowTitle} numberOfLines={1}>{program.name}</Text>
                      <Text style={styles.selectedShowMeta} numberOfLines={1}>
                        {st?.name || 'Radio'} • {formatProgramScheduleSummary(program, item.excludedSlots)}
                      </Text>
                    </View>
                    <TouchableOpacity
                      onPress={() => handleRemoveProgram(program.id)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Ionicons name="trash-outline" size={18} color="#f87171" />
                    </TouchableOpacity>
                  </View>
                );
              })}
            </View>
          )}
        </View>

        {/* Weekly Schedule Preview with Day Pills & Per-Instance Removal */}
        {groupedLineup.length > 0 && (
          <View style={styles.section}>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.label, { marginBottom: 0 }]}>WEEKLY SCHEDULE PREVIEW</Text>
              <Text style={styles.previewHint}>Tap × to remove a single slot</Text>
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.dayPillsRow}
              style={{ marginBottom: 10 }}
            >
              {[
                { key: 'TODAY', label: `Today (${todayName.slice(0, 3)})` },
                ...groupedLineup
                  .filter(r => r.day.toLowerCase() !== todayName.toLowerCase())
                  .map(r => ({ key: r.day, label: r.short })),
                { key: 'ALL', label: 'All' },
              ].map(pill => {
                const active = previewDay === pill.key;
                return (
                  <TouchableOpacity
                    key={pill.key}
                    style={[
                      styles.dayPill,
                      active && { backgroundColor: accentColor, borderColor: accentColor },
                    ]}
                    onPress={() => setPreviewDay(pill.key)}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.dayPillText, active && styles.dayPillTextActive]}>{pill.label}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            <View style={styles.previewCard}>
              {visiblePreviewLineup.map((row, idx) => (
                <View
                  key={row.day}
                  style={[styles.previewRow, idx < visiblePreviewLineup.length - 1 && styles.previewRowBorder]}
                >
                  <Text style={styles.previewDay}>{row.short.toUpperCase()}</Text>
                  <View style={{ flex: 1, gap: 8 }}>
                    {row.entries.map((e, i) => (
                      <View key={`${e.program.id}-${e.slotKey}-${i}`} style={styles.previewEntryRow}>
                        <Text style={styles.previewSlotText} numberOfLines={1}>
                          <Text style={{ color: accentColor, fontWeight: '700' }}>{e.timeRange}</Text>  {e.program.name}
                        </Text>
                        <TouchableOpacity
                          onPress={() => handleRemoveSingleSlot(e.program.id, e.slotKey)}
                          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                          style={styles.removeSlotBtn}
                        >
                          <Ionicons name="close" size={14} color="#a1a1aa" />
                        </TouchableOpacity>
                      </View>
                    ))}
                  </View>
                </View>
              ))}
            </View>
          </View>
        )}
      </ScrollView>

      {/* 2-Step Station -> Shows Picker Modal */}
      <Modal visible={showProgramPicker} animationType="slide" onRequestClose={closeShowPicker}>
        <View style={[styles.modalContainer, { paddingTop: Math.max(insets.top, 16) }]}>
          <View style={styles.modalHeader}>
            {activePickerStation ? (
              <TouchableOpacity
                style={styles.modalBackBtn}
                onPress={() => {
                  setSelectedPickerStationId(null);
                  setPickerSearch('');
                }}
              >
                <Ionicons name="chevron-back" size={22} color="#fff" />
              </TouchableOpacity>
            ) : null}

            <View style={{ flex: 1 }}>
              <Text style={styles.modalTitle} numberOfLines={1}>
                {activePickerStation ? activePickerStation.name : 'Select a Radio Station'}
              </Text>
              <Text style={styles.modalSubtitle} numberOfLines={1}>
                {activePickerStation
                  ? 'Tap any show — partial overlaps can be resolved per day'
                  : 'Choose a station to browse its scheduled shows'}
              </Text>
            </View>

            <TouchableOpacity
              onPress={closeShowPicker}
              style={[styles.doneModalBtn, { backgroundColor: accentColor }]}
            >
              <Text style={styles.doneModalText}>Done</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.modalSearchBox}>
            <Ionicons name="search" size={16} color={accentColor} />
            <TextInput
              style={styles.modalSearchInput}
              placeholder={
                activePickerStation
                  ? `Search shows on ${activePickerStation.name}...`
                  : 'Search station name or city...'
              }
              placeholderTextColor="#71717a"
              value={pickerSearch}
              onChangeText={setPickerSearch}
              autoCorrect={false}
            />
            {pickerSearch.length > 0 && (
              <TouchableOpacity onPress={() => setPickerSearch('')}>
                <Ionicons name="close-circle" size={18} color="#71717a" />
              </TouchableOpacity>
            )}
          </View>

          {!activePickerStation ? (
            /* STEP 1: Pick a Radio Station */
            <FlatList
              data={stationsWithShows}
              keyExtractor={item => item.station.id}
              contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
              ListEmptyComponent={
                <Text style={styles.emptyModalText}>No stations with scheduled shows match your search.</Text>
              }
              renderItem={({ item }) => {
                const { station, showCount, addedCount } = item;
                const logoUri = station.logo
                  ? station.logo.startsWith('http') ? station.logo : `https:${station.logo}`
                  : null;
                return (
                  <TouchableOpacity
                    style={styles.pickerRow}
                    onPress={() => {
                      setSelectedPickerStationId(station.id);
                      setPickerSearch('');
                    }}
                    activeOpacity={0.8}
                  >
                    <Image
                      source={logoUri ? { uri: logoUri } : FALLBACK_ICON}
                      style={styles.pickerLogo}
                      contentFit="contain"
                      cachePolicy="memory-disk"
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.pickerTitle} numberOfLines={1}>{station.name}</Text>
                      <Text style={styles.pickerMeta} numberOfLines={1}>
                        {[station.city, station.country].filter(Boolean).join(', ') || 'Online Radio'} • {showCount}{' '}
                        {showCount === 1 ? 'show' : 'shows'}
                      </Text>
                    </View>
                    {addedCount > 0 && (
                      <View style={[styles.addedCountPill, { backgroundColor: `${accentColor}30`, borderColor: accentColor }]}>
                        <Text style={[styles.addedCountText, { color: '#fff' }]}>{addedCount} added</Text>
                      </View>
                    )}
                    <Ionicons name="chevron-forward" size={18} color="#71717a" />
                  </TouchableOpacity>
                );
              }}
            />
          ) : (
            /* STEP 2: 3-State Show Picker (Clean / Partial Overlap / Full Overlap) */
            <FlatList
              data={selectedStationShows}
              keyExtractor={item => item.program.id}
              contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
              ListEmptyComponent={
                <Text style={styles.emptyModalText}>No shows match your search on this station.</Text>
              }
              renderItem={({ item }) => {
                const { program, existingItem, isAdded, impact } = item;
                const hasConflicts = !isAdded && impact.conflictingSlots.length > 0;
                const isPartial = hasConflicts && impact.cleanSlots.length > 0;
                const isFullOverlap = hasConflicts && impact.cleanSlots.length === 0;

                return (
                  <TouchableOpacity
                    style={[
                      styles.pickerRow,
                      isAdded && { borderColor: accentColor, backgroundColor: `${accentColor}16` },
                      isPartial && { borderColor: 'rgba(245, 158, 11, 0.5)' },
                      isFullOverlap && { borderColor: 'rgba(239, 68, 68, 0.35)' },
                    ]}
                    onPress={() => handleSelectPickerShow(program, impact, isAdded)}
                    activeOpacity={0.8}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.pickerTitle} numberOfLines={1}>{program.name}</Text>
                      <Text style={styles.pickerMeta} numberOfLines={1}>
                        {formatProgramScheduleSummary(program, existingItem?.excludedSlots)}
                      </Text>

                      {isPartial && (
                        <Text style={styles.partialOverlapText} numberOfLines={1}>
                          {impact.cleanSlots.length} of {impact.totalSlots} slots fit • {impact.conflictingSlots.length}{' '}
                          {impact.conflictingSlots.length === 1 ? 'overlap' : 'overlaps'} (tap to resolve)
                        </Text>
                      )}
                      {isFullOverlap && (
                        <Text style={styles.conflictText} numberOfLines={1}>
                          Overlaps all {impact.totalSlots} {impact.totalSlots === 1 ? 'slot' : 'slots'} • Tap to replace
                        </Text>
                      )}
                    </View>

                    {isAdded ? (
                      <Ionicons name="checkmark-circle" size={26} color={accentColor} />
                    ) : hasConflicts ? (
                      <View style={[styles.resolvePill, isPartial ? styles.resolvePillAmber : styles.resolvePillRed]}>
                        <Text style={styles.resolvePillText}>{isPartial ? 'Resolve' : 'Swap'}</Text>
                        <Ionicons name="chevron-forward" size={14} color="#fff" />
                      </View>
                    ) : (
                      <Ionicons name="add-circle" size={26} color={accentColor} />
                    )}
                  </TouchableOpacity>
                );
              }}
            />
          )}

          {/* Nested Dynamic Conflict Resolver Sheet */}
          {resolvingCandidate && resolverStats && (
            <View style={styles.resolverOverlay}>
              <View style={[styles.resolverSheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
                <View style={styles.resolverHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.resolverKicker}>DYNAMIC SCHEDULE IMPACT</Text>
                    <Text style={styles.resolverTitle} numberOfLines={1}>
                      Adding "{resolvingCandidate.program.name}"
                    </Text>
                    <Text style={styles.resolverSub}>
                      {resolvingCandidate.impact.cleanSlots.length} clean{' '}
                      {resolvingCandidate.impact.cleanSlots.length === 1 ? 'slot' : 'slots'} •{' '}
                      {resolvingCandidate.impact.conflictingSlots.length}{' '}
                      {resolvingCandidate.impact.conflictingSlots.length === 1 ? 'overlap' : 'overlaps'} to resolve
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={styles.modalCloseBtn}
                    onPress={() => setResolvingCandidate(null)}
                  >
                    <Ionicons name="close" size={20} color="#fff" />
                  </TouchableOpacity>
                </View>

                {/* Dynamic 7-Day Visual Impact Strip */}
                <View style={styles.impactStrip}>
                  {STRIP_DAYS.map(d => {
                    const st = resolverStats.perDay[d.idx];
                    const hasClean = st.clean > 0;
                    const hasReplaced = st.replaced > 0;
                    const hasSkipped = st.skipped > 0;
                    return (
                      <View key={`${d.idx}-${d.short}`} style={styles.impactDayCol}>
                        <Text style={styles.impactDayLabel}>{d.short}</Text>
                        <View style={styles.impactDotsRow}>
                          {hasClean && <View style={[styles.impactDot, { backgroundColor: '#22c55e' }]} />}
                          {hasReplaced && <View style={[styles.impactDot, { backgroundColor: accentColor }]} />}
                          {hasSkipped && <View style={[styles.impactDot, { backgroundColor: '#f59e0b' }]} />}
                          {!hasClean && !hasReplaced && !hasSkipped && (
                            <View style={[styles.impactDot, { backgroundColor: '#27272a' }]} />
                          )}
                        </View>
                      </View>
                    );
                  })}
                </View>

                <View style={styles.legendRow}>
                  <View style={styles.legendItem}>
                    <View style={[styles.legendDot, { backgroundColor: '#22c55e' }]} />
                    <Text style={styles.legendText}>Fits cleanly</Text>
                  </View>
                  <View style={styles.legendItem}>
                    <View style={[styles.legendDot, { backgroundColor: accentColor }]} />
                    <Text style={styles.legendText}>Replaced</Text>
                  </View>
                  <View style={styles.legendItem}>
                    <View style={[styles.legendDot, { backgroundColor: '#f59e0b' }]} />
                    <Text style={styles.legendText}>Kept existing</Text>
                  </View>
                </View>

                {/* 1-Tap Quick Resolution Buttons */}
                <View style={styles.quickResolveRow}>
                  {resolvingCandidate.impact.cleanSlots.length > 0 && (
                    <TouchableOpacity
                      style={styles.quickResolveBtn}
                      onPress={() => {
                        const next: Record<string, ConflictChoice> = {};
                        for (const c of resolvingCandidate.impact.conflictingSlots) next[c.slotKey] = 'keep_existing';
                        setConflictChoices(next);
                      }}
                    >
                      <Text style={styles.quickResolveText}>Keep All Existing</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={styles.quickResolveBtn}
                    onPress={() => {
                      const next: Record<string, ConflictChoice> = {};
                      for (const c of resolvingCandidate.impact.conflictingSlots) next[c.slotKey] = 'use_new';
                      setConflictChoices(next);
                    }}
                  >
                    <Text style={styles.quickResolveText}>Replace All Conflicts</Text>
                  </TouchableOpacity>
                </View>

                {/* Per-Instance Conflict List */}
                <ScrollView style={styles.conflictScroll} showsVerticalScrollIndicator={false}>
                  {resolvingCandidate.impact.conflictingSlots.map(c => {
                    const choice = conflictChoices[c.slotKey] || 'keep_existing';
                    const existingNames = c.conflictsWith.map(x => x.programName).join(', ');
                    return (
                      <View key={c.slotKey} style={styles.conflictItemCard}>
                        <View style={styles.conflictItemHeader}>
                          <Text style={styles.conflictDayTime}>
                            {c.dayShort} • {c.timeRange}
                          </Text>
                          <Text style={styles.conflictVsLabel} numberOfLines={1}>
                            vs {existingNames}
                          </Text>
                        </View>
                        <View style={styles.choiceRow}>
                          <TouchableOpacity
                            style={[
                              styles.choiceBtn,
                              choice === 'keep_existing' && styles.choiceBtnKeepActive,
                            ]}
                            onPress={() => setConflictChoices(prev => ({ ...prev, [c.slotKey]: 'keep_existing' }))}
                          >
                            <Text
                              style={[
                                styles.choiceBtnText,
                                choice === 'keep_existing' && styles.choiceBtnTextActive,
                              ]}
                              numberOfLines={1}
                            >
                              Keep {existingNames}
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[
                              styles.choiceBtn,
                              choice === 'use_new' && { backgroundColor: accentColor, borderColor: accentColor },
                            ]}
                            onPress={() => setConflictChoices(prev => ({ ...prev, [c.slotKey]: 'use_new' }))}
                          >
                            <Text
                              style={[
                                styles.choiceBtnText,
                                choice === 'use_new' && styles.choiceBtnTextActive,
                              ]}
                              numberOfLines={1}
                            >
                              Use {resolvingCandidate.program.name}
                            </Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    );
                  })}
                </ScrollView>

                <TouchableOpacity
                  style={[
                    styles.applyResolverBtn,
                    { backgroundColor: resolverStats.addingTotal > 0 ? accentColor : '#27272a' },
                  ]}
                  onPress={applyConflictResolution}
                  disabled={resolverStats.addingTotal === 0}
                >
                  <Text style={styles.applyResolverText}>
                    {resolverStats.addingTotal > 0
                      ? `Apply (${resolverStats.addingTotal} ${resolverStats.addingTotal === 1 ? 'slot' : 'slots'} added)`
                      : 'Select at least 1 slot to add'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>
      </Modal>

      {/* Fallback Station Picker Modal */}
      <Modal visible={showFallbackPicker} animationType="slide" onRequestClose={() => setShowFallbackPicker(false)}>
        <View style={[styles.modalContainer, { paddingTop: Math.max(insets.top, 16) }]}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Fallback Station</Text>
            <TouchableOpacity onPress={() => setShowFallbackPicker(false)} style={styles.modalCloseBtn}>
              <Ionicons name="close" size={22} color="#fff" />
            </TouchableOpacity>
          </View>

          <View style={styles.modalSearchBox}>
            <Ionicons name="search" size={16} color={accentColor} />
            <TextInput
              style={styles.modalSearchInput}
              placeholder="Search station name or city..."
              placeholderTextColor="#71717a"
              value={stationSearch}
              onChangeText={setStationSearch}
              autoCorrect={false}
            />
          </View>

          <FlatList
            data={filteredFallbackStations}
            keyExtractor={item => item.id}
            contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.pickerRow}
                onPress={() => {
                  setFallbackStationId(item.id);
                  setShowFallbackPicker(false);
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.pickerTitle} numberOfLines={1}>{item.name}</Text>
                  <Text style={styles.pickerMeta} numberOfLines={1}>
                    {[item.city, item.country].filter(Boolean).join(', ')}
                  </Text>
                </View>
                {fallbackStationId === item.id && <Ionicons name="checkmark-circle" size={22} color={accentColor} />}
              </TouchableOpacity>
            )}
          />
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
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
  screenTitle: { color: '#fff', fontSize: 17, fontWeight: '800' },
  saveHeaderBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 10,
  },
  saveHeaderText: { color: '#fff', fontSize: 14, fontWeight: '800' },
  scrollContent: { padding: 20, paddingBottom: 140 },
  section: { marginBottom: 22 },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  label: {
    color: '#a1a1aa',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.4,
    marginBottom: 8,
  },
  previewHint: { color: '#71717a', fontSize: 11, fontWeight: '600' },
  input: {
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    color: '#fff',
    fontSize: 15,
    fontWeight: '600',
  },
  colorRow: { flexDirection: 'row', gap: 12 },
  colorSwatch: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  colorSwatchActive: { borderWidth: 2.5, borderColor: '#fff' },
  selectorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#141418',
    borderWidth: 1,
    borderColor: '#27272a',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  selectorText: { flex: 1, color: '#f4f4f5', fontSize: 14, fontWeight: '600' },
  addShowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  addShowBtnText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  emptyBox: {
    alignItems: 'center',
    backgroundColor: '#141418',
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#3f3f46',
    borderRadius: 14,
    padding: 24,
    gap: 6,
  },
  emptyTitle: { color: '#fff', fontSize: 15, fontWeight: '700', marginTop: 4 },
  emptySub: { color: '#a1a1aa', fontSize: 12, textAlign: 'center', lineHeight: 18 },
  selectedShowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#141418',
    borderWidth: 1,
    borderColor: '#27272a',
    borderRadius: 12,
    padding: 13,
    gap: 10,
  },
  selectedShowTitle: { color: '#fff', fontSize: 14, fontWeight: '700' },
  selectedShowMeta: { color: '#a1a1aa', fontSize: 12, marginTop: 2 },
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
  previewCard: {
    backgroundColor: '#141418',
    borderWidth: 1,
    borderColor: '#27272a',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  previewRow: { flexDirection: 'row', paddingVertical: 10, gap: 12 },
  previewRowBorder: { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' },
  previewDay: { color: '#a1a1aa', fontSize: 11, fontWeight: '800', width: 34, paddingTop: 2 },
  previewEntryRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  previewSlotText: { color: '#e4e4e7', fontSize: 12, flex: 1 },
  removeSlotBtn: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(255,255,255,0.06)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContainer: { flex: 1, backgroundColor: '#0a0a0e' },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  modalBackBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#1f1f26',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalTitle: { color: '#fff', fontSize: 18, fontWeight: '800' },
  modalSubtitle: { color: '#a1a1aa', fontSize: 12, marginTop: 2 },
  modalCloseBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#1f1f26',
    justifyContent: 'center',
    alignItems: 'center',
  },
  doneModalBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
  },
  doneModalText: { color: '#fff', fontSize: 13, fontWeight: '800' },
  modalSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 8,
    backgroundColor: '#141418',
    borderWidth: 1,
    borderColor: '#27272a',
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
  },
  modalSearchInput: { flex: 1, color: '#fff', fontSize: 14 },
  emptyModalText: { color: '#71717a', textAlign: 'center', marginTop: 40, fontSize: 14 },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#141418',
    borderWidth: 1,
    borderColor: '#27272a',
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
  },
  pickerLogo: { width: 42, height: 42, borderRadius: 8, backgroundColor: '#1f1f26' },
  pickerTitle: { color: '#fff', fontSize: 14, fontWeight: '700' },
  pickerMeta: { color: '#a1a1aa', fontSize: 12, marginTop: 2 },
  partialOverlapText: { color: '#fbbf24', fontSize: 11, fontWeight: '600', marginTop: 3 },
  conflictText: { color: '#f87171', fontSize: 11, fontWeight: '600', marginTop: 3 },
  addedCountPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  addedCountText: { fontSize: 11, fontWeight: '700' },
  resolvePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  resolvePillAmber: { backgroundColor: 'rgba(217, 119, 6, 0.85)' },
  resolvePillRed: { backgroundColor: 'rgba(220, 38, 38, 0.85)' },
  resolvePillText: { color: '#fff', fontSize: 12, fontWeight: '800' },

  // Dynamic Conflict Resolver Bottom Sheet
  resolverOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.75)',
    justifyContent: 'flex-end',
  },
  resolverSheet: {
    backgroundColor: '#121218',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    borderColor: '#27272a',
    paddingHorizontal: 18,
    paddingTop: 18,
    maxHeight: '82%',
  },
  resolverHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginBottom: 14 },
  resolverKicker: { color: '#fbbf24', fontSize: 10, fontWeight: '900', letterSpacing: 1.5, marginBottom: 2 },
  resolverTitle: { color: '#fff', fontSize: 17, fontWeight: '800' },
  resolverSub: { color: '#a1a1aa', fontSize: 12, marginTop: 3 },
  impactStrip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: '#1a1a22',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#27272a',
  },
  impactDayCol: { alignItems: 'center', gap: 6, flex: 1 },
  impactDayLabel: { color: '#a1a1aa', fontSize: 11, fontWeight: '800' },
  impactDotsRow: { flexDirection: 'row', gap: 3, minHeight: 8, alignItems: 'center' },
  impactDot: { width: 7, height: 7, borderRadius: 3.5 },
  legendRow: { flexDirection: 'row', justifyContent: 'center', gap: 16, marginTop: 8, marginBottom: 12 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendDot: { width: 7, height: 7, borderRadius: 3.5 },
  legendText: { color: '#a1a1aa', fontSize: 11, fontWeight: '600' },
  quickResolveRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  quickResolveBtn: {
    flex: 1,
    backgroundColor: '#1f1f28',
    borderWidth: 1,
    borderColor: '#3f3f46',
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
  },
  quickResolveText: { color: '#e4e4e7', fontSize: 12, fontWeight: '700' },
  conflictScroll: { maxHeight: 280, marginBottom: 12 },
  conflictItemCard: {
    backgroundColor: '#18181f',
    borderWidth: 1,
    borderColor: '#27272a',
    borderRadius: 12,
    padding: 11,
    marginBottom: 8,
  },
  conflictItemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
    gap: 8,
  },
  conflictDayTime: { color: '#fff', fontSize: 13, fontWeight: '800' },
  conflictVsLabel: { color: '#a1a1aa', fontSize: 11, flex: 1, textAlign: 'right' },
  choiceRow: { flexDirection: 'row', gap: 8 },
  choiceBtn: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#3f3f46',
    backgroundColor: '#121218',
    alignItems: 'center',
  },
  choiceBtnKeepActive: {
    backgroundColor: 'rgba(245, 158, 11, 0.22)',
    borderColor: '#f59e0b',
  },
  choiceBtnText: { color: '#a1a1aa', fontSize: 11, fontWeight: '700' },
  choiceBtnTextActive: { color: '#fff' },
  applyResolverBtn: {
    height: 48,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  applyResolverText: { color: '#fff', fontSize: 14, fontWeight: '800' },
});
