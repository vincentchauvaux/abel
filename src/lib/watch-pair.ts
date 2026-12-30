import { clearAuthToken, readGoogleToken, SYNC_URL } from '@/lib/google';

export type WatchPairResult = { ok: true } | 'auth' | 'error' | 'rate_limit' | { error: string };

export async function confirmWatchPair(code: string): Promise<WatchPairResult> {
  const token = readGoogleToken();
  if (!token) return 'auth';
  try {
    const res = await fetch(`${SYNC_URL}/watch/pair/confirm`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ code: code.replace(/\s/g, '') }),
    });
    if (res.status === 401) {
      clearAuthToken();
      return 'auth';
    }
    if (res.status === 429) return 'rate_limit';
    if (!res.ok) {
      try {
        const body = (await res.json()) as { error?: string };
        if (body.error) return { error: body.error };
      } catch {
        /* ignore */
      }
      return 'error';
    }
    return { ok: true };
  } catch {
    return 'error';
  }
}

export const WATCH_PAIR_ERROR: Record<string, string> = {
  invalid_code: 'Le code doit contenir 6 chiffres.',
  expired: 'Ce code a expiré. Relance l’appairage sur la montre.',
  already_used: 'Ce code a déjà été utilisé.',
};
