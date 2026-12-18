import { useEffect, useState } from "react";
import { Sun, Moon } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { themeStore } from "@/lib/themeStore";
import { cn } from "@/lib/utils";

interface ThemeSwitchProps {
  compact?: boolean;
  className?: string;
}

export function ThemeSwitch({ compact = false, className }: ThemeSwitchProps) {
  const [isDark, setIsDark] = useState(() => themeStore.getTheme() === "dark");

  useEffect(() => {
    setIsDark(themeStore.getTheme() === "dark");
    return themeStore.subscribe((theme) => setIsDark(theme === "dark"));
  }, []);

  const setDark = (dark: boolean) => {
    themeStore.setTheme(dark ? "dark" : "light");
  };

  return (
    <div
      className={cn(
        "inline-flex items-center gap-1.5 rounded-xl border border-border bg-background/80 px-2 py-1 shadow-2xs",
        compact && "gap-1 px-1.5 py-1",
        className,
      )}
    >
      <button
        type="button"
        onClick={() => setDark(false)}
        aria-label="Mode Terang"
        title="Mode Terang"
        className={cn(
          "flex size-4 items-center justify-center rounded-sm transition-colors cursor-pointer",
          isDark ? "text-muted-foreground hover:text-foreground" : "text-amber-500",
        )}
      >
        <Sun className="size-3.5" />
      </button>

      <Switch
        size={compact ? "sm" : "default"}
        checked={isDark}
        onCheckedChange={setDark}
        aria-label={isDark ? "Matikan mode gelap" : "Aktifkan mode gelap"}
      />

      <button
        type="button"
        onClick={() => setDark(true)}
        aria-label="Mode Gelap"
        title="Mode Gelap"
        className={cn(
          "flex size-4 items-center justify-center rounded-sm transition-colors cursor-pointer",
          isDark ? "text-blue-400" : "text-muted-foreground hover:text-foreground",
        )}
      >
        <Moon className="size-3.5" />
      </button>
    </div>
  );
}
