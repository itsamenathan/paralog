// The service worker, built to /sw.js. That address never changes: it is where
// devices with Paralog installed look for updates.
import { serveOffline } from "./serve-offline";
import { showReminders } from "./reminders";

// The built scripts and stylesheets, listed by the build (see vite.config.ts).
declare const PARALOG_APP_FILES: string[];
declare const self: ServiceWorkerGlobalScope;

serveOffline(self, PARALOG_APP_FILES);
showReminders(self);
