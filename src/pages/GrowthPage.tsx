import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { ActivityEditor } from '@/components/ActivityEditor';
import { JournalActor } from '@/components/JournalLine';
import { ModuleHeader } from '@/components/Layout';
import { GrowthChart } from '@/components/GrowthChart';
import { Button, Card, Field } from '@/components/ui';
import { addMeasurement, listMeasurements } from '@/db/api';
import { useDb } from '@/db/DbProvider';
import type { Measurement, MeasurementType } from '@/db/types';
import { measurementToActivity, type ActivityItem } from '@/lib/activity';
import { formatMeasureDate, parseDecimal } from '@/lib/dates';
import { measurementLabel, measurementUnit } from '@/lib/labels';
import { returnHome } from '@/lib/return-home';

const TYPES: MeasurementType[] = ['WEIGHT', 'HEIGHT', 'HEAD_CIRCUMFERENCE'];

function formatMeasureValue(row: Measurement): string {
  return `${String(row.value).replace('.', ',')} ${row.unit}`;
}

export function GrowthPage() {
  const { baby, tick } = useDb();
  const navigate = useNavigate();
  const [rows, setRows] = useState<Measurement[]>([]);
  const [adding, setAdding] = useState<MeasurementType | null>(null);
  const [value, setValue] = useState('');
  const [editing, setEditing] = useState<ActivityItem | null>(null);

  useEffect(() => {
    if (!baby) return;
    listMeasurements(baby.id).then(setRows);
  }, [baby, tick]);

  return (
    <div className="screen">
      <ModuleHeader title="Croissance" toolId="growth" />
      <GrowthChart
        weights={rows.filter((row) => row.type === 'WEIGHT')}
        heights={rows.filter((row) => row.type === 'HEIGHT')}
        bornOn={baby?.bornOn}
      />
      {TYPES.map((type) => {
        const list = rows.filter((row) => row.type === type);
        return (
          <Card key={type}>
            <h2>
              {measurementLabel[type]} ({measurementUnit[type]})
            </h2>
            <Button
              onClick={() => {
                setAdding(type);
                setValue('');
              }}>
              Ajouter
            </Button>
            {adding === type ? (
              <>
                <Field
                  label={`Valeur en ${measurementUnit[type]}`}
                  value={value}
                  onChange={setValue}
                  placeholder={type === 'WEIGHT' ? '4,82' : '56'}
                />
                <Button
                  disabled={!value}
                  onClick={() => {
                    const parsed = parseDecimal(value);
                    if (!baby || parsed === null || parsed <= 0) return;
                    void addMeasurement(baby.id, type, parsed).then(() => returnHome(navigate));
                  }}>
                  Enregistrer
                </Button>
              </>
            ) : null}
            {list.length === 0 ? (
              <p className="muted">Pas encore de mesure.</p>
            ) : (
              list.map((row, index) => (
                <button
                  key={row.id}
                  type="button"
                  className={`growth-measure-line${index === 0 ? ' is-latest' : ''}`}
                  onClick={() => setEditing(measurementToActivity(row))}>
                  <span className="growth-measure-main">
                    <strong>{formatMeasureValue(row)}</strong>
                    <span className="muted growth-measure-date">{formatMeasureDate(row.measuredAt)}</span>
                  </span>
                  <JournalActor createdBy={row.createdBy} />
                </button>
              ))
            )}
          </Card>
        );
      })}
      {editing ? <ActivityEditor item={editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}
