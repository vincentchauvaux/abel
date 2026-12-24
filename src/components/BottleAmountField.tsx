import { useEffect, useState } from 'react';
import { Heart } from 'lucide-react';

import { Chip } from '@/components/ui';
import {
  BOTTLE_ML_FAVORITES_CHANGED,
  readBottleMlFavorites,
  toggleBottleMlFavorite,
} from '@/lib/bottle-ml-favorites';
import { parseDecimal } from '@/lib/dates';

export function BottleAmountField({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const [favorites, setFavorites] = useState(() => readBottleMlFavorites());
  const parsed = parseDecimal(value);
  const qty = parsed !== null && parsed > 0 ? Math.round(parsed) : null;
  const favorite = qty != null && favorites.includes(qty);

  useEffect(() => {
    const sync = () => setFavorites(readBottleMlFavorites());
    window.addEventListener(BOTTLE_ML_FAVORITES_CHANGED, sync);
    return () => window.removeEventListener(BOTTLE_ML_FAVORITES_CHANGED, sync);
  }, []);

  return (
    <div className="bottle-amount">
      {favorites.length > 0 ? (
        <div className="row bottle-amount-favs">
          {favorites.map((ml) => (
            <Chip
              key={ml}
              label={`${ml} ml`}
              selected={qty === ml}
              onClick={() => onChange(String(ml))}
            />
          ))}
        </div>
      ) : null}
      <div className="field">
        <span>Quantité (ml)</span>
        <div className="bottle-amount-input">
          <input
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            inputMode="decimal"
            aria-label="Quantité (ml)"
          />
          {qty != null ? (
            <button
              type="button"
              className={`bottle-amount-heart ${favorite ? 'on' : ''}`}
              onClick={() => setFavorites(toggleBottleMlFavorite(qty))}
              aria-label={favorite ? `Retirer ${qty} ml des favoris` : `Mettre ${qty} ml en favori`}
              aria-pressed={favorite}>
              <Heart size={16} fill={favorite ? 'currentColor' : 'none'} />
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
