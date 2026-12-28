"use client";

import { Sun, Moon, Monitor } from "lucide-react";
import { Tooltip } from "@/components/ui/tooltip";
import { useTheme, type Theme } from "@/lib/theme/theme-provider";

const cycle: Theme[] = ["light", "dark", "system"];

const icons: Record<Theme, React.ReactNode> = {
  light: <Sun size={16} />,
  dark: <Moon size={16} />,
  system: <Monitor size={16} />,
};

const labels: Record<Theme, string> = {
  light: "浅色模式",
  dark: "深色模式",
  system: "跟随系统",
};

export function ThemeToggle() {
  const { theme, setTheme, mounted } = useTheme();

  function handleClick() {
    const idx = cycle.indexOf(theme);
    setTheme(cycle[(idx + 1) % cycle.length]);
  }

  // 未挂载时渲染固定的 system 态，与服务端一致避免 hydration mismatch
  const display = mounted ? theme : "system";

  return (
    <Tooltip label={labels[display]}>
      <button
        type="button"
        onClick={handleClick}
        aria-label={labels[display]}
        className="pressable hit-44 relative rounded-full border border-hairline bg-canvas p-2 text-steel transition-colors hover:border-ink hover:text-ink"
      >
        {icons[display]}
      </button>
    </Tooltip>
  );
}
