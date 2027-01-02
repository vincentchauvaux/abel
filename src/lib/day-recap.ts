import type { BottleFeed, FeedingSession, SleepSession } from '@/db/types';
import {
  formatFromNow,
  formatMinuteCount,
  isNotFuture,
  localDateKey,
  localMinutesOfDay,
} from '@/lib/dates';

const LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000;
const MIN_SAMPLES = 3;
const MIN_MEAL_GAP_MIN = 45;
const MAX_MEAL_GAP_MIN = 10 * 60;
const MIN_WAKE_MIN = 10;
const MAX_WAKE_MIN = 12 * 60;
const NIGHT_START_MIN = 18 * 60;
const NIGHT_END_MIN = 5 * 60;
const DAY_NAP_START_MIN = 6 * 60;
const DAY_NAP_END_MIN = 18 * 60;

export type DayRecap = {
  mealLine: string;
  sleepLine: string;
  hungerPercent: number | null;
  fatiguePercent: number | null;
  sampleHint: string;
};

type MealEvent = {
  at: string;
  kind: 'feed' | 'bottle';
  amountMl?: number;
};

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? null;
  const left = sorted[mid - 1];
  const right = sorted[mid];
  if (left == null || right == null) return null;
  return (left + right) / 2;
}

function estimatePercent(samples: number[], elapsedMin: number, fallbackTypical: number | null): number | null {
  const typical = samples.length >= MIN_SAMPLES ? median(samples) : fallbackTypical;
  if (typical == null || typical <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((elapsedMin / typical) * 100)));
}

function minutesBetween(fromIso: string, toIso: string): number {
  return (new Date(toIso).getTime() - new Date(fromIso).getTime()) / 60_000;
}

function who(name: string): string {
  const trimmed = name.trim();
  return trimmed || 'Bébé';
}

function mealEvents(
  sessions: FeedingSession[],
  bottles: BottleFeed[],
  now: number,
): MealEvent[] {
  const events: MealEvent[] = [];
  for (const row of sessions) {
    if (!row.endedAt || !isNotFuture(row.endedAt, now)) continue;
    events.push({ at: row.endedAt, kind: 'feed' });
  }
  for (const row of bottles) {
    if (!isNotFuture(row.fedAt, now)) continue;
    events.push({ at: row.fedAt, kind: 'bottle', amountMl: row.amountMl });
  }
  events.sort((a, b) => a.at.localeCompare(b.at));
  return events;
}

function mealGaps(events: MealEvent[], now: number): number[] {
  const from = now - LOOKBACK_MS;
  const gaps: number[] = [];
  for (let i = 1; i < events.length; i += 1) {
    const prev = events[i - 1];
    const next = events[i];
    if (!prev || !next) continue;
    if (new Date(next.at).getTime() < from) continue;
    const gap = minutesBetween(prev.at, next.at);
    if (gap >= MIN_MEAL_GAP_MIN && gap <= MAX_MEAL_GAP_MIN) gaps.push(gap);
  }
  return gaps;
}

function completedSleeps(sleeps: SleepSession[], now: number): SleepSession[] {
  return sleeps
    .filter((row) => row.endedAt && isNotFuture(row.startedAt, now) && isNotFuture(row.endedAt, now))
    .slice()
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

function wakeWindows(sleeps: SleepSession[], now: number): number[] {
  const rows = completedSleeps(sleeps, now);
  const from = now - LOOKBACK_MS;
  const windows: number[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    const prev = rows[i - 1];
    const next = rows[i];
    if (!prev?.endedAt || !next) continue;
    if (new Date(next.startedAt).getTime() < from) continue;
    const gap = minutesBetween(prev.endedAt, next.startedAt);
    if (gap >= MIN_WAKE_MIN && gap <= MAX_WAKE_MIN) windows.push(gap);
  }
  return windows;
}

function sleepDurationMin(row: SleepSession, now: number): number {
  const end = row.endedAt ? new Date(row.endedAt).getTime() : now;
  return Math.max(0, (end - new Date(row.startedAt).getTime()) / 60_000);
}

function isNightStart(iso: string): boolean {
  const mins = localMinutesOfDay(iso);
  return mins >= NIGHT_START_MIN || mins < NIGHT_END_MIN;
}

function bedtimeMinute(sleeps: SleepSession[], now: number): number | null {
  const from = now - LOOKBACK_MS;
  const starts: number[] = [];
  for (const row of sleeps) {
    if (!isNotFuture(row.startedAt, now)) continue;
    if (new Date(row.startedAt).getTime() < from) continue;
    if (!isNightStart(row.startedAt)) continue;
    if (sleepDurationMin(row, now) < 60 && row.endedAt) continue;
    const mins = localMinutesOfDay(row.startedAt);
    starts.push(mins < 12 * 60 ? mins + 24 * 60 : mins);
  }
  const mid = median(starts);
  if (mid == null) return null;
  return mid % (24 * 60);
}

function firstNapMinute(sleeps: SleepSession[], now: number): number | null {
  const from = now - LOOKBACK_MS;
  const byDay = new Map<string, number>();
  const ordered = sleeps
    .filter((row) => isNotFuture(row.startedAt, now) && new Date(row.startedAt).getTime() >= from)
    .slice()
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  for (const row of ordered) {
    const mins = localMinutesOfDay(row.startedAt);
    if (mins < DAY_NAP_START_MIN || mins >= DAY_NAP_END_MIN) continue;
    const key = localDateKey(row.startedAt);
    if (!byDay.has(key)) byDay.set(key, mins);
  }
  return median([...byDay.values()]);
}

function sleptToday(sleeps: SleepSession[], now: number): boolean {
  const today = localDateKey(new Date(now).toISOString());
  return sleeps.some((row) => {
    if (!isNotFuture(row.startedAt, now)) return false;
    if (localDateKey(row.startedAt) === today) return true;
    const end = row.endedAt ? new Date(row.endedAt).getTime() : now;
    return end > new Date(`${today}T00:00:00`).getTime() && new Date(row.startedAt).getTime() <= now;
  });
}

function nightSleepStartedToday(sleeps: SleepSession[], now: number): boolean {
  const today = localDateKey(new Date(now).toISOString());
  return sleeps.some((row) => {
    if (!isNotFuture(row.startedAt, now)) return false;
    if (!isNightStart(row.startedAt)) return false;
    return localDateKey(row.startedAt) === today || (!row.endedAt && isNightStart(row.startedAt));
  });
}

function lastWakeAt(sleeps: SleepSession[], now: number): string | null {
  let latest: string | null = null;
  for (const row of sleeps) {
    if (!row.endedAt || !isNotFuture(row.endedAt, now)) continue;
    if (!latest || row.endedAt > latest) latest = row.endedAt;
  }
  return latest;
}

function isPastBedtime(nowMin: number, bedtime: number): boolean {
  if (bedtime >= NIGHT_START_MIN) {
    return nowMin >= bedtime || nowMin < NIGHT_END_MIN;
  }
  return nowMin >= bedtime && nowMin < 12 * 60;
}

function mealSentence(
  events: MealEvent[],
  openFeed: FeedingSession | undefined,
  hungerPercent: number | null,
  now: number,
): string {
  if (openFeed) {
    return `Tétée en cours depuis ${formatMinuteCount((now - new Date(openFeed.startedAt).getTime()) / 60_000)}.`;
  }
  const last = events[events.length - 1];
  if (!last) return 'Pas encore de repas noté.';
  const kind = last.kind === 'bottle' ? 'biberon' : 'tétée';
  const ago = formatFromNow(last.at, now);
  const hunger =
    hungerPercent == null
      ? 'pas encore assez de repas pour estimer la faim'
      : `faim estimée ${hungerPercent} %`;
  return `Dernier ${kind} ${ago} · ${hunger}.`;
}

function sleepSentence(
  name: string,
  sleeps: SleepSession[],
  openSleep: SleepSession | undefined,
  windows: number[],
  now: number,
): string {
  const baby = who(name);
  if (openSleep) {
    return `Sieste en cours depuis ${formatMinuteCount((now - new Date(openSleep.startedAt).getTime()) / 60_000)}.`;
  }

  const nowMin = localMinutesOfDay(new Date(now).toISOString());
  const bedtime = bedtimeMinute(sleeps, now);
  const pastBedtime = bedtime != null && isPastBedtime(nowMin, bedtime);

  if (pastBedtime && !nightSleepStartedToday(sleeps, now)) {
    if (!sleptToday(sleeps, now)) {
      return `${baby} n’a pas encore dormi. D’habitude à cette heure-ci, ${baby} est déjà au lit.`;
    }
    return `D’habitude à cette heure-ci, ${baby} est déjà au lit.`;
  }

  const firstNap = firstNapMinute(sleeps, now);
  if (!sleptToday(sleeps, now) && firstNap != null && nowMin >= firstNap && nowMin < NIGHT_START_MIN) {
    return `${baby} n’a pas encore dormi. D’habitude à cette heure-ci, la première sieste a déjà commencé.`;
  }

  const wakeAt = lastWakeAt(sleeps, now);
  const typicalWake = median(windows);
  if (wakeAt && typicalWake != null && windows.length >= MIN_SAMPLES) {
    const expected = new Date(wakeAt).getTime() + typicalWake * 60_000;
    const remainMin = (expected - now) / 60_000;
    if (remainMin > 8) {
      return `${baby} devrait faire une sieste dans ${formatMinuteCount(remainMin)}.`;
    }
    if (remainMin > -8) {
      return `${baby} devrait bientôt faire une sieste.`;
    }
    return `D’habitude, la sieste a déjà commencé à cette heure-ci.`;
  }

  if (windows.length < MIN_SAMPLES && sleeps.length === 0) {
    return 'Pas encore de sommeil noté pour estimer la prochaine sieste.';
  }
  if (windows.length < MIN_SAMPLES) {
    return 'Pas encore assez de siestes pour estimer la prochaine.';
  }
  return 'Réveil noté, prochaine sieste encore difficile à estimer.';
}

export function buildDayRecap(input: {
  name: string;
  sessions: FeedingSession[];
  bottles: BottleFeed[];
  sleeps: SleepSession[];
  mealIntervalMinutes: number;
  now?: number;
}): DayRecap {
  const now = input.now ?? Date.now();
  const events = mealEvents(input.sessions, input.bottles, now);
  const gaps = mealGaps(events, now);
  const windows = wakeWindows(input.sleeps, now);
  const openFeed = input.sessions.find((row) => !row.endedAt && isNotFuture(row.startedAt, now));
  const openSleep = input.sleeps.find((row) => !row.endedAt && isNotFuture(row.startedAt, now));

  let hungerPercent: number | null = null;
  if (openFeed) {
    hungerPercent = 0;
  } else {
    const last = events[events.length - 1];
    if (last) {
      const elapsed = (now - new Date(last.at).getTime()) / 60_000;
      hungerPercent = estimatePercent(
        gaps,
        elapsed,
        input.mealIntervalMinutes > 0 ? input.mealIntervalMinutes : null,
      );
    }
  }

  let fatiguePercent: number | null = null;
  if (openSleep) {
    fatiguePercent = 0;
  } else {
    const wakeAt = lastWakeAt(input.sleeps, now);
    if (wakeAt) {
      const elapsed = (now - new Date(wakeAt).getTime()) / 60_000;
      fatiguePercent = estimatePercent(windows, elapsed, null);
    }
  }

  const mealSamples = gaps.length;
  const sleepSamples = windows.length;
  const sampleHint =
    mealSamples >= MIN_SAMPLES || sleepSamples >= MIN_SAMPLES
      ? 'Estimation d’après ses habitudes des 14 derniers jours. Pas un avis médical.'
      : 'Encore peu d’historique : l’estimation se précisera avec les prochains repas et siestes. Pas un avis médical.';

  return {
    mealLine: mealSentence(events, openFeed, hungerPercent, now),
    sleepLine: sleepSentence(input.name, input.sleeps, openSleep, windows, now),
    hungerPercent,
    fatiguePercent,
    sampleHint,
  };
}
