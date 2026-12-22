import { db } from "@/lib/db";
import { settings, updateSettings } from "@/lib/journal/settings";
import { notificationSettings, updateNotificationSettings } from "@/lib/notifications/settings";
import type { Settings } from "@/lib/settings-types";

export const allSettings = (): Settings => ({ ...settings(), ...notificationSettings() });

// Saves the supplied settings and leaves the rest alone. One that is refused
// throws, and then none of them are saved.
export function saveSettings(values: Partial<Record<keyof Settings, unknown>>): Settings {
  return db().transaction(() => {
    updateSettings(values);
    updateNotificationSettings(values);
    return allSettings();
  });
}
