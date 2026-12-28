import {
  deleteBath,
  deleteBottle,
  deleteDiaper,
  deleteExerciseSession,
  deleteFeeding,
  deleteMeasurement,
  deleteNote,
  deletePumping,
  deleteSleep,
  deleteSolidFood,
  deleteSupplement,
  deleteTemperature,
  listBaths,
  listBottles,
  listDeletedBaths,
  listDeletedBottles,
  listDeletedDiapers,
  listDeletedExerciseSessions,
  listDeletedMeasurements,
  listDeletedNotes,
  listDeletedPumps,
  listDeletedSegmentsForSessions,
  listDeletedSessions,
  listDeletedSleep,
  listDeletedSolidFoods,
  listDeletedSupplements,
  listDeletedTemperatures,
  listDiapers,
  listExerciseSessions,
  listMeasurements,
  listNotes,
  listPumps,
  listSegments,
  listSessions,
  listSleep,
  listSolidFoods,
  listSupplements,
  listTemperatures,
  restoreBath,
  restoreBottle,
  restoreDiaper,
  restoreExerciseSession,
  restoreFeeding,
  restoreMeasurement,
  restoreNote,
  restorePumping,
  restoreSleep,
  restoreSolidFood,
  restoreSupplement,
  restoreTemperature,
  sealDueExerciseSessions,
} from '@/db/api';
import type {
  BathEvent,
  BottleFeed,
  DiaperEvent,
  ExerciseSession,
  FeedingSegment,
  FeedingSession,
  Measurement,
  Side,
  Note,
  PumpingSession,
  SleepSession,
  SolidFood,
  Supplement,
  Temperature,
} from '@/db/types';
import { activityAt, activityAtFromDuration, formatFeedLabel, formatMinuteCount, formatMinutes, elapsedMs } from '@/lib/dates';
import { stockIdLabel } from '@/lib/milk-stock';
import { formatTemperature } from '@/lib/temperature';
import { diaperLabel, feedingSidesLabel, measurementLabel, milkLabel } from '@/lib/labels';

export type ActivityKind =
  | 'feeding'
  | 'bottle'
  | 'diaper'
  | 'bath'
  | 'pumping'
  | 'solid'
  | 'supplement'
  | 'sleep'
  | 'exercise'
  | 'temperature'
  | 'note'
  | 'measurement';

export type ActivityItem = {
  id: string;
  kind: ActivityKind;
  at: string;
  title: string;
  detail: string;
  tempCelsius?: number;
  createdBy?: string | null;
  startAt?: string;
  stockNo?: number | null;
  deletedAt?: string | null;
  milkType?: BottleFeed['milkType'];
};

export function feedingSessionToActivity(row: FeedingSession, sides: readonly Side[] = []): ActivityItem {
  const label = feedingSidesLabel(sides);
  return {
    id: row.id,
    kind: 'feeding',
    at: activityAt(row.startedAt, row.endedAt),
    title: 'Tétée',
    detail: `${row.endedAt ? formatFeedLabel(row.startedAt, row.endedAt) : 'en cours'}${label ? ` · ${label}` : ''}`,
    createdBy: row.createdBy ?? null,
    startAt: row.startedAt,
  };
}

export function sidesForFeeding(segments: FeedingSegment[], sessionId: string): Side[] {
  return segments.filter((row) => row.feedingSessionId === sessionId).map((row) => row.side);
}

export function bottleFeedToActivity(row: BottleFeed): ActivityItem {
  return {
    id: row.id,
    kind: 'bottle',
    at: row.fedAt,
    title: 'Biberon',
    detail: `${row.amountMl} ml · ${milkLabel[row.milkType]}${row.pumpingSessionId ? ' · stock' : ''}`,
    createdBy: row.createdBy ?? null,
    milkType: row.milkType,
  };
}

export function diaperEventToActivity(row: DiaperEvent): ActivityItem {
  return {
    id: row.id,
    kind: 'diaper',
    at: row.occurredAt,
    title: 'Couche',
    detail: diaperLabel[row.kind],
    createdBy: row.createdBy ?? null,
  };
}

export function bathEventToActivity(row: BathEvent): ActivityItem {
  return {
    id: row.id,
    kind: 'bath',
    at: row.occurredAt,
    title: 'Bain',
    detail: '',
    createdBy: row.createdBy ?? null,
  };
}

export function pumpingSessionToActivity(row: PumpingSession): ActivityItem {
  const idLabel = stockIdLabel(row.stockNo);
  return {
    id: row.id,
    kind: 'pumping',
    at: activityAtFromDuration(row.startedAt, row.durationMinutes),
    title: 'Tire-lait',
    detail:
      row.amountMl == null
        ? `${idLabel} · à compléter`
        : `${idLabel} · ${row.durationMinutes != null && row.durationMinutes > 0 ? `${formatMinuteCount(row.durationMinutes)} · ` : ''}${row.amountMl} ml · reste ${row.remainingMl ?? 0} ml`,
    createdBy: row.createdBy ?? null,
    startAt: row.startedAt,
    stockNo: row.stockNo,
  };
}

export function solidFoodToActivity(row: SolidFood): ActivityItem {
  return {
    id: row.id,
    kind: 'solid',
    at: row.eatenAt,
    title: 'Diversification',
    detail: row.food,
    createdBy: row.createdBy ?? null,
  };
}

export function supplementToActivity(row: Supplement): ActivityItem {
  return {
    id: row.id,
    kind: 'supplement',
    at: row.givenAt,
    title: 'Complément',
    detail: row.name,
    createdBy: row.createdBy ?? null,
  };
}

export function sleepSessionToActivity(row: SleepSession): ActivityItem {
  return {
    id: row.id,
    kind: 'sleep',
    at: activityAt(row.startedAt, row.endedAt),
    title: 'Sommeil',
    detail: row.endedAt ? formatMinutes(elapsedMs(row.startedAt, row.endedAt)) : 'en cours',
    createdBy: row.createdBy ?? null,
    startAt: row.startedAt,
  };
}

export function exerciseSessionToActivity(row: ExerciseSession): ActivityItem {
  return {
    id: row.id,
    kind: 'exercise',
    at: activityAt(row.startedAt, row.endedAt),
    title: row.title,
    detail: row.endedAt ? formatMinutes(elapsedMs(row.startedAt, row.endedAt)) : 'en cours',
    createdBy: row.createdBy ?? null,
    startAt: row.startedAt,
  };
}

export function temperatureToActivity(row: Temperature): ActivityItem {
  return {
    id: row.id,
    kind: 'temperature',
    at: row.measuredAt,
    title: 'Température',
    detail: `${formatTemperature(row.celsius)} °C`,
    tempCelsius: row.celsius,
    createdBy: row.createdBy ?? null,
  };
}

export function noteToActivity(row: Note): ActivityItem {
  const done = row.isTodo && row.doneAt;
  const openTodo = row.isTodo && !row.doneAt;
  const remind = Boolean(row.remindAt);
  const title = done ? 'Note · fait' : remind ? 'Note · rappel' : openTodo ? 'Note · à faire' : 'Note';
  const suffix = done ? '' : remind ? ' · rappel' : openTodo ? ' · à faire' : '';
  return {
    id: row.id,
    kind: 'note',
    at: done ? row.doneAt! : row.notedAt,
    title,
    detail: `${row.body.slice(0, 80)}${suffix}`,
    createdBy: row.createdBy ?? null,
  };
}

export function measurementToActivity(row: Measurement): ActivityItem {
  return {
    id: row.id,
    kind: 'measurement',
    at: row.measuredAt,
    title: measurementLabel[row.type],
    detail: `${row.value} ${row.unit}`,
    createdBy: row.createdBy ?? null,
  };
}

export async function listActivity(babyId: string, limit?: number): Promise<ActivityItem[]> {
  await sealDueExerciseSessions(babyId);
  const [
    sessions,
    segments,
    bottles,
    diapers,
    baths,
    pumps,
    solids,
    supplements,
    sleeps,
    temps,
    notes,
    measures,
    exercises,
  ] = await Promise.all([
    listSessions(babyId),
    listSegments(),
    listBottles(babyId),
    listDiapers(babyId),
    listBaths(babyId),
    listPumps(babyId),
    listSolidFoods(babyId),
    listSupplements(babyId),
    listSleep(babyId),
    listTemperatures(babyId),
    listNotes(babyId),
    listMeasurements(babyId),
    listExerciseSessions(babyId),
  ]);

  const items: ActivityItem[] = [
    ...sessions.map((row) => feedingSessionToActivity(row, sidesForFeeding(segments, row.id))),
    ...bottles.map(bottleFeedToActivity),
    ...diapers.map(diaperEventToActivity),
    ...baths.map(bathEventToActivity),
    ...pumps.map(pumpingSessionToActivity),
    ...solids.map(solidFoodToActivity),
    ...supplements.map(supplementToActivity),
    ...sleeps.map(sleepSessionToActivity),
    ...exercises.map(exerciseSessionToActivity),
    ...temps.map(temperatureToActivity),
    ...notes.map(noteToActivity),
    ...measures.map(measurementToActivity),
  ];

  const sorted = items.sort((a, b) => b.at.localeCompare(a.at));
  return limit ? sorted.slice(0, limit) : sorted;
}

/** Entrées soft-deleted pour la corbeille du journal. */
export async function listDeletedActivity(babyId: string): Promise<ActivityItem[]> {
  const [
    sessions,
    bottles,
    diapers,
    baths,
    pumps,
    solids,
    supplements,
    sleeps,
    temps,
    notes,
    measures,
    exercises,
  ] = await Promise.all([
    listDeletedSessions(babyId),
    listDeletedBottles(babyId),
    listDeletedDiapers(babyId),
    listDeletedBaths(babyId),
    listDeletedPumps(babyId),
    listDeletedSolidFoods(babyId),
    listDeletedSupplements(babyId),
    listDeletedSleep(babyId),
    listDeletedTemperatures(babyId),
    listDeletedNotes(babyId),
    listDeletedMeasurements(babyId),
    listDeletedExerciseSessions(babyId),
  ]);

  const segments = await listDeletedSegmentsForSessions(sessions.map((row) => row.id));

  const withDeleted = (item: ActivityItem, deletedAt: string | null | undefined): ActivityItem => ({
    ...item,
    deletedAt: deletedAt ?? null,
  });

  const items: ActivityItem[] = [
    ...sessions.map((row) => {
      const sides = segments
        .filter((seg) => seg.feedingSessionId === row.id && seg.deletedAt === row.deletedAt)
        .map((seg) => seg.side);
      return withDeleted(feedingSessionToActivity(row, sides), row.deletedAt);
    }),
    ...bottles.map((row) => withDeleted(bottleFeedToActivity(row), row.deletedAt)),
    ...diapers.map((row) => withDeleted(diaperEventToActivity(row), row.deletedAt)),
    ...baths.map((row) => withDeleted(bathEventToActivity(row), row.deletedAt)),
    ...pumps.map((row) => withDeleted(pumpingSessionToActivity(row), row.deletedAt)),
    ...solids.map((row) => withDeleted(solidFoodToActivity(row), row.deletedAt)),
    ...supplements.map((row) => withDeleted(supplementToActivity(row), row.deletedAt)),
    ...sleeps.map((row) => withDeleted(sleepSessionToActivity(row), row.deletedAt)),
    ...exercises.map((row) => withDeleted(exerciseSessionToActivity(row), row.deletedAt)),
    ...temps.map((row) => withDeleted(temperatureToActivity(row), row.deletedAt)),
    ...notes.map((row) => withDeleted(noteToActivity(row), row.deletedAt)),
    ...measures.map((row) => withDeleted(measurementToActivity(row), row.deletedAt)),
  ];

  return items.sort((a, b) => {
    const aDel = a.deletedAt ?? '';
    const bDel = b.deletedAt ?? '';
    if (aDel !== bDel) return bDel.localeCompare(aDel);
    return b.at.localeCompare(a.at);
  });
}

export type ActivityRecord =
  | { kind: 'feeding'; row: FeedingSession }
  | { kind: 'bottle'; row: BottleFeed }
  | { kind: 'diaper'; row: DiaperEvent }
  | { kind: 'bath'; row: BathEvent }
  | { kind: 'pumping'; row: PumpingSession }
  | { kind: 'solid'; row: SolidFood }
  | { kind: 'supplement'; row: Supplement }
  | { kind: 'sleep'; row: SleepSession }
  | { kind: 'exercise'; row: ExerciseSession }
  | { kind: 'temperature'; row: Temperature }
  | { kind: 'note'; row: Note }
  | { kind: 'measurement'; row: Measurement };

/** Soft-delete d’une entrée journal / dashboard (même logique que l’éditeur). */
export async function deleteActivityItem(item: Pick<ActivityItem, 'id' | 'kind'>) {
  if (item.kind === 'bottle') await deleteBottle(item.id);
  else if (item.kind === 'diaper') await deleteDiaper(item.id);
  else if (item.kind === 'bath') await deleteBath(item.id);
  else if (item.kind === 'pumping') await deletePumping(item.id);
  else if (item.kind === 'feeding') await deleteFeeding(item.id);
  else if (item.kind === 'solid') await deleteSolidFood(item.id);
  else if (item.kind === 'supplement') await deleteSupplement(item.id);
  else if (item.kind === 'sleep') await deleteSleep(item.id);
  else if (item.kind === 'exercise') await deleteExerciseSession(item.id);
  else if (item.kind === 'temperature') await deleteTemperature(item.id);
  else if (item.kind === 'note') await deleteNote(item.id);
  else if (item.kind === 'measurement') await deleteMeasurement(item.id);
}

/** Restaure une entrée soft-deleted (corbeille journal). */
export async function restoreActivityItem(item: Pick<ActivityItem, 'id' | 'kind'>) {
  if (item.kind === 'bottle') await restoreBottle(item.id);
  else if (item.kind === 'diaper') await restoreDiaper(item.id);
  else if (item.kind === 'bath') await restoreBath(item.id);
  else if (item.kind === 'pumping') await restorePumping(item.id);
  else if (item.kind === 'feeding') await restoreFeeding(item.id);
  else if (item.kind === 'solid') await restoreSolidFood(item.id);
  else if (item.kind === 'supplement') await restoreSupplement(item.id);
  else if (item.kind === 'sleep') await restoreSleep(item.id);
  else if (item.kind === 'exercise') await restoreExerciseSession(item.id);
  else if (item.kind === 'temperature') await restoreTemperature(item.id);
  else if (item.kind === 'note') await restoreNote(item.id);
  else if (item.kind === 'measurement') await restoreMeasurement(item.id);
}
