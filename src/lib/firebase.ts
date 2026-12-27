import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

function normalizeLocalhostOnLoad(): void {
  if (typeof window === 'undefined') return;
  const current = new URL(window.location.href);
  if (current.hostname === '127.0.0.1') {
    current.hostname = 'localhost';
    window.location.replace(current.toString());
  }
}

normalizeLocalhostOnLoad();

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export { GoogleAuthProvider };

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: { providerId?: string | null; email?: string | null }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const u = auth.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: u?.uid,
      email: u?.email,
      emailVerified: u?.emailVerified,
      isAnonymous: u?.isAnonymous,
      tenantId: u?.tenantId,
      providerInfo:
        u?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) || [],
    },
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function formatActionError(fallback: string, err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code).toLowerCase()
      : '';
  const rawMsg = err instanceof Error ? err.message : String(err ?? '');
  const hay = `${code} ${rawMsg}`.toLowerCase();

  if (hay.includes('permission-denied') || hay.includes('missing or insufficient permissions')) {
    return `${fallback} (permission denied). Try signing out and back in, then retry.`;
  }
  if (hay.includes('unauthenticated')) {
    return `${fallback} Please sign in with Google and try again.`;
  }
  if (hay.includes('failed-precondition')) {
    return `${fallback} A required data index or condition is not ready yet.`;
  }
  if (hay.includes('resource-exhausted')) {
    return `${fallback} Usage limit reached for now. Please try again later.`;
  }
  if (hay.includes('unavailable') || hay.includes('offline') || hay.includes('auth/network-request-failed')) {
    return `${fallback} Unable to reach the server. Check your connection and try again.`;
  }
  if (hay.includes('auth/operation-not-allowed')) {
    return `${fallback} Google sign-in is not enabled right now.`;
  }
  if (hay.includes('auth/popup-blocked')) {
    return `${fallback} Your browser blocked the sign-in popup. Allow popups or open in a new tab.`;
  }
  if (hay.includes('auth/unauthorized-domain')) {
    return `${fallback} This domain is not authorized for sign-in yet.`;
  }
  return fallback;
}

export function getStandaloneUrl(): string {
  if (typeof window === 'undefined') return 'http://localhost:8080/';
  const standalone = new URL(window.location.href);
  if (standalone.hostname === '127.0.0.1') {
    standalone.hostname = 'localhost';
  }
  return standalone.toString();
}

export function isEmbeddedPreview(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

type FallbackListener = (url: string | null) => void;
const fallbackListeners = new Set<FallbackListener>();

export function onAuthFallbackChange(listener: FallbackListener): () => void {
  fallbackListeners.add(listener);
  return () => {
    fallbackListeners.delete(listener);
  };
}

function emitFallback(url: string | null): void {
  fallbackListeners.forEach((fn) => fn(url));
}

const POPUP_FALLBACK_CODES = new Set([
  'auth/popup-blocked',
  'auth/popup-closed-by-user',
  'auth/cancelled-popup-request',
  'auth/unauthorized-domain',
]);

export async function ensureSignedIn(): Promise<User | null> {
  if (typeof window !== 'undefined') {
    const standaloneUrl = new URL(window.location.href);
    if (standaloneUrl.hostname === '127.0.0.1') {
      standaloneUrl.hostname = 'localhost';
      window.location.replace(standaloneUrl.toString());
      return null;
    }
  }

  if (auth.currentUser) {
    emitFallback(null);
    return auth.currentUser;
  }

  if (isEmbeddedPreview()) {
    emitFallback(getStandaloneUrl());
  }

  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const result = await signInWithPopup(auth, provider);
    emitFallback(null);
    return result.user;
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    if (POPUP_FALLBACK_CODES.has(code) || isEmbeddedPreview()) {
      emitFallback(getStandaloneUrl());
      return null;
    }
    throw err;
  }
}

export async function signOutUser(): Promise<void> {
  await firebaseSignOut(auth);
}

export async function authedPost<T = Record<string, unknown>>(
  url: string,
  body: Record<string, unknown>
): Promise<T> {
  const user = auth.currentUser ?? (await ensureSignedIn());
  if (!user) {
    throw new Error('Sign in with Google to continue.');
  }
  const token = await user.getIdToken();
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  const data = (await resp.json().catch(() => null)) as
    | (T & { error?: string })
    | null;
  if (!resp.ok) {
    throw new Error(data?.error || `Request failed (${resp.status}).`);
  }
  return (data ?? {}) as T;
}

export function normalizeTimestamp(value: unknown): string {
  if (!value) return new Date(0).toISOString();
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return new Date(value).toISOString();
  if (typeof value === 'object') {
    const v = value as { toDate?: () => Date; seconds?: number; _seconds?: number };
    if (typeof v.toDate === 'function') {
      return v.toDate().toISOString();
    }
    if (typeof v.seconds === 'number') {
      return new Date(v.seconds * 1000).toISOString();
    }
    if (typeof v._seconds === 'number') {
      return new Date(v._seconds * 1000).toISOString();
    }
  }
  return new Date(0).toISOString();
}
