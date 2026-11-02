"use client";

import { brand } from "@/lib/brand";
import { createContext, useContext, useEffect, useSyncExternalStore } from "react";

type Theme = "dark" | "light";

interface ThemeContextValue {
  theme: Theme;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: "dark",
  setTheme: () => {},
});

const STORAGE_KEY = `${brand.name}-theme`;
const THEME_CHANGE_EVENT = `${brand.name}:theme`;
const DEFAULT_THEME: Theme = "dark";
let currentTheme: Theme = DEFAULT_THEME;

function subscribe(onChange: () => void) {
  window.addEventListener(THEME_CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(THEME_CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function readTheme(): Theme {
  try {
    return localStorage.getItem(STORAGE_KEY) === "light" ? "light" : DEFAULT_THEME;
  } catch {
    return currentTheme;
  }
}

function setTheme(theme: Theme) {
  currentTheme = theme;
  try { localStorage.setItem(STORAGE_KEY, theme); } catch {
    // Keep the theme available for this session when local storage is blocked.
  }
  window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
}

function serverTheme() { return DEFAULT_THEME; }

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const theme = useSyncExternalStore(subscribe, readTheme, serverTheme);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.classList.toggle("light", theme === "light");
  }, [theme]);

  return (
    <ThemeContext.Provider value={{ theme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
