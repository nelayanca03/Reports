import { initializeApp } from 'firebase/app';
import { ReCaptchaV3Provider, initializeAppCheck } from 'firebase/app-check';
import { GoogleAuthProvider, getAuth } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import { APP_CONFIG } from './config/appConfig';

const app = initializeApp(firebaseConfig);

const rawAppCheckSiteKey = (firebaseConfig.recaptchaSiteKey || '').trim();
const isValidRecaptchaSiteKey = /^6L[a-zA-Z0-9_-]{30,50}$/.test(rawAppCheckSiteKey);

if (typeof window !== 'undefined' && isValidRecaptchaSiteKey) {
  try {
    initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(rawAppCheckSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
  } catch (err) {
    console.warn('Firebase App Check initialization skipped:', err);
  }
}

function createFirestoreDb() {
  if (typeof window !== 'undefined') {
    try {
      return initializeFirestore(
        app,
        {
          localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager(),
          }),
        },
        firebaseConfig.firestoreDatabaseId
      );
    } catch (err) {
      console.warn('Firestore persistent local cache unavailable, falling back to default:', err);
    }
  }
  return getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

export const db = createFirestoreDb();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const BOOTSTRAPPED_ADMIN_EMAIL = APP_CONFIG.ownerEmail;

export function emailToAccountId(email: string): string {
  return email
    .trim()
    .toLowerCase()
    .replace(/@/g, '_at_')
    .replace(/\./g, '_dot_')
    .replace(/[^a-z0-9_-]/g, '_');
}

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
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function formatFriendlyFirestoreError(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as Partial<FirestoreErrorInfo>;
      const inner = typeof parsed.error === 'string' ? parsed.error : '';
      if (/Missing or insufficient permissions/i.test(inner)) {
        const detailParts: string[] = [];
        if (typeof parsed.operationType === 'string' && parsed.operationType) {
          detailParts.push(parsed.operationType);
        }
        if (typeof parsed.path === 'string' && parsed.path) {
          detailParts.push(parsed.path);
        }
        if (typeof parsed.authInfo?.email === 'string' && parsed.authInfo.email) {
          detailParts.push(`| ${parsed.authInfo.email}`);
        }
        const detailSuffix = detailParts.length > 0 ? ` [${detailParts.join(' ')}]` : '';
        return `Akses ditolak oleh aturan keamanan database${detailSuffix}. Pastikan Anda login dengan akun yang sesuai, lalu muat ulang halaman dan coba lagi.`;
      }
      if (/Quota exceeded/i.test(inner)) {
        return 'Kuota harian database tercapai. Silakan coba lagi besok atau tingkatkan paket Firebase.';
      }
      if (/offline|unavailable|network/i.test(inner)) {
        return 'Koneksi ke server terputus. Periksa jaringan internet Anda lalu coba lagi.';
      }
      if (inner) return inner;
    } catch {
      // Fallback to raw message below if JSON parse fails
    }
  }
  return raw;
}
