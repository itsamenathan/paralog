import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "vite-plus/test";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { entryMap, mergeCalendarEntries } from "../../lib/calendar-entries.ts";
import { exitEmptyMarkdownBlock, externalDocumentChange } from "../../lib/editor/commands.ts";
import { entryHistory, finishOpeningEntry, openEntry } from "../../lib/editor/open-entry.ts";
import { redo, undo } from "@codemirror/commands";
import { toggleInlineMarkupSpec, toggleLinkSpec, wrapSelectionSpec } from "../../lib/editor/markup.ts";
import { addNonOverlappingPreviewRange } from "../../lib/editor/live-preview/decorations.ts";
import { mapPointerAnchor } from "../../lib/editor/live-preview/dom-position.ts";
import { collectLivePreviewNodes, frontMatterEndLine } from "../../lib/editor/live-preview/syntax.ts";
import { moveLivePreviewVertically } from "../../lib/editor/live-preview/vertical-motion.ts";
import { markdownBody, propertyBlock, setLocationFrontMatter } from "../../lib/front-matter.ts";
import { frontMatterPropertyNames } from "../../lib/property-icons.ts";
import { ownWordCount } from "../../lib/own-words.ts";
import { renderEntryPath, resolveEntryPath, validateSaveFormat } from "../../lib/journal/path-format.ts";
import { revisionChanges } from "../../lib/journal/revision-diff.ts";
import { calculateWritingStats, searchJournalDocuments, selectRandomMemory } from "../../lib/journal/insight-calculations.ts";
import { entryOutline, mentions, mentionBeingTyped } from "../../lib/entry-text.ts";
import { localClock, notificationDue } from "../../lib/notifications/clock.ts";
import { cleanSchedule, validTimezone } from "../../lib/notifications/validation.ts";
import { attachmentFileUrl, attachmentMarkdown, attachmentPathFromUrl, attachmentReferencesInMarkdown, normalizeAttachmentPath } from "../../lib/attachment-links.ts";
import { entryNeedsContentIndex } from "../../lib/content-index-state.ts";
import { entryFileDate, preferredEntryFile } from "../../lib/entry-files.ts";
import { planImport } from "../../lib/entry-import.ts";
import { isRealDate } from "../../lib/iso-date.ts";
import { clearLoginFailures, LOGIN_FAILURE_LIMIT, LOGIN_WINDOW_MS, loginClient, loginRetryAfter, recordLoginFailure } from "../../lib/login-throttle.ts";
import { writeFileAtomic } from "../../lib/atomic-file.ts";
import { issueSessionToken, SESSION_MAX_AGE_SECONDS, verifySessionToken } from "../../lib/session-token.ts";
import { newPending, oidcFingerprint, oidcSetupFromEnv, openPending, redirectUri, safeReturnTo, sealPending, secureCookies } from "../../lib/oidc.ts";
import { indexedJournalReferences } from "../../lib/entry-journal-references.ts";
import { createOverlayStack } from "../../lib/overlay-stack.ts";
import { displayDate } from "../../lib/iso-date.ts";

test("attachment paths accept supported URLs and reject unsafe destinations", () => {
  assert.equal(attachmentPathFromUrl("/api/files?path=attachments%2F2026%2F07%2Fphoto.png"), "attachments/2026/07/photo.png");
  assert.equal(attachmentPathFromUrl("/attachments/2026/07/photo.png"), "attachments/2026/07/photo.png");
  assert.equal(attachmentPathFromUrl("attachments/2026/07/photo.png"), "attachments/2026/07/photo.png");
  for (const value of ["../attachments/photo.png", "attachments/../journal.db", "attachments/.cache/thumb.webp", "/attachments/photo.png", "attachments\\photo.png"]) {
    assert.equal(normalizeAttachmentPath(value), null);
  }
  assert.equal(attachmentPathFromUrl("https://example.com/attachments/photo.png"), null);
  assert.equal(attachmentPathFromUrl("/api/files?path=..%2Fjournal.db"), null);
});

test("attachment references count Markdown links while ignoring code", () => {
  const references = attachmentReferencesInMarkdown([
    "![Photo](/api/files?path=attachments%2F2026%2F07%2Fphoto.png)",
    "[Photo again](attachments/2026/07/photo.png)",
    "[notes]: /attachments/2026/07/notes.pdf",
    "`[ignored](attachments/secret.txt)`",
    "```md",
    "[ignored](attachments/also-secret.txt)",
    "```",
  ].join("\n"));
  assert.equal(references.get("attachments/2026/07/photo.png"), 2);
  assert.equal(references.get("attachments/2026/07/notes.pdf"), 1);
  assert.equal(references.size, 2);
});

test("every link written for an Attachment is found again, whatever its name", () => {
  const names = ["photo[1].png", "a]b[c.png", "back\\slash.txt", "photo (1).png", "one`two.txt", "two\nlines.txt", "[x](y).txt", "café #1 @home.png", "plain.txt"];
  for (const name of names) {
    for (const kind of ["image", "document"]) {
      const attachmentPath = `attachments/2026/07/${name.replaceAll("\\", "").replace("\n", " ")}`;
      const link = attachmentMarkdown({ displayName: name, kind, fileUrl: attachmentFileUrl(attachmentPath) });
      const content = `Before \`code\` ${link} and \`more\` after`;
      assert.deepEqual([...attachmentReferencesInMarkdown(content)], [[attachmentPath, 1]], link);
      assert.deepEqual(indexedJournalReferences(link), [], link);
    }
  }
});

test("hand-written Attachment links are found whatever their label holds", () => {
  const image = "attachments/2026/07/a.png";
  const file = "attachments/2026/07/b(1).pdf";
  for (const content of [`[![alt](${image})](${file})`, `![a [nested] label](${image}) [x](<${file}> "title")`, `[a\\]b]: ${image}\n[over\ntwo lines](${file} "title")`]) {
    assert.deepEqual([...attachmentReferencesInMarkdown(content).keys()].sort(), [image, file], content);
  }
});

test("Live Preview reads the label and address of any link the parser accepts", () => {
  const read = (doc) => collectLivePreviewNodes(EditorState.create({ doc: `${doc}\n\nend`, extensions: [markdown({ base: markdownLanguage })] }), [{ from: 0, to: doc.length }])
    .filter((node) => ["link", "image"].includes(node.kind)).map(({ kind, attributes }) => [kind, attributes.label, attributes.href]);
  assert.deepEqual(read("![photo\\[1\\].png](/a.png)"), [["image", "photo[1].png", "/a.png"]]);
  assert.deepEqual(read('[site](https://example.com "title")'), [["link", "site", "https://example.com"]]);
  assert.deepEqual(read("[file](/b(1).pdf)"), [["link", "file", "/b(1).pdf"]]);
  assert.deepEqual(read("[](/a) [text]() [text]"), []);
});

test("journal reference indexing normalizes names and counts occurrences", () => {
  assert.deepEqual(indexedJournalReferences("Met @Nathan and @nathan about #Paralog, then #paralog again."), [
    { kind: "person", normalizedName: "nathan", displayName: "Nathan", occurrences: 2 },
    { kind: "tag", normalizedName: "paralog", displayName: "Paralog", occurrences: 2 },
  ]);
});

test("journal reference indexing ignores metadata, code, links, URLs, and HTML", () => {
  const references = indexedJournalReferences([
    "---",
    "topic: \"#metadata\"",
    "---",
    "Keep #visible and @person.",
    "`#inline-code`",
    "```md",
    "#fenced-code",
    "```",
    "[#link-label](https://example.com/@link)",
    "[#reference-label][reference]",
    "[reference]: https://example.com/#definition",
    "https://example.com/#url",
    "<!-- #comment -->",
    "<span>#html</span>",
  ].join("\n"));
  assert.deepEqual(references, [
    { kind: "tag", normalizedName: "visible", displayName: "visible", occurrences: 1 },
    { kind: "person", normalizedName: "person", displayName: "person", occurrences: 1 },
  ]);
});

// `#foo` and `@foo` written where Markdown does not read them as a Mention.
const notMentions = [
  "`#foo` and `@foo` in inline code",
  "```md\n#foo @foo\n```",
  "````md\n```\n#foo @foo\n```\n#foo again, still inside the longer fence\n````",
  "~~~\n#foo\n~~~",
  "[#foo](https://example.com/@foo)",
  "https://example.com/#foo",
  "<!-- #foo -->",
  "<span>#foo</span>",
];

test("a Mention inside code, a link, a URL, a comment or HTML is not a Mention in the index or in search", () => {
  for (const content of notMentions) {
    assert.deepEqual(indexedJournalReferences(content), [], content);
    const [result] = searchJournalDocuments([{ date: "2026-07-01", content }], "#foo");
    assert.ok(!result?.matches.includes("tag"), content);
    assert.ok(!result?.matches.includes("text"), content);
    const [person] = searchJournalDocuments([{ date: "2026-07-01", content }], "@foo");
    assert.ok(!person?.matches.includes("person"), content);
    assert.ok(!person?.matches.includes("text"), content);
  }
});

test("search for a Mention and the Tag index return the same Entries", () => {
  const documents = [
    { date: "2026-07-01", content: "A real #foo here." },
    ...notMentions.map((content, index) => ({ date: `2026-07-${String(index + 2).padStart(2, "0")}`, content })),
    { date: "2026-07-20", content: "Fence ends early\n````\n```\n#foo\n```\n````\nThen #foo outside." },
    { date: "2026-07-21", content: "Only #bar." },
  ];
  const indexed = documents.filter((document) => indexedJournalReferences(document.content).some((reference) => reference.kind === "tag" && reference.normalizedName === "foo")).map((document) => document.date);
  const searched = searchJournalDocuments(documents, "#foo", 50).map((result) => result.date).sort();
  assert.deepEqual(indexed, ["2026-07-01", "2026-07-20"]);
  assert.deepEqual(searched, indexed);
});

test("search still matches plain text elsewhere in an Entry", () => {
  const documents = [{ date: "2026-07-01", content: "Notes on `foo` and a foo bar line." }];
  assert.deepEqual(searchJournalDocuments(documents, "foo bar")[0].matches, ["text"]);
});

test("a comment among the Entry properties is not a heading in the Outline", () => {
  assert.deepEqual(entryOutline("---\n# written on the phone\nmood: calm\n---\n# Morning\n"), [{ line: 5, level: 1, text: "Morning" }]);
});

test("attachment references and the Entry outline follow the same fence rule", () => {
  const content = [
    "# Real heading",
    "````md",
    "```",
    "# Inside the longer fence",
    "[ignored](attachments/inside.txt)",
    "```",
    "# Still inside",
    "[ignored](attachments/still-inside.txt)",
    "````",
    "## After the fence",
    "[kept](attachments/after.txt)",
    "~~~",
    "# tilde fenced",
    "```",
    "# still tilde fenced",
    "~~~",
    "### Last",
  ].join("\n");
  assert.deepEqual(entryOutline(content), [
    { line: 1, level: 1, text: "Real heading" },
    { line: 10, level: 2, text: "After the fence" },
    { line: 17, level: 3, text: "Last" },
  ]);
  assert.deepEqual([...attachmentReferencesInMarkdown(content)], [["attachments/after.txt", 1]]);
});

test("editor autocomplete uses the Mention boundaries and name characters", () => {
  assert.deepEqual(mentionBeingTyped("Met @Nat"), { kind: "person", query: "Nat" });
  assert.deepEqual(mentionBeingTyped("About (#"), { kind: "tag", query: "" });
  assert.equal(mentionBeingTyped("mail@exa"), null);
  assert.equal(mentionBeingTyped("Plain text"), null);
});

test("Escape closes only the overlay opened last, and only when nothing inside used it", () => {
  const target = new EventTarget();
  const push = createOverlayStack(() => target);
  const press = (key = "Escape", used = false) => {
    const event = Object.assign(new Event("keydown", { cancelable: true }), { key });
    if (used) event.preventDefault();
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const closed = [];
  const popSettings = push(() => { closed.push("settings"); popSettings(); });
  const popPhotos = push(() => { closed.push("photos"); popPhotos(); });
  press("a");
  press("Escape", true);
  assert.deepEqual(closed, []);
  press();
  assert.deepEqual(closed, ["photos"]);
  press();
  assert.deepEqual(closed, ["photos", "settings"]);
  assert.equal(press(), false);

  // One underneath can go away first.
  const popUnder = push(() => closed.push("under"));
  const popTop = push(() => closed.push("top"));
  popUnder();
  popUnder();
  press();
  assert.equal(closed.at(-1), "top");
  popTop();
  assert.equal(press(), false);
});

test("every date heading uses one display format", () => {
  assert.equal(displayDate("2026-07-11"), "Saturday, July 11, 2026");
});

test("content index state changes for path, timestamp, size, and parser version", () => {
  const file = { entryPath: "/data/2026-07-20.md", entryUpdatedAt: "2026-07-20T12:00:00.000Z", entrySize: 120 };
  const scan = { ...file, indexVersion: 1 };
  assert.equal(entryNeedsContentIndex(undefined, file, 1), true);
  assert.equal(entryNeedsContentIndex(scan, file, 1), false);
  assert.equal(entryNeedsContentIndex(scan, file, 1, true), true);
  assert.equal(entryNeedsContentIndex({ ...scan, entryPath: "/old.md" }, file, 1), true);
  assert.equal(entryNeedsContentIndex({ ...scan, entryUpdatedAt: "older" }, file, 1), true);
  assert.equal(entryNeedsContentIndex({ ...scan, entrySize: 119 }, file, 1), true);
  assert.equal(entryNeedsContentIndex(scan, file, 2), true);
});

test("renders every supported journal path token", () => {
  assert.equal(
    renderEntryPath("2026-07-11", "YYYY/MM-MMMM/YYYY-MM-DD-dddd-YY-M-MMM-D-ddd.md"),
    "2026/07-July/2026-07-11-Saturday-26-7-Jul-11-Sat.md",
  );
});

test("rejects unsafe or incomplete save formats", () => {
  assert.equal(validateSaveFormat("YYYY/MM/YYYY-MM-DD.md"), "YYYY/MM/YYYY-MM-DD.md");
  for (const format of ["MM/DD.md", "../YYYY/MM/DD.md", path.resolve("YYYY-MM-DD.md")]) {
    assert.throws(() => validateSaveFormat(format), /relative path containing YYYY, MM, and DD/);
  }
});

test("resolved entry paths stay below the journal root", () => {
  const root = path.resolve("temporary-journal-root");
  assert.equal(
    resolveEntryPath(root, "2026-07-11", "YYYY/MM/YYYY-MM-DD.md"),
    path.join(root, "2026", "07", "2026-07-11.md"),
  );
  assert.throws(() => resolveEntryPath(root, "2026-07-11", "../../YYYY-MM-DD.md"), /Invalid save format/);
});

test("word counts exclude YAML front matter", () => {
  const markdown = "---\nlocation: \"Portland, Oregon\"\nmood: thoughtful\n---\n\nOne two\nthree.";
  assert.equal(markdownBody(markdown), "\nOne two\nthree.");
  assert.equal(ownWordCount(markdown), 3);
  assert.equal(ownWordCount("---\nlocation: home\n---\n"), 0);
});

test("every reader agrees where the Entry properties end", () => {
  // [Entry, properties, prose]; null properties means there is no block.
  const cases = [
    ["---\nmood: calm\n---\nBody", ["mood"], "Body"],
    ["---\nmood: calm\n---  \nBody", ["mood"], "Body"],
    ["---\t\nmood: calm\n---\nBody", ["mood"], "Body"],
    ["---\r\nmood: calm\r\n--- \r\nBody", ["mood"], "Body"],
    ["\uFEFF---\nmood: calm\n---\nBody", ["mood"], "Body"],
    ["---\n---\nBody", [], "Body"],
    ["---\n---\n", [], ""],
    ["---\nmood: calm\n---", ["mood"], ""],
    ["---\nnote: |\n  ---\nmood: calm\n---\nBody", ["note", "mood"], "Body"],
    ["---\nmood: calm\n----\nBody", null],
    ["---\nstill open", null],
    ["--- not a marker\n---\nBody", null],
    ["\n---\nmood: calm\n---\nBody", null],
    ["---", null],
    ["", null],
  ];
  for (const [entry, properties, prose = entry] of cases) {
    const name = JSON.stringify(entry);
    assert.equal(markdownBody(entry), prose, name);
    assert.deepEqual(frontMatterPropertyNames(entry), properties ?? [], name);
    assert.equal(propertyBlock(entry) !== null, properties !== null, name);
    assert.equal(ownWordCount(entry), prose.trim() ? prose.trim().split(/\s+/).length : 0, name);
    // Live Preview shows exactly the block, up to the line before the prose.
    const state = EditorState.create({ doc: entry });
    const end = frontMatterEndLine(state);
    assert.equal(end > 0, properties !== null, name);
    if (end) assert.equal(state.doc.sliceString(Math.min(state.doc.length, state.doc.line(end).to + 1)), prose.replaceAll("\r\n", "\n"), name);
    // Add location puts one property into the block that is there, and leaves the prose alone.
    if (properties) {
      const located = setLocationFrontMatter(entry, "Oslo");
      assert.deepEqual(frontMatterPropertyNames(located), [...properties, "location"], name);
      assert.equal(markdownBody(located), prose, name);
    }
  }
});

test("location metadata is added and updated without replacing journal content", () => {
  const created = setLocationFrontMatter("A journal entry", "Portland, Oregon, United States");
  assert.match(created, /^---\nlocation: Portland, Oregon, United States\n---\n\nA journal entry$/);
  const updated = setLocationFrontMatter("---\ntitle: Today\nlocation: old\n  nested: value\n---\nBody", "Seattle, Washington");
  assert.equal(updated, "---\ntitle: Today\nlocation: Seattle, Washington\n---\nBody");
  const specialCharacters = setLocationFrontMatter("", "Example: East #1");
  assert.match(specialCharacters, /^---\nlocation: "Example: East #1"\n---\n\n$/);
  assert.throws(() => setLocationFrontMatter("---\nlocation: unfinished", "Anywhere"), /unclosed YAML/);
});

test("journal references recognize tags and people at valid boundaries", () => {
  assert.deepEqual(mentions("Met @Nathan about #Paralog and #journaling_today."), [
    { kind: "person", label: "Nathan", from: 4, to: 11 },
    { kind: "tag", label: "Paralog", from: 18, to: 26 },
    { kind: "tag", label: "journaling_today", from: 31, to: 48 },
  ]);
  assert.deepEqual(mentions("mail@example.com https://example.com/#fragment"), []);
});

test("revision diffs report additions, deletions, and collapsed context", () => {
  const before = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`).join("\n");
  const after = before.replace("line 6", "changed line");
  const diff = revisionChanges(before, after);
  assert.equal(diff.additions, 1);
  assert.equal(diff.deletions, 1);
  assert.ok(diff.lines.some((line) => line.type === "removed" && line.text === "line 6"));
  assert.ok(diff.lines.some((line) => line.type === "added" && line.text === "changed line"));
  assert.ok(diff.lines.some((line) => line.type === "skip" && (line.count ?? 0) > 0));
});

test("offline calendar merging gives the latest source precedence", () => {
  const cached = [{ date: "2026-07-10", words: 100 }, { date: "2026-07-11", words: 200 }];
  const server = [{ date: "2026-07-11", words: 180 }, { date: "2026-07-12", words: 300 }];
  const pending = [{ date: "2026-07-11", words: 225 }];
  const merged = mergeCalendarEntries(cached, server, pending);
  assert.deepEqual(entryMap(merged), {
    "2026-07-10": 100,
    "2026-07-11": 225,
    "2026-07-12": 300,
  });
});

const dailyTemplate = "## Gratitude\n\n- \n\n## Highlights\n\nWhat happened today?\n";

test("own words exclude Entry properties and every line of the Template", () => {
  // Template-only: nothing the owner wrote.
  assert.equal(ownWordCount(dailyTemplate, dailyTemplate), 0);
  assert.equal(ownWordCount(`---\nlocation: home\n---\n\n${dailyTemplate}`, dailyTemplate), 0);
  // Template plus prose: only the prose counts, wherever it sits.
  assert.equal(ownWordCount("## Gratitude\n\n- Coffee with Sam\n\n## Highlights\n\nWhat happened today?\nA long walk.\n", dailyTemplate), 7);
  // Template lines are compared trimmed and blank lines are ignored.
  assert.equal(ownWordCount("  ## Gratitude  \r\n\r\n\r\n   What happened today?   ", dailyTemplate), 0);
  // The Template's own Entry properties are not part of what it contributes.
  assert.equal(ownWordCount("---\nmood: calm\n---\n## Gratitude\n", "---\nmood:\n---\n## Gratitude\n"), 0);
});

test("own words are unchanged when there is no Template", () => {
  assert.equal(ownWordCount("## Gratitude\n\nCoffee with Sam.", ""), 5);
  assert.equal(ownWordCount("## Gratitude\n\nCoffee with Sam."), 5);
  assert.equal(ownWordCount("", dailyTemplate), 0);
  assert.equal(ownWordCount("   \n\n", ""), 0);
});

test("own words follow the Template an Entry started from, not a changed one", () => {
  const written = "## Gratitude\n\n- \n\n## Highlights\n\nWhat happened today?\n";
  const changedTemplate = "## Mood\n\nHow was today?\n";
  assert.equal(ownWordCount(written, dailyTemplate), 0);
  // Compared against a Template it did not start from, the same text reads as prose.
  assert.equal(ownWordCount(written, changedTemplate), 8);
});

const templateOnlyDocuments = ["2026-07-03", "2026-07-04", "2026-07-05"].map((date) => ({ date, content: "## Gratitude\n\nWhat went well?\n", template: "## Gratitude\n\nWhat went well?\n" }));

test("Template-only Entries are not Written days in the writing stats", () => {
  const stats = calculateWritingStats(templateOnlyDocuments, "2026-07", "2026-07-05");
  assert.equal(stats.activeDays, 0);
  assert.equal(stats.currentStreak, 0);
  assert.equal(stats.longestStreak, 0);
  assert.equal(stats.totalWords, 0);
});

test("a Written day counts only the owner's own words", () => {
  const documents = [
    ...templateOnlyDocuments,
    { date: "2026-07-06", content: "## Gratitude\n\nWhat went well?\nA quiet morning.\n", template: "## Gratitude\n\nWhat went well?\n" },
  ];
  const stats = calculateWritingStats(documents, "2026-07", "2026-07-06");
  assert.equal(stats.activeDays, 1);
  assert.equal(stats.totalWords, 3);
  assert.equal(stats.currentStreak, 1);
  assert.equal(stats.longestStreak, 1);
});

test("an Entry with no recorded Template counts all its prose", () => {
  const stats = calculateWritingStats([{ date: "2026-07-03", content: "## Gratitude\n\nWhat went well?\n" }], "2026-07", "2026-07-03");
  assert.equal(stats.activeDays, 1);
  assert.equal(stats.totalWords, 5);
});

test("Memories skip Template-only Entries and search still finds them", () => {
  const documents = [
    { date: "2024-07-03", content: "## Gratitude\n\nWhat went well?\n", template: "## Gratitude\n\nWhat went well?\n" },
    { date: "2025-07-03", content: "## Gratitude\n\nWhat went well?\nSunshine.\n", template: "## Gratitude\n\nWhat went well?\n" },
  ];
  assert.equal(selectRandomMemory(documents, "2026-07-03", "all", () => 0)?.date, "2025-07-03");
  assert.equal(selectRandomMemory(documents.slice(0, 1), "2026-07-03", "all", () => 0), null);
  const results = searchJournalDocuments(documents, "went well");
  assert.deepEqual(results.map((result) => result.date).sort(), ["2024-07-03", "2025-07-03"]);
  assert.equal(results.find((result) => result.date === "2024-07-03")?.words, 0);
});

const insightDocuments = [
  { date: "2026-06-03", content: "Last month had five words total." },
  { date: "2026-07-01", content: "One two three four." },
  { date: "2026-07-02", content: "Five six." },
  { date: "2026-07-04", content: "Met @Nathan to discuss #Paralog search behavior." },
  { date: "2026-07-05", content: "The compact search should find a phrase near the end." },
];

test("writing stats calculate monthly totals, active days, comparisons, and streaks", () => {
  assert.deepEqual(calculateWritingStats(insightDocuments, "2026-07", "2026-07-06"), {
    month: "2026-07",
    totalWords: 23,
    activeDays: 4,
    currentStreak: 2,
    longestStreak: 2,
    previousMonthWords: 6,
    wordChange: 17,
    percentChange: 283,
  });
});

test("writing stats handle a month with no prior words", () => {
  const stats = calculateWritingStats(insightDocuments, "2026-06", "2026-07-07");
  assert.equal(stats.previousMonthWords, 0);
  assert.equal(stats.percentChange, null);
  assert.equal(stats.currentStreak, 0);
});

test("current writing streak includes today when active and otherwise allows yesterday", () => {
  assert.equal(calculateWritingStats(insightDocuments, "2026-07", "2026-07-05").currentStreak, 2);
  assert.equal(calculateWritingStats(insightDocuments, "2026-07", "2026-07-06").currentStreak, 2);
  assert.equal(calculateWritingStats(insightDocuments, "2026-07", "2026-07-07").currentStreak, 0);
});

test("journal search finds text, tags, people, and partial dates", () => {
  assert.deepEqual(searchJournalDocuments(insightDocuments, "#paralog")[0].matches, ["tag", "text"]);
  assert.deepEqual(searchJournalDocuments(insightDocuments, "@nathan")[0].matches, ["person", "text"]);
  assert.equal(searchJournalDocuments(insightDocuments, "compact search")[0].date, "2026-07-05");
  assert.ok(searchJournalDocuments(insightDocuments, "2026-07").every((result) => result.matches.includes("date")));
  assert.deepEqual(searchJournalDocuments(insightDocuments, "does not exist"), []);
});

test("Mention search prefers exact names across the Journal, then falls back to prefixes", () => {
  const entries = [
    { date: "2026-07-03", content: "#Foobar @Annette" },
    { date: "2026-07-02", content: "#seafood @Joanne mail@ann.example" },
    { date: "2026-07-01", content: "#Foo @Ann" },
  ];
  const dates = (query, limit) => searchJournalDocuments(entries, query, limit).map((entry) => entry.date);
  for (const query of ["#foo", "@ann"]) {
    assert.deepEqual(dates(query), ["2026-07-01"]);
    assert.deepEqual(dates(query, 1), ["2026-07-01"]);
    assert.deepEqual(dates(query.slice(0, -1)), ["2026-07-03", "2026-07-01"]);
  }
  assert.deepEqual(dates("@annett"), ["2026-07-03"]);
  assert.deepEqual(dates("#oo"), []);
});

test("journal search prioritizes exact dates and respects its result limit", () => {
  const results = searchJournalDocuments(insightDocuments, "2026-07-04", 1);
  assert.equal(results.length, 1);
  assert.equal(results[0].date, "2026-07-04");
  assert.equal(results[0].matches[0], "date");
});

const memoryDocuments = [
  { date: "2023-01-08", content: "A winter memory." },
  { date: "2024-04-12", content: "A spring memory." },
  { date: "2024-07-03", content: "---\ntitle: Hidden\n---\nA **July** memory with [a link](https://example.com)." },
  { date: "2025-06-22", content: "A summer memory." },
  { date: "2026-07-17", content: "The selected entry is never a memory." },
  { date: "2026-07-18", content: "A later entry can be a memory too." },
  { date: "2022-07-01", content: "---\ntitle: Empty\n---\n" },
];

test("random memories select non-empty entries from before or after the selected date", () => {
  assert.deepEqual(selectRandomMemory(memoryDocuments, "2014-07-17", "all", () => 0), {
    date: "2023-01-08",
    excerpt: "A winter memory.",
    words: 3,
  });
  assert.equal(selectRandomMemory(memoryDocuments, "2014-07-17", "all", () => 0.99)?.date, "2026-07-18");
  assert.equal(selectRandomMemory(memoryDocuments.slice(4, 5), "2026-07-17", "all", () => 0), null);
});

test("random memory month and season scopes span years in either direction", () => {
  assert.deepEqual(selectRandomMemory(memoryDocuments, "2014-07-17", "month", () => 0), {
    date: "2024-07-03",
    excerpt: "A July memory with a link.",
    words: 6,
  });
  assert.equal(selectRandomMemory(memoryDocuments, "2014-07-17", "season", () => 0.99)?.date, "2026-07-18");
});

const validSchedule = {
  id: "evening",
  enabled: true,
  time: "22:00",
  weekdays: [5, 3, 5],
  rule: "empty",
  title: " Time to journal ",
  body: " Write something down. ",
};

test("notification schedules are normalized before storage", () => {
  assert.deepEqual(cleanSchedule(validSchedule), {
    ...validSchedule,
    weekdays: [3, 5],
    title: "Time to journal",
    body: "Write something down.",
  });
  assert.equal(validTimezone("America/Los_Angeles"), true);
  assert.equal(validTimezone("Not/A_Timezone"), false);
});

test("invalid notification schedule fields are rejected", () => {
  const invalidValues = [
    { ...validSchedule, id: "bad id" },
    { ...validSchedule, enabled: "yes" },
    { ...validSchedule, time: "25:00" },
    { ...validSchedule, weekdays: [] },
    { ...validSchedule, weekdays: [7] },
    { ...validSchedule, rule: "sometimes" },
    { ...validSchedule, title: "" },
    { ...validSchedule, body: "x".repeat(201) },
  ];
  for (const value of invalidValues) assert.throws(() => cleanSchedule(value));
});

test("notification clocks use the configured timezone", () => {
  assert.deepEqual(localClock(new Date("2026-07-16T06:30:00.000Z"), "America/Los_Angeles"), {
    date: "2026-07-15",
    weekday: 3,
    minutes: 23 * 60 + 30,
  });
});

test("notifications are due only on enabled weekdays within the delivery window", () => {
  const schedule = cleanSchedule({ ...validSchedule, time: "22:00", weekdays: [3] });
  assert.equal(notificationDue(schedule, { date: "2026-07-15", weekday: 3, minutes: 22 * 60 }), true);
  assert.equal(notificationDue(schedule, { date: "2026-07-15", weekday: 3, minutes: 23 * 60 }), true);
  assert.equal(notificationDue(schedule, { date: "2026-07-15", weekday: 3, minutes: 23 * 60 + 1 }), false);
  assert.equal(notificationDue(schedule, { date: "2026-07-15", weekday: 3, minutes: 21 * 60 + 59 }), false);
  assert.equal(notificationDue(schedule, { date: "2026-07-16", weekday: 4, minutes: 22 * 60 }), false);
  assert.equal(notificationDue({ ...schedule, enabled: false }, { date: "2026-07-15", weekday: 3, minutes: 22 * 60 }), false);
});

function editorState(lineText, selectionHead = lineText.length) {
  return {
    selection: { main: { empty: true, head: selectionHead } },
    doc: {
      lineAt: () => ({ from: 0, to: lineText.length, text: lineText }),
      sliceString: (from, to) => lineText.slice(from, to),
    },
    update: (transaction) => transaction,
  };
}

test("pressing Enter exits an empty Markdown list or quote", () => {
  for (const marker of ["- ", "1. ", "- [ ] ", "> "]) {
    let transaction;
    assert.equal(exitEmptyMarkdownBlock({ state: editorState(marker), dispatch: (value) => { transaction = value; } }), true);
    assert.deepEqual(transaction, { changes: { from: 0, to: marker.length, insert: "" }, selection: { anchor: 0 } });
  }
});

test("pressing Enter preserves non-empty Markdown blocks", () => {
  let dispatched = false;
  assert.equal(exitEmptyMarkdownBlock({ state: editorState("- keep writing"), dispatch: () => { dispatched = true; } }), false);
  assert.equal(dispatched, false);
});

function synchronizedSelection(current, next, anchor) {
  const state = EditorState.create({ doc: current, selection: { anchor } });
  const transaction = state.update({ changes: externalDocumentChange(current, next) });
  assert.equal(transaction.state.doc.toString(), next);
  return transaction.state.selection.main.head;
}

test("an entry loaded from elsewhere keeps the cursor where the writer left it", () => {
  const entry = "# Tuesday\n\nWrote about the walk home.";
  const middle = entry.indexOf("walk");
  // Saved entries always end with a newline the editor buffer lacks, so this is
  // what a re-read of the entry the writer just saved looks like.
  assert.equal(synchronizedSelection(entry, `${entry}\n`, middle), middle);
  assert.equal(synchronizedSelection(entry, `${entry}\n`, entry.length), entry.length);
  // An edit that lands above the cursor carries it along instead of dropping it.
  assert.equal(synchronizedSelection(entry, entry.replace("Tuesday", "Wednesday"), middle), middle + 2);
  assert.equal(synchronizedSelection(entry, entry.replace("# Tuesday\n\n", ""), middle), middle - 11);
  // Rewriting the whole document, which is what this replaces, drops the cursor
  // at the top of the entry instead.
  const state = EditorState.create({ doc: entry, selection: { anchor: middle } });
  assert.equal(state.update({ changes: { from: 0, to: entry.length, insert: `${entry}\n` } }).state.selection.main.head, 0);
});

test("synchronizing an entry rewrites only the span that differs", () => {
  assert.deepEqual(externalDocumentChange("Morning pages.", "Morning pages.\n"), { from: 14, to: 14, insert: "\n" });
  assert.deepEqual(externalDocumentChange("Morning pages.\n", "Morning pages."), { from: 14, to: 15, insert: "" });
  assert.deepEqual(externalDocumentChange("", "First words."), { from: 0, to: 0, insert: "First words." });
  assert.deepEqual(externalDocumentChange("Draft.", ""), { from: 0, to: 6, insert: "" });
  assert.deepEqual(externalDocumentChange("a note", "the note"), { from: 0, to: 1, insert: "the" });
});

function verticalNavigationView(text, head, movedHead, coordinateHead) {
  const rawLines = text.split("\n");
  const lines = [];
  let from = 0;
  for (let index = 0; index < rawLines.length; index += 1) {
    const value = rawLines[index];
    lines.push({ number: index + 1, from, to: from + value.length, text: value });
    from += value.length + 1;
  }
  const lineAt = (position) => lines.find((line) => position >= line.from && position <= line.to) || lines.at(-1);
  let transaction;
  let measurement;
  return {
    state: {
      selection: { main: { empty: true, anchor: head, head }, ranges: [{}] },
      doc: { lines: lines.length, lineAt, line: (number) => lines[number - 1] },
    },
    moveVertically: () => ({ anchor: movedHead, head: movedHead }),
    moveToLineBoundary: () => ({ anchor: movedHead, head: movedHead }),
    coordsAtPos: (position) => ({ top: lineAt(position).number * 20, left: 80 }),
    lineBlockAt: (position) => ({ top: (lineAt(position).number - 1) * 20, height: 20 }),
    posAtCoords: () => coordinateHead,
    contentDOM: { getBoundingClientRect: () => ({ left: 0 }) },
    documentTop: 0,
    dispatch: (value) => { transaction = value; },
    requestMeasure: (value) => { measurement = value; },
    transaction: () => transaction,
    measurement: () => measurement,
  };
}

test("Live Preview vertical movement cannot skip an adjacent Markdown line", () => {
  for (const text of [
    "## Heading\nbody\n## Destination",
    "- first\n- second\n- third",
    "1. first\n2. second\n3. third",
    "> first\n> second\n> third",
    "**first**\n**second**\n**third**",
    "[first](https://example.com/a-long-url)\nmiddle\n[last](https://example.com/another-long-url)",
  ]) {
    const lines = text.split("\n");
    const second = lines[0].length + 1;
    const third = second + lines[1].length + 1;
    const view = verticalNavigationView(text, third + 2, 2, second + 2);
    assert.equal(moveLivePreviewVertically(view, -1), true);
    assert.deepEqual(view.transaction(), { selection: { anchor: second + 2 } });
  }
});

test("Live Preview schedules viewport stabilization when an image changes height", () => {
  const text = "before\n![photo](/attachments/photo.jpg)\nafter";
  const second = text.indexOf("![photo]");
  const view = verticalNavigationView(text, 2, second + 2, second + 2);
  assert.equal(moveLivePreviewVertically(view, 1), true);
  assert.equal(typeof view.measurement()?.read, "function");
  assert.equal(typeof view.measurement()?.write, "function");
});

test("Live Preview vertical movement retains CodeMirror movement within wrapped rows", () => {
  const text = "first\na long wrapped middle line\nlast";
  const second = text.indexOf("a long");
  const view = verticalNavigationView(text, second + 20, second + 8, second);
  assert.equal(moveLivePreviewVertically(view, -1), true);
  assert.deepEqual(view.transaction(), { selection: { anchor: second + 8 } });
});

function livePreviewState(doc, head = 0) {
  return EditorState.create({
    doc,
    selection: { anchor: head },
    extensions: [markdown({ base: markdownLanguage })],
  });
}

test("Live Preview syntax model uses GFM structure and exact marker ranges", () => {
  const doc = [
    "# Heading",
    "> quote",
    "- [x] task",
    "Text with **bold**, *italic*, ~~strike~~, `code`, [link](https://example.com), and ![alt](/photo.png).",
    "```js",
    "const value = 1;",
    "```",
  ].join("\n");
  const state = livePreviewState(doc);
  const nodes = collectLivePreviewNodes(state, [{ from: 0, to: doc.length }], 1);
  const kinds = new Set(nodes.map((node) => node.kind));
  for (const kind of ["heading", "quote", "task", "strong", "emphasis", "strike", "inline-code", "link", "image", "code-block"]) {
    assert.equal(kinds.has(kind), true, `missing ${kind}`);
  }
  const heading = nodes.find((node) => node.kind === "heading");
  assert.deepEqual(heading.markerRanges, [{ from: 0, to: 2 }]);
  const strong = nodes.find((node) => node.kind === "strong");
  assert.equal(state.sliceDoc(strong.from, strong.to), "bold");
  assert.deepEqual(strong.markerRanges.map((range) => state.sliceDoc(range.from, range.to)), ["**", "**"]);
  const link = nodes.find((node) => node.kind === "link");
  assert.deepEqual(link.markerRanges.map((range) => state.sliceDoc(range.from, range.to)), ["[", "](https://example.com)"]);
});

test("Live Preview syntax model excludes references and URLs inside protected Markdown", () => {
  const doc = [
    "Keep #visible and @person with https://example.com/visible.",
    "`#code https://example.com/code`",
    "[#label](https://example.com/link)",
    "```md",
    "#fenced @hidden https://example.com/fenced",
    "```",
  ].join("\n");
  const state = livePreviewState(doc);
  const nodes = collectLivePreviewNodes(state, [{ from: 0, to: doc.length }], 1);
  assert.deepEqual(nodes.filter((node) => node.kind === "tag").map((node) => state.sliceDoc(node.from, node.to)), ["#visible"]);
  assert.deepEqual(nodes.filter((node) => node.kind === "person").map((node) => state.sliceDoc(node.from, node.to)), ["@person"]);
  assert.deepEqual(nodes.filter((node) => node.kind === "raw-url").map((node) => state.sliceDoc(node.from, node.to)), ["https://example.com/visible"]);
});

test("Live Preview syntax model preserves metadata boundaries and incomplete active bold", () => {
  const doc = "---\nlocation: Denver\ntags: [work]\n---\n\n**unfinished";
  const state = livePreviewState(doc, doc.length);
  assert.equal(frontMatterEndLine(state), 4);
  const nodes = collectLivePreviewNodes(state, [{ from: 0, to: doc.length }], 6);
  assert.deepEqual(nodes.filter((node) => node.kind === "metadata").map((node) => node.attributes.role), ["start", "field", "field", "end"]);
  const incomplete = nodes.find((node) => node.kind === "strong" && node.markerRanges?.length === 0);
  assert.equal(state.sliceDoc(incomplete.from, incomplete.to), "unfinished");
});

function selectedState(doc, anchor, head = anchor) {
  return EditorState.create({ doc, selection: { anchor, head }, extensions: [markdown({ base: markdownLanguage })] });
}

function applied(state, spec) {
  const next = state.update(spec).state;
  const { from, to } = next.selection.main;
  return { doc: next.doc.toString(), selected: next.sliceDoc(from, to), cursor: from };
}

test("bold, italic and code toggle on around a selection and off inside the formatting", () => {
  assert.deepEqual(applied(selectedState("a word here", 2, 6), toggleInlineMarkupSpec(selectedState("a word here", 2, 6), "bold")), { doc: "a **word** here", selected: "word", cursor: 4 });
  for (const position of [4, 6, 8, 10]) {
    const state = selectedState("a **word** here", position);
    assert.equal(applied(state, toggleInlineMarkupSpec(state, "bold")).doc, "a word here", `cursor at ${position}`);
  }
  const selectedBold = selectedState("a **word** here", 4, 8);
  assert.deepEqual(applied(selectedBold, toggleInlineMarkupSpec(selectedBold, "bold")), { doc: "a word here", selected: "word", cursor: 2 });
  const italicInBold = selectedState("a **bold *and* more** here", 11);
  assert.equal(applied(italicInBold, toggleInlineMarkupSpec(italicInBold, "italic")).doc, "a **bold and more** here");
  const plainInBold = selectedState("a **bold** here", 6);
  assert.equal(applied(plainInBold, toggleInlineMarkupSpec(plainInBold, "italic")).doc, "a **bo**ld** here", "italic inside bold opens an italic pair");
  const code = selectedState("run `npm test` now", 8);
  assert.equal(applied(code, toggleInlineMarkupSpec(code, "code")).doc, "run npm test now");
});

test("bold at a bare cursor writes an empty pair to type into, and toggling again removes it", () => {
  const empty = selectedState("note ", 5);
  const opened = empty.update(toggleInlineMarkupSpec(empty, "bold")).state;
  assert.equal(opened.doc.toString(), "note ****");
  assert.equal(opened.selection.main.head, 7);
  assert.equal(applied(opened, toggleInlineMarkupSpec(opened, "bold")).doc, "note ");
});

test("Ctrl+K links selected text, links a selected address and unlinks a link", () => {
  const text = selectedState("see the docs today", 8, 12);
  assert.deepEqual(applied(text, toggleLinkSpec(text)), { doc: "see the [docs]() today", selected: "", cursor: 15 });
  const url = selectedState("see https://example.com today", 4, 23);
  assert.deepEqual(applied(url, toggleLinkSpec(url)), { doc: "see [](https://example.com) today", selected: "", cursor: 5 });
  const bare = selectedState("see ", 4);
  assert.deepEqual(applied(bare, toggleLinkSpec(bare)), { doc: "see []()", selected: "", cursor: 5 });
  const link = selectedState("see [the docs](https://example.com) today", 9);
  assert.deepEqual(applied(link, toggleLinkSpec(link)), { doc: "see the docs today", selected: "", cursor: 8 });
});

test("typing a formatting character around selected text wraps it instead of replacing it", () => {
  const state = selectedState("a word here", 6, 2);
  const once = state.update(wrapSelectionSpec(state, "*")).state;
  assert.equal(once.doc.toString(), "a *word* here");
  assert.equal(once.sliceDoc(once.selection.main.from, once.selection.main.to), "word");
  assert.equal(once.update(wrapSelectionSpec(once, "*")).state.doc.toString(), "a **word** here");
  for (const character of ["_", "~", "`"]) assert.equal(applied(state, wrapSelectionSpec(state, character)).doc, `a ${character}word${character} here`);
  assert.equal(wrapSelectionSpec(state, "x"), null);
  assert.equal(wrapSelectionSpec(selectedState("a word", 2), "*"), null);
});

test("Live Preview replacement ranges cannot overlap", () => {
  const ranges = [];
  assert.equal(addNonOverlappingPreviewRange(ranges, { from: 2, to: 5 }), true);
  assert.equal(addNonOverlappingPreviewRange(ranges, { from: 5, to: 8 }), true);
  assert.equal(addNonOverlappingPreviewRange(ranges, { from: 4, to: 6 }), false);
  assert.deepEqual(ranges, [{ from: 2, to: 5 }, { from: 5, to: 8 }]);
});

test("Live Preview pointer anchors map through document edits", () => {
  const state = EditorState.create({ doc: "before after" });
  const changes = state.changes({ from: 0, insert: "new " });
  assert.equal(mapPointerAnchor(7, changes), 11);
});

test("duplicate entry files resolve to the newest write, then the path, regardless of walk order", () => {
  const imported = { path: "/data/imported/2025-03-04.md", mtimeMs: 1_000 };
  const saved = { path: "/data/2025/03-March/2025-03-04-Tuesday.md", mtimeMs: 2_000 };
  assert.equal(preferredEntryFile([imported, saved]), saved);
  assert.equal(preferredEntryFile([saved, imported]), saved);
  const tied = { ...imported, mtimeMs: 2_000 };
  assert.equal(preferredEntryFile([tied, saved]), saved);
  assert.equal(preferredEntryFile([saved, tied]), saved);
  assert.equal(preferredEntryFile([]), undefined);
});

test("session tokens expire, and stop working when the password, secret, or generation changes", () => {
  const keys = { secret: "secret", credentials: "password", generation: 3 };
  const now = Date.UTC(2026, 9, 13);
  const token = issueSessionToken(keys, now);
  assert.equal(verifySessionToken(token, keys, now), true);
  assert.equal(verifySessionToken(token, keys, now + SESSION_MAX_AGE_SECONDS * 1000), true);
  assert.equal(verifySessionToken(token, keys, now + (SESSION_MAX_AGE_SECONDS + 1) * 1000), false);
  assert.equal(verifySessionToken(token, keys, now - 60 * 60 * 1000), false);
  assert.equal(verifySessionToken(token, { ...keys, generation: 4 }, now), false);
  assert.equal(verifySessionToken(token, { ...keys, credentials: "changed" }, now), false);
  assert.equal(verifySessionToken(token, { ...keys, secret: "changed" }, now), false);
  const [version, issuedAt, generation, signature] = token.split(".");
  assert.equal(verifySessionToken([version, Number(issuedAt) + 1, generation, signature].join("."), keys, now), false);
  for (const value of [undefined, "", "not-a-token", `${token}x`]) assert.equal(verifySessionToken(value, keys, now), false);
});

test("Pocket ID sign-in needs one owner and a public URL, and reports what is missing", () => {
  assert.deepEqual(oidcSetupFromEnv({}), { config: null, missing: [] });
  assert.deepEqual(oidcSetupFromEnv({ PARALOG_PUBLIC_URL: "https://journal.example.com" }), { config: null, missing: [] });
  const env = { PARALOG_OIDC_ISSUER: "https://id.example.com/", PARALOG_OIDC_CLIENT_ID: "paralog" };
  assert.deepEqual(oidcSetupFromEnv(env).missing, ["PARALOG_OIDC_SUBJECT", "PARALOG_PUBLIC_URL"]);
  assert.deepEqual(oidcSetupFromEnv({ ...env, PARALOG_OIDC_SUBJECT: "u", PARALOG_PUBLIC_URL: "journal.example.com" }).missing, ["PARALOG_PUBLIC_URL (an http(s) URL)"]);
  const { config } = oidcSetupFromEnv({ ...env, PARALOG_OIDC_SUBJECT: " user-id-1 ", PARALOG_PUBLIC_URL: "https://journal.example.com/some/path" });
  assert.equal(config.issuer, "https://id.example.com");
  assert.equal(config.subject, "user-id-1");
  assert.equal(config.name, "Pocket ID");
  assert.equal(redirectUri(config), "https://journal.example.com/api/auth/oidc/callback");
  assert.equal(secureCookies(config), true);
  assert.equal(secureCookies({ ...config, publicOrigin: "http://localhost:3000" }), false);
  assert.notEqual(oidcFingerprint(config), oidcFingerprint({ ...config, subject: "user-id-2" }));
  assert.equal(oidcFingerprint(config), oidcFingerprint({ ...config, name: "Other label" }));
});

test("Pocket ID sign-in state is tamper-proof, short-lived, and returns only to this site", () => {
  const now = Date.UTC(2026, 10, 11);
  const pending = newPending("/?date=2026-11-11", now);
  assert.equal(pending.returnTo, "/?date=2026-11-11");
  const sealed = sealPending(pending, "secret");
  assert.deepEqual(openPending(sealed, "secret", now), pending);
  assert.equal(openPending(sealed, "other", now), null);
  assert.equal(openPending(sealed, "secret", now + 11 * 60 * 1000), null);
  const [payload, signature] = sealed.split(".");
  const forged = Buffer.from(JSON.stringify({ ...pending, returnTo: "//evil.example" })).toString("base64url");
  assert.equal(openPending(`${forged}.${signature}`, "secret", now), null);
  assert.equal(openPending(`${payload}.${signature}.x`, "secret", now), null);
  assert.equal(openPending(undefined, "secret", now), null);
  for (const value of ["//evil.example", "/\\evil.example", "https://evil.example", "javascript:alert(1)", "", null]) assert.equal(safeReturnTo(value), "/");
  assert.equal(safeReturnTo("/tags/work?x=1"), "/tags/work?x=1");
});

test("entry files are dated Markdown files that are not hidden", () => {
  assert.equal(entryFileDate("2016-10-22-Saturday.md"), "2016-10-22");
  assert.equal(entryFileDate("notes 2016-10-22.md"), "2016-10-22");
  // macOS AppleDouble metadata and other hidden files share the dated name.
  for (const name of ["._2016-10-22-Saturday.md", ".2016-10-22.md", "2016-10-22.txt", "2016-10-22.md.swp", "notes.md"]) {
    assert.equal(entryFileDate(name), null);
  }
});

test("Import plans one Entry per Day and skips everything it cannot safely bring in", () => {
  const files = [
    "notes/2019-07-04.md",
    "backup/2019-07-04-copy.md",
    "2018/05-May/2018-05-06-Sunday.md",
    "2018/03-March/2018-03-01.md",
    "._2016-10-22-Saturday.md",
    "diary/readme.md",
    "diary/2019-02-30.md",
  ];
  const plan = planImport(files, (date) => date === "2018-05-06");
  // The first file in path order claims a Day; a Day that has an Entry is never imported over.
  assert.deepEqual(plan.imports, [
    { relativePath: "2018/03-March/2018-03-01.md", date: "2018-03-01" },
    { relativePath: "backup/2019-07-04-copy.md", date: "2019-07-04" },
  ]);
  assert.deepEqual(plan.skipped.map((skip) => [skip.relativePath, skip.reason]).sort(), [
    ["._2016-10-22-Saturday.md", "hidden"],
    ["2018/05-May/2018-05-06-Sunday.md", "day-has-entry"],
    ["diary/2019-02-30.md", "invalid-date"],
    ["diary/readme.md", "no-date"],
    ["notes/2019-07-04.md", "same-day-in-import"],
  ]);
  assert.deepEqual(planImport([...files].reverse(), (date) => date === "2018-05-06").imports, plan.imports);
  assert.equal(isRealDate("2020-02-29"), true);
  assert.equal(isRealDate("2019-02-29"), false);
});

test("login attempts are limited per client over a rolling window", () => {
  const throttle = new Map();
  const start = Date.UTC(2026, 9, 27);
  for (let attempt = 0; attempt < LOGIN_FAILURE_LIMIT; attempt += 1) {
    assert.equal(loginRetryAfter(throttle, "a", start + attempt), 0);
    recordLoginFailure(throttle, "a", start + attempt);
  }
  const locked = start + LOGIN_FAILURE_LIMIT;
  assert.equal(loginRetryAfter(throttle, "a", locked), LOGIN_WINDOW_MS - LOGIN_FAILURE_LIMIT);
  // Another client keeps its own budget.
  assert.equal(loginRetryAfter(throttle, "b", locked), 0);
  // The oldest failure ageing out frees one attempt.
  assert.equal(loginRetryAfter(throttle, "a", start + LOGIN_WINDOW_MS), 0);
  recordLoginFailure(throttle, "a", start + LOGIN_WINDOW_MS);
  assert.ok(loginRetryAfter(throttle, "a", start + LOGIN_WINDOW_MS) > 0);
  clearLoginFailures(throttle, "a");
  assert.equal(loginRetryAfter(throttle, "a", start + LOGIN_WINDOW_MS), 0);
});

test("the login client is the address the nearest proxy appended", () => {
  assert.equal(loginClient(new Headers({ "x-forwarded-for": "6.6.6.6, 203.0.113.9" })), "203.0.113.9");
  assert.equal(loginClient(new Headers({ "x-real-ip": "203.0.113.9" })), "203.0.113.9");
  assert.equal(loginClient(new Headers()), "direct");
});

test("atomic writes replace a file whole, keep its permissions, and follow symlinks", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "paralog-atomic-"));
  try {
    const entry = path.join(directory, "2026-10-27-Tuesday.md");
    writeFileAtomic(entry, "First draft.\n");
    assert.equal(fs.readFileSync(entry, "utf8"), "First draft.\n");

    fs.chmodSync(entry, 0o640);
    writeFileAtomic(entry, "Second draft.\n");
    assert.equal(fs.readFileSync(entry, "utf8"), "Second draft.\n");
    assert.equal(fs.statSync(entry).mode & 0o777, 0o640);

    const link = path.join(directory, "linked.md");
    fs.symlinkSync(entry, link);
    writeFileAtomic(link, "Through the link.\n");
    assert.ok(fs.lstatSync(link).isSymbolicLink());
    assert.equal(fs.readFileSync(entry, "utf8"), "Through the link.\n");

    // Nothing is left behind for discovery to find.
    assert.deepEqual(fs.readdirSync(directory).sort(), ["2026-10-27-Tuesday.md", "linked.md"]);

    // A write that cannot finish leaves the entry as it was and says so.
    fs.chmodSync(directory, 0o500);
    try {
      assert.throws(() => writeFileAtomic(entry, "Lost?\n"));
    } finally {
      fs.chmodSync(directory, 0o700);
    }
    assert.equal(fs.readFileSync(entry, "utf8"), "Through the link.\n");
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("build info links the full commit and ignores missing or malformed values", async () => {
  const { buildInfo } = await import("../../lib/build-info.ts");
  const sha = "1998a995aeddd562e6d98ba4c3c6b1249c32d1b9";
  assert.deepEqual(buildInfo(sha, "2026-12-01"), { date: "2026-12-01", shortSha: "1998a99", commitUrl: `https://github.com/itsamenathan/paralog/commit/${sha}` });
  assert.equal(buildInfo(sha, "").date, "");
  assert.equal(buildInfo("", "2026-12-01"), null);
  assert.equal(buildInfo("not-a-sha", "2026-12-01"), null);
});

function historyEditor(doc) {
  const view = {
    state: EditorState.create({ doc, extensions: [entryHistory()] }),
    dispatch(spec) { view.state = spec.state ? spec.state : view.state.update(spec).state; },
  };
  return view;
}
const text = (view) => view.state.doc.toString();

test("undo never brings back the Entry of the Day that was open before", () => {
  const view = historyEditor("Monday");
  view.dispatch({ changes: { from: 6, insert: " secret" } });
  openEntry(view, "Tuesday", 7);
  assert.equal(view.state.selection.main.head, 7);
  assert.equal(undo(view), false);
  assert.equal(text(view), "Tuesday");
  view.dispatch({ changes: { from: 7, insert: " typed" } });
  undo(view);
  assert.equal(text(view), "Tuesday");
  redo(view);
  assert.equal(text(view), "Tuesday typed");
});

test("text that arrives while an Entry opens is not undoable, but typing during it is", () => {
  const view = historyEditor("");
  finishOpeningEntry(view, "From the journal", 16);
  assert.equal(view.state.selection.main.head, 16);
  assert.equal(undo(view), false);
  view.dispatch({ changes: { from: 0, insert: "Typed. " }, selection: { anchor: 7 } });
  finishOpeningEntry(view, "Typed. From the journal\n", null);
  assert.equal(view.state.selection.main.head, 7);
  undo(view);
  assert.equal(text(view), "From the journal\n");
});
