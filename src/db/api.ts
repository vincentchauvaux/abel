import { db, createId, notifyDb, notifyDbUrgent } from '@/db/client';
import type {
  Baby,
  BathEvent,
  BottleFeed,
  DiaperEvent,
  DiaperKind,
  DiaperWhen,
  ExerciseItem,
  ExerciseSession,
  FeedingSegment,
  FeedingSession,
  Measurement,
  MeasurementType,
  MilkType,
  Note,
  PumpingSession,
  ReminderRule,
  Side,
  SleepSession,
  SolidFood,
  Supplement,
  Temperature,
} from '@/db/types';
import { nowIso } from '@/lib/dates';
import { sortStockNewestFirst } from '@/lib/milk-stock';
import { exerciseEndsAt, exerciseIsDone, exerciseIsRunning } from '@/lib/exercises';
import { readGoogleUser } from '@/lib/google';
import { measurementUnit } from '@/lib/labels';
import { exerciseFavoriteId, removeToolFavorite } from '@/lib/tools';

function stamp() {
  const now = nowIso();
  return {
    createdAt: now,
    updatedAt: now,
    deletedAt: null as string | null,
    syncStatus: 'pending' as const,
  };
}

function actorStamp() {
  return { createdBy: readGoogleUser()?.sub ?? null };
}

function touch() {
  return { updatedAt: nowIso(), syncStatus: 'pending' as const };
}

function alive<T extends { deletedAt: string | null }>(rows: T[]): T[] {
  return rows.filter((row) => !row.deletedAt);
}

function gone<T extends { deletedAt: string | null }>(rows: T[]): T[] {
  return rows.filter((row) => Boolean(row.deletedAt));
}

/** File d’attente par clé : empêche deux startSleep/startFeeding en parallèle (double tap). */
const actionChains = new Map<string, Promise<unknown>>();

function serializeByKey<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = actionChains.get(key) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  actionChains.set(key, next);
  void next.finally(() => {
    if (actionChains.get(key) === next) actionChains.delete(key);
  });
  return next;
}

export async function ensureBaby(): Promise<Baby> {
  const existing = alive(await db.babies.toArray())[0];
  if (existing) return existing;
  const now = nowIso();
  const baby: Baby = {
    id: createId(),
    name: 'Bébé',
    userId: null,
    bornOn: null,
    photoUrl: null,
    ...stamp(),
  };
  await db.babies.add(baby);
  await db.reminderRules.add({
    id: createId(),
    babyId: baby.id,
    enabled: false,
    delayMinutes: 0,
    bottleMl: null,
    bottleMinutes: null,
    diaperMinutes: null,
    diaperWhen: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    syncStatus: 'pending',
  });
  notifyDb();
  return baby;
}

export async function getBaby(): Promise<Baby | undefined> {
  return alive(await db.babies.toArray())[0];
}

export async function renameBaby(id: string, name: string) {
  await db.babies.update(id, { name: name.trim() || 'Bébé', ...touch() });
  notifyDb();
}

export async function updateBaby(
  id: string,
  values: { name?: string; bornOn?: string | null; photoUrl?: string | null },
) {
  await db.babies.update(id, {
    ...(values.name !== undefined ? { name: values.name.trim() || 'Bébé' } : {}),
    ...(values.bornOn !== undefined ? { bornOn: values.bornOn || null } : {}),
    ...(values.photoUrl !== undefined ? { photoUrl: values.photoUrl } : {}),
    ...touch(),
  });
  notifyDb();
}

export async function startFeeding(babyId: string, side: Side, startedAt = nowIso()) {
  return serializeByKey(`feeding:${babyId}`, async () => {
    const open = alive(await db.feedingSessions.where('babyId').equals(babyId).toArray()).find((row) => !row.endedAt);
    if (open) {
      await switchFeedingSide(open.id, side);
      return open.id;
    }
    const sessionId = createId();
    await db.transaction('rw', db.feedingSessions, db.feedingSegments, async () => {
      await db.feedingSessions.add({
        id: sessionId,
        babyId,
        startedAt,
        endedAt: null,
        ...actorStamp(),
        ...stamp(),
      });
      await db.feedingSegments.add({
        id: createId(),
        feedingSessionId: sessionId,
        side,
        startedAt,
        endedAt: null,
        ...stamp(),
      });
    });
    notifyDbUrgent();
    return sessionId;
  });
}

export async function logFeedingNow(babyId: string, side: Side, at = nowIso()) {
  return logFeedingSpan(babyId, side, at, at);
}

/** Tétée déjà terminée (début, fin, un côté ou les deux). */
export async function logFeedingSpan(babyId: string, side: Side, startedAt: string, endedAt: string) {
  const sessionId = createId();
  await db.transaction('rw', db.feedingSessions, db.feedingSegments, async () => {
    await db.feedingSessions.add({
      id: sessionId,
      babyId,
      startedAt,
      endedAt,
      ...actorStamp(),
      ...stamp(),
    });
    await db.feedingSegments.add({
      id: createId(),
      feedingSessionId: sessionId,
      side,
      startedAt,
      endedAt,
      ...stamp(),
    });
  });
  notifyDb();
  return sessionId;
}

export async function switchFeedingSide(sessionId: string, side: Side) {
  const now = nowIso();
  const changed = await db.transaction('rw', db.feedingSegments, async () => {
    const open = alive(await db.feedingSegments.where('feedingSessionId').equals(sessionId).toArray()).find(
      (row) => !row.endedAt,
    );
    if (open?.side === side) return false;
    if (open) await db.feedingSegments.update(open.id, { endedAt: now, ...touch() });
    await db.feedingSegments.add({
      id: createId(),
      feedingSessionId: sessionId,
      side,
      startedAt: now,
      endedAt: null,
      ...stamp(),
    });
    return true;
  });
  if (changed) notifyDbUrgent();
}

export async function stopFeeding(sessionId: string) {
  const now = nowIso();
  const open = alive(await db.feedingSegments.where('feedingSessionId').equals(sessionId).toArray()).filter(
    (row) => !row.endedAt,
  );
  await Promise.all(open.map((row) => db.feedingSegments.update(row.id, { endedAt: now, ...touch() })));
  await db.feedingSessions.update(sessionId, { endedAt: now, ...touch() });
  notifyDbUrgent();
  return now;
}

export async function addDiaper(babyId: string, kind: DiaperKind, occurredAt = nowIso()) {
  await db.diaperEvents.add({
    id: createId(),
    babyId,
    kind,
    occurredAt,
    ...actorStamp(),
    ...stamp(),
  });
  notifyDb();
}

export async function updateDiaper(id: string, kind: DiaperKind, occurredAt?: string) {
  await db.diaperEvents.update(id, {
    kind,
    ...(occurredAt !== undefined ? { occurredAt } : {}),
    ...touch(),
  });
  notifyDb();
}

export async function deleteDiaper(id: string) {
  await db.diaperEvents.update(id, { deletedAt: nowIso(), ...touch() });
  notifyDb();
}

export async function restoreDiaper(id: string) {
  const row = await db.diaperEvents.get(id);
  if (!row?.deletedAt) return;
  await db.diaperEvents.update(id, { deletedAt: null, ...touch() });
  notifyDb();
}

export async function addBath(babyId: string, occurredAt = nowIso()) {
  await db.bathEvents.add({
    id: createId(),
    babyId,
    occurredAt,
    ...actorStamp(),
    ...stamp(),
  });
  notifyDb();
}

export async function listBaths(babyId: string): Promise<BathEvent[]> {
  return alive(await db.bathEvents.where('babyId').equals(babyId).toArray()).sort((a, b) =>
    b.occurredAt.localeCompare(a.occurredAt),
  );
}

export async function updateBath(id: string, occurredAt: string) {
  await db.bathEvents.update(id, { occurredAt, ...touch() });
  notifyDb();
}

export async function deleteBath(id: string) {
  await db.bathEvents.update(id, { deletedAt: nowIso(), ...touch() });
  notifyDb();
}

export async function restoreBath(id: string) {
  const row = await db.bathEvents.get(id);
  if (!row?.deletedAt) return;
  await db.bathEvents.update(id, { deletedAt: null, ...touch() });
  notifyDb();
}

async function nextStockNo(babyId: string): Promise<number> {
  const rows = await db.pumpingSessions.where('babyId').equals(babyId).toArray();
  let max = 0;
  for (const row of rows) {
    const n = row.stockNo;
    if (typeof n === 'number' && n > max) max = n;
  }
  return max + 1;
}

/** Prochain ID de sachet qui sera attribué au prochain tirage. */
export async function peekNextStockNo(babyId: string): Promise<number> {
  return nextStockNo(babyId);
}

export async function startPumping(babyId: string) {
  return serializeByKey(`pumping:${babyId}`, async () => {
    const open = alive(await db.pumpingSessions.where('babyId').equals(babyId).toArray()).find(
      (row) => row.amountMl == null,
    );
    if (open) {
      notifyDbUrgent();
      return open.id;
    }
    const id = createId();
    await db.transaction('rw', db.pumpingSessions, async () => {
      const stockNo = await nextStockNo(babyId);
      await db.pumpingSessions.add({
        id,
        babyId,
        startedAt: nowIso(),
        amountMl: null,
        remainingMl: null,
        stockNo,
        durationMinutes: null,
        side: null,
        ...actorStamp(),
        ...stamp(),
      });
    });
    notifyDbUrgent();
    return id;
  });
}

export async function addPumping(
  babyId: string,
  values: {
    amountMl: number;
    startedAt: string;
    durationMinutes?: number | null;
    side?: Side | null;
  },
): Promise<{ id: string; stockNo: number }> {
  const id = createId();
  let stockNo = 0;
  await db.transaction('rw', db.pumpingSessions, async () => {
    stockNo = await nextStockNo(babyId);
    await db.pumpingSessions.add({
      id,
      babyId,
      startedAt: values.startedAt,
      amountMl: values.amountMl,
      remainingMl: values.amountMl,
      stockNo,
      durationMinutes: values.durationMinutes ?? null,
      side: values.side ?? null,
      ...actorStamp(),
      ...stamp(),
    });
  });
  notifyDb();
  return { id, stockNo };
}

export async function updatePumping(
  id: string,
  values: {
    amountMl?: number;
    remainingMl?: number | null;
    durationMinutes?: number | null;
    side?: Side | null;
    startedAt?: string;
  },
) {
  const row = await db.pumpingSessions.get(id);
  if (!row) return;
  const next: Record<string, unknown> = { ...touch() };
  if (values.startedAt !== undefined) next.startedAt = values.startedAt;
  if (values.durationMinutes !== undefined) next.durationMinutes = values.durationMinutes;
  if (values.side !== undefined) next.side = values.side;
  if (values.amountMl !== undefined) {
    next.amountMl = values.amountMl;
    if (values.remainingMl !== undefined) {
      next.remainingMl = values.remainingMl;
    } else if (row.remainingMl == null || row.remainingMl === row.amountMl) {
      next.remainingMl = values.amountMl;
    } else {
      const used = (row.amountMl ?? 0) - row.remainingMl;
      next.remainingMl = Math.max(0, values.amountMl - used);
    }
  } else if (values.remainingMl !== undefined) {
    next.remainingMl = values.remainingMl;
  }
  await db.pumpingSessions.update(id, next);
  notifyDb();
}

export async function deletePumping(id: string) {
  await db.pumpingSessions.update(id, { deletedAt: nowIso(), ...touch() });
  notifyDb();
}

export async function restorePumping(id: string) {
  const row = await db.pumpingSessions.get(id);
  if (!row?.deletedAt) return;
  await db.pumpingSessions.update(id, { deletedAt: null, ...touch() });
  notifyDb();
}

export async function listMilkStock(babyId: string): Promise<PumpingSession[]> {
  return sortStockNewestFirst((await listPumps(babyId)).filter((row) => (row.remainingMl ?? 0) > 0));
}

export async function addBottle(
  babyId: string,
  milkType: MilkType,
  amountMl: number,
  fedAt: string,
  pumpingSessionId: string | null = null,
) {
  await db.transaction('rw', db.bottleFeeds, db.pumpingSessions, async () => {
    if (pumpingSessionId) {
      const pump = await db.pumpingSessions.get(pumpingSessionId);
      const left = pump?.remainingMl ?? 0;
      if (!pump || left < amountMl) throw new Error('stock');
      await db.pumpingSessions.update(pumpingSessionId, {
        remainingMl: left - amountMl,
        ...touch(),
      });
    }
    await db.bottleFeeds.add({
      id: createId(),
      babyId,
      milkType,
      amountMl,
      fedAt,
      pumpingSessionId,
      ...actorStamp(),
      ...stamp(),
    });
  });
  notifyDb();
}

export async function updateBottle(
  id: string,
  values: { amountMl?: number; milkType?: MilkType; fedAt?: string },
) {
  const row = await db.bottleFeeds.get(id);
  if (!row) return;
  await db.transaction('rw', db.bottleFeeds, db.pumpingSessions, async () => {
    if (row.pumpingSessionId && values.amountMl !== undefined && values.amountMl !== row.amountMl) {
      const pump = await db.pumpingSessions.get(row.pumpingSessionId);
      if (pump) {
        const restored = (pump.remainingMl ?? 0) + row.amountMl;
        const need = values.amountMl;
        if (restored < need) throw new Error('stock');
        await db.pumpingSessions.update(row.pumpingSessionId, {
          remainingMl: restored - need,
          ...touch(),
        });
      }
    }
    await db.bottleFeeds.update(id, {
      ...(values.amountMl !== undefined ? { amountMl: values.amountMl } : {}),
      ...(values.milkType !== undefined ? { milkType: values.milkType } : {}),
      ...(values.fedAt !== undefined ? { fedAt: values.fedAt } : {}),
      ...touch(),
    });
  });
  notifyDb();
}

export async function deleteBottle(id: string) {
  const row = await db.bottleFeeds.get(id);
  if (!row) return;
  await db.transaction('rw', db.bottleFeeds, db.pumpingSessions, async () => {
    if (row.pumpingSessionId) {
      const pump = await db.pumpingSessions.get(row.pumpingSessionId);
      if (pump) {
        await db.pumpingSessions.update(row.pumpingSessionId, {
          remainingMl: (pump.remainingMl ?? 0) + row.amountMl,
          ...touch(),
        });
      }
    }
    await db.bottleFeeds.update(id, { deletedAt: nowIso(), ...touch() });
  });
  notifyDb();
}

export async function restoreBottle(id: string) {
  const row = await db.bottleFeeds.get(id);
  if (!row?.deletedAt) return;
  await db.transaction('rw', db.bottleFeeds, db.pumpingSessions, async () => {
    if (row.pumpingSessionId) {
      const pump = await db.pumpingSessions.get(row.pumpingSessionId);
      if (pump) {
        await db.pumpingSessions.update(row.pumpingSessionId, {
          remainingMl: Math.max(0, (pump.remainingMl ?? 0) - row.amountMl),
          ...touch(),
        });
      }
    }
    await db.bottleFeeds.update(id, { deletedAt: null, ...touch() });
  });
  notifyDb();
}

export async function addMeasurement(babyId: string, type: MeasurementType, value: number) {
  await db.measurements.add({
    id: createId(),
    babyId,
    type,
    value,
    unit: measurementUnit[type],
    measuredAt: nowIso(),
    ...actorStamp(),
    ...stamp(),
  });
  notifyDb();
}

export async function upsertReminderRule(babyId: string, delayMinutes: number) {
  return upsertCareGoals(babyId, { delayMinutes });
}

export type CareGoalsPatch = {
  delayMinutes?: number;
  bottleMl?: number | null;
  bottleMinutes?: number | null;
  diaperMinutes?: number | null;
  diaperWhen?: DiaperWhen | null;
};

export async function upsertCareGoals(babyId: string, patch: CareGoalsPatch) {
  const existing = alive(await db.reminderRules.where('babyId').equals(babyId).toArray())[0];
  const delayMinutes = patch.delayMinutes ?? existing?.delayMinutes ?? 0;
  const bottleMl = patch.bottleMl !== undefined ? patch.bottleMl : (existing?.bottleMl ?? null);
  const bottleMinutes = patch.bottleMinutes !== undefined ? patch.bottleMinutes : (existing?.bottleMinutes ?? null);
  const diaperMinutes = patch.diaperMinutes !== undefined ? patch.diaperMinutes : (existing?.diaperMinutes ?? null);
  const diaperWhen =
    patch.diaperWhen !== undefined
      ? patch.diaperWhen
      : existing?.diaperWhen ?? (diaperMinutes && diaperMinutes > 0 ? 'after' : null);
  const values = {
    delayMinutes,
    enabled: delayMinutes > 0 || (bottleMinutes ?? 0) > 0 || (diaperMinutes ?? 0) > 0,
    bottleMl,
    bottleMinutes,
    diaperMinutes,
    diaperWhen,
    ...touch(),
  };
  if (existing) {
    await db.reminderRules.update(existing.id, values);
  } else {
    await db.reminderRules.add({
      id: createId(),
      babyId,
      delayMinutes,
      enabled: values.enabled,
      bottleMl,
      bottleMinutes,
      diaperMinutes,
      diaperWhen,
      ...stamp(),
    });
  }
  notifyDb();
}

export async function listSessions(babyId: string): Promise<FeedingSession[]> {
  return alive(await db.feedingSessions.where('babyId').equals(babyId).toArray()).sort((a, b) =>
    b.startedAt.localeCompare(a.startedAt),
  );
}

export async function listSegments(): Promise<FeedingSegment[]> {
  return alive(await db.feedingSegments.toArray());
}

export async function listBottles(babyId: string): Promise<BottleFeed[]> {
  return alive(await db.bottleFeeds.where('babyId').equals(babyId).toArray()).sort((a, b) =>
    b.fedAt.localeCompare(a.fedAt),
  );
}

export async function listDiapers(babyId: string): Promise<DiaperEvent[]> {
  return alive(await db.diaperEvents.where('babyId').equals(babyId).toArray()).sort((a, b) =>
    b.occurredAt.localeCompare(a.occurredAt),
  );
}

export async function listPumps(babyId: string): Promise<PumpingSession[]> {
  return alive(await db.pumpingSessions.where('babyId').equals(babyId).toArray()).sort((a, b) =>
    b.startedAt.localeCompare(a.startedAt),
  );
}

export async function listMeasurements(babyId: string): Promise<Measurement[]> {
  return alive(await db.measurements.where('babyId').equals(babyId).toArray()).sort((a, b) =>
    b.measuredAt.localeCompare(a.measuredAt),
  );
}

export async function getReminder(babyId: string): Promise<ReminderRule | undefined> {
  return alive(await db.reminderRules.where('babyId').equals(babyId).toArray())[0];
}

export async function lastEndedFeeding(babyId: string) {
  return (await listSessions(babyId)).find((row) => row.endedAt);
}

export async function lastFeeding(babyId: string) {
  return (await listSessions(babyId))[0];
}

export async function linkBabyUser(babyId: string, userId: string | null) {
  await db.babies.update(babyId, { userId, ...touch() });
  notifyDb();
}

export async function addSolidFood(babyId: string, food: string, eatenAt = nowIso()) {
  await db.solidFoods.add({
    id: createId(),
    babyId,
    food: food.trim(),
    eatenAt,
    ...actorStamp(),
    ...stamp(),
  });
  notifyDb();
}

export async function listSolidFoods(babyId: string): Promise<SolidFood[]> {
  return alive(await db.solidFoods.where('babyId').equals(babyId).toArray()).sort((a, b) =>
    b.eatenAt.localeCompare(a.eatenAt),
  );
}

export async function updateSolidFood(id: string, values: { food?: string; eatenAt?: string }) {
  await db.solidFoods.update(id, { ...values, ...(values.food !== undefined ? { food: values.food.trim() } : {}), ...touch() });
  notifyDb();
}

export async function deleteSolidFood(id: string) {
  await db.solidFoods.update(id, { deletedAt: nowIso(), ...touch() });
  notifyDb();
}

export async function restoreSolidFood(id: string) {
  const row = await db.solidFoods.get(id);
  if (!row?.deletedAt) return;
  await db.solidFoods.update(id, { deletedAt: null, ...touch() });
  notifyDb();
}

export async function addSupplement(babyId: string, name: string, givenAt = nowIso()) {
  await db.supplements.add({
    id: createId(),
    babyId,
    name: name.trim(),
    givenAt,
    ...actorStamp(),
    ...stamp(),
  });
  notifyDb();
}

export async function listSupplements(babyId: string): Promise<Supplement[]> {
  return alive(await db.supplements.where('babyId').equals(babyId).toArray()).sort((a, b) =>
    b.givenAt.localeCompare(a.givenAt),
  );
}

export async function updateSupplement(id: string, values: { name?: string; givenAt?: string }) {
  await db.supplements.update(id, {
    ...values,
    ...(values.name !== undefined ? { name: values.name.trim() } : {}),
    ...touch(),
  });
  notifyDb();
}

export async function deleteSupplement(id: string) {
  await db.supplements.update(id, { deletedAt: nowIso(), ...touch() });
  notifyDb();
}

export async function restoreSupplement(id: string) {
  const row = await db.supplements.get(id);
  if (!row?.deletedAt) return;
  await db.supplements.update(id, { deletedAt: null, ...touch() });
  notifyDb();
}

export async function startSleep(babyId: string, startedAt = nowIso()) {
  return serializeByKey(`sleep:${babyId}`, async () => {
    const open = alive(await db.sleepSessions.where('babyId').equals(babyId).toArray()).find((row) => !row.endedAt);
    if (open) {
      notifyDbUrgent();
      return open.id;
    }
    const id = createId();
    await db.sleepSessions.add({
      id,
      babyId,
      startedAt,
      endedAt: null,
      ...actorStamp(),
      ...stamp(),
    });
    notifyDbUrgent();
    return id;
  });
}

/** Sieste déjà terminée (journal) — n’interfère pas avec un chrono en cours. */
export async function addSleep(babyId: string, startedAt: string, endedAt: string) {
  const id = createId();
  await db.sleepSessions.add({
    id,
    babyId,
    startedAt,
    endedAt,
    ...actorStamp(),
    ...stamp(),
  });
  notifyDb();
  return id;
}

export async function stopSleep(id: string) {
  await db.sleepSessions.update(id, { endedAt: nowIso(), ...touch() });
  notifyDbUrgent();
}

export async function listSleep(babyId: string): Promise<SleepSession[]> {
  return alive(await db.sleepSessions.where('babyId').equals(babyId).toArray()).sort((a, b) =>
    b.startedAt.localeCompare(a.startedAt),
  );
}

export async function addTemperature(babyId: string, celsius: number, measuredAt = nowIso()) {
  await db.temperatures.add({
    id: createId(),
    babyId,
    celsius,
    measuredAt,
    ...actorStamp(),
    ...stamp(),
  });
  notifyDb();
}

export async function listTemperatures(babyId: string): Promise<Temperature[]> {
  return alive(await db.temperatures.where('babyId').equals(babyId).toArray()).sort((a, b) =>
    b.measuredAt.localeCompare(a.measuredAt),
  );
}

export async function updateTemperature(id: string, values: { celsius?: number; measuredAt?: string }) {
  await db.temperatures.update(id, { ...values, ...touch() });
  notifyDb();
}

export async function deleteTemperature(id: string) {
  await db.temperatures.update(id, { deletedAt: nowIso(), ...touch() });
  notifyDb();
}

export async function restoreTemperature(id: string) {
  const row = await db.temperatures.get(id);
  if (!row?.deletedAt) return;
  await db.temperatures.update(id, { deletedAt: null, ...touch() });
  notifyDb();
}

export async function addNote(
  babyId: string,
  body: string,
  notedAt = nowIso(),
  isTodo = false,
  remindAt: string | null = null,
) {
  const remind = remindAt || null;
  await db.notes.add({
    id: createId(),
    babyId,
    body: body.trim(),
    notedAt,
    isTodo: Boolean(isTodo || remind),
    doneAt: null,
    remindAt: remind,
    ...actorStamp(),
    ...stamp(),
  });
  notifyDb();
}

function normalizeNote(row: Note): Note {
  return { ...row, remindAt: row.remindAt ?? null };
}

export async function listNotes(babyId: string): Promise<Note[]> {
  return alive(await db.notes.where('babyId').equals(babyId).toArray())
    .map(normalizeNote)
    .sort((a, b) => b.notedAt.localeCompare(a.notedAt));
}

export async function listOpenNoteTodos(babyId: string): Promise<Note[]> {
  return alive(await db.notes.where('babyId').equals(babyId).toArray())
    .map(normalizeNote)
    .filter((row) => row.isTodo && !row.doneAt)
    .sort((a, b) => {
      const aAt = a.remindAt ?? a.notedAt;
      const bAt = b.remindAt ?? b.notedAt;
      return aAt.localeCompare(bAt);
    });
}

export async function completeNoteTodo(id: string) {
  await db.notes.update(id, { doneAt: nowIso(), ...touch() });
  notifyDb();
}

export async function updateNote(
  id: string,
  values: {
    body?: string;
    notedAt?: string;
    isTodo?: boolean;
    doneAt?: string | null;
    remindAt?: string | null;
  },
) {
  const patch: Record<string, unknown> = { ...touch() };
  if (values.body !== undefined) patch.body = values.body.trim();
  if (values.notedAt !== undefined) patch.notedAt = values.notedAt;
  if (values.isTodo !== undefined) {
    patch.isTodo = values.isTodo;
    if (!values.isTodo) {
      patch.doneAt = null;
      patch.remindAt = null;
    }
  }
  if (values.doneAt !== undefined) patch.doneAt = values.doneAt;
  if (values.remindAt !== undefined) {
    patch.remindAt = values.remindAt;
    if (values.remindAt) patch.isTodo = true;
  }
  await db.notes.update(id, patch);
  notifyDb();
}

export async function deleteNote(id: string) {
  await db.notes.update(id, { deletedAt: nowIso(), ...touch() });
  notifyDb();
}

export async function restoreNote(id: string) {
  const row = await db.notes.get(id);
  if (!row?.deletedAt) return;
  await db.notes.update(id, { deletedAt: null, ...touch() });
  notifyDb();
}

export async function addExerciseItem(babyId: string, title: string, durationMinutes: number) {
  const label = title.trim().slice(0, 40);
  if (!label || durationMinutes < 1) return;
  const existing = alive(await db.exerciseItems.where('babyId').equals(babyId).toArray());
  if (existing.length >= 20) return;
  await db.exerciseItems.add({
    id: createId(),
    babyId,
    title: label,
    durationMinutes,
    startedAt: null,
    ...actorStamp(),
    ...stamp(),
  });
  notifyDb();
}

export async function listExerciseItems(babyId: string): Promise<ExerciseItem[]> {
  return alive(await db.exerciseItems.where('babyId').equals(babyId).toArray()).sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
}

async function openExerciseSession(itemId: string): Promise<ExerciseSession | undefined> {
  return alive(await db.exerciseSessions.where('exerciseItemId').equals(itemId).toArray()).find(
    (row) => !row.endedAt,
  );
}

async function closeOpenExerciseSession(item: ExerciseItem, endedAt: string) {
  const open = await openExerciseSession(item.id);
  if (!open) return false;
  await db.exerciseSessions.update(open.id, { endedAt, ...touch() });
  return true;
}

export async function sealDueExerciseSessions(babyId: string, now = Date.now()) {
  const items = await listExerciseItems(babyId);
  let changed = false;
  for (const item of items) {
    if (!exerciseIsDone(item, now)) continue;
    const ends = exerciseEndsAt(item);
    if (ends == null) continue;
    if (await closeOpenExerciseSession(item, new Date(ends).toISOString())) changed = true;
  }
  if (changed) notifyDb();
}

export async function startExerciseItem(id: string) {
  return serializeByKey(`exercise:${id}`, async () => {
    const item = await db.exerciseItems.get(id);
    if (!item || item.deletedAt) return;
    if (exerciseIsRunning(item)) return;
    if (exerciseIsDone(item)) {
      const ends = exerciseEndsAt(item);
      if (ends) await closeOpenExerciseSession(item, new Date(ends).toISOString());
    } else {
      await closeOpenExerciseSession(item, nowIso());
    }
    const startedAt = nowIso();
    await db.exerciseSessions.add({
      id: createId(),
      babyId: item.babyId,
      exerciseItemId: item.id,
      title: item.title,
      durationMinutes: item.durationMinutes,
      startedAt,
      endedAt: null,
      ...actorStamp(),
      ...stamp(),
    });
    await db.exerciseItems.update(id, { startedAt, ...touch() });
    notifyDbUrgent();
  });
}

export async function stopExerciseItem(id: string) {
  const item = await db.exerciseItems.get(id);
  if (!item || item.deletedAt) return;
  const ends = exerciseEndsAt(item);
  const endedAt = exerciseIsDone(item) && ends ? new Date(ends).toISOString() : nowIso();
  await closeOpenExerciseSession(item, endedAt);
  await db.exerciseItems.update(id, { startedAt: null, ...touch() });
  notifyDbUrgent();
}

export async function deleteExerciseItem(id: string) {
  await db.exerciseItems.update(id, { deletedAt: nowIso(), startedAt: null, ...touch() });
  removeToolFavorite(exerciseFavoriteId(id));
  notifyDb();
}

export async function listExerciseSessions(babyId: string): Promise<ExerciseSession[]> {
  return alive(await db.exerciseSessions.where('babyId').equals(babyId).toArray()).sort((a, b) =>
    b.startedAt.localeCompare(a.startedAt),
  );
}

export async function updateExerciseSession(
  id: string,
  values: { startedAt?: string; endedAt?: string | null },
) {
  const row = await db.exerciseSessions.get(id);
  if (!row || row.deletedAt) return;
  await db.exerciseSessions.update(id, { ...values, ...touch() });
  const nextStart = values.startedAt ?? row.startedAt;
  const nextEnd = values.endedAt !== undefined ? values.endedAt : row.endedAt;
  const item = await db.exerciseItems.get(row.exerciseItemId);
  if (item && !item.deletedAt) {
    if (!nextEnd) {
      await db.exerciseItems.update(item.id, { startedAt: nextStart, ...touch() });
    } else if (item.startedAt && (item.startedAt === row.startedAt || item.startedAt === nextStart)) {
      await db.exerciseItems.update(item.id, { startedAt: null, ...touch() });
    }
  }
  notifyDb();
}

export async function deleteExerciseSession(id: string) {
  const row = await db.exerciseSessions.get(id);
  if (!row || row.deletedAt) return;
  await db.exerciseSessions.update(id, { deletedAt: nowIso(), ...touch() });
  const item = await db.exerciseItems.get(row.exerciseItemId);
  if (item && !item.deletedAt && item.startedAt && (item.startedAt === row.startedAt || !row.endedAt)) {
    await db.exerciseItems.update(item.id, { startedAt: null, ...touch() });
  }
  notifyDb();
}

export async function restoreExerciseSession(id: string) {
  const row = await db.exerciseSessions.get(id);
  if (!row?.deletedAt) return;
  await db.exerciseSessions.update(id, { deletedAt: null, ...touch() });
  notifyDb();
}

export async function updateFeedingSession(
  id: string,
  values: { startedAt?: string; endedAt?: string | null },
) {
  await db.feedingSessions.update(id, { ...values, ...touch() });
  notifyDb();
}

/** Remplace le(s) côté(s) d’une tétée par un seul côté (édition journal). */
export async function setFeedingSide(sessionId: string, side: Side) {
  const session = await db.feedingSessions.get(sessionId);
  if (!session) return;
  const now = nowIso();
  const segments = alive(await db.feedingSegments.where('feedingSessionId').equals(sessionId).toArray());
  await Promise.all(segments.map((row) => db.feedingSegments.update(row.id, { deletedAt: now, ...touch() })));
  await db.feedingSegments.add({
    id: createId(),
    feedingSessionId: sessionId,
    side,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    ...stamp(),
  });
  notifyDb();
}

export async function listSessionSides(sessionId: string): Promise<Side[]> {
  const segments = alive(await db.feedingSegments.where('feedingSessionId').equals(sessionId).toArray()).sort((a, b) =>
    a.startedAt.localeCompare(b.startedAt),
  );
  return [...new Set(segments.map((row) => row.side))];
}

export async function deleteFeeding(id: string) {
  const now = nowIso();
  const segments = alive(await db.feedingSegments.where('feedingSessionId').equals(id).toArray());
  await Promise.all(segments.map((row) => db.feedingSegments.update(row.id, { deletedAt: now, ...touch() })));
  await db.feedingSessions.update(id, { deletedAt: now, ...touch() });
  notifyDb();
}

export async function restoreFeeding(id: string) {
  const session = await db.feedingSessions.get(id);
  if (!session?.deletedAt) return;
  const deletedAt = session.deletedAt;
  const segments = await db.feedingSegments.where('feedingSessionId').equals(id).toArray();
  await Promise.all(
    segments
      .filter((row) => row.deletedAt === deletedAt)
      .map((row) => db.feedingSegments.update(row.id, { deletedAt: null, ...touch() })),
  );
  await db.feedingSessions.update(id, { deletedAt: null, ...touch() });
  notifyDb();
}

export async function updateSleep(
  id: string,
  values: { startedAt?: string; endedAt?: string | null },
) {
  await db.sleepSessions.update(id, { ...values, ...touch() });
  notifyDb();
}

export async function deleteSleep(id: string) {
  await db.sleepSessions.update(id, { deletedAt: nowIso(), ...touch() });
  notifyDb();
}

export async function restoreSleep(id: string) {
  const row = await db.sleepSessions.get(id);
  if (!row?.deletedAt) return;
  await db.sleepSessions.update(id, { deletedAt: null, ...touch() });
  notifyDb();
}

export async function updateMeasurement(id: string, values: { value?: number; measuredAt?: string }) {
  await db.measurements.update(id, { ...values, ...touch() });
  notifyDb();
}

export async function deleteMeasurement(id: string) {
  await db.measurements.update(id, { deletedAt: nowIso(), ...touch() });
  notifyDb();
}

export async function restoreMeasurement(id: string) {
  const row = await db.measurements.get(id);
  if (!row?.deletedAt) return;
  await db.measurements.update(id, { deletedAt: null, ...touch() });
  notifyDb();
}

/** Entrées soft-deleted (corbeille journal). */
export async function listDeletedSessions(babyId: string): Promise<FeedingSession[]> {
  return gone(await db.feedingSessions.where('babyId').equals(babyId).toArray());
}

export async function listDeletedSegmentsForSessions(sessionIds: string[]): Promise<FeedingSegment[]> {
  if (sessionIds.length === 0) return [];
  const idSet = new Set(sessionIds);
  return (await db.feedingSegments.toArray()).filter(
    (row) => idSet.has(row.feedingSessionId) && Boolean(row.deletedAt),
  );
}

export async function listDeletedBottles(babyId: string): Promise<BottleFeed[]> {
  return gone(await db.bottleFeeds.where('babyId').equals(babyId).toArray());
}

export async function listDeletedDiapers(babyId: string): Promise<DiaperEvent[]> {
  return gone(await db.diaperEvents.where('babyId').equals(babyId).toArray());
}

export async function listDeletedBaths(babyId: string): Promise<BathEvent[]> {
  return gone(await db.bathEvents.where('babyId').equals(babyId).toArray());
}

export async function listDeletedPumps(babyId: string): Promise<PumpingSession[]> {
  return gone(await db.pumpingSessions.where('babyId').equals(babyId).toArray());
}

export async function listDeletedSolidFoods(babyId: string): Promise<SolidFood[]> {
  return gone(await db.solidFoods.where('babyId').equals(babyId).toArray());
}

export async function listDeletedSupplements(babyId: string): Promise<Supplement[]> {
  return gone(await db.supplements.where('babyId').equals(babyId).toArray());
}

export async function listDeletedSleep(babyId: string): Promise<SleepSession[]> {
  return gone(await db.sleepSessions.where('babyId').equals(babyId).toArray());
}

export async function listDeletedTemperatures(babyId: string): Promise<Temperature[]> {
  return gone(await db.temperatures.where('babyId').equals(babyId).toArray());
}

export async function listDeletedNotes(babyId: string): Promise<Note[]> {
  return gone(await db.notes.where('babyId').equals(babyId).toArray()).map(normalizeNote);
}

export async function listDeletedMeasurements(babyId: string): Promise<Measurement[]> {
  return gone(await db.measurements.where('babyId').equals(babyId).toArray());
}

export async function listDeletedExerciseSessions(babyId: string): Promise<ExerciseSession[]> {
  return gone(await db.exerciseSessions.where('babyId').equals(babyId).toArray());
}

export async function addMeasurementAt(babyId: string, type: MeasurementType, value: number, measuredAt: string) {
  await db.measurements.add({
    id: createId(),
    babyId,
    type,
    value,
    unit: measurementUnit[type],
    measuredAt,
    ...actorStamp(),
    ...stamp(),
  });
  notifyDb();
}

export const SYNC_TABLES = [
  'babies',
  'feedingSessions',
  'feedingSegments',
  'bottleFeeds',
  'diaperEvents',
  'bathEvents',
  'pumpingSessions',
  'measurements',
  'reminderRules',
  'solidFoods',
  'supplements',
  'sleepSessions',
  'temperatures',
  'notes',
  'exerciseItems',
  'exerciseSessions',
] as const;

export type SyncTable = (typeof SYNC_TABLES)[number];
export type SyncPayload = Record<SyncTable, Array<Record<string, unknown>>>;

const BABY_ID_TABLES = SYNC_TABLES.filter((name) => name !== 'babies' && name !== 'feedingSegments');

export async function collectPending(options?: { skipPlaceholderBaby?: boolean }): Promise<SyncPayload> {
  const changes = {} as SyncPayload;
  let skipBabyId: string | null = null;
  if (options?.skipPlaceholderBaby) {
    const local = await getBaby();
    if (local && (await isPlaceholderBaby(local))) skipBabyId = local.id;
  }
  for (const name of SYNC_TABLES) {
    let rows = await db.table(name).toArray();
    rows = rows.filter((row) => row.syncStatus === 'pending');
    if (skipBabyId) {
      if (name === 'babies') {
        rows = rows.filter((row) => row.id !== skipBabyId);
      } else if (name === 'reminderRules' || name === 'exerciseItems' || name === 'exerciseSessions') {
        rows = rows.filter((row) => row.babyId !== skipBabyId);
      }
    }
    if (name === 'sleepSessions') {
      rows = rows.filter((row) => !isStaleOpenSleep(row));
    }
    changes[name] = rows;
  }
  return changes;
}

/** Profil vide créé automatiquement avant toute saisie. */
export async function isPlaceholderBaby(baby: Baby): Promise<boolean> {
  if (baby.bornOn) return false;
  const name = baby.name.trim();
  if (name !== 'Bébé' && name !== '') return false;
  return !(await hasLocalActivity(baby.id));
}

export async function hasLocalActivity(babyId: string): Promise<boolean> {
  const checks = await Promise.all([
    db.feedingSessions.where('babyId').equals(babyId).count(),
    db.bottleFeeds.where('babyId').equals(babyId).count(),
    db.diaperEvents.where('babyId').equals(babyId).count(),
    db.bathEvents.where('babyId').equals(babyId).count(),
    db.pumpingSessions.where('babyId').equals(babyId).count(),
    db.solidFoods.where('babyId').equals(babyId).count(),
    db.supplements.where('babyId').equals(babyId).count(),
    db.sleepSessions.where('babyId').equals(babyId).count(),
    db.temperatures.where('babyId').equals(babyId).count(),
    db.notes.where('babyId').equals(babyId).count(),
    db.measurements.where('babyId').equals(babyId).count(),
    db.exerciseSessions.where('babyId').equals(babyId).count(),
  ]);
  return checks.some((n) => n > 0);
}

function isPendingRow(row: unknown): boolean {
  return Boolean(
    row && typeof row === 'object' && 'syncStatus' in row && (row as { syncStatus?: string }).syncStatus === 'pending',
  );
}

function updatedAtMs(row: unknown): number {
  if (!row || typeof row !== 'object' || !('updatedAt' in row)) return 0;
  const value = (row as { updatedAt?: unknown }).updatedAt;
  const ms = new Date(typeof value === 'string' || typeof value === 'number' ? value : '').getTime();
  return Number.isFinite(ms) ? ms : 0;
}

/** Sommeil encore ouvert après 24 h : chrono oublié, pas une sieste en cours. */
const STALE_OPEN_SLEEP_MS = 24 * 60 * 60 * 1000;

function isStaleOpenSleep(row: unknown): boolean {
  if (!row || typeof row !== 'object') return false;
  const sleep = row as { deletedAt?: string | null; endedAt?: string | null; startedAt?: string };
  if (sleep.deletedAt || sleep.endedAt || !sleep.startedAt) return false;
  const start = new Date(sleep.startedAt).getTime();
  return Number.isFinite(start) && Date.now() - start >= STALE_OPEN_SLEEP_MS;
}

async function discardOrphanStaleOpenSleeps(remoteIds: Set<string>) {
  const rows = await db.sleepSessions.toArray();
  for (const row of rows) {
    if (!isStaleOpenSleep(row)) continue;
    if (remoteIds.has(row.id)) continue;
    await db.sleepSessions.update(row.id, { deletedAt: nowIso(), ...touch() });
  }
}

/** Remplace le cache local par le snapshot VPS. Une ligne pending reste si elle est plus récente que le serveur. */
export async function mirrorRemoteSnapshot(records: SyncPayload, canonicalBabyId: string | null) {
  const remoteIds = Object.fromEntries(
    SYNC_TABLES.map((name) => [
      name,
      new Set((records[name] ?? []).map((row) => String(row.id ?? '')).filter(Boolean)),
    ]),
  ) as Record<SyncTable, Set<string>>;

  await db.transaction('rw', SYNC_TABLES.map((name) => db.table(name)), async () => {
    for (const name of SYNC_TABLES) {
      for (const row of records[name] ?? []) {
        const id = String(row.id ?? '');
        if (!id) continue;
        const local = await db.table(name).get(id);
        if (
          name !== 'babies' &&
          isPendingRow(local) &&
          updatedAtMs(row) <= updatedAtMs(local) &&
          !(name === 'sleepSessions' && isStaleOpenSleep(local))
        ) {
          continue;
        }
        await db.table(name).put({ ...row, syncStatus: 'synced' });
      }
    }

    if (!canonicalBabyId) return;

    for (const row of await db.babies.toArray()) {
      if (!remoteIds.babies.has(row.id)) await db.babies.delete(row.id);
    }

    for (const name of SYNC_TABLES) {
      if (name === 'babies' || name === 'feedingSegments') continue;
      for (const row of await db.table(name).toArray()) {
        if (isPendingRow(row)) continue;
        const id = String(row.id);
        const babyId = 'babyId' in row ? String(row.babyId) : '';
        if (babyId === canonicalBabyId && !remoteIds[name].has(id)) {
          await db.table(name).delete(id);
        }
      }
    }

    for (const row of await db.feedingSegments.toArray()) {
      if (isPendingRow(row)) continue;
      const id = String(row.id);
      if (remoteIds.feedingSegments.has(id)) continue;
      const session = await db.feedingSessions.get(row.feedingSessionId);
      if (session?.babyId === canonicalBabyId) await db.feedingSegments.delete(id);
    }

    await discardOrphanStaleOpenSleeps(remoteIds.sleepSessions);
  });
  // Toujours silencieux : un notify « normal » relancerait scheduleSync → boucle POST /sync.
  notifyDb('normal', { silent: true });
}

export async function remapBabyId(from: string, to: string) {
  if (from === to) return;
  await db.transaction('rw', SYNC_TABLES.map((name) => db.table(name)), async () => {
    for (const name of BABY_ID_TABLES) {
      const rows = await db.table(name).where('babyId').equals(from).toArray();
      for (const row of rows) {
        await db.table(name).put({ ...row, babyId: to });
      }
    }
    const fromBaby = await db.babies.get(from);
    const toBaby = await db.babies.get(to);
    if (fromBaby && !toBaby) {
      await db.babies.delete(from);
      await db.babies.put({ ...fromBaby, id: to });
    } else if (fromBaby) {
      await db.babies.delete(from);
    }
  });
}

export async function applyRemoteRecords(records: SyncPayload, canonicalBabyId: string | null) {
  await mirrorRemoteSnapshot(records, canonicalBabyId);
}

export async function markPushed(changes: SyncPayload) {
  await db.transaction('rw', SYNC_TABLES.map((name) => db.table(name)), async () => {
    for (const name of SYNC_TABLES) {
      for (const row of changes[name] ?? []) {
        const id = String(row.id ?? '');
        const current = await db.table(name).get(id);
        if (current && current.updatedAt === row.updatedAt && current.syncStatus === 'pending') {
          await db.table(name).update(id, { syncStatus: 'synced' });
        }
      }
    }
  });
}
