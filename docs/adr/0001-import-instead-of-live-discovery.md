# Bring existing writing in with a one-time Import, not live discovery

Paralog used to scan the data directory on nearly every read and treat any `.md` file with a `YYYY-MM-DD` in its name as an **Entry**, so hand-placed files appeared on their own. That scan is why the code has rules for `._` AppleDouble files, hidden folders and duplicate dates. We stopped supporting hand-placed files as a way to create **Entries**: the editor creates them, and a deliberate, one-time **Import** command brings in old writing. Hand-placing was only ever meant as a way to bring existing writing in, and silent pickup of stray files made the journal's contents depend on what happened to be on disk.

## Decisions

- **Import** is a command run on the server, reading from a folder. It copies each dated file into the **Save format** layout and leaves the originals untouched. A `--dry-run` flag lists what would happen without writing.
- Import skips hidden files and folders, `._` files and filenames without a date, and reports what it skipped. A second file for a **Day** that already has an **Entry** (or earlier in the same import) is skipped and reported. Import never changes writing that is already in the journal.
- At runtime Paralog no longer picks up new files. The index is rebuilt from the Markdown files only by Import, an explicit reindex, or when `journal.db` is missing. Edits made directly to an existing **Entry**'s file still sync, as before.
- On the first start after the change there is no automatic import. Paralog logs one line saying how many dated Markdown files are not in the journal and pointing to the command.

## Considered options

- **Keep live discovery and just stop documenting it.** Nothing changes for the owner, but the clutter rules stay and the journal's contents keep depending on stray files.
- **Remove scanning entirely and track each Entry's path only in the index.** Simplest code, but a lost `journal.db` would lose the calendar even though the Markdown files are the source of truth.
- **An Import screen in Settings, or an automatic import on first start.** More to build and secure, or a surprising copy of files nobody asked for. A command fits an act done once by one self-hosting owner.
