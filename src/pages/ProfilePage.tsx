import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { X } from 'lucide-react';

import { AccordionSection } from '@/components/Accordion';
import { AlbumStoragePicker } from '@/components/AlbumStoragePicker';
import { ConfirmDeleteButton } from '@/components/ConfirmDeleteButton';
import { LegalFooter } from '@/components/LegalFooter';
import { Button, Field } from '@/components/ui';
import { ensureBaby, linkBabyUser } from '@/db/api';
import { useDb } from '@/db/DbProvider';
import { hasLegalConsent } from '@/lib/consent';
import {
  GOOGLE_CLIENT_CONSOLE_URL,
  GOOGLE_CLIENT_ID,
  GOOGLE_CREDENTIALS_URL,
  type GoogleUser,
  completeGoogleSignIn,
  readGoogleToken,
  readGoogleUser,
  renderGoogleButton,
  signOutGoogle,
} from '@/lib/google';
import { deleteRemoteAccount, downloadJson, exportLocalData, wipeLocalData } from '@/lib/privacy';
import { readAlbumStorageChoice, writeAlbumStorageChoice, type AlbumStorageChoice } from '@/lib/album';
import { driveErrorMessage, requestDriveToken } from '@/lib/google-drive';
import { LEGAL_ROUTES } from '@/lib/site';
import { shouldShowIosInstallHint } from '@/lib/pwa';
import {
  acceptInvite,
  cancelInvite,
  createInvite,
  declineInvite,
  fetchSharing,
  inviteRoleOf,
  INVITE_ERROR_LABEL,
  memberRoleTitle,
  removeGuardian,
  setMemberAlbumAccess,
  type InviteRole,
  type SharingMember,
  type SharingState,
} from '@/lib/sharing';
import { runSync, pullFromServer, subscribeSync, type SyncState } from '@/lib/sync';
import { confirmWatchPair, WATCH_PAIR_ERROR } from '@/lib/watch-pair';

const SYNC_LABEL: Record<SyncState, string> = {
  idle: 'Pas encore synchronisé',
  syncing: 'Synchronisation…',
  ok: '',
  auth: 'Session sync expirée',
  offline: 'Hors ligne — cache local, envoi dès que possible',
  error: 'Sync impossible pour le moment',
  rate_limit: 'Trop de requêtes — réessaie dans une minute',
};

function emailFontSize(email: string) {
  if (email.length > 32) return '0.68rem';
  if (email.length > 26) return '0.75rem';
  if (email.length > 20) return '0.82rem';
  return undefined;
}

function SharingPerson({
  member,
  onRemove,
  busy,
}: {
  member: SharingMember;
  onRemove?: () => void;
  busy?: boolean;
}) {
  const self = readGoogleUser();
  const picture = member.isYou ? member.picture || self?.picture : member.picture;
  const title = member.isYou
    ? member.name || self?.name || 'Vous'
    : member.name || member.email || member.label;
  return (
    <div className="google-user sharing-member">
      {picture ? (
        <img src={picture} alt="" referrerPolicy="no-referrer" />
      ) : (
        <span className="sharing-member-avatar" aria-hidden>
          {(title || '?').slice(0, 1).toUpperCase()}
        </span>
      )}
      <div>
        <strong>
          {title}
          {member.isYou ? ' (vous)' : ''}
        </strong>
        {member.email ? (
          <p className="muted google-user-email" style={{ fontSize: emailFontSize(member.email) }}>
            {member.email}
          </p>
        ) : null}
        <p className="muted sharing-member-role">{memberRoleTitle(member.role)}</p>
      </div>
      {onRemove ? (
        <ConfirmDeleteButton
          className="icon-btn"
          aria-label="Retirer le gardien"
          disabled={busy}
          idleLabel={<X size={18} aria-hidden />}
          confirmLabel={<X size={18} aria-hidden />}
          showTrashOnConfirm={false}
          onConfirm={() => onRemove()}
        />
      ) : null}
    </div>
  );
}

export function ProfilePage() {
  const { baby, refreshSharing } = useDb();
  const location = useLocation();
  const requestedSection = (location.state as { open?: string } | null)?.open ?? null;
  const [user, setUser] = useState<GoogleUser | null>(readGoogleUser);
  const [hasToken, setHasToken] = useState(() => Boolean(readGoogleToken()));
  const [googleError, setGoogleError] = useState('');
  const [syncState, setSyncState] = useState<SyncState>('idle');
  const [busy, setBusy] = useState('');
  const [openSection, setOpenSection] = useState<string | null>(requestedSection || 'google');
  const [albumChoice, setAlbumChoice] = useState<AlbumStorageChoice | null>(null);
  const [albumChoiceError, setAlbumChoiceError] = useState('');
  const [sharing, setSharing] = useState<SharingState | null>(null);
  const [sharingError, setSharingError] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [guardianEmail, setGuardianEmail] = useState('');
  const [watchCode, setWatchCode] = useState('');
  const [watchPairMessage, setWatchPairMessage] = useState('');
  const buttonHost = useRef<HTMLDivElement>(null);
  const babyIdRef = useRef(baby?.id);
  babyIdRef.current = baby?.id;
  const needsReconnect = Boolean(user && (!hasToken || syncState === 'auth'));
  const showSyncActions =
    !needsReconnect && (syncState === 'error' || syncState === 'offline' || syncState === 'rate_limit');

  const loadSharing = async () => {
    if (!readGoogleToken()) {
      setSharing(null);
      return;
    }
    const state = await fetchSharing();
    if (state === 'auth') {
      setSharingError('Session expirée.');
      return;
    }
    if (state === 'rate_limit') {
      setSharingError('Trop de requêtes — réessaie dans une minute.');
      return;
    }
    if (state === 'error' || 'error' in state) {
      setSharingError('Impossible de charger le partage pour le moment.');
      return;
    }
    setSharing(state);
    setSharingError('');
    await refreshSharing();
  };

  const toggleSection = (id: string) => {
    setOpenSection((prev) => (prev === id ? null : id));
  };

  const albumBabyId = sharing?.babyId || baby?.id || '';

  const chooseAlbumStorage = async (choice: AlbumStorageChoice) => {
    if (!albumBabyId) return;
    writeAlbumStorageChoice(albumBabyId, choice);
    setAlbumChoice(choice);
    setAlbumChoiceError('');
    if (choice !== 'drive') return;
    setBusy('drive');
    try {
      await requestDriveToken('consent');
    } catch (err) {
      setAlbumChoiceError(driveErrorMessage(err));
    } finally {
      setBusy('');
    }
  };

  useEffect(() => subscribeSync(setSyncState), []);

  useEffect(() => {
    if (requestedSection) setOpenSection(requestedSection);
  }, [requestedSection]);

  useEffect(() => {
    setAlbumChoice(albumBabyId ? readAlbumStorageChoice(albumBabyId) : null);
  }, [albumBabyId]);

  useEffect(() => {
    if (user && hasToken && !needsReconnect) {
      void loadSharing();
    } else {
      setSharing(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when auth state changes
  }, [user, hasToken, needsReconnect, baby?.id]);

  useEffect(() => {
    const received = sharing?.receivedInvites ?? [];
    if (!received.length) return;
    if (received.some((invite) => inviteRoleOf(invite) === 'member')) {
      setOpenSection('coparent');
    } else {
      setOpenSection('gardien');
    }
  }, [sharing?.pendingInvitesCount, sharing?.receivedInvites]);

  useEffect(() => {
    const onAuth = () => setHasToken(Boolean(readGoogleToken()));
    onAuth();
    window.addEventListener('abel-auth', onAuth);
    return () => window.removeEventListener('abel-auth', onAuth);
  }, [syncState]);

  useEffect(() => {
    const showButton = (!user || needsReconnect) && GOOGLE_CLIENT_ID && hasLegalConsent();
    if (!showButton || !buttonHost.current) return;
    delete buttonHost.current.dataset.abelGsi;
    setGoogleError('');
    renderGoogleButton(buttonHost.current, async (next, credential) => {
      if (!hasLegalConsent()) return;
      const synced = await completeGoogleSignIn(next, credential);
      setUser(next);
      setHasToken(synced);
      if (!synced) {
        setGoogleError('Connexion Google OK, mais la session sync a échoué. Réessaie.');
        return;
      }
      setGoogleError('');
      const id = babyIdRef.current;
      if (id) await linkBabyUser(id, next.sub);
      await runSync();
    }).catch(() => setGoogleError('Impossible de charger Google pour le moment.'));
  }, [user?.sub, needsReconnect]);

  const exportData = async () => {
    setBusy('export');
    try {
      const data = await exportLocalData();
      const stamp = new Date().toISOString().slice(0, 10);
      downloadJson(`mimom-export-${stamp}.json`, data);
    } finally {
      setBusy('');
    }
  };

  const wipeLocal = async () => {
    if (
      !window.confirm(
        'Effacer toutes les données sur cet appareil ? Cette action est irréversible localement. Les données sur le VPS restent tant que vous ne les supprimez pas aussi.',
      )
    ) {
      return;
    }
    setBusy('wipe');
    try {
      await wipeLocalData();
      await ensureBaby();
      setUser(null);
      setHasToken(false);
      window.location.hash = '#/';
      window.location.reload();
    } finally {
      setBusy('');
    }
  };

  const wipeRemote = async () => {
    const isShared = sharing?.role === 'member' || sharing?.role === 'guardian';
    if (
      !window.confirm(
        isShared
          ? 'Quitter le bébé partagé sur le VPS ? Les données restent accessibles pour les autres. Les données locales sur cet appareil ne seront pas effacées.'
          : 'Supprimer toutes les données du bébé sur le VPS pour tout le monde ? Les données locales sur cet appareil ne seront pas effacées automatiquement.',
      )
    ) {
      return;
    }
    setBusy('remote');
    try {
      const result = await deleteRemoteAccount();
      if (result === 'auth') {
        setHasToken(false);
        window.alert('Session expirée. Appuie sur le bouton Google ci-dessus puis réessaie.');
      } else if (result === 'error') {
        window.alert('Action impossible pour le moment.');
      } else if (typeof result === 'object' && result !== null && 'action' in result && result.action === 'left') {
        window.alert('Tu as quitté le bébé partagé.');
        await loadSharing();
      } else if (typeof result === 'object' && result !== null && 'action' in result) {
        window.alert('Données serveur supprimées.');
        await loadSharing();
      }
    } finally {
      setBusy('');
    }
  };

  const sendInvite = async (email: string, role: InviteRole, clear: () => void) => {
    if (!email.trim()) return;
    setBusy('invite');
    setSharingError('');
    try {
      const result = await createInvite(email.trim(), role);
      if (result === 'auth') {
        setSharingError('Session expirée.');
        return;
      }
      if (result === 'rate_limit') {
        setSharingError('Trop de requêtes — réessaie plus tard.');
        return;
      }
      if (result === 'error') {
        setSharingError('Invitation impossible pour le moment.');
        return;
      }
      if (typeof result === 'object' && 'error' in result) {
        setSharingError(INVITE_ERROR_LABEL[result.error] ?? 'Invitation impossible.');
        return;
      }
      clear();
      await loadSharing();
    } finally {
      setBusy('');
    }
  };

  const respondInvite = async (id: string, action: 'accept' | 'decline') => {
    setBusy(action);
    setSharingError('');
    try {
      const result = action === 'accept' ? await acceptInvite(id) : await declineInvite(id);
      if (result === 'auth') {
        setSharingError('Session expirée.');
        return;
      }
      if (result === 'rate_limit' || result === 'error') {
        setSharingError('Action impossible pour le moment.');
        return;
      }
      if (typeof result === 'object' && 'error' in result) {
        setSharingError(INVITE_ERROR_LABEL[result.error] ?? 'Action impossible.');
        return;
      }
      if (action === 'accept') {
        await pullFromServer();
        await runSync();
      }
      await loadSharing();
    } finally {
      setBusy('');
    }
  };

  const kickGuardian = async (userId: string) => {
    setBusy('remove');
    setSharingError('');
    try {
      const result = await removeGuardian(userId);
      if (result === 'auth') {
        setSharingError('Session expirée.');
        return;
      }
      if (result === 'rate_limit' || result === 'error') {
        setSharingError('Action impossible pour le moment.');
        return;
      }
      if (typeof result === 'object' && 'error' in result) {
        setSharingError(INVITE_ERROR_LABEL[result.error] ?? 'Action impossible.');
        return;
      }
      await loadSharing();
    } finally {
      setBusy('');
    }
  };

  const receivedCoparent = (sharing?.receivedInvites ?? []).filter((invite) => inviteRoleOf(invite) === 'member');
  const receivedGuardian = (sharing?.receivedInvites ?? []).filter((invite) => inviteRoleOf(invite) === 'guardian');
  const pendingCoparentInvites = (sharing?.sentInvites ?? []).filter(
    (row) => row.status === 'pending' && inviteRoleOf(row) === 'member',
  );
  const pendingGuardianInvites = (sharing?.sentInvites ?? []).filter(
    (row) => row.status === 'pending' && inviteRoleOf(row) === 'guardian',
  );
  const familyMembers = (sharing?.members ?? []).filter((row) => row.role === 'owner' || row.role === 'member');
  const guardians = (sharing?.members ?? []).filter((row) => row.role === 'guardian');
  const hasCoparent = familyMembers.some((row) => row.role === 'member');
  const canInviteCoparent = sharing?.role === 'owner' && !hasCoparent;
  const canInviteGuardian = sharing?.role === 'owner' || sharing?.role === 'member';
  const selfAlbumAccess =
    sharing?.role === 'owner' || Boolean(sharing?.members.find((row) => row.isYou)?.albumAccess);
  const canGrantAlbum = sharing?.role === 'owner' || (sharing?.role === 'member' && selfAlbumAccess);
  const sharingRoleLabel =
    sharing?.role === 'guardian' ? ' (gardien)' : sharing?.role === 'member' ? ' (co-parent)' : ' (propriétaire)';

  const canToggleAlbum = (member: SharingMember) => {
    if (!canGrantAlbum || member.role === 'owner' || member.isYou) return false;
    if (sharing?.role === 'owner') return member.role === 'member' || member.role === 'guardian';
    return member.role === 'guardian';
  };

  const confirmWatch = async () => {
    const code = watchCode.replace(/\s/g, '');
    if (!/^\d{6}$/.test(code)) {
      setWatchPairMessage('Saisis le code à 6 chiffres affiché sur la montre.');
      return;
    }
    setBusy('watch');
    setWatchPairMessage('');
    try {
      const result = await confirmWatchPair(code);
      if (result === 'auth') {
        setHasToken(false);
        setWatchPairMessage('Session expirée. Reconnecte-toi.');
        return;
      }
      if (result === 'rate_limit') {
        setWatchPairMessage('Trop de requêtes — réessaie dans une minute.');
        return;
      }
      if (result === 'error') {
        setWatchPairMessage('Appairage impossible pour le moment.');
        return;
      }
      if (typeof result === 'object' && 'error' in result) {
        setWatchPairMessage(WATCH_PAIR_ERROR[result.error] ?? 'Appairage impossible.');
        return;
      }
      setWatchCode('');
      setWatchPairMessage('Montre appairée. Elle va récupérer la session toute seule.');
    } finally {
      setBusy('');
    }
  };

  const toggleAlbumAccess = async (member: SharingMember) => {
    if (!member.userId || !canToggleAlbum(member)) return;
    setBusy('album');
    setSharingError('');
    try {
      const result = await setMemberAlbumAccess(member.userId, !member.albumAccess);
      if (result === 'auth') {
        setHasToken(false);
        setSharingError('Session expirée. Reconnecte-toi.');
        return;
      }
      if (result === 'rate_limit') {
        setSharingError('Trop de requêtes — réessaie dans une minute.');
        return;
      }
      if (result === 'error' || (result && typeof result === 'object' && 'error' in result)) {
        setSharingError('Impossible de modifier l’accès à l’album.');
        return;
      }
      await loadSharing();
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="screen">
      <h1>Profil</h1>
      <AccordionSection
        id="google"
        title="Compte Google"
        open={openSection === 'google'}
        onToggle={toggleSection}>
        {user ? (
          <>
            <div className="google-user">
              {user.picture ? <img src={user.picture} alt="" referrerPolicy="no-referrer" /> : null}
              <div>
                <strong>{user.name}</strong>
                <p className="muted google-user-email" style={{ fontSize: emailFontSize(user.email) }}>
                  {user.email}
                </p>
              </div>
            </div>
            {needsReconnect ? (
              <>
                <p className="muted">Reconnecte-toi pour synchroniser.</p>
                {hasLegalConsent() ? (
                  <div ref={buttonHost} className="google-btn-host" aria-label="Se reconnecter avec Google" />
                ) : (
                  <p className="muted">Accepte d’abord le bandeau d’information en bas de l’écran.</p>
                )}
                {googleError ? <p className="muted">{googleError}</p> : null}
              </>
            ) : (
              <>
                <p className="muted">
                  Tes données sont centralisées sur le VPS. L’appareil garde un cache pour le hors ligne.
                </p>
                {SYNC_LABEL[syncState] ? <p className="muted">{SYNC_LABEL[syncState]}</p> : null}
                {showSyncActions ? (
                  <>
                    <Button tone="muted" onClick={() => void runSync()}>
                      Synchroniser maintenant
                    </Button>
                    <Button
                      tone="muted"
                      disabled={busy !== ''}
                      onClick={async () => {
                        setBusy('pull');
                        try {
                          const ok = await pullFromServer();
                          if (!ok) setGoogleError('Rien à récupérer ou session expirée.');
                          else setGoogleError('');
                        } finally {
                          setBusy('');
                        }
                      }}>
                      {busy === 'pull' ? 'Récupération…' : 'Récupérer depuis le VPS'}
                    </Button>
                    {googleError ? <p className="muted">{googleError}</p> : null}
                  </>
                ) : null}
              </>
            )}
            <Button
              tone="muted"
              onClick={() => {
                signOutGoogle();
                setUser(null);
                setHasToken(false);
                if (baby) linkBabyUser(baby.id, null);
              }}>
              Se déconnecter
            </Button>
          </>
        ) : GOOGLE_CLIENT_ID ? (
          <>
            <p className="muted">
              Connecte-toi pour centraliser tétées et couches sur le VPS et les retrouver sur chaque appareil. En te
              connectant, tu acceptes la{' '}
              <Link to={LEGAL_ROUTES.privacy}>politique de confidentialité</Link> et les{' '}
              <Link to={LEGAL_ROUTES.cgu}>conditions d’utilisation</Link>.
            </p>
            {!hasLegalConsent() ? (
              <p className="muted">Accepte d’abord le bandeau d’information en bas de l’écran.</p>
            ) : (
              <div ref={buttonHost} className="google-btn-host" />
            )}
            {googleError ? <p className="muted">{googleError}</p> : null}
          </>
        ) : (
          <>
            <p className="muted">
              Pour activer la connexion, crée un identifiant client OAuth « Application Web » puis mets-le dans{' '}
              <code>VITE_GOOGLE_CLIENT_ID</code>.
            </p>
            <p>
              <a href={GOOGLE_CLIENT_CONSOLE_URL} target="_blank" rel="noreferrer">
                Créer le client OAuth
              </a>
            </p>
            <p>
              <a href={GOOGLE_CREDENTIALS_URL} target="_blank" rel="noreferrer">
                Identifiants Google Cloud
              </a>
            </p>
            <p className="muted">
              Origines autorisées : <code>https://mimom.be</code>, <code>https://www.mimom.be</code>,{' '}
              <code>https://vincentchauvaux.github.io</code> et <code>http://localhost:5173</code>.
            </p>
          </>
        )}
      </AccordionSection>
      <AccordionSection
        id="coparent"
        title="Co-parent"
        open={openSection === 'coparent'}
        onToggle={toggleSection}
        action={
          receivedCoparent.length ? (
            <span className="dash-notes-badge">{receivedCoparent.length} reçue(s)</span>
          ) : null
        }>
        {!user || needsReconnect ? (
          <p className="muted">Connecte-toi avec Google pour inviter un co-parent ou accepter une invitation.</p>
        ) : (
          <>
            {sharingError && openSection === 'coparent' ? <p className="muted">{sharingError}</p> : null}
            {receivedCoparent.length ? (
              <div className="sharing-block">
                <p className="goal-label">Invitations reçues</p>
                {receivedCoparent.map((invite) => (
                  <div key={invite.id} className="sharing-invite-card">
                    <p>
                      Invitation à suivre <strong>{invite.babyName}</strong> en co-parent
                    </p>
                    <div className="row">
                      <Button disabled={busy !== ''} onClick={() => void respondInvite(invite.id, 'accept')}>
                        Accepter
                      </Button>
                      <Button tone="muted" disabled={busy !== ''} onClick={() => void respondInvite(invite.id, 'decline')}>
                        Refuser
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
            {sharing?.babyId ? (
              <>
                <p className="muted">
                  Bébé partagé : <strong>{sharing.babyName}</strong>
                  {sharingRoleLabel}
                </p>
                {familyMembers.length ? (
                  <div className="sharing-block">
                    <p className="goal-label">Personnes avec accès</p>
                    {familyMembers.map((member, index) => (
                      <SharingPerson key={`${member.userId || member.email || index}`} member={member} />
                    ))}
                  </div>
                ) : null}
                {canInviteCoparent ? (
                  <div className="sharing-block">
                    <p className="goal-label">Inviter par e-mail Google</p>
                    <Field
                      label="E-mail du co-parent"
                      value={inviteEmail}
                      onChange={setInviteEmail}
                      placeholder="co-parent@exemple.com"
                      inputMode="text"
                    />
                    <p className="muted">
                      La personne doit se connecter avec ce compte Google. L’invitation apparaît dans son Profil.
                    </p>
                    <Button
                      disabled={busy !== '' || !inviteEmail.trim()}
                      onClick={() => void sendInvite(inviteEmail, 'member', () => setInviteEmail(''))}>
                      {busy === 'invite' ? 'Envoi…' : 'Envoyer l’invitation'}
                    </Button>
                  </div>
                ) : sharing?.role === 'owner' && hasCoparent ? (
                  <p className="muted">Ce bébé est déjà partagé avec un co-parent.</p>
                ) : null}
                {pendingCoparentInvites.length ? (
                  <div className="sharing-block">
                    <p className="goal-label">Invitations envoyées</p>
                    {pendingCoparentInvites.map((invite) => (
                      <div key={invite.id} className="sharing-invite-row">
                        <span className="muted sharing-invite-email">{invite.email}</span>
                        <ConfirmDeleteButton
                          className="icon-btn"
                          resetKey={invite.id}
                          aria-label="Annuler l’invitation"
                          disabled={busy !== ''}
                          idleLabel={<X size={18} aria-hidden />}
                          confirmLabel={<X size={18} aria-hidden />}
                          showTrashOnConfirm={false}
                          onConfirm={async () => {
                            setBusy('cancel');
                            await cancelInvite(invite.id);
                            await loadSharing();
                            setBusy('');
                          }}
                        />
                      </div>
                    ))}
                  </div>
                ) : null}
              </>
            ) : !receivedCoparent.length ? (
              <p className="muted">
                Synchronise d’abord un bébé depuis cette page, puis invite ton co-parent par son e-mail Google.
              </p>
            ) : null}
          </>
        )}
      </AccordionSection>
      <AccordionSection
        id="gardien"
        title="Gardien"
        open={openSection === 'gardien'}
        onToggle={toggleSection}
        action={
          receivedGuardian.length ? (
            <span className="dash-notes-badge">{receivedGuardian.length} reçue(s)</span>
          ) : null
        }>
        {!user || needsReconnect ? (
          <p className="muted">Connecte-toi avec Google pour inviter un gardien ou accepter une invitation.</p>
        ) : (
          <>
            {sharingError && openSection === 'gardien' ? <p className="muted">{sharingError}</p> : null}
            {receivedGuardian.length ? (
              <div className="sharing-block">
                <p className="goal-label">Invitations reçues</p>
                {receivedGuardian.map((invite) => (
                  <div key={invite.id} className="sharing-invite-card">
                    <p>
                      Invitation à garder <strong>{invite.babyName}</strong>
                    </p>
                    <p className="muted">Saisie des repas et couches, sans modifier la fiche Bébé.</p>
                    <div className="row">
                      <Button disabled={busy !== ''} onClick={() => void respondInvite(invite.id, 'accept')}>
                        Accepter
                      </Button>
                      <Button tone="muted" disabled={busy !== ''} onClick={() => void respondInvite(invite.id, 'decline')}>
                        Refuser
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
            {sharing?.babyId ? (
              <>
                {sharing.role === 'guardian' ? (
                  <p className="muted">
                    Tu es gardien de <strong>{sharing.babyName}</strong>. Tu peux noter des entrées, pas modifier
                    l’identité ni les objectifs.
                  </p>
                ) : (
                  <p className="muted">
                    Un gardien (nounou, grands-parents…) note les tétées et couches. Il ne peut pas changer la fiche
                    Bébé.
                  </p>
                )}
                {guardians.length ? (
                  <div className="sharing-block">
                    <p className="goal-label">Gardiens</p>
                    {guardians.map((member, index) => (
                      <SharingPerson
                        key={`${member.userId || member.email || index}`}
                        member={member}
                        busy={busy !== ''}
                        onRemove={
                          canInviteGuardian && !member.isYou ? () => void kickGuardian(member.userId) : undefined
                        }
                      />
                    ))}
                  </div>
                ) : null}
                {canInviteGuardian ? (
                  <div className="sharing-block">
                    <p className="goal-label">Inviter par e-mail Google</p>
                    <Field
                      label="E-mail du gardien"
                      value={guardianEmail}
                      onChange={setGuardianEmail}
                      placeholder="gardien@exemple.com"
                      inputMode="text"
                    />
                    <p className="muted">Jusqu’à 5 gardiens. Même compte Google que pour se connecter à Mimom.</p>
                    <Button
                      disabled={busy !== '' || !guardianEmail.trim()}
                      onClick={() => void sendInvite(guardianEmail, 'guardian', () => setGuardianEmail(''))}>
                      {busy === 'invite' ? 'Envoi…' : 'Envoyer l’invitation'}
                    </Button>
                  </div>
                ) : null}
                {pendingGuardianInvites.length > 0 && canInviteGuardian ? (
                  <div className="sharing-block">
                    <p className="goal-label">Invitations envoyées</p>
                    {pendingGuardianInvites.map((invite) => (
                      <div key={invite.id} className="sharing-invite-row">
                        <span className="muted sharing-invite-email">{invite.email}</span>
                        <ConfirmDeleteButton
                          className="icon-btn"
                          resetKey={invite.id}
                          aria-label="Annuler l’invitation"
                          disabled={busy !== ''}
                          idleLabel={<X size={18} aria-hidden />}
                          confirmLabel={<X size={18} aria-hidden />}
                          showTrashOnConfirm={false}
                          onConfirm={async () => {
                            setBusy('cancel');
                            await cancelInvite(invite.id);
                            await loadSharing();
                            setBusy('');
                          }}
                        />
                      </div>
                    ))}
                  </div>
                ) : null}
              </>
            ) : !receivedGuardian.length ? (
              <p className="muted">
                Synchronise d’abord un bébé, puis invite un gardien par son e-mail Google.
              </p>
            ) : null}
          </>
        )}
      </AccordionSection>
      <AccordionSection
        id="album-access"
        title="Accès à l’album"
        open={openSection === 'album-access'}
        onToggle={toggleSection}>
        {!user || needsReconnect ? (
          <p className="muted">Connecte-toi avec Google pour gérer l’album photos.</p>
        ) : sharing?.role === 'guardian' ? (
          <>
            <p className="muted">
              {selfAlbumAccess
                ? 'Un parent t’a ouvert l’album. Tu peux voir et ajouter des photos dans Bébé.'
                : 'Tu n’as pas accès à l’album. Un parent peut te l’ouvrir depuis son Profil.'}
            </p>
            {selfAlbumAccess && albumBabyId ? (
              <>
                <AlbumStoragePicker
                  value={albumChoice}
                  disabled={busy !== ''}
                  onChoose={(choice) => void chooseAlbumStorage(choice)}
                />
                {albumChoiceError ? <p className="muted album-error">{albumChoiceError}</p> : null}
              </>
            ) : null}
          </>
        ) : !sharing?.babyId ? (
          <p className="muted">Synchronise d’abord un bébé, puis ouvre l’album au co-parent ou aux gardiens.</p>
        ) : (
          <>
            <p className="muted">
              Chaque personne choisit où ranger <strong>ses</strong> prochaines photos. Google Drive : elle en reste
              propriétaire, Mimom ne les garde pas. Mimom : photos chiffrées sur le serveur. Les photos déjà ajoutées
              restent où elles sont.
            </p>
            <AlbumStoragePicker
              value={albumChoice}
              disabled={busy !== ''}
              onChoose={(choice) => void chooseAlbumStorage(choice)}
            />
            {albumChoiceError ? <p className="muted album-error">{albumChoiceError}</p> : null}
            <p className="muted">
              Le propriétaire voit toujours l’album. Coche le co-parent ou un gardien pour lui ouvrir l’accès. Les
              dossiers Drive sont alors partagés en lecture seule. Le partage est donné ou retiré quand la personne qui
              a ajouté les photos rouvre l’album. Dans Mimom, chacun voit ses propres photos Drive ; celles des autres
              sont dans Google Drive, « Partagés avec moi ».
            </p>
            {sharingError && openSection === 'album-access' ? <p className="muted">{sharingError}</p> : null}
            <div className="sharing-block">
              {(sharing.members ?? []).map((member, index) => (
                <label key={`${member.userId || member.email || index}`} className="check-inline album-access-row">
                  <input
                    type="checkbox"
                    checked={member.role === 'owner' || Boolean(member.albumAccess)}
                    disabled={!canToggleAlbum(member) || busy !== ''}
                    onChange={() => void toggleAlbumAccess(member)}
                  />
                  <span>
                    {member.name || member.email || member.label}
                    {member.isYou ? ' (vous)' : ''}
                    {' · '}
                    {memberRoleTitle(member.role)}
                    {member.role === 'owner' ? ' — toujours' : ''}
                  </span>
                </label>
              ))}
            </div>
          </>
        )}
      </AccordionSection>
      <AccordionSection
        id="watch"
        title="Montre"
        open={openSection === 'watch'}
        onToggle={toggleSection}>
        {!user || needsReconnect ? (
          <p className="muted">Connecte-toi avec Google pour appairer une montre Wear OS.</p>
        ) : (
          <>
            <p className="muted">
              Sur la montre, ouvre Mimom : un code à 6 chiffres s’affiche. Saisis-le ici. La montre reçoit
              une session Mimom, sans retaper le compte Google.
            </p>
            <Field
              label="Code montre"
              value={watchCode}
              onChange={setWatchCode}
              placeholder="123456"
              inputMode="numeric"
            />
            <Button tone="primary" disabled={busy !== ''} onClick={() => void confirmWatch()}>
              {busy === 'watch' ? 'Appairage…' : 'Appairer la montre'}
            </Button>
            {watchPairMessage ? <p className="muted">{watchPairMessage}</p> : null}
          </>
        )}
      </AccordionSection>
      <AccordionSection
        id="rgpd"
        title="Données et droits (RGPD)"
        open={openSection === 'rgpd'}
        onToggle={toggleSection}>
        <p className="muted">Export JSON, effacement local ou suppression sur le serveur de sync.</p>
        <Button tone="muted" disabled={busy !== ''} onClick={() => void exportData()}>
          {busy === 'export' ? 'Export…' : 'Exporter mes données'}
        </Button>
        <Button tone="muted" disabled={busy !== ''} onClick={() => void wipeLocal()}>
          {busy === 'wipe' ? 'Effacement…' : 'Effacer les données sur cet appareil'}
        </Button>
        {user ? (
          <Button tone="danger" disabled={busy !== '' || needsReconnect} onClick={() => void wipeRemote()}>
            {busy === 'remote'
              ? 'Traitement…'
              : sharing?.role === 'member' || sharing?.role === 'guardian'
                ? 'Quitter le bébé partagé (VPS)'
                : 'Supprimer le bébé sur le VPS'}
          </Button>
        ) : null}
      </AccordionSection>
      <AccordionSection
        id="legal"
        title="Informations légales"
        open={openSection === 'legal'}
        onToggle={toggleSection}>
        <p className="muted">
          Mimom n’est pas un dispositif médical.{' '}
          <Link to={LEGAL_ROUTES.medical}>Avertissement santé</Link>.
        </p>
        <LegalFooter />
      </AccordionSection>
      <AccordionSection id="about" title="Sync et hors ligne" open={openSection === 'about'} onToggle={toggleSection}>
        <p className="muted">
          L’app marche hors ligne. Dès qu’il y a du réseau et un compte Google, Mimom envoie les données vers mimom.be
          (France, OVH).
        </p>
        {shouldShowIosInstallHint() ? (
          <p className="muted">Pour l’installer sur l’iPhone : Partager → Sur l’écran d’accueil.</p>
        ) : null}
      </AccordionSection>
    </div>
  );
}
