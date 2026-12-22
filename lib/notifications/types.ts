export type NotificationRule = "always" | "empty";

export type NotificationSchedule = {
  id: string;
  enabled: boolean;
  time: string;
  weekdays: number[];
  rule: NotificationRule;
  title: string;
  body: string;
};

export const MAX_REMINDERS = 10;
export const MAX_REMINDER_TITLE = 80;
export const MAX_REMINDER_BODY = 200;

export const DEFAULT_REMINDER: Omit<NotificationSchedule, "id" | "enabled"> = {
  time: "22:00",
  weekdays: [0, 1, 2, 3, 4, 5, 6],
  rule: "always",
  title: "Time to journal",
  body: "Add a thought to today’s entry.",
};
