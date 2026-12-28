import { useState } from 'react';
import { User } from 'lucide-react';

import { useDb } from '@/db/DbProvider';
import type { ActivityItem } from '@/lib/activity';
import { formatDateTime, formatMeasureDate, formatTime } from '@/lib/dates';
import { readGoogleUser } from '@/lib/google';
import { milkLabel, milkLineClass } from '@/lib/labels';
import { temperatureLevelClass } from '@/lib/temperature';

export function JournalActor({ createdBy }: { createdBy?: string | null }) {
  const { sharingMembers } = useDb();
  const me = readGoogleUser();
  if (!createdBy) return null;
  const member = sharingMembers.find((row) => row.userId === createdBy);
  const mine = me?.sub === createdBy;
  const picture = member?.picture || (mine ? me.picture : '') || '';
  const name = member?.name || (mine ? me.name : '') || 'Compte';
  const initial = (name || '?').trim().slice(0, 1).toUpperCase() || '?';
  return (
    <span className="journal-actor" aria-label={name} title={name}>
      {picture ? (
        <img src={picture} alt="" referrerPolicy="no-referrer" />
      ) : initial !== '?' ? (
        <span aria-hidden>{initial}</span>
      ) : (
        <User size={14} aria-hidden />
      )}
    </span>
  );
}

export function JournalLine({
  item,
  onClick,
  showDate = false,
  onRestore,
}: {
  item: ActivityItem;
  onClick?: () => void;
  showDate?: boolean;
  onRestore?: () => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const detailClass = item.tempCelsius != null ? temperatureLevelClass(item.tempCelsius) : 'muted';
  const milkClass = item.kind === 'bottle' && item.milkType ? ` ${milkLineClass(item.milkType)}` : '';
  const when =
    item.kind === 'measurement'
      ? formatMeasureDate(item.at)
      : showDate
        ? formatDateTime(item.at)
        : formatTime(item.at);
  const milkName = item.kind === 'bottle' && item.milkType ? milkLabel[item.milkType] : null;
  const detailRest =
    milkName && item.detail.includes(milkName)
      ? item.detail.replace(` · ${milkName}`, '')
      : item.detail;
  const body = (
    <span className="log-line-body">
      <span>
        <strong>{when}</strong>
        <span className="muted"> · {item.title}</span>
      </span>
      <span className={detailClass}>
        {detailRest}
        {milkName ? (
          <>
            {' · '}
            <span className="milk-kind">{milkName}</span>
          </>
        ) : null}
      </span>
    </span>
  );

  if (onRestore) {
    return (
      <div className={`line log-line-static journal-trash-line${milkClass}`}>
        {body}
        <button
          type="button"
          className="btn journal-restore-btn"
          disabled={busy}
          onClick={() => {
            if (busy) return;
            setBusy(true);
            void Promise.resolve(onRestore()).finally(() => setBusy(false));
          }}>
          {busy ? '…' : 'Restaurer'}
        </button>
      </div>
    );
  }

  const inner = (
    <>
      {body}
      <JournalActor createdBy={item.createdBy} />
    </>
  );
  if (onClick) {
    return (
      <button type="button" className={`line log-line${milkClass}`} onClick={onClick}>
        {inner}
      </button>
    );
  }
  return <div className={`line log-line-static${milkClass}`}>{inner}</div>;
}
