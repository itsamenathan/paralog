# Paralog

A single-user journal of dated Markdown entries, shown alongside context about each day, such as photos from the user's photo library.

## Language

### Journal

**Journal**:
Everything the **Owner** has kept: all **Entries** and their **Attachments**.
_Avoid_: Diary, notebook

**Owner**:
The one person who writes in, and signs in to, the **Journal**. There are no other accounts.
_Avoid_: User, account, member

**Day**:
A calendar date as the journal sees it, whether or not anything was written on it. A **Day** has at most one **Entry** and is shown alongside its **Day context**.
_Avoid_: Date (when meaning the whole day view), page

**Today**:
The **Day** matching the **Owner**'s local date, which the journal opens on by default.
_Avoid_: Current date

**Written day**:
A **Day** whose **Entry** has prose of its own, beyond its **Entry properties** and the **Template**. Only **Written days** are marked on the calendar and counted in a **Streak**.
_Avoid_: Active day, filled day

**Streak**:
A run of consecutive **Written days**. The current **Streak** is the one that ends on **Today**; the longest **Streak** is the longest run ever.
_Avoid_: Run, chain

**Entry**:
The single Markdown document the user writes for a **Day**. A **Day** with nothing written has no **Entry** yet, which is a normal state, not an error.
_Avoid_: Post, note, journal file, record

**Import**:
The one-time act of bringing existing dated Markdown writing into the journal so each piece becomes the **Entry** for its **Day**. It is not an ongoing way to create **Entries**.
_Avoid_: Sync, hand-placing files

**Reindex**:
A repair the **Owner** runs from Settings that rebuilds what the journal knows about its **Entries** and **Attachments** from the Markdown files on disk. It never changes existing writing, but it also brings in dated files that are not **Entries** yet. **Import** is the way to bring in writing on purpose.
_Avoid_: Rescan, rebuild indexes, sync

**Save format**:
The pattern the **Owner** sets to decide where a newly created **Entry** is stored. Changing it never moves **Entries** that already exist.
_Avoid_: Path template, filename format

**Revision**:
A saved earlier state of an **Entry**, kept so the user can see what changed and go back to it.
_Avoid_: Version, backup, snapshot, history

**Template**:
The starter Markdown the user defines once for all new **Entries**. It is applied only to a new or empty **Entry**, never over existing writing.
_Avoid_: Boilerplate, default text

### Inside an Entry

**Entry property**:
A named piece of structured information at the top of an **Entry**, separate from its prose, such as a mood or location. The user can choose an icon for each property name.
_Avoid_: Front matter, metadata, field

**Tag**:
A `#word` written in an **Entry** to mark a theme, so every **Entry** carrying it can be found together. A **Tag** is a kind of **Mention**.
_Avoid_: Label, category, hashtag

**Person**:
An `@name` written in an **Entry** to mark someone who appears in it, so every **Entry** about them can be found together. A **Person** is a kind of **Mention**.
_Avoid_: Contact, user, people tag

**Mention**:
A **Tag** or a **Person** written in an **Entry**; the umbrella word for either. Searching with `#` or `@` finds the exact name for that kind of **Mention**, ignoring case. If there is no exact match, it finds names starting with the search text.
_Avoid_: Reference, link

**Attachment**:
A photo or document the user adds to an **Entry**, kept with the journal and linked from the **Entry**'s text. It is not the same as a **Day photo**.
_Avoid_: Upload, media, file

**Entry excerpt**:
The opening of an **Entry** as plain text, with its **Entry properties** and Markdown symbols removed, shown wherever an **Entry** is listed rather than opened, such as a **Memory**, a search result, or a **Mention**'s page.
_Avoid_: Snippet, preview, summary

### Editing

**Editor modes**:
The three ways an **Entry** can be viewed: **Live Preview**, **Source mode**, and **Reading mode**.
_Avoid_: View, layout

**Live Preview**:
The primary **Editor mode**, where the **Entry** is edited as Markdown but rendered inline as the user types, with the Markdown symbols revealed around the line being edited.
_Avoid_: Rich text, WYSIWYG, split preview

**Source mode**:
The **Editor mode** that shows the raw Markdown with nothing rendered, for precise editing.
_Avoid_: Raw mode, code view

**Reading mode**:
The **Editor mode** that shows the **Entry** fully rendered and not editable.
_Avoid_: Preview, view mode

**Pending**:
Describes a change to an **Entry** that is not yet safely in the journal because it is waiting on a save or on a connection to return. A **Pending** change is kept on the device and goes through automatically once it can.
_Avoid_: Unsynced, queued, dirty

**Conflict**:
The situation where the same **Entry** was changed somewhere else while the user has unsaved edits of their own. The user must choose which to keep; neither is overwritten silently.
_Avoid_: Merge error, clash

### Reminders and appearance

**Reminder**:
A scheduled prompt to write, sent at a chosen time on chosen weekdays. It can be set to always send, or to send only when the **Day** is not yet a **Written day**, so a **Template**-only **Entry** still gets its **Reminder**.
_Avoid_: Alert, nag

**Theme**:
A named color palette the user can select to restyle the whole journal, such as the dark Dracula theme or the light Alucard theme.
_Avoid_: Skin, color scheme, mode

### Looking back

**Memory**:
An earlier **Entry**, shown as an **Entry excerpt** so the user can revisit it.
_Avoid_: Flashback, past post, archive

**On this day**:
The same month and day in earlier years. It applies to both **Memories** and **Day photos**.
_Avoid_: Anniversary, previous years

**Random memory**:
A **Memory** drawn from anywhere in the journal rather than tied to the selected **Day**.
_Avoid_: Shuffle, surprise entry

### Day context

**Provider**:
An outside service the journal pulls information from for a **Day**, such as the photo library or a code-hosting account.
_Avoid_: Integration, source, plugin

**Activity**:
What a **Provider** reports for a **Day**, such as a summary of work done or a set of **Day photos**.
_Avoid_: Feed, event, log

**Day context**:
Everything shown around a **Day** besides its **Entry**: its **Activities** and **Day photos**.
_Avoid_: Sidebar content, metadata

**Widget**:
A panel on the screen that the user can show, hide, and reorder, such as the calendar, search, or a **Provider**'s **Activity**. Not every **Widget** is backed by a **Provider**.
_Avoid_: Card, module, block

### Photos

**Day photo**:
A photo from the user's photo library that was taken on a given calendar date, either the selected date or the same month and day in an earlier year.
_Avoid_: History photo, memory, image

**Photo location**:
The human-readable place where a **Day photo** was taken, made up of city, state, and country. It is a place name, never raw coordinates.
_Avoid_: GPS, coordinates, geotag
