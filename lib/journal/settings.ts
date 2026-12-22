import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { settingsTable } from "@/lib/db/schema";
import { normalizeWidgetLayout } from "@/lib/widget-layout";
import { normalizeWidgetSettings } from "@/lib/widget-settings";
import { normalizePropertyIcons } from "@/lib/property-icons";
import type { JournalSettings } from "@/lib/settings-types";
import { validateSaveFormat } from "./path-format";

export const DEFAULT_SAVE_FORMAT = "YYYY/MM-MMMM/YYYY-MM-DD-dddd.md";

// How one setting is kept. `read` turns the stored text, if any, into a value
// and supplies the default. `accept` checks a value from the browser: it throws
// on one the Owner must correct, and gives undefined to keep what is stored.
type Setting<T> = {
  read: (stored: string | undefined) => T;
  accept: (value: unknown) => T | undefined;
  write: (value: T) => string;
};

const text = (fallback: string, accept: (value: string) => string | undefined = (value) => value): Setting<string> => ({
  read: (stored) => stored || fallback,
  accept: (value) => typeof value === "string" ? accept(value) : undefined,
  write: (value) => value,
});

const toggle = (fallback: boolean): Setting<boolean> => ({
  read: (stored) => stored ? stored === "true" : fallback,
  accept: (value) => typeof value === "boolean" ? value : undefined,
  write: String,
});

const choice = <T extends string>(fallback: T, options: readonly T[]): Setting<T> => {
  const accept = (value: unknown) => options.find((option) => option === value);
  return { read: (stored) => accept(stored) ?? fallback, accept, write: (value) => value };
};

function parsed(stored: string | undefined): unknown {
  if (!stored) return undefined;
  try { return JSON.parse(stored); } catch { return undefined; }
}

const json = <T>(normalize: (value: unknown) => T): Setting<T> => ({
  read: (stored) => normalize(parsed(stored)),
  accept: (value) => value && typeof value === "object" ? normalize(value) : undefined,
  write: (value) => JSON.stringify(value),
});

const DEFINITIONS: { [K in keyof JournalSettings]: Setting<JournalSettings[K]> } = {
  saveFormat: text(DEFAULT_SAVE_FORMAT, (value) => value.trim() ? validateSaveFormat(value.trim()) : undefined),
  template: text(""),
  widgetLayout: {
    ...json((value) => normalizeWidgetLayout(value)),
    // Journals from before Widget layouts kept the order and visibility apart.
    read: (stored) => stored ? normalizeWidgetLayout(parsed(stored)) : normalizeWidgetLayout(undefined, {
      providerOrder: parsed(storedValue("providerOrder")),
      showTagCloud: storedValue("showTagCloud") !== "false",
    }),
  },
  widgetSettings: json(normalizeWidgetSettings),
  propertyIcons: json(normalizePropertyIcons),
  vimMode: toggle(false),
  entryCursorPlacement: choice("end", ["after-properties", "end"]),
  autoSave: toggle(true),
  autoLocation: toggle(false),
};
const KEYS = Object.keys(DEFINITIONS) as (keyof JournalSettings)[];

function storedValue(key: string) {
  return db().select({ value: settingsTable.value }).from(settingsTable).where(eq(settingsTable.key, key)).get()?.value;
}

export function settings(): JournalSettings {
  return Object.fromEntries(KEYS.map((key) => [key, DEFINITIONS[key].read(storedValue(key))])) as JournalSettings;
}

export function updateSettings(values: Partial<Record<keyof JournalSettings, unknown>>) {
  // Everything is checked before anything is stored.
  const accepted = KEYS.flatMap((key) => {
    const definition = DEFINITIONS[key] as Setting<unknown>;
    const value = values[key] === undefined ? undefined : definition.accept(values[key]);
    return value === undefined ? [] : [{ key, value: definition.write(value) }];
  });
  for (const { key, value } of accepted) {
    db().insert(settingsTable).values({ key, value }).onConflictDoUpdate({ target: settingsTable.key, set: { value } }).run();
  }
  return settings();
}
