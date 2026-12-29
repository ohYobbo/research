import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getAuth, type Auth } from "firebase-admin/auth";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { cookies } from "next/headers";
import { getFirestoreDatabaseId, getGcpProjectId } from "./env";

/**
 * 服务端 Firebase Admin 单例（Auth + Firestore）与会话校验。
 *
 * 在 Cloud Run 上自动通过 Application Default Credentials (ADC) 认证，无需静态密钥。
 * 本地开发可通过 GOOGLE_APPLICATION_CREDENTIALS 或 `gcloud auth application-default login` 认证。
 */

export const SESSION_COOKIE_NAME = "__session";
/** Firebase Session Cookie 最长有效期 14 天 */
export const SESSION_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
export const SESSION_MAX_AGE_SECONDS = Math.floor(SESSION_MAX_AGE_MS / 1000);

export interface AuthUser {
  id: string;
  email: string | null;
  name?: string | null;
  emailVerified?: boolean;
}

let cachedApp: App | null = null;
let cachedDb: Firestore | null = null;

export function getAdminApp(): App {
  if (typeof window !== "undefined") {
    throw new Error("firebase-admin 禁止在浏览器环境中调用");
  }
  if (cachedApp) return cachedApp;
  const existing = getApps();
  if (existing.length > 0) {
    cachedApp = existing[0]!;
    return cachedApp;
  }

  const projectId = getGcpProjectId();
  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (serviceAccountJson) {
    cachedApp = initializeApp({
      credential: cert(JSON.parse(serviceAccountJson)),
      projectId,
    });
  } else {
    cachedApp = initializeApp({ projectId });
  }
  return cachedApp;
}

export function getAdminAuth(): Auth {
  return getAuth(getAdminApp());
}

export function getAdminDb(): Firestore {
  if (cachedDb) return cachedDb;
  cachedDb = getFirestore(getAdminApp(), getFirestoreDatabaseId());
  return cachedDb;
}

/**
 * 校验当前请求 Cookie 中的 Firebase Session Cookie。
 * 使用本地缓存的 Google 公钥验签 JWT（< 1ms，无远程 Auth 往返）。
 * 未登录或 Cookie 失效/过期均返回 null。
 */
export async function getServerUser(): Promise<AuthUser | null> {
  try {
    const cookieStore = await cookies();
    const sessionCookie = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (!sessionCookie) return null;

    const decoded = await getAdminAuth().verifySessionCookie(sessionCookie, false);
    return {
      id: decoded.uid,
      email: decoded.email ?? null,
      name: typeof decoded.name === "string" ? decoded.name : null,
      emailVerified: decoded.email_verified ?? false,
    };
  } catch {
    return null;
  }
}

/** 仅测试用：重置模块内缓存的单例 */
export function resetAdminCacheForTest(): void {
  cachedApp = null;
  cachedDb = null;
}
