import { useEffect, useRef, useState } from 'react';

import { refreshNow } from '@/lib/sync';

const THRESHOLD = 68;
const MAX_PULL = 92;

function atScrollTop(target: EventTarget | null): boolean {
  if (window.scrollY > 0 || document.documentElement.scrollTop > 0) return false;
  let el = target instanceof Element ? target : null;
  while (el && el !== document.body && el !== document.documentElement) {
    const overflowY = getComputedStyle(el).overflowY;
    if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollTop > 0) return false;
    el = el.parentElement;
  }
  return true;
}

function blockedTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('.sheet, .album-lightbox, input, textarea, select, [contenteditable="true"]'));
}

export function PullToRefresh() {
  const [pull, setPull] = useState(0);
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState('');
  const start = useRef<{ x: number; y: number; tracking: boolean } | null>(null);
  const pullRef = useRef(0);
  const busyRef = useRef(false);

  useEffect(() => {
    const setPullPx = (value: number) => {
      pullRef.current = value;
      setPull(value);
    };

    const onStart = (event: TouchEvent) => {
      if (busyRef.current || event.touches.length !== 1) return;
      if (blockedTarget(event.target) || !atScrollTop(event.target)) {
        start.current = null;
        return;
      }
      const touch = event.touches[0];
      start.current = { x: touch.clientX, y: touch.clientY, tracking: false };
    };

    const onMove = (event: TouchEvent) => {
      const origin = start.current;
      if (!origin || busyRef.current || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const dx = touch.clientX - origin.x;
      const dy = touch.clientY - origin.y;
      if (!origin.tracking) {
        if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
          start.current = null;
          return;
        }
        if (dy < 8) return;
        if (!atScrollTop(event.target)) {
          start.current = null;
          return;
        }
        origin.tracking = true;
      }
      if (dy <= 0) {
        setPullPx(0);
        return;
      }
      event.preventDefault();
      setPullPx(Math.min(MAX_PULL, dy * 0.45));
    };

    const finish = () => {
      const distance = pullRef.current;
      const tracking = start.current?.tracking;
      start.current = null;
      if (!tracking || busyRef.current) {
        setPullPx(0);
        return;
      }
      if (distance < THRESHOLD) {
        setPullPx(0);
        return;
      }
      busyRef.current = true;
      setBusy(true);
      setPullPx(THRESHOLD);
      setHint('Mise à jour…');
      void refreshNow()
        .then((state) => {
          if (state === 'offline') setHint('Hors ligne');
          else if (state === 'auth') setHint('Connexion Google requise');
          else if (state === 'error' || state === 'rate_limit') setHint('Mise à jour impossible');
          else setHint('À jour');
        })
        .finally(() => {
          window.setTimeout(() => {
            busyRef.current = false;
            setBusy(false);
            setPullPx(0);
            setHint('');
          }, 700);
        });
    };

    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', finish);
    window.addEventListener('touchcancel', finish);
    return () => {
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', finish);
      window.removeEventListener('touchcancel', finish);
    };
  }, []);

  const visible = pull > 8 || busy;
  const ready = pull >= THRESHOLD || busy;
  return (
    <div
      className={`pull-refresh${visible ? ' is-visible' : ''}${ready ? ' is-ready' : ''}`}
      style={{ height: visible ? Math.max(pull, busy ? THRESHOLD : 0) : 0 }}
      aria-hidden={!visible}>
      <span className="pull-refresh-label">{busy ? hint || 'Mise à jour…' : ready ? 'Relâcher pour actualiser' : 'Tirer pour actualiser'}</span>
    </div>
  );
}
