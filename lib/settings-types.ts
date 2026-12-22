import type { NotificationSchedule } from "./notifications/types";
import type { PropertyIcons } from "./property-icons";
import type { WidgetLayout } from "./widget-layout";
import type { WidgetSettings } from "./widget-settings";

export type EntryCursorPlacement = "after-properties" | "end";

export type JournalSettings = {
  saveFormat: string;
  template: string;
  widgetLayout: WidgetLayout;
  widgetSettings: WidgetSettings;
  propertyIcons: PropertyIcons;
  vimMode: boolean;
  entryCursorPlacement: EntryCursorPlacement;
  autoSave: boolean;
  autoLocation: boolean;
};

export type ReminderSettings = {
  notificationTimezone: string;
  notificationSchedules: NotificationSchedule[];
};

// Everything the Owner can set. The browser reads it whole and sends back only
// the settings it changes.
export type Settings = JournalSettings & ReminderSettings;
