import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

import { AccordionSection } from '@/components/Accordion';
import { BabyAlbum } from '@/components/BabyAlbum';
import { BabyExercises } from '@/components/BabyExercises';
import { LeapCalendar } from '@/components/LeapCalendar';
import { JournalLine } from '@/components/JournalLine';
import { ActivityEditor } from '@/components/ActivityEditor';
import { BabyPhoto } from '@/components/BabyPhoto';
import { SmartEntryForm } from '@/components/SmartEntryForm';
import { SegmentedControl } from '@/components/SegmentedControl';
import { Button, Card, Chip, Field, MultiSelectField, NativePickerInput } from '@/components/ui';
import {
  getReminder,
  lastFeeding,
  listBottles,
  listDiapers,
  listSleep,
  updateBaby,
  upsertCareGoals,
} from '@/db/api';
import { useDb } from '@/db/DbProvider';
import type { BottleFeed, DiaperEvent, FeedingSession, ReminderRule, SleepSession } from '@/db/types';
import { useNow } from '@/hooks/use-now';
import { listActivity, listDeletedActivity, restoreActivityItem, type ActivityItem, type ActivityKind } from '@/lib/activity';
import { formatAge, formatLongDate, localDateKey, parseDecimal, startOfLocalDay } from '@/lib/dates';
import {
  DIAPER_MEAL_PRESETS,
  formatBottleMlGoal,
  formatDiaperGoal,
  formatMealGoal,
  INTERVAL_PRESETS,
  ML_PRESETS,
  type DiaperWhen,
} from '@/lib/goals';
import { fetchDailyHoroscope } from '@/lib/horoscope-api';
import { HOROSCOPE_DISCLAIMER, horoscopeFor } from '@/lib/horoscope';
import {
  BABY_SECTION_IDS,
  readBabyOpenSection,
  writeBabyOpenSection,
  type BabySectionId,
} from '@/lib/baby-sections';
import {
  bottleMlAlertLine,
  diaperAlertLine,
  lastMealAt,
  mealAlertLine,
  notifyDiaperFromGoals,
  sleepAlertLine,
} from '@/lib/reminders';

const BABY_SECTION_IDS_SET = new Set<string>(BABY_SECTION_IDS);

const JOURNAL_KIND_OPTIONS: { value: ActivityKind; label: string }[] = [
  { value: 'feeding', label: 'Tétée' },
  { value: 'bottle', label: 'Biberon' },
  { value: 'diaper', label: 'Couche' },
  { value: 'bath', label: 'Bain' },
  { value: 'pumping', label: 'Tire-lait' },
  { value: 'solid', label: 'Diversification' },
  { value: 'supplement', label: 'Complément' },
  { value: 'sleep', label: 'Sommeil' },
  { value: 'exercise', label: 'Exercice' },
  { value: 'temperature', label: 'Température' },
  { value: 'note', label: 'Note' },
  { value: 'measurement', label: 'Croissance' },
];
const JOURNAL_KIND_VALUES = JOURNAL_KIND_OPTIONS.map((o) => o.value);

export function BabyPage() {
  const { baby, tick, sharingRole } = useDb();
  const location = useLocation();
  const requestedSection = (location.state as { open?: string } | null)?.open ?? null;
  const [name, setName] = useState(baby?.name ?? '');
  const [bornOn, setBornOn] = useState(baby?.bornOn ?? '');
  const [photoUrl, setPhotoUrl] = useState<string | null>(baby?.photoUrl ?? null);
  const [goals, setGoals] = useState<ReminderRule | undefined>();
  const [customFeed, setCustomFeed] = useState('');
  const [customMl, setCustomMl] = useState('');
  const [lastFeed, setLastFeed] = useState<FeedingSession | undefined>();
  const [bottles, setBottles] = useState<BottleFeed[]>([]);
  const [diapers, setDiapers] = useState<DiaperEvent[]>([]);
  const [sleeps, setSleeps] = useState<SleepSession[]>([]);
  const [daily, setDaily] = useState('');
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [trashActivity, setTrashActivity] = useState<ActivityItem[]>([]);
  const [editing, setEditing] = useState<ActivityItem | null>(null);
  const [editIdentity, setEditIdentity] = useState(true);
  const [editGoals, setEditGoals] = useState(true);
  const [goalsReady, setGoalsReady] = useState(false);
  const [showEntry, setShowEntry] = useState(false);
  const [showTrash, setShowTrash] = useState(false);
  const [openSection, setOpenSection] = useState<string | null>(() => {
    if (requestedSection) return requestedSection;
    const saved = readBabyOpenSection();
    return saved === undefined ? null : saved;
  });
  const [journalDay, setJournalDay] = useState(() => localDateKey(new Date().toISOString()));
  const [journalKinds, setJournalKinds] = useState<ActivityKind[]>(JOURNAL_KIND_VALUES);
  const guidedRef = useRef(false);
  const now = useNow(true, 30_000);
  const canEditBaby = sharingRole !== 'guardian';

  const rememberSection = (id: string | null) => {
    const open: BabySectionId | null =
      id != null && BABY_SECTION_IDS_SET.has(id) ? (id as BabySectionId) : null;
    setOpenSection(open);
    writeBabyOpenSection(open);
  };

  const toggleSection = (id: string) => {
    setOpenSection((prev) => {
      const next: BabySectionId | null =
        prev === id ? null : BABY_SECTION_IDS_SET.has(id) ? (id as BabySectionId) : null;
      writeBabyOpenSection(next);
      return next;
    });
  };

  useEffect(() => {
    if (!requestedSection) return;
    rememberSection(requestedSection);
  }, [requestedSection]);

  useLayoutEffect(() => {
    if (!requestedSection || openSection !== requestedSection) return;
    const el = document.getElementById(`accordion-${requestedSection}`);
    if (!el) return;
    const align = () => el.scrollIntoView({ block: 'start', behavior: 'auto' });
    align();
    const frame = requestAnimationFrame(align);
    return () => cancelAnimationFrame(frame);
  }, [openSection, requestedSection]);

  useEffect(() => {
    if (baby?.name) setName(baby.name);
    setBornOn(baby?.bornOn ?? '');
    setPhotoUrl(baby?.photoUrl ?? null);
  }, [baby?.name, baby?.bornOn, baby?.photoUrl]);

  useEffect(() => {
    if (!baby) return;
    setEditIdentity(canEditBaby && !(baby.bornOn && baby.name));
  }, [baby?.bornOn, baby?.name, canEditBaby]);

  useEffect(() => {
    if (!baby) return;
    Promise.all([
      getReminder(baby.id),
      lastFeeding(baby.id),
      listBottles(baby.id),
      listDiapers(baby.id),
      listSleep(baby.id),
      listActivity(baby.id),
      listDeletedActivity(baby.id),
    ]).then(([r, ended, b, d, s, log, trash]) => {
      setGoals(r);
      setLastFeed(ended);
      setBottles(b);
      setDiapers(d);
      setSleeps(s);
      setActivity(log);
      setTrashActivity(trash);
      const configured =
        Boolean(r) &&
        ((r?.delayMinutes ?? 0) > 0 || r?.bottleMl != null || (r?.diaperMinutes ?? 0) > 0);
      setGoalsReady(configured);
      setEditGoals(canEditBaby && !configured);
      if (!guidedRef.current) {
        // Guidage 1ʳᵉ visite seulement si aucune préférence locale.
        if (!requestedSection && readBabyOpenSection() === undefined) {
          if (canEditBaby && !(baby.bornOn && baby.name)) rememberSection('identity');
          else if (canEditBaby && !configured) rememberSection('goals');
          else writeBabyOpenSection(null);
        }
        guidedRef.current = true;
      }
    });
  }, [baby, tick, canEditBaby]);

  const horoscope = bornOn ? horoscopeFor(bornOn) : null;

  useEffect(() => {
    if (!bornOn) {
      setDaily('');
      return;
    }
    let cancelled = false;
    const load = (force = false) => {
      fetchDailyHoroscope(bornOn, { force }).then((reading) => {
        if (!cancelled) setDaily(reading.text);
      });
    };
    load();
    const onOnline = () => load(true);
    window.addEventListener('online', onOnline);
    return () => {
      cancelled = true;
      window.removeEventListener('online', onOnline);
    };
  }, [bornOn]);
  const lastBottle = bottles[0];
  const lastDiaper = diapers[0];
  const activeSleep = sleeps.find((row) => !row.endedAt);
  const delay = goals?.delayMinutes ?? 0;
  const bottleMl = goals?.bottleMl ?? null;
  const diaperOffset = goals?.diaperMinutes ?? 0;
  const diaperWhen: DiaperWhen = goals?.diaperWhen === 'before' ? 'before' : 'after';
  const todayMl = bottles
    .filter((row) => row.fedAt >= startOfLocalDay().toISOString())
    .reduce((sum, row) => sum + row.amountMl, 0);

  const mealAt = useMemo(() => lastMealAt(lastFeed, lastBottle), [lastFeed, lastBottle]);

  const journalSource = showTrash ? trashActivity : activity;
  const filteredActivity = useMemo(
    () =>
      journalSource.filter((row) => {
        if (journalDay && localDateKey(row.at) !== journalDay) return false;
        if (!journalKinds.includes(row.kind)) return false;
        return true;
      }),
    [journalSource, journalDay, journalKinds],
  );
  const activityOnSelectedDay = useMemo(
    () =>
      journalDay
        ? journalSource.filter((row) => localDateKey(row.at) === journalDay)
        : journalSource,
    [journalSource, journalDay],
  );

  const mealAlert = useMemo(
    () =>
      mealAlertLine({
        feed: lastFeed,
        bottle: lastBottle,
        mealIntervalMinutes: delay,
        now,
      }),
    [lastFeed, lastBottle, delay, now],
  );

  const bottleMlAlert = useMemo(
    () => bottleMlAlertLine(bottleMl, todayMl),
    [bottleMl, todayMl],
  );

  const diaperAlert = useMemo(
    () =>
      diaperAlertLine({
        lastDiaper,
        mealAt,
        mealIntervalMinutes: delay,
        diaperWhen,
        diaperOffset,
        now,
      }),
    [lastDiaper, diaperOffset, diaperWhen, mealAt, delay, now],
  );

  const saveIdentity = () => {
    if (!baby) return;
    updateBaby(baby.id, { name, bornOn: bornOn || null, photoUrl });
    if (name.trim() && bornOn) setEditIdentity(false);
  };

  const onPhotoChange = (url: string | null) => {
    setPhotoUrl(url);
    if (!baby) return;
    void updateBaby(baby.id, { photoUrl: url });
  };

  const saveGoals = async (patch: Parameters<typeof upsertCareGoals>[1]) => {
    if (!baby) return;
    await upsertCareGoals(baby.id, { bottleMinutes: null, ...patch });
    const next = await getReminder(baby.id);
    setGoals(next);
    if (mealAt) await notifyDiaperFromGoals(next, mealAt);
  };

  return (
    <div className="screen">
      <h1>{baby?.name || 'Bébé'}</h1>
      <AccordionSection
        id="identity"
        title="Identité"
        open={openSection === 'identity'}
        onToggle={toggleSection}
        action={
          canEditBaby && !editIdentity ? (
            <button
              type="button"
              className="linkish"
              onClick={() => {
                rememberSection('identity');
                setEditIdentity(true);
              }}>
              Modifier
            </button>
          ) : null
        }>
        {editIdentity ? (
          <>
            <BabyPhoto photoUrl={photoUrl} editable onChange={onPhotoChange} />
            <label className="field">
              <span>Prénom</span>
              <input value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="field">
              <span>Date de naissance</span>
              <NativePickerInput type="date" value={bornOn} onChange={(e) => setBornOn(e.target.value)} />
            </label>
            <Button onClick={saveIdentity}>Enregistrer</Button>
            {name.trim() && bornOn ? (
              <Button tone="muted" onClick={() => setEditIdentity(false)}>
                Annuler
              </Button>
            ) : null}
          </>
        ) : (
          <>
            <BabyPhoto photoUrl={photoUrl} editable={false} onChange={() => {}} />
            <div className="info-line">
              <span className="muted">Prénom</span>
              <strong>{name || '—'}</strong>
            </div>
            <div className="info-line">
              <span className="muted">Naissance</span>
              <strong>{bornOn ? `${formatLongDate(bornOn)} · ${formatAge(bornOn)}` : '—'}</strong>
            </div>
          </>
        )}
      </AccordionSection>
      <AccordionSection id="album" title="Album" open={openSection === 'album'} onToggle={toggleSection}>
        {baby ? <BabyAlbum open={openSection === 'album'} babyId={baby.id} babyName={baby.name} /> : null}
      </AccordionSection>
      <AccordionSection
        id="goals"
        title="Objectifs"
        open={openSection === 'goals'}
        onToggle={toggleSection}
        action={
          canEditBaby && !editGoals && goalsReady ? (
            <button
              type="button"
              className="linkish"
              onClick={() => {
                rememberSection('goals');
                setEditGoals(true);
              }}>
              Modifier
            </button>
          ) : null
        }>
        <p className="muted">Tes règles à toi. Ce n’est pas un conseil médical.</p>
        {editGoals ? (
          <>
            <p className="goal-label">Repas toutes les</p>
            <div className="row">
              {INTERVAL_PRESETS.map((item) => (
                <Chip
                  key={`meal-${item.minutes}`}
                  label={item.label}
                  selected={delay === item.minutes}
                  onClick={() => void saveGoals({ delayMinutes: item.minutes })}
                />
              ))}
            </div>
            <label className="field">
              <span>Personnalisé (minutes)</span>
              <input
                value={customFeed}
                onChange={(e) => setCustomFeed(e.target.value)}
                inputMode="numeric"
                placeholder="90"
              />
            </label>
            <Button
              tone="muted"
              onClick={() => {
                const n = Number.parseInt(customFeed, 10);
                if (Number.isFinite(n) && n >= 0) void saveGoals({ delayMinutes: n });
              }}>
              OK repas
            </Button>
            <p className="goal-label">Biberon (quantité par repas)</p>
            <p className="muted">Optionnel — pour les repas au biberon uniquement.</p>
            <div className="row">
              <Chip label="Aucune" selected={bottleMl == null} onClick={() => void saveGoals({ bottleMl: null })} />
              {ML_PRESETS.map((item) => (
                <Chip
                  key={item.ml}
                  label={item.label}
                  selected={bottleMl === item.ml}
                  onClick={() => void saveGoals({ bottleMl: item.ml })}
                />
              ))}
            </div>
            <Field label="Personnalisé (ml)" value={customMl} onChange={setCustomMl} placeholder="300" />
            <Button
              tone="muted"
              onClick={() => {
                const n = parseDecimal(customMl);
                if (n !== null && n > 0) void saveGoals({ bottleMl: Math.round(n) });
              }}>
              OK quantité
            </Button>
            <p className="goal-label">Couche</p>
            <SegmentedControl
              ariaLabel="Moment du rappel couche"
              value={diaperWhen}
              onChange={(value) => void saveGoals({ diaperWhen: value })}
              options={[
                { key: 'after', label: 'Après le repas' },
                { key: 'before', label: 'Avant le repas' },
              ]}
            />
            <p className="muted">
              Rappel X minutes avant ou après le dernier repas (tétée ou biberon, si Mimom reste ouvert).
            </p>
            <div className="row">
              {DIAPER_MEAL_PRESETS.map((item) => (
                <Chip
                  key={`diap-${item.minutes}`}
                  label={item.label}
                  selected={diaperOffset === item.minutes}
                  onClick={() => void saveGoals({ diaperMinutes: item.minutes, diaperWhen })}
                />
              ))}
            </div>
            <Button
              onClick={() => {
                setGoalsReady(true);
                setEditGoals(false);
              }}>
              Terminer
            </Button>
          </>
        ) : (
          <>
            <div className="info-line">
              <span className="muted">Repas</span>
              <strong>{formatMealGoal(delay)}</strong>
            </div>
            <div className="info-line">
              <span className="muted">Biberon</span>
              <strong>{formatBottleMlGoal(bottleMl)}</strong>
            </div>
            <div className="info-line">
              <span className="muted">Couche</span>
              <strong>{formatDiaperGoal(diaperWhen, diaperOffset)}</strong>
            </div>
          </>
        )}
      </AccordionSection>
      <AccordionSection id="exercises" title="Exercices" open={openSection === 'exercises'} onToggle={toggleSection}>
        {baby ? <BabyExercises babyId={baby.id} canEdit={canEditBaby} /> : null}
      </AccordionSection>
      <AccordionSection id="info" title="Info" open={openSection === 'info'} onToggle={toggleSection}>
        <LeapCalendar bornOn={bornOn || null} />
      </AccordionSection>
      <AccordionSection
        id="horoscope"
        title="Petit horoscope"
        open={openSection === 'horoscope'}
        onToggle={toggleSection}>
        {horoscope ? (
          <>
            <p className="zodiac">
              <strong>
                {horoscope.sign} · {horoscope.animal} · {horoscope.element}
              </strong>
            </p>
            <p className="goal-label">Horoscope du jour</p>
            <p>{daily || horoscope.line}</p>
            <p className="goal-label">Médecine occidentale</p>
            <p>{horoscope.western}</p>
            <p className="goal-label">Médecine chinoise</p>
            <p>{horoscope.chinese}</p>
            <p className="muted horoscope-disclaimer">{HOROSCOPE_DISCLAIMER}</p>
          </>
        ) : (
          <p className="muted">Ajoute la date de naissance pour afficher le signe, les lectures et l’horoscope du jour.</p>
        )}
      </AccordionSection>
      <AccordionSection id="alerts" title="Alertes" open={openSection === 'alerts'} onToggle={toggleSection}>
        <div className="alert-line">
          <span className="muted">Repas</span>
          <span>
            {mealAlert}
            {bottleMlAlert ? (
              <>
                <br />
                <span className="muted">{bottleMlAlert}</span>
              </>
            ) : null}
          </span>
        </div>
        <div className="alert-line">
          <span className="muted">Sommeil</span>
          <span>{sleepAlertLine(activeSleep, now)}</span>
        </div>
        <div className="alert-line">
          <span className="muted">Couche</span>
          <span>{diaperAlert}</span>
        </div>
      </AccordionSection>
      <div className="entry-above-journal">
        {showEntry ? (
          <Card>
            <div className="card-head">
              <h2>Noter une entrée</h2>
              <button type="button" className="linkish" onClick={() => setShowEntry(false)}>
                Fermer
              </button>
            </div>
            <SmartEntryForm onSaved={() => setShowEntry(false)} />
          </Card>
        ) : (
          <Button onClick={() => setShowEntry(true)}>Noter une entrée</Button>
        )}
      </div>
      <AccordionSection id="journal" title="Journal" open={openSection === 'journal'} onToggle={toggleSection}>
        <div className="journal-filters">
          <div className="journal-day-block">
            <div className="journal-day-head">
              <span>Jour</span>
              <button
                type="button"
                className={`journal-all-days${!journalDay ? ' on' : ''}`}
                aria-pressed={!journalDay}
                onClick={() => setJournalDay('')}>
                Tous les jours
              </button>
            </div>
            <label className="field journal-day-field">
              <NativePickerInput type="date" value={journalDay} onChange={(e) => setJournalDay(e.target.value)} />
            </label>
          </div>
          <SegmentedControl
            ariaLabel="Vue du journal"
            value={showTrash ? 'trash' : 'journal'}
            onChange={(value) => setShowTrash(value === 'trash')}
            options={[
              { key: 'journal', label: 'Journal' },
              { key: 'trash', label: 'Corbeille' },
            ]}
          />
          <MultiSelectField
            label="Types"
            values={journalKinds}
            onChange={setJournalKinds}
            options={JOURNAL_KIND_OPTIONS}
          />
        </div>
        <p className="muted journal-hint">
          {showTrash
            ? 'Restaurer remet l’entrée dans le journal.'
            : 'Appuie sur une ligne pour la modifier.'}
        </p>
        {filteredActivity.length === 0 ? (
          <p className="muted">
            {activityOnSelectedDay.length > 0
              ? 'Aucune entrée pour ce filtre.'
              : showTrash
                ? journalDay
                  ? 'Aucune entrée effacée ce jour-là.'
                  : 'Corbeille vide.'
                : journalDay
                  ? 'Aucune entrée ce jour-là.'
                  : 'Aucune entrée.'}
          </p>
        ) : (
          filteredActivity.map((row) => (
            <JournalLine
              key={`${showTrash ? 'trash' : 'live'}-${row.kind}-${row.id}`}
              item={row}
              showDate={!journalDay}
              onClick={showTrash ? undefined : () => setEditing(row)}
              onRestore={
                showTrash
                  ? async () => {
                      await restoreActivityItem(row);
                    }
                  : undefined
              }
            />
          ))
        )}
      </AccordionSection>
      {editing ? <ActivityEditor item={editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}
