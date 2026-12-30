import { errorKind } from '../../shared/errorKind';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { auth, googleProvider } from '../lib/firebase';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  initials: string;
  photoURL?: string;
}

export interface ActiveAccountInfo {
  displayName: string;
  shortLabel: string;
  email?: string;
  initials: string;
  scopeName: string;
  photoURL?: string;
  isPilot: boolean;
}

export type AuthStatus =
  | { state: 'checking' }
  | { state: 'unavailable'; message?: string }
  | { state: 'anonymous' }
  | { state: 'disabled' }
  | { state: 'authenticated'; user: AuthUser; emailVerified: boolean };

export const AUTH_CHANGED_EVENT = 'vorkei:auth-changed';

function computeInitials(name: string, email: string): string {
  const source = name.trim() || email.trim() || 'VK';
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function mapFirebaseUser(user: User): AuthUser {
  const email = user.email ?? '';
  const name = user.displayName?.trim() || email.split('@')[0] || 'Používateľ';
  return {
    id: user.uid,
    email,
    name,
    initials: computeInitials(name, email),
    photoURL: user.photoURL ?? undefined,
  };
}

export function subscribeAuthState(callback: (status: AuthStatus) => void): () => void {
  return onAuthStateChanged(
    auth,
    user => {
      if (!user) {
        callback({ state: 'anonymous' });
        return;
      }
      callback({
        state: 'authenticated',
        user: mapFirebaseUser(user),
        emailVerified: user.emailVerified,
      });
    },
    error => {
      console.error('Firebase Auth listener error:', errorKind(error));
      callback({
        state: 'unavailable',
        message: 'Nepodarilo sa overiť prihlásenie. Obnovte stránku a skúste to znova.',
      });
    },
  );
}

export async function signInWithGoogle(): Promise<
  { ok: true; user: AuthUser } | { ok: false; message: string }
> {
  try {
    const credential = await signInWithPopup(auth, googleProvider);
    window.dispatchEvent(new CustomEvent(AUTH_CHANGED_EVENT));
    return { ok: true, user: mapFirebaseUser(credential.user) };
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return { ok: false, message: 'Prihlásenie bolo zrušené.' };
    }
    if (code === 'auth/popup-blocked') {
      return {
        ok: false,
        message: 'Prehliadač zablokoval vyskakovacie okno. Povoľte pop-up okná pre túto stránku.',
      };
    }
    if (code === 'auth/unauthorized-domain') {
      return {
        ok: false,
        message:
          'Na tejto adrese ešte prihlásenie nie je povolené. Ak appku spravuješ, pridaj ju vo Firebase medzi autorizované domény.',
      };
    }
    if (code === 'auth/network-request-failed') {
      return { ok: false, message: 'Chyba pripojenia. Skontrolujte internet a skúste znova.' };
    }
    return { ok: false, message: 'Prihlásenie cez Google sa nepodarilo. Skúste to znova.' };
  }
}

export async function signOutAccount(): Promise<void> {
  await signOut(auth);
  window.dispatchEvent(new CustomEvent(AUTH_CHANGED_EVENT));
}

/** Calls our API as the signed-in account and refreshes an expired ID token once. */
export async function fetchWithIdToken(url: string, init: RequestInit): Promise<Response> {
  const send = async (forceRefresh: boolean) => {
    const headers = new Headers(init.headers);
    const token = await auth.currentUser?.getIdToken(forceRefresh);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    return fetch(url, { ...init, headers });
  };
  const response = await send(false);
  return response.status === 401 && auth.currentUser ? send(true) : response;
}
