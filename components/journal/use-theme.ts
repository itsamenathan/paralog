import { useCallback, useState } from "react";

// index.html applies the saved theme, or else the device's, before the first
// paint. Only a choice made here is saved, so a journal whose Owner never chose
// keeps following the device.
export function useTheme() {
  const [dark, setDarkState] = useState(() => document.documentElement.dataset.theme === "dark");

  const setDark = useCallback((next: boolean) => {
    const theme = next ? "dark" : "light";
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem("paralog-theme", theme); } catch { /* Not remembered. */ }
    setDarkState(next);
  }, []);

  return { dark, setDark };
}
