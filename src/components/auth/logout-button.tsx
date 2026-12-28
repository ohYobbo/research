"use client";

import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export function LogoutButton() {
  const router = useRouter();

  async function handleLogout() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  return (
    <button
      type="button"
      onClick={handleLogout}
      className="rounded-full border border-hairline bg-canvas px-3.5 py-1.5 text-sm text-steel transition-colors hover:border-ink hover:text-ink"
    >
      退出登录
    </button>
  );
}
