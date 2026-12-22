import type { Settings } from "./settings-types.ts";

// The settings in `next` that differ from `current`: what a draft still has to save.
export function changedSettings(current: Settings, next: Settings): Partial<Settings> {
  return Object.fromEntries(Object.entries(next).filter(([key, value]) =>
    JSON.stringify(value) !== JSON.stringify(current[key as keyof Settings]))) as Partial<Settings>;
}
