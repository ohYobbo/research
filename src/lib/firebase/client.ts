import { getApp, getApps, initializeApp, type FirebaseApp } from "firebase/app";
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getAuth,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  type Auth,
  type UserCredential,
} from "firebase/auth";
import { getBrowserFirebasePublicConfig } from "./env";

let cachedApp: FirebaseApp | null = null;

export function getFirebaseClientApp(): FirebaseApp {
  if (cachedApp) return cachedApp;
  const existing = getApps();
  if (existing.length > 0) {
    cachedApp = getApp();
    return cachedApp;
  }
  cachedApp = initializeApp(getBrowserFirebasePublicConfig());
  return cachedApp;
}

export function getFirebaseClientAuth(): Auth {
  return getAuth(getFirebaseClientApp());
}

/** 把 Firebase ID Token 换取服务端 HttpOnly Session Cookie，供 SSR 与 API Route 鉴权。 */
export async function createServerSession(idToken: string): Promise<void> {
  const res = await fetch("/api/auth/session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ idToken }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    const err = new Error(body?.error || "建立登录会话失败，请稍后重试") as Error & {
      code?: string;
    };
    err.code = "auth/session-failed";
    throw err;
  }
}

export async function clearServerSession(): Promise<void> {
  await fetch("/api/auth/session", { method: "DELETE" }).catch(() => {});
}

export async function signInWithEmail(
  email: string,
  password: string,
): Promise<UserCredential> {
  const auth = getFirebaseClientAuth();
  const cred = await signInWithEmailAndPassword(auth, email, password);
  const idToken = await cred.user.getIdToken();
  await createServerSession(idToken);
  return cred;
}

export async function registerWithEmail(
  email: string,
  password: string,
): Promise<UserCredential> {
  const auth = getFirebaseClientAuth();
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  const idToken = await cred.user.getIdToken();
  await createServerSession(idToken);
  return cred;
}

/**
 * Google 一键登录：仅用 signInWithPopup（避免 signInWithRedirect 跨站存储问题）。
 * 在 127.0.0.1 本地访问时自动归一化到 localhost（Firebase 授权域名不接受数字 IP）。
 */
export async function signInWithGoogle(): Promise<UserCredential | null> {
  if (typeof window !== "undefined") {
    const url = new URL(window.location.href);
    if (url.hostname === "127.0.0.1") {
      url.hostname = "localhost";
      window.location.replace(url.toString());
      return null;
    }
  }
  const auth = getFirebaseClientAuth();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const cred = await signInWithPopup(auth, provider);
  const idToken = await cred.user.getIdToken();
  await createServerSession(idToken);
  return cred;
}

export async function signOutAll(): Promise<void> {
  try {
    const auth = getFirebaseClientAuth();
    await firebaseSignOut(auth);
  } catch {
    // 若客户端 SDK 尚未初始化，仍继续清除服务端 Session Cookie
  }
  await clearServerSession();
}
