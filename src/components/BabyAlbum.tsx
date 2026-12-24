import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { Link } from 'react-router-dom';

import { ConfirmDeleteButton } from '@/components/ConfirmDeleteButton';
import { Button } from '@/components/ui';
import {
  ALBUM_THUMB_MAX,
  ALBUM_THUMB_MIN,
  readAlbumGroupByDate,
  readAlbumStorageChoice,
  readAlbumThumbSize,
  readLinkedAlbum,
  writeAlbumGroupByDate,
  writeAlbumStorageChoice,
  writeAlbumThumbSize,
  writeLinkedAlbum,
  type AlbumStorageChoice,
  type LinkedAlbum,
} from '@/lib/album';
import {
  ALBUM_ERROR_LABEL,
  deleteAlbumPhoto,
  fetchAlbum,
  fetchAlbumImage,
  prepareAlbumPhoto,
  uploadAlbumPhoto,
  type AlbumState,
} from '@/lib/album-api';
import { formatLongDate, localDateKey } from '@/lib/dates';
import { readGoogleToken, readGoogleUser } from '@/lib/google';
import {
  createAlbumFolder,
  deleteDrivePhoto,
  driveErrorMessage,
  fetchAlbumPhotoBlob,
  findAppAlbumFolders,
  folderToLinkedAlbum,
  getOwnAlbumFolder,
  hasDriveToken,
  listAlbumPhotos,
  requestDriveToken,
  syncAlbumShares,
  uploadAlbumPhoto as uploadDrivePhoto,
  type AlbumPhoto as DrivePhoto,
} from '@/lib/google-drive';
import { fetchSharing } from '@/lib/sharing';

type Props = {
  open: boolean;
  babyId: string;
  babyName: string;
};

type GalleryPhoto = {
  id: string;
  source: 'drive' | 'vps';
  takenAt: string;
  canDelete: boolean;
};

const THUMB_BATCH = 6;

function driveNeedsClick(err: unknown): boolean {
  return (
    err instanceof Error && ['needs_consent', 'popup_closed', 'popup_failed_to_open'].includes(err.message)
  );
}

function errorLabel(result: unknown): string {
  if (result === 'auth') return ALBUM_ERROR_LABEL.auth;
  if (result === 'rate_limit') return ALBUM_ERROR_LABEL.rate_limit;
  if (result && typeof result === 'object' && 'error' in result) {
    const code = (result as { error: string }).error;
    return ALBUM_ERROR_LABEL[code] || 'Impossible de charger l’album.';
  }
  return 'Impossible de charger l’album.';
}

function groupPhotosByDate(photos: GalleryPhoto[]): [string, GalleryPhoto[]][] {
  const map = new Map<string, GalleryPhoto[]>();
  for (const photo of photos) {
    const key = localDateKey(photo.takenAt);
    const list = map.get(key) ?? [];
    list.push(photo);
    map.set(key, list);
  }
  return [...map.entries()];
}

export function BabyAlbum({ open, babyId, babyName }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const urls = useRef(new Map<string, string>());
  const fullUrls = useRef(new Map<string, string>());
  const dragRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const [signedIn, setSignedIn] = useState(() => Boolean(readGoogleToken() && readGoogleUser()));
  const [album, setAlbum] = useState<AlbumState | null>(null);
  const [driveAlbum, setDriveAlbum] = useState<LinkedAlbum | null>(() => readLinkedAlbum(babyId));
  const [drivePhotos, setDrivePhotos] = useState<DrivePhoto[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [fulls, setFulls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [needsDrive, setNeedsDrive] = useState(false);
  const [storageChoice, setStorageChoice] = useState<AlbumStorageChoice | null>(() =>
    readAlbumStorageChoice(babyId),
  );
  const [groupByDate, setGroupByDate] = useState(readAlbumGroupByDate);
  const [thumbSize, setThumbSize] = useState(readAlbumThumbSize);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [drag, setDrag] = useState({ x: 0, y: 0 });

  const photos = useMemo<GalleryPhoto[]>(() => {
    const fromDrive = drivePhotos.map((photo) => ({
      id: `drive:${photo.id}`,
      source: 'drive' as const,
      takenAt: photo.takenAt,
      canDelete: true,
    }));
    const fromVps = (album?.photos ?? []).map((photo) => ({
      id: `vps:${photo.id}`,
      source: 'vps' as const,
      takenAt: photo.takenAt,
      canDelete: photo.canDelete,
    }));
    return [...fromDrive, ...fromVps].sort((a, b) => b.takenAt.localeCompare(a.takenAt));
  }, [album, drivePhotos]);
  const lightboxPhoto = lightboxIndex != null ? (photos[lightboxIndex] ?? null) : null;
  const lightboxUrl = lightboxPhoto ? fulls[lightboxPhoto.id] : '';

  useEffect(() => {
    const syncAuth = () => setSignedIn(Boolean(readGoogleToken() && readGoogleUser()));
    window.addEventListener('abel-auth', syncAuth);
    return () => window.removeEventListener('abel-auth', syncAuth);
  }, []);

  useEffect(() => {
    setDriveAlbum(readLinkedAlbum(babyId));
    setDrivePhotos([]);
    setStorageChoice(readAlbumStorageChoice(babyId));
  }, [babyId]);

  const shareMine = async (folderId: string) => {
    const sharing = await fetchSharing();
    if (sharing === 'auth' || sharing === 'error' || sharing === 'rate_limit' || 'error' in sharing) return;
    const others = sharing.members.filter((member) => !member.isYou && member.email);
    const failed = await syncAlbumShares(
      folderId,
      others
        .filter((member) => member.role === 'owner' || member.albumAccess)
        .map((member) => member.email as string),
      others.map((member) => member.email as string),
    );
    if (failed.length) setError(`Partage Drive à vérifier pour : ${failed.join(', ')}.`);
  };

  /** Dossier déjà créé par ce compte pour ce bébé, sinon `null`. */
  const findMyFolder = async () => {
    const linked = readLinkedAlbum(babyId);
    const folder =
      (linked ? await getOwnAlbumFolder(linked.folderId) : null) ?? (await findAppAlbumFolders(babyId))[0];
    const next = folder ? folderToLinkedAlbum(folder) : null;
    writeLinkedAlbum(babyId, next);
    setDriveAlbum(next);
    return next;
  };

  const createMyFolder = async () => {
    const next = folderToLinkedAlbum(await createAlbumFolder({ babyId, babyName, driveId: null }));
    writeLinkedAlbum(babyId, next);
    setDriveAlbum(next);
    await shareMine(next.folderId);
    return next;
  };

  const loadDrive = async () => {
    // Sans jeton, Google exige un clic : pas de fenêtre ouverte depuis un effet.
    if (!hasDriveToken()) {
      setNeedsDrive(true);
      return;
    }
    try {
      const folder = await findMyFolder();
      setDrivePhotos(folder ? await listAlbumPhotos(folder.folderId) : []);
      setNeedsDrive(false);
      if (folder) await shareMine(folder.folderId);
    } catch (err) {
      if (driveNeedsClick(err)) setNeedsDrive(true);
      else setError(driveErrorMessage(err));
    }
  };

  const load = async (keepError = false) => {
    setLoading(true);
    if (!keepError) setError('');
    const result = await fetchAlbum();
    if (result === 'auth' || result === 'error' || result === 'rate_limit' || 'error' in result) {
      setAlbum(null);
      setError(errorLabel(result));
      setLoading(false);
      return;
    }
    setAlbum(result);
    // Un dossier Drive existant reste affiché (et son partage à jour) même si les prochaines photos vont sur Mimom.
    if (result.canView && (readAlbumStorageChoice(babyId) === 'drive' || readLinkedAlbum(babyId))) {
      await loadDrive();
    }
    setLoading(false);
  };

  const authorizeDrive = async () => {
    setError('');
    try {
      await requestDriveToken('consent');
      await loadDrive();
    } catch (err) {
      setNeedsDrive(true);
      setError(driveErrorMessage(err));
    }
  };

  const chooseStorage = async (choice: AlbumStorageChoice) => {
    writeAlbumStorageChoice(babyId, choice);
    setStorageChoice(choice);
    setError('');
    setNotice('');
    if (choice === 'drive') {
      setBusy('drive');
      try {
        await authorizeDrive();
      } finally {
        setBusy('');
      }
    }
  };

  useEffect(() => {
    if (!open || !signedIn) return;
    void load();
  }, [open, signedIn, babyId]);

  useEffect(() => {
    if (!open || !album?.canView) return;
    let cancelled = false;
    const missing = photos.filter(
      (photo) => !urls.current.has(photo.id) && (photo.source === 'vps' || hasDriveToken()),
    );
    void (async () => {
      for (let start = 0; start < missing.length && !cancelled; start += THUMB_BATCH) {
        await Promise.all(
          missing.slice(start, start + THUMB_BATCH).map(async (photo) => {
            const blob =
              photo.source === 'drive'
                ? await fetchAlbumPhotoBlob(photo.id.slice(6)).catch(() => null)
                : await fetchAlbumImage(photo.id.slice(4), 'thumb');
            if (!blob || cancelled) return;
            urls.current.set(photo.id, URL.createObjectURL(blob));
          }),
        );
        if (!cancelled) setThumbs(Object.fromEntries(urls.current));
      }
      if (!cancelled) setThumbs(Object.fromEntries(urls.current));
    })();
    return () => {
      cancelled = true;
    };
  }, [open, album, photos]);

  useEffect(() => {
    return () => {
      for (const url of urls.current.values()) URL.revokeObjectURL(url);
      urls.current.clear();
      for (const url of fullUrls.current.values()) URL.revokeObjectURL(url);
      fullUrls.current.clear();
    };
  }, []);

  useEffect(() => {
    if (lightboxIndex == null || !photos.length) return;
    if (lightboxIndex >= photos.length) {
      setLightboxIndex(photos.length - 1);
    }
  }, [lightboxIndex, photos.length]);

  useEffect(() => {
    if (lightboxIndex == null) return;
    let cancelled = false;
    const ids = [lightboxIndex - 1, lightboxIndex, lightboxIndex + 1]
      .map((index) => photos[index]?.id)
      .filter((id): id is string => Boolean(id));
    void Promise.all(
      ids.map(async (id) => {
        if (fullUrls.current.has(id)) return;
        const photo = photos.find((row) => row.id === id);
        if (!photo) return;
        const blob =
          photo.source === 'drive'
            ? await fetchAlbumPhotoBlob(photo.id.slice(6)).catch(() => null)
            : await fetchAlbumImage(photo.id.slice(4), 'full');
        if (!blob || cancelled) return;
        const url = URL.createObjectURL(blob);
        fullUrls.current.set(id, url);
      }),
    ).then(() => {
      if (cancelled) return;
      setFulls(Object.fromEntries(fullUrls.current));
    });
    return () => {
      cancelled = true;
    };
  }, [lightboxIndex, photos]);

  useEffect(() => {
    if (lightboxIndex == null) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setLightboxIndex(null);
      if (event.key === 'ArrowLeft') setLightboxIndex((index) => (index == null || index <= 0 ? index : index - 1));
      if (event.key === 'ArrowRight') {
        setLightboxIndex((index) => (index == null || index >= photos.length - 1 ? index : index + 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [lightboxIndex, photos.length]);

  const groups = useMemo(() => groupPhotosByDate(photos), [photos]);

  const closeLightbox = () => {
    dragRef.current = null;
    setDrag({ x: 0, y: 0 });
    setLightboxIndex(null);
  };

  const goLightbox = (delta: number) => {
    setLightboxIndex((index) => {
      if (index == null) return index;
      const next = index + delta;
      if (next < 0 || next >= photos.length) return index;
      return next;
    });
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = dragRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    setDrag({ x: event.clientX - start.x, y: event.clientY - start.y });
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = dragRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    dragRef.current = null;
    setDrag({ x: 0, y: 0 });
    if (dy > 90 && Math.abs(dy) > Math.abs(dx)) {
      closeLightbox();
      return;
    }
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) {
      goLightbox(dx < 0 ? 1 : -1);
    }
  };

  const onPickFiles = async (list: FileList | null) => {
    if (!list?.length) return;
    const files = [...list].filter((file) => file.type.startsWith('image/') || /\.(heic|heif)$/i.test(file.name));
    if (!files.length) {
      setError(ALBUM_ERROR_LABEL.file);
      return;
    }
    setBusy('upload');
    setError('');
    setNotice('');
    let done = 0;
    let failed = false;
    try {
      if (storageChoice === 'drive') {
        const linked = driveAlbum ?? (await findMyFolder()) ?? (await createMyFolder());
        for (const file of files) {
          const prepared = await prepareAlbumPhoto(file);
          if (prepared === 'auth' || prepared === 'error' || prepared === 'rate_limit' || 'error' in prepared) {
            setError(errorLabel(prepared));
            failed = true;
            break;
          }
          await uploadDrivePhoto(linked.folderId, prepared.jpeg, prepared.takenAt);
          done += 1;
          setNotice(`${done} / ${files.length} photo${files.length > 1 ? 's' : ''} enregistrée${done > 1 ? 's' : ''}…`);
        }
        if (done) {
          setNotice(
            done === 1
              ? 'Photo enregistrée dans ton Google Drive.'
              : `${done} photos enregistrées dans ton Google Drive.`,
          );
          await load(failed);
        }
      } else {
        for (const file of files) {
          const result = await uploadAlbumPhoto(file);
          if (result === 'auth' || result === 'error' || result === 'rate_limit' || 'error' in result) {
            setError(errorLabel(result));
            failed = true;
            break;
          }
          done += 1;
          setNotice(`${done} / ${files.length} photo${files.length > 1 ? 's' : ''} enregistrée${done > 1 ? 's' : ''}…`);
        }
        if (done) {
          setNotice(done === 1 ? 'Photo enregistrée sur Mimom.' : `${done} photos enregistrées sur Mimom.`);
          await load(failed);
        }
      }
    } catch (err) {
      if (driveNeedsClick(err)) setNeedsDrive(true);
      setError(driveErrorMessage(err));
    } finally {
      setBusy('');
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const forgetUrls = (id: string) => {
    const thumb = urls.current.get(id);
    if (thumb) {
      URL.revokeObjectURL(thumb);
      urls.current.delete(id);
    }
    const full = fullUrls.current.get(id);
    if (full) {
      URL.revokeObjectURL(full);
      fullUrls.current.delete(id);
    }
  };

  const onDelete = async (photo: GalleryPhoto) => {
    if (!photo.canDelete) return;
    setBusy('delete');
    try {
      if (photo.source === 'drive') {
        await deleteDrivePhoto(photo.id.slice(6));
      } else {
        const result = await deleteAlbumPhoto(photo.id.slice(4));
        if (result === 'auth' || result === 'error' || result === 'rate_limit' || 'error' in result) {
          setError(errorLabel(result));
          return;
        }
      }
      forgetUrls(photo.id);
      const remaining = photos.length - 1;
      if (remaining <= 0) closeLightbox();
      else if (lightboxIndex != null && lightboxIndex >= remaining) setLightboxIndex(remaining - 1);
      setNotice('Photo supprimée.');
      await load();
    } catch (err) {
      setError(driveErrorMessage(err));
    } finally {
      setBusy('');
    }
  };

  const renderTiles = (items: GalleryPhoto[]) =>
    items.map((photo) => (
      <button
        key={photo.id}
        type="button"
        className="album-tile"
        onClick={() => setLightboxIndex(photos.findIndex((row) => row.id === photo.id))}
        aria-label={`Photo du ${formatLongDate(localDateKey(photo.takenAt))}`}>
        {thumbs[photo.id] ? <img src={thumbs[photo.id]} alt="" /> : <span className="album-tile-fallback">…</span>}
      </button>
    ));

  if (!open) return null;

  if (!signedIn) {
    return (
      <>
        <p className="muted">
          Connecte-toi avec Google pour ouvrir l’album. On te proposera ensuite de garder tes photos sur ton Google
          Drive, ou sur Mimom.
        </p>
        <Link to="/profile" className="btn btn-primary album-link-btn">
          Aller au Profil
        </Link>
      </>
    );
  }

  if (loading && !album) {
    return <p className="muted">Chargement de l’album…</p>;
  }

  if (!album?.canView) {
    return (
      <>
        <p className="muted">
          Le co-parent et les gardiens ne voient l’album que si un parent leur ouvre l’accès dans{' '}
          <Link to="/profile">Profil</Link>.
        </p>
        {error ? <p className="muted album-error">{error}</p> : null}
      </>
    );
  }

  const dragging = drag.x !== 0 || drag.y !== 0;
  const slideStyle =
    lightboxPhoto && dragging
      ? {
          transform: `translate3d(${drag.x}px, ${Math.max(0, drag.y)}px, 0)`,
          opacity: drag.y > 0 ? Math.max(0.35, 1 - drag.y / 420) : 1,
        }
      : undefined;

  return (
    <>
      <input
        ref={fileInput}
        className="sr-only"
        type="file"
        accept="image/*"
        multiple
        onChange={(e) => void onPickFiles(e.target.files)}
      />
      {!storageChoice && album.canUpload ? (
        <>
          <p className="muted">
            Proposition : garder les photos que tu ajoutes dans <strong>ton</strong> Google Drive. Tu en restes
            propriétaire. Mimom les prépare sans les garder. Seule la personne qui a ajouté une photo peut la
            supprimer. Les personnes qui ont accès à l’album les verront dans leur Google Drive (« Partagés avec
            moi »), pas dans Mimom.
          </p>
          <Button disabled={Boolean(busy)} onClick={() => void chooseStorage('drive')}>
            {busy === 'drive' ? 'Ouverture de Drive…' : 'Les garder sur mon Google Drive'}
          </Button>
          <Button tone="muted" disabled={Boolean(busy)} onClick={() => void chooseStorage('mimom')}>
            Les garder sur Mimom pour l’instant
          </Button>
        </>
      ) : (
        <p className="muted">
          {storageChoice === 'drive'
            ? 'Les photos que tu ajoutes restent dans ton Google Drive. Tu en restes propriétaire. Seule la personne qui a ajouté une photo peut la supprimer. Les photos Drive des autres sont dans Google Drive, « Partagés avec moi ».'
            : 'Les photos que tu ajoutes restent chiffrées sur Mimom. Seule la personne qui a ajouté une photo peut la supprimer.'}
        </p>
      )}
      {storageChoice && needsDrive ? (
        <Button disabled={Boolean(busy) || loading} onClick={() => void authorizeDrive()}>
          Autoriser Google Drive
        </Button>
      ) : null}
      {album.canUpload && storageChoice && !(storageChoice === 'drive' && needsDrive) ? (
        <Button disabled={Boolean(busy) || loading} onClick={() => fileInput.current?.click()}>
          {busy === 'upload' ? 'Envoi…' : 'Ajouter des photos'}
        </Button>
      ) : null}
      {driveAlbum?.webViewLink ? (
        <a className="btn btn-muted album-link-btn" href={driveAlbum.webViewLink} target="_blank" rel="noreferrer">
          Ouvrir mon dossier Drive
        </a>
      ) : null}
      {storageChoice === 'mimom' ? (
        <button type="button" className="linkish" onClick={() => void chooseStorage('drive')}>
          Passer les prochaines photos sur mon Google Drive
        </button>
      ) : null}
      {storageChoice === 'drive' ? (
        <button type="button" className="linkish" onClick={() => void chooseStorage('mimom')}>
          Garder les prochaines photos sur Mimom
        </button>
      ) : null}
      <label className="album-zoom">
        <span>Aperçus</span>
        <input
          type="range"
          min={ALBUM_THUMB_MIN}
          max={ALBUM_THUMB_MAX}
          value={thumbSize}
          onChange={(e) => {
            const next = Number.parseInt(e.target.value, 10);
            setThumbSize(next);
            writeAlbumThumbSize(next);
          }}
          aria-label="Taille des aperçus"
        />
      </label>
      <label className="check-inline">
        <input
          type="checkbox"
          checked={groupByDate}
          onChange={(e) => {
            setGroupByDate(e.target.checked);
            writeAlbumGroupByDate(e.target.checked);
          }}
        />
        Grouper par date
      </label>
      {loading ? <p className="muted">Actualisation…</p> : null}
      {error ? <p className="muted album-error">{error}</p> : null}
      {notice ? <p className="muted">{notice}</p> : null}
      {!loading && !needsDrive && photos.length === 0 ? <p className="muted">Aucune photo pour l’instant.</p> : null}
      {photos.length > 0 && groupByDate
        ? groups.map(([dateKey, items]) => (
            <section key={dateKey} className="album-day">
              <h3>{formatLongDate(dateKey)}</h3>
              <div className="album-masonry" style={{ columnWidth: `${thumbSize}px` }}>
                {renderTiles(items)}
              </div>
            </section>
          ))
        : photos.length > 0
          ? (
              <div className="album-masonry" style={{ columnWidth: `${thumbSize}px` }}>
                {renderTiles(photos)}
              </div>
            )
          : null}
      {lightboxPhoto
        ? createPortal(
            <div
              className="album-lightbox"
              role="dialog"
              aria-modal="true"
              aria-label={`Photo ${(lightboxIndex ?? 0) + 1} sur ${photos.length}`}>
              <div className="album-lightbox-bar">
                <button type="button" className="album-lightbox-icon" onClick={closeLightbox} aria-label="Fermer">
                  <X size={22} />
                </button>
                <span className="album-lightbox-count">
                  {(lightboxIndex ?? 0) + 1} / {photos.length}
                </span>
              </div>
              <div
                className="album-lightbox-stage"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}>
                <div className={`album-lightbox-slide${dragging ? ' dragging' : ''}`} style={slideStyle}>
                  {lightboxUrl ? (
                    <img src={lightboxUrl} alt="" draggable={false} />
                  ) : thumbs[lightboxPhoto.id] ? (
                    <img src={thumbs[lightboxPhoto.id]} alt="" draggable={false} />
                  ) : (
                    <p className="muted">Ouverture…</p>
                  )}
                </div>
                {photos.length > 1 ? (
                  <>
                    <button
                      type="button"
                      className="album-lightbox-nav prev"
                      disabled={(lightboxIndex ?? 0) <= 0}
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={() => goLightbox(-1)}
                      aria-label="Photo précédente">
                      <ChevronLeft size={28} />
                    </button>
                    <button
                      type="button"
                      className="album-lightbox-nav next"
                      disabled={(lightboxIndex ?? 0) >= photos.length - 1}
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={() => goLightbox(1)}
                      aria-label="Photo suivante">
                      <ChevronRight size={28} />
                    </button>
                  </>
                ) : null}
              </div>
              <div className="album-lightbox-footer">
                <p>{formatLongDate(localDateKey(lightboxPhoto.takenAt))}</p>
                {lightboxPhoto.canDelete ? (
                  <ConfirmDeleteButton
                    resetKey={lightboxPhoto.id}
                    disabled={Boolean(busy)}
                    idleLabel={busy === 'delete' ? 'Suppression…' : 'Supprimer'}
                    onConfirm={() => onDelete(lightboxPhoto)}
                  />
                ) : null}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

