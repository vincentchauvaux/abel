const KEY = 'abel.bottle-ml-favorites';
export const BOTTLE_ML_FAVORITES_CHANGED = 'abel-bottle-ml-favorites-changed';

function normalizeMl(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const ml = Math.round(value);
  return ml > 0 ? ml : null;
}

export function readBottleMlFavorites(): number[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const unique = new Set<number>();
    for (const row of parsed) {
      const ml = normalizeMl(row);
      if (ml != null) unique.add(ml);
    }
    return [...unique].sort((a, b) => a - b);
  } catch {
    return [];
  }
}

function writeBottleMlFavorites(next: number[]) {
  localStorage.setItem(KEY, JSON.stringify(next));
  window.dispatchEvent(new Event(BOTTLE_ML_FAVORITES_CHANGED));
}

export function isBottleMlFavorite(ml: number): boolean {
  return readBottleMlFavorites().includes(Math.round(ml));
}

export function toggleBottleMlFavorite(ml: number): number[] {
  const qty = Math.round(ml);
  if (qty <= 0) return readBottleMlFavorites();
  const current = readBottleMlFavorites();
  const next = current.includes(qty) ? current.filter((row) => row !== qty) : [...current, qty].sort((a, b) => a - b);
  writeBottleMlFavorites(next);
  return next;
}
