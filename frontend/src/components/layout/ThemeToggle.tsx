import { Moon, Sun } from "@lucide/solid";
import { Button } from "~/components/ui/button";
import { theme, toggleTheme } from "~/state/theme";

export function ThemeToggle() {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={
        theme() === "dark" ? "Switch to light theme" : "Switch to dark theme"
      }
      title={theme() === "dark" ? "Light theme" : "Dark theme"}
      onClick={toggleTheme}
    >
      {theme() === "dark" ? <Sun /> : <Moon />}
    </Button>
  );
}
