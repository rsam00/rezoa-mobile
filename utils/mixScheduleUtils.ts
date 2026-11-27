import { Program, Station } from '../contexts/DataContext';
import { getHaitiTime } from './timeUtils';

export interface CustomRadioItem {
  programId: string;
  stationId: string;
  /**
   * Optional list of excluded instance keys ("<dayIndex>:<startMin>-<endMin>", e.g. "1:30-60").
   * Omitted or empty means all scheduled instances of this show are included.
   */
  excludedSlots?: string[];
}

export interface CustomRadio {
  id: string;
  name: string;
  accentColor: string;
  fallbackStationId: string | null;
  items: CustomRadioItem[];
  createdAt: string;
  updatedAt: string;
}

export interface WeeklyInterval {
  slotKey: string;  // Canonical instance key (shared by both halves of a midnight-crossing show)
  dayIndex: number; // 0 = Sunday .. 6 = Saturday
  startMin: number; // 0..1440
  endMin: number;   // 0..1440
  rawTimeRange: string;
}

export interface ConflictResult {
  hasConflict: boolean;
  conflictingProgram?: Program;
  day?: string;
  timeRange?: string;
}

export interface ConflictingExistingSlot {
  programId: string;
  programName: string;
  stationName: string;
  slotKey: string;
  timeRange: string;
}

export interface SlotConflictDetail {
  slotKey: string;
  dayIndex: number;
  dayShort: string;
  timeRange: string;
  startMin: number;
  conflictsWith: ConflictingExistingSlot[];
}

export interface ProgramImpactAnalysis {
  totalSlots: number;
  cleanSlots: { slotKey: string; dayIndex: number; dayShort: string; timeRange: string; startMin: number }[];
  conflictingSlots: SlotConflictDetail[];
  /** Per-day (0=Sun..6=Sat) summary for the dynamic 7-day strip */
  dayImpact: Record<number, 'none' | 'clean' | 'conflict' | 'both'>;
}

export interface ResolvedMixSlot {
  activeProgram: Program | null;
  activeStation: Station | null;
  isFallback: boolean;
  nextProgram: Program | null;
  nextStation: Station | null;
  nextStartLabel: string | null;
  msUntilTransition: number | null;
}

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const DISPLAY_DAY_ORDER = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function parseHm(timeStr?: string): number {
  if (!timeStr) return 0;
  const [h, m = '0'] = timeStr.split(':');
  return (parseInt(h, 10) || 0) * 60 + (parseInt(m, 10) || 0);
}

/**
 * Expands a program's schedules into normalized weekly intervals (0..6, startMin, endMin).
 * Handles midnight-crossing shows (e.g., 23:00 - 01:00) by splitting across day boundary
 * while assigning both halves the same canonical `slotKey`.
 */
export function expandToWeeklyIntervals(program: Program, excludedSlots?: string[]): WeeklyInterval[] {
  const intervals: WeeklyInterval[] = [];
  if (!Array.isArray(program.schedules)) return intervals;
  const excludedSet = excludedSlots && excludedSlots.length > 0 ? new Set(excludedSlots) : null;

  for (const sch of program.schedules) {
    const startMin = parseHm(sch.startTime);
    const endMin = parseHm(sch.endTime);
    if (startMin === endMin) continue;

    const rawTimeRange = `${sch.startTime}–${sch.endTime}`;
    const safeDays = Array.isArray(sch.days) ? sch.days : [];

    for (const rawDay of safeDays) {
      const norm = String(rawDay).trim().toLowerCase().slice(0, 3);
      const dayIndex = DAY_NAMES.findIndex(d => d.toLowerCase().slice(0, 3) === norm);
      if (dayIndex < 0) continue;

      const slotKey = `${dayIndex}:${startMin}-${endMin}`;
      if (excludedSet?.has(slotKey)) continue;

      if (endMin > startMin) {
        intervals.push({ slotKey, dayIndex, startMin, endMin, rawTimeRange });
      } else {
        // Crosses midnight: [startMin..1440] on dayIndex AND [0..endMin] on (dayIndex + 1) % 7
        intervals.push({ slotKey, dayIndex, startMin, endMin: 1440, rawTimeRange });
        if (endMin > 0) {
          intervals.push({ slotKey, dayIndex: (dayIndex + 1) % 7, startMin: 0, endMin, rawTimeRange });
        }
      }
    }
  }

  return intervals;
}

/**
 * Returns the total number of distinct scheduled day+time instances for a program.
 */
export function countProgramSlots(program: Program, excludedSlots?: string[]): number {
  const keys = new Set(expandToWeeklyIntervals(program, excludedSlots).map(iv => iv.slotKey));
  return keys.size;
}

/**
 * Full slot-by-slot impact analysis for adding `candidate` to `existingItems`.
 * Respects `excludedSlots` on every existing item so already-excluded instances do not collide.
 */
export function analyzeProgramImpact(
  existingItems: CustomRadioItem[],
  programsMap: Map<string, Program>,
  stationsMap: Map<string, Station>,
  candidate: Program
): ProgramImpactAnalysis {
  const candidateIntervals = expandToWeeklyIntervals(candidate);
  const existingEntries: {
    program: Program;
    stationName: string;
    intervals: WeeklyInterval[];
  }[] = [];

  for (const item of existingItems) {
    if (item.programId === candidate.id) continue;
    const prog = programsMap.get(item.programId);
    if (!prog) continue;
    existingEntries.push({
      program: prog,
      stationName: stationsMap.get(prog.stationId)?.name || 'Radio',
      intervals: expandToWeeklyIntervals(prog, item.excludedSlots),
    });
  }

  // Group candidate intervals by canonical slotKey (handles midnight-crossing pairs as 1 instance)
  const slotsByKey = new Map<
    string,
    { dayIndex: number; startMin: number; timeRange: string; intervals: WeeklyInterval[] }
  >();

  for (const iv of candidateIntervals) {
    const existing = slotsByKey.get(iv.slotKey);
    if (existing) {
      existing.intervals.push(iv);
    } else {
      const [dayStr, rangeStr] = iv.slotKey.split(':');
      const origStart = parseInt((rangeStr || '0').split('-')[0], 10) || iv.startMin;
      slotsByKey.set(iv.slotKey, {
        dayIndex: parseInt(dayStr, 10),
        startMin: origStart,
        timeRange: iv.rawTimeRange,
        intervals: [iv],
      });
    }
  }

  const cleanSlots: ProgramImpactAnalysis['cleanSlots'] = [];
  const conflictingSlots: SlotConflictDetail[] = [];

  for (const [slotKey, slot] of slotsByKey.entries()) {
    const collisionsMap = new Map<string, ConflictingExistingSlot>();

    for (const a of slot.intervals) {
      for (const ex of existingEntries) {
        for (const b of ex.intervals) {
          if (a.dayIndex === b.dayIndex && a.startMin < b.endMin && b.startMin < a.endMin) {
            const key = `${ex.program.id}|${b.slotKey}`;
            if (!collisionsMap.has(key)) {
              collisionsMap.set(key, {
                programId: ex.program.id,
                programName: ex.program.name,
                stationName: ex.stationName,
                slotKey: b.slotKey,
                timeRange: b.rawTimeRange,
              });
            }
          }
        }
      }
    }

    const dayShort = DAY_NAMES[slot.dayIndex].slice(0, 3);
    if (collisionsMap.size === 0) {
      cleanSlots.push({
        slotKey,
        dayIndex: slot.dayIndex,
        dayShort,
        timeRange: slot.timeRange,
        startMin: slot.startMin,
      });
    } else {
      conflictingSlots.push({
        slotKey,
        dayIndex: slot.dayIndex,
        dayShort,
        timeRange: slot.timeRange,
        startMin: slot.startMin,
        conflictsWith: Array.from(collisionsMap.values()),
      });
    }
  }

  // Sort Mon..Sun chronologically
  const dayRank = (d: number) => (d === 0 ? 7 : d);
  const sortSlots = (a: { dayIndex: number; startMin: number }, b: { dayIndex: number; startMin: number }) =>
    dayRank(a.dayIndex) - dayRank(b.dayIndex) || a.startMin - b.startMin;

  cleanSlots.sort(sortSlots);
  conflictingSlots.sort(sortSlots);

  const dayImpact: ProgramImpactAnalysis['dayImpact'] = {
    0: 'none',
    1: 'none',
    2: 'none',
    3: 'none',
    4: 'none',
    5: 'none',
    6: 'none',
  };

  for (const s of cleanSlots) {
    dayImpact[s.dayIndex] = dayImpact[s.dayIndex] === 'conflict' ? 'both' : 'clean';
  }
  for (const c of conflictingSlots) {
    dayImpact[c.dayIndex] =
      dayImpact[c.dayIndex] === 'clean' || dayImpact[c.dayIndex] === 'both' ? 'both' : 'conflict';
  }

  return {
    totalSlots: slotsByKey.size,
    cleanSlots,
    conflictingSlots,
    dayImpact,
  };
}

/**
 * Checks whether adding `candidate` overlaps with any program in `existingPrograms`.
 * Adjacent intervals (e.g. 09:00-10:00 and 10:00-11:00) do NOT conflict.
 */
export function findScheduleConflict(
  existingPrograms: Program[],
  candidate: Program
): ConflictResult {
  const candidateIntervals = expandToWeeklyIntervals(candidate);
  if (candidateIntervals.length === 0) {
    return { hasConflict: false };
  }

  for (const existing of existingPrograms) {
    if (existing.id === candidate.id) {
      return {
        hasConflict: true,
        conflictingProgram: existing,
        day: 'Already added',
      };
    }

    const existingIntervals = expandToWeeklyIntervals(existing);
    for (const a of candidateIntervals) {
      for (const b of existingIntervals) {
        if (a.dayIndex === b.dayIndex && a.startMin < b.endMin && b.startMin < a.endMin) {
          return {
            hasConflict: true,
            conflictingProgram: existing,
            day: DAY_NAMES[a.dayIndex].slice(0, 3),
            timeRange: b.rawTimeRange,
          };
        }
      }
    }
  }

  return { hasConflict: false };
}

/**
 * Resolves what should be playing RIGHT NOW for a Custom Radio, plus the next
 * upcoming show and exact milliseconds until the next schedule boundary.
 * Respects `item.excludedSlots`.
 */
export function resolveActiveMixSlot(
  mix: CustomRadio,
  programsMap: Map<string, Program>,
  stationsMap: Map<string, Station>,
  precomputedHaiti?: ReturnType<typeof getHaitiTime>
): ResolvedMixSlot {
  const haiti = precomputedHaiti || getHaitiTime();
  const todayIdx = DAY_NAMES.indexOf(haiti.day);
  const nowMin = haiti.hours * 60 + haiti.minutes;
  const nowSecInMin = haiti.seconds;

  let activeProgram: Program | null = null;
  let activeEndDeltaMin = Infinity;

  let nextProgram: Program | null = null;
  let nextStartDeltaMin = Infinity;
  let nextStartLabel: string | null = null;

  for (const item of mix.items) {
    const prog = programsMap.get(item.programId);
    if (!prog) continue;

    const intervals = expandToWeeklyIntervals(prog, item.excludedSlots);
    for (const iv of intervals) {
      // Check if currently airing
      if (iv.dayIndex === todayIdx && nowMin >= iv.startMin && nowMin < iv.endMin) {
        activeProgram = prog;
        const remaining = iv.endMin - nowMin;
        if (remaining < activeEndDeltaMin) {
          activeEndDeltaMin = remaining;
        }
      }

      // Compute minutes until next occurrence of this interval's start
      let dayOffset = (iv.dayIndex - todayIdx + 7) % 7;
      let delta = dayOffset * 1440 + (iv.startMin - nowMin);
      if (delta <= 0) {
        delta += 7 * 1440;
        dayOffset = 7;
      }

      if (delta < nextStartDeltaMin) {
        nextStartDeltaMin = delta;
        nextProgram = prog;
        const startH = Math.floor(iv.startMin / 60).toString().padStart(2, '0');
        const startM = (iv.startMin % 60).toString().padStart(2, '0');
        const hhmm = `${startH}:${startM}`;
        nextStartLabel =
          dayOffset === 0
            ? `Today ${hhmm}`
            : dayOffset === 1
              ? `Tomorrow ${hhmm}`
              : `${DAY_NAMES[iv.dayIndex].slice(0, 3)} ${hhmm}`;
      }
    }
  }

  const activeStation = activeProgram ? stationsMap.get(activeProgram.stationId) ?? null : null;
  const fallbackStation = mix.fallbackStationId ? stationsMap.get(mix.fallbackStationId) ?? null : null;
  const nextStation = nextProgram ? stationsMap.get(nextProgram.stationId) ?? null : null;

  // Determine exact ms until the next boundary (either current show ends OR next show starts)
  let transitionMin: number | null = null;
  if (activeProgram && Number.isFinite(activeEndDeltaMin)) {
    transitionMin = activeEndDeltaMin;
  } else if (Number.isFinite(nextStartDeltaMin)) {
    transitionMin = nextStartDeltaMin;
  }

  const msUntilTransition =
    transitionMin !== null
      ? Math.max(5_000, transitionMin * 60_000 - nowSecInMin * 1000 + 1500)
      : null;

  if (activeProgram && activeStation) {
    return {
      activeProgram,
      activeStation,
      isFallback: false,
      nextProgram,
      nextStation,
      nextStartLabel,
      msUntilTransition,
    };
  }

  return {
    activeProgram: null,
    activeStation: fallbackStation,
    isFallback: Boolean(fallbackStation),
    nextProgram,
    nextStation,
    nextStartLabel,
    msUntilTransition,
  };
}

export interface LineupEntry {
  program: Program;
  station?: Station;
  startMin: number;
  timeRange: string;
  slotKey: string;
}

/**
 * Groups a Custom Radio's active (non-excluded) show instances by day (Mon..Sun),
 * sorted chronologically.
 */
export function groupMixLineupByDay(
  items: CustomRadioItem[],
  programsMap: Map<string, Program>,
  stationsMap: Map<string, Station>
) {
  const byDay = new Map<string, LineupEntry[]>();

  for (const item of items) {
    const prog = programsMap.get(item.programId);
    if (!prog || !Array.isArray(prog.schedules)) continue;
    const station = stationsMap.get(prog.stationId);
    const excludedSet = item.excludedSlots && item.excludedSlots.length > 0 ? new Set(item.excludedSlots) : null;

    for (const sch of prog.schedules) {
      const startMin = parseHm(sch.startTime);
      const endMin = parseHm(sch.endTime);
      if (startMin === endMin) continue;
      const timeRange = `${sch.startTime}–${sch.endTime}`;

      for (const rawDay of Array.isArray(sch.days) ? sch.days : []) {
        const norm = String(rawDay).trim().toLowerCase().slice(0, 3);
        const dayIndex = DAY_NAMES.findIndex(d => d.toLowerCase().slice(0, 3) === norm);
        if (dayIndex < 0) continue;

        const slotKey = `${dayIndex}:${startMin}-${endMin}`;
        if (excludedSet?.has(slotKey)) continue;

        const canonical = DAY_NAMES[dayIndex];
        const list = byDay.get(canonical) || [];
        list.push({ program: prog, station, startMin, timeRange, slotKey });
        byDay.set(canonical, list);
      }
    }
  }

  return DISPLAY_DAY_ORDER
    .filter(day => byDay.has(day))
    .map(day => ({
      day,
      short: day.slice(0, 3),
      entries: (byDay.get(day) || []).sort((a, b) => a.startMin - b.startMin),
    }));
}
