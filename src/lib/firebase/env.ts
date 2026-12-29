/**
 * Firebase Web 客户端与 GCP 服务端配置读取。
 *
 * 与原先的 supabase/env.ts 对齐：支持构建期 NEXT_PUBLIC_*、服务端运行时注入
 * window.__FIREBASE_ENV__，以及本地 firebase-applet-config.json（若有），
 * 保证同一份 Docker 镜像无需在构建期写死配置即可在 Cloud Run 正常运行。
 */

export interface FirebasePublicConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  firestoreDatabaseId?: string;
}

declare global {
  interface Window {
    __FIREBASE_ENV__?: Partial<FirebasePublicConfig>;
  }
}

export const DEFAULT_GCP_PROJECT_ID = "ai-research-519108";
export const DEFAULT_FIRESTORE_DATABASE_ID = "research-db";

export function getGcpProjectId(): string {
  return (
    process.env.GCP_PROJECT_ID?.trim() ||
    process.env.GOOGLE_CLOUD_PROJECT?.trim() ||
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() ||
    DEFAULT_GCP_PROJECT_ID
  );
}

export function getFirestoreDatabaseId(): string {
  return (
    process.env.FIRESTORE_DATABASE_ID?.trim() ||
    process.env.NEXT_PUBLIC_FIREBASE_DATABASE_ID?.trim() ||
    DEFAULT_FIRESTORE_DATABASE_ID
  );
}

export function getGcsBucketName(): string {
  return (
    process.env.GCS_DOCUMENTS_BUCKET?.trim() ||
    `${getGcpProjectId()}-documents`
  );
}

export function getServerFirebasePublicEnv(): Partial<FirebasePublicConfig> {
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() || getGcpProjectId();
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim() || "";
  const authDomain =
    process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN?.trim() ||
    (projectId ? `${projectId}.firebaseapp.com` : "");
  const appId = process.env.NEXT_PUBLIC_FIREBASE_APP_ID?.trim() || "";
  const storageBucket = process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET?.trim() || undefined;
  const messagingSenderId =
    process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID?.trim() || undefined;
  const firestoreDatabaseId = getFirestoreDatabaseId();

  return {
    apiKey,
    authDomain,
    projectId,
    appId,
    ...(storageBucket ? { storageBucket } : {}),
    ...(messagingSenderId ? { messagingSenderId } : {}),
    firestoreDatabaseId,
  };
}

export function getBrowserFirebasePublicConfig(): FirebasePublicConfig {
  const injected = typeof window !== "undefined" ? window.__FIREBASE_ENV__ : undefined;
  const apiKey = injected?.apiKey || process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "";
  const projectId =
    injected?.projectId ||
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||
    DEFAULT_GCP_PROJECT_ID;
  const authDomain =
    injected?.authDomain ||
    process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ||
    `${projectId}.firebaseapp.com`;
  const appId = injected?.appId || process.env.NEXT_PUBLIC_FIREBASE_APP_ID || "";
  const storageBucket =
    injected?.storageBucket || process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || undefined;
  const messagingSenderId =
    injected?.messagingSenderId ||
    process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ||
    undefined;
  const firestoreDatabaseId =
    injected?.firestoreDatabaseId ||
    process.env.NEXT_PUBLIC_FIREBASE_DATABASE_ID ||
    DEFAULT_FIRESTORE_DATABASE_ID;

  if (!apiKey || !appId) {
    throw new Error(
      "缺少 Firebase 前端配置（NEXT_PUBLIC_FIREBASE_API_KEY / NEXT_PUBLIC_FIREBASE_APP_ID）",
    );
  }

  return {
    apiKey,
    authDomain,
    projectId,
    appId,
    ...(storageBucket ? { storageBucket } : {}),
    ...(messagingSenderId ? { messagingSenderId } : {}),
    firestoreDatabaseId,
  };
}
