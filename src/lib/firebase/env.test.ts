import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_FIRESTORE_DATABASE_ID,
  DEFAULT_GCP_PROJECT_ID,
  getBrowserFirebasePublicConfig,
  getFirestoreDatabaseId,
  getGcpProjectId,
  getGcsBucketName,
  getServerFirebasePublicEnv,
} from "./env";

const ENV_KEYS = [
  "GCP_PROJECT_ID",
  "GOOGLE_CLOUD_PROJECT",
  "FIRESTORE_DATABASE_ID",
  "GCS_DOCUMENTS_BUCKET",
  "NEXT_PUBLIC_FIREBASE_API_KEY",
  "NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN",
  "NEXT_PUBLIC_FIREBASE_PROJECT_ID",
  "NEXT_PUBLIC_FIREBASE_APP_ID",
  "NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET",
  "NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID",
  "NEXT_PUBLIC_FIREBASE_DATABASE_ID",
] as const;

describe("firebase env helpers", () => {
  const backup: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      backup[key] = process.env[key];
      delete process.env[key];
    }
    if (typeof window !== "undefined") {
      delete window.__FIREBASE_ENV__;
    }
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (backup[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = backup[key];
      }
    }
    if (typeof window !== "undefined") {
      delete window.__FIREBASE_ENV__;
    }
  });

  it("reads runtime NEXT_PUBLIC_FIREBASE_* values on the server dynamically", () => {
    process.env.NEXT_PUBLIC_FIREBASE_API_KEY = "  api-key-runtime  ";
    process.env.NEXT_PUBLIC_FIREBASE_APP_ID = "  1:123:web:abc  ";
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = "my-proj";
    process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN = "my-proj.firebaseapp.com";
    process.env.FIRESTORE_DATABASE_ID = "custom-db";

    expect(getServerFirebasePublicEnv()).toEqual({
      apiKey: "api-key-runtime",
      appId: "1:123:web:abc",
      projectId: "my-proj",
      authDomain: "my-proj.firebaseapp.com",
      firestoreDatabaseId: "custom-db",
    });
    expect(getGcpProjectId()).toBe("my-proj");
    expect(getFirestoreDatabaseId()).toBe("custom-db");
    expect(getGcsBucketName()).toBe("my-proj-documents");
  });

  it("falls back to defaults when optional env vars are unset", () => {
    expect(getGcpProjectId()).toBe(DEFAULT_GCP_PROJECT_ID);
    expect(getFirestoreDatabaseId()).toBe(DEFAULT_FIRESTORE_DATABASE_ID);
    expect(getGcsBucketName()).toBe(`${DEFAULT_GCP_PROJECT_ID}-documents`);
  });

  it("reads window.__FIREBASE_ENV__ in browser when build-time env is absent", () => {
    const prevWindow = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      value: {
        __FIREBASE_ENV__: {
          apiKey: "injected-key",
          appId: "injected-app-id",
          projectId: "injected-proj",
          authDomain: "injected-proj.firebaseapp.com",
          firestoreDatabaseId: "research-db",
        },
      },
      configurable: true,
      writable: true,
    });

    try {
      expect(getBrowserFirebasePublicConfig()).toEqual({
        apiKey: "injected-key",
        appId: "injected-app-id",
        projectId: "injected-proj",
        authDomain: "injected-proj.firebaseapp.com",
        firestoreDatabaseId: "research-db",
      });
    } finally {
      Object.defineProperty(globalThis, "window", {
        value: prevWindow,
        configurable: true,
        writable: true,
      });
    }
  });

  it("throws auth/missing-client-config when apiKey or appId is missing", () => {
    let caught: unknown;
    try {
      getBrowserFirebasePublicConfig();
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as { code?: string }).code).toBe("auth/missing-client-config");
  });
});
