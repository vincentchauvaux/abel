import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { ActivityEditor } from '@/components/ActivityEditor';
import { BottleAmountField } from '@/components/BottleAmountField';
import { JournalLine } from '@/components/JournalLine';
import { ModuleHeader } from '@/components/Layout';
import { MilkStockLine } from '@/components/MilkStockLine';
import { SwipeDeleteRow } from '@/components/SwipeDeleteRow';
import { Button, Card, Chip } from '@/components/ui';
import { addBottle, deleteBottle, deletePumping, getReminder, listBottles, listMilkStock } from '@/db/api';
import { useDb } from '@/db/DbProvider';
import type { BottleFeed, MilkType, PumpingSession } from '@/db/types';
import { bottleFeedToActivity, type ActivityItem } from '@/lib/activity';
import { formatDateTime, nowIso, parseDecimal, startOfLocalDay } from '@/lib/dates';
import { stockIdLabel } from '@/lib/milk-stock';
import { milkChipClass, milkLabel } from '@/lib/labels';
import { notifyDiaperFromGoals, notifyMealFromGoals } from '@/lib/reminders';
import { returnHome } from '@/lib/return-home';

export function BottlePage() {
  const { baby, tick } = useDb();
  const navigate = useNavigate();
  const [feeds, setFeeds] = useState<BottleFeed[]>([]);
  const [stock, setStock] = useState<PumpingSession[]>([]);
  const [milkType, setMilkType] = useState<MilkType>('FORMULA');
  const [amount, setAmount] = useState('');
  const [goalMl, setGoalMl] = useState<number | null>(null);
  const [goals, setGoals] = useState<Awaited<ReturnType<typeof getReminder>>>();
  const [stockId, setStockId] = useState<string | null>(null);
  const [editing, setEditing] = useState<ActivityItem | null>(null);

  useEffect(() => {
    if (!baby) return;
    Promise.all([listBottles(baby.id), getReminder(baby.id), listMilkStock(baby.id)]).then(
      ([rows, goals, available]) => {
        setFeeds(rows);
        setGoalMl(goals?.bottleMl ?? null);
        setGoals(goals);
        setStock(available);
      },
    );
  }, [baby, tick]);

  const today = feeds.filter((row) => row.fedAt >= startOfLocalDay().toISOString());
  const todayMl = today.reduce((sum, row) => sum + row.amountMl, 0);
  const selected = stock.find((row) => row.id === stockId);

  const pickStock = (row: PumpingSession) => {
    setStockId(row.id);
    setMilkType('BREAST_MILK');
    setAmount(String(row.remainingMl ?? ''));
  };

  return (
    <div className="screen">
      <ModuleHeader title="Biberon" toolId="bottle" />
      <Card>
        <h2>Nouveau biberon</h2>
        <p className="muted">La quantité est obligatoire. Au sein, utilise Allaitement.</p>
        <div className="row">
          {(['FORMULA', 'BREAST_MILK'] as const).map((type) => (
            <Chip
              key={type}
              label={milkLabel[type]}
              selected={milkType === type}
              className={milkChipClass(type)}
              onClick={() => {
                setMilkType(type);
                if (type === 'FORMULA') setStockId(null);
              }}
            />
          ))}
        </div>
        {milkType === 'BREAST_MILK' ? (
          <>
            <p className="goal-label">Depuis le stock (lait tiré)</p>
            {stock.length === 0 ? (
              <p className="muted">Pas de stock. Ajoute un tirage dans Tire-lait.</p>
            ) : (
              <>
                <div className="stock-list">
                  {stock.map((row) => (
                    <SwipeDeleteRow
                      key={row.id}
                      label={`le sachet ${row.stockNo > 0 ? `ID ${row.stockNo}` : 'lait'}`}
                      onDelete={async () => {
                        await deletePumping(row.id);
                        if (stockId === row.id) setStockId(null);
                      }}>
                      <MilkStockLine
                        row={row}
                        selected={stockId === row.id}
                        onClick={() => pickStock(row)}
                      />
                    </SwipeDeleteRow>
                  ))}
                </div>
                <Chip
                  label="Sans stock"
                  selected={stockId === null}
                  onClick={() => {
                    setStockId(null);
                    setAmount(goalMl ? String(goalMl) : '');
                  }}
                />
              </>
            )}
          </>
        ) : null}
        <BottleAmountField
          value={amount}
          onChange={setAmount}
          placeholder={goalMl ? String(goalMl) : selected ? String(selected.remainingMl) : '120'}
        />
        {selected ? (
          <p className="muted">
            Max {stockIdLabel(selected.stockNo)} : {selected.remainingMl} ml ({formatDateTime(selected.startedAt)}).
          </p>
        ) : null}
        <Button
          disabled={!amount.trim()}
          onClick={async () => {
            if (!baby) return;
            const ml = parseDecimal(amount);
            if (ml === null || ml <= 0) return;
            const qty = Math.round(ml);
            if (stockId && selected && qty > (selected.remainingMl ?? 0)) return;
            const fedAt = nowIso();
            try {
              await addBottle(baby.id, milkType, qty, fedAt, milkType === 'BREAST_MILK' ? stockId : null);
              setAmount('');
              setStockId(null);
              await notifyMealFromGoals(goals, fedAt);
              await notifyDiaperFromGoals(goals, fedAt);
              returnHome(navigate);
            } catch {
              window.alert('Stock insuffisant pour cette quantité.');
            }
          }}>
          Enregistrer
        </Button>
      </Card>
      <Card>
        <h2>
          Aujourd’hui · {today.length} · {todayMl} ml
        </h2>
        {today.map((row) => (
          <SwipeDeleteRow
            key={row.id}
            label="ce biberon"
            onDelete={async () => {
              await deleteBottle(row.id);
              if (editing?.id === row.id) setEditing(null);
            }}>
            <JournalLine
              item={bottleFeedToActivity(row)}
              onClick={() => setEditing(bottleFeedToActivity(row))}
            />
          </SwipeDeleteRow>
        ))}
      </Card>
      {editing ? <ActivityEditor item={editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}
