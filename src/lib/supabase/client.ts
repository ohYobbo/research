import { createBrowserClient } from "@supabase/ssr";
import { getBrowserSupabasePublicEnv } from "./env";

export function createClient() {
  const { url, anonKey } = getBrowserSupabasePublicEnv();
  return createBrowserClient(url, anonKey);
}
