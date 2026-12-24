import type { AlbumStorageChoice } from '@/lib/album';

type Props = {
  value: AlbumStorageChoice | null;
  disabled?: boolean;
  onChoose: (choice: AlbumStorageChoice) => void;
};

export function AlbumStoragePicker({ value, disabled, onChoose }: Props) {
  return (
    <div className="album-storage" role="group" aria-label="Où ranger tes prochaines photos">
      <p className="goal-label">Où ranger tes prochaines photos</p>
      <button
        type="button"
        className={`album-storage-choice${value === 'drive' ? ' on' : ''}`}
        disabled={disabled}
        aria-pressed={value === 'drive'}
        onClick={() => onChoose('drive')}>
        <strong>Mon Google Drive</strong>
        <span>Tu en restes propriétaire. Mimom prépare la photo et ne la garde pas.</span>
      </button>
      <button
        type="button"
        className={`album-storage-choice${value === 'mimom' ? ' on' : ''}`}
        disabled={disabled}
        aria-pressed={value === 'mimom'}
        onClick={() => onChoose('mimom')}>
        <strong>Mimom</strong>
        <span>La photo reste chiffrée sur Mimom. Les photos déjà ajoutées ne changent pas de place.</span>
      </button>
    </div>
  );
}
