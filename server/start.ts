// Starts OpenTelemetry before anything else so the first requests and startup logs are captured.
import "./telemetry";
import { migrateDatabase } from "@/lib/db";
import { prepareJournalIndex } from "@/lib/journal/discovery";
import { startNotificationScheduler } from "@/lib/notifications";

// Runs once, before the first request is answered.
export function start() {
  migrateDatabase();
  // Rebuilds an empty index from the Markdown files and logs dated files that are not in the journal.
  prepareJournalIndex();
  startNotificationScheduler();
}
