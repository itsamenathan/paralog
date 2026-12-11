// The Import command: copies dated Markdown files from a folder into the
// journal. Run it with `mise run import -- <folder> [--dry-run]`, or inside the
// Docker image with `docker compose exec paralog node import.mjs <folder>`.
import { importEntries } from "@/lib/journal/import";
import { importSkipDescriptions } from "@/lib/entry-import";

const usage = "Usage: import <source-folder> [--dry-run]\n\nCopies dated Markdown files (YYYY-MM-DD in the file name) from the source folder into the\njournal's Save format location. Originals are never changed. Days that already have an\nEntry are skipped. --dry-run reports what would happen without writing anything.";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const positional = args.filter((arg) => !arg.startsWith("--"));
const unknown = args.filter((arg) => arg.startsWith("--") && arg !== "--dry-run" && arg !== "--help");
if (args.includes("--help") || positional.length !== 1 || unknown.length > 0) {
  const problem = unknown.length > 0 ? `Unknown option ${unknown[0]}.\n\n` : "";
  process.stderr.write(`${problem}${usage}\n`);
  process.exit(args.includes("--help") ? 0 : 2);
}

try {
  const report = importEntries(positional[0], { dryRun });
  const verb = dryRun ? "Would import" : "Imported";
  const out = (line = "") => process.stdout.write(`${line}\n`);
  out(`${dryRun ? "Dry run: nothing was written. " : ""}Source: ${report.source}`);
  out(`Save format: ${report.saveFormat}`);
  out();
  for (const entry of report.imported) {
    out(`${verb}  ${entry.date}  ${entry.relativePath} -> ${entry.target}${entry.inPlace ? " (already at its Save format location; indexed in place)" : ""}`);
  }
  for (const skip of report.skipped) {
    out(`Skipped   ${skip.date ?? "          "}  ${skip.relativePath}: ${importSkipDescriptions[skip.reason]}`);
  }
  out();
  out(`${verb} ${report.imported.length} Entr${report.imported.length === 1 ? "y" : "ies"}.`);
  const reasons = new Map<string, number>();
  for (const skip of report.skipped) reasons.set(skip.reason, (reasons.get(skip.reason) ?? 0) + 1);
  out(`Skipped ${report.skipped.length} file${report.skipped.length === 1 ? "" : "s"}${reasons.size ? ` (${[...reasons].map(([reason, count]) => `${count} ${importSkipDescriptions[reason as keyof typeof importSkipDescriptions]}`).join("; ")})` : ""}.`);
  if (report.ignoredFiles > 0) out(`Ignored ${report.ignoredFiles} ${report.ignoredFiles === 1 ? "file that is" : "files that are"} not Markdown.`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
