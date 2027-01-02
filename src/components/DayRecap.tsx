import { useMemo } from 'react';

import { Card } from '@/components/ui';
import type { BottleFeed, FeedingSession, SleepSession } from '@/db/types';
import { buildDayRecap } from '@/lib/day-recap';

type Props = {
  name: string;
  sessions: FeedingSession[];
  bottles: BottleFeed[];
  sleeps: SleepSession[];
  mealIntervalMinutes: number;
  now: number;
};

function Gauge({
  label,
  value,
  tone,
}: {
  label: string;
  value: number | null;
  tone: 'hunger' | 'fatigue';
}) {
  const radius = 34;
  const circ = 2 * Math.PI * radius;
  const pct = value == null ? 0 : Math.max(0, Math.min(100, value));
  const offset = circ * (1 - pct / 100);
  const showFill = value != null && pct > 0;
  return (
    <div className={`day-recap-gauge ${tone}`}>
      <svg viewBox="0 0 88 88" aria-hidden="true">
        <circle className="day-recap-gauge-track" cx="44" cy="44" r={radius} />
        <circle
          className="day-recap-gauge-fill"
          cx="44"
          cy="44"
          r={radius}
          strokeDasharray={circ}
          strokeDashoffset={showFill ? offset : circ}
          opacity={showFill ? 1 : 0}
        />
      </svg>
      <strong>{value == null ? '—' : `${value} %`}</strong>
      <span>{label}</span>
    </div>
  );
}

export function DayRecap({ name, sessions, bottles, sleeps, mealIntervalMinutes, now }: Props) {
  const recap = useMemo(
    () => buildDayRecap({ name, sessions, bottles, sleeps, mealIntervalMinutes, now }),
    [name, sessions, bottles, sleeps, mealIntervalMinutes, now],
  );

  return (
    <Card>
      <div className="day-recap">
        <p className="day-recap-kicker">Récap</p>
        <p className="day-recap-line">
          <span className="muted">Manger</span>
          {recap.mealLine}
        </p>
        <p className="day-recap-line">
          <span className="muted">Sommeil</span>
          {recap.sleepLine}
        </p>
        <div className="day-recap-gauges" aria-label="Faim et fatigue estimées">
          <Gauge label="Faim" value={recap.hungerPercent} tone="hunger" />
          <Gauge label="Fatigue" value={recap.fatiguePercent} tone="fatigue" />
        </div>
        <p className="day-recap-hint">{recap.sampleHint}</p>
      </div>
    </Card>
  );
}
