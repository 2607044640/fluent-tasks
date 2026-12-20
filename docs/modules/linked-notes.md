# Linked Notes

Optional hard-bound Markdown notes under `TodoData/<ListName>/` with YAML `taskId`. Bidirectional title sync. Not a Microsoft To Do attachment API.

## Scope Boundaries

| Component | Responsible For | MUST NOT Contain |
|---|---|---|
| `LinkedNoteService` (`src/services/LinkedNoteService.ts`) | Path sanitize, folder ensure, create/open note, title ↔ filename sync, rename echo suppression | Task list parse, recurrence |
| `ConfirmDeleteLinkedNoteModal` + `promptDeleteTaskWithLinkedNote` | Ask keep/trash note when deleting a task that resolves to a `TFile` | Sidebar tree |
| `TaskDetailView` header button | Create or open `task.note_link`; hover-link preview; context menu unlink / unlink+delete | Implementing rename math (delegates to service) |
| `FluentTasksPlugin` vault `rename` | Call `syncNoteRenameToTasks` unless `isInternalRename` | Creating notes |

## Key Invariants

1. Dedicated notes live at `TodoData/<List>/<List>_<SanitizedTitle>.md` (disambiguated as `__<taskId>` only if another task in the same list shares the identical sanitized title). Frontmatter `title` is the full task title, and frontmatter `tags` carries `<title5>_<List>_<Group>_<taskId>` (`<title5>` is the first 5 letters or digits of the task title with newlines skipped; a list with no sidebar group uses `ungrouped`). (Why: tabs and note headers show the readable `<List>_<Title>` while the compact identifier tag remains searchable in frontmatter.)
2. Plugin-driven renames call `markInternalRename` (default 2000ms) + `markInternalWrite` so vault `rename` does not bounce the title back. (Why chosen over a lock file: short TTL map.)
3. `isHardBoundNote(note_link)` is true when the cleaned path starts with `TodoData/`. Soft wikilinks elsewhere are still stored on `TaskItem.note_link` but delete-prompt / sync treat missing files as “no physical note”. (Why chosen over requiring every link to be hard-bound: users can paste `[[Note]]`.)
4. Non-intrusive rename sync: when a linked note's title is renamed outside Fluent Tasks (e.g. in Obsidian Markdown editor), task metadata and wikilinks synchronize in the background without popping open the right detail sidebar (`isPluginPageActive` check).
5. Multi-line preservation: `<br>` and `\n` are skipped while collecting the 5-character filename prefix, never written as `-br-`. A task-title change renames the file to the new prefix and rewrites frontmatter `title`. IME composition suppresses premature keystroke renames.

## Numbered Data Flow

1. Detail (or empty `note_link`) click → `createOrGetLinkedNote`: if existing file resolves (via path or `taskId`), return it; else `ensureFolderExists`, `getAvailableNotePath` (suffix ` (1)`, ` (2)`, …), `vault.create` with frontmatter (`title` and `tags` only, blank body without copying `task.note`), set `note_link` to `[[pathWithoutMd]]`, `immediateSave`, `openLinkedNoteFile`.
2. Task title save → `syncTaskTitleToNote`: if hard file basename (minus collision suffix) differs, `fileManager.renameFile` with `categoryFilepath` lock protection, recover from EBUSY, and return healed/new wikilink.
3. User renames the note in Obsidian → plugin `rename` listener → `syncNoteRenameToTasks`: match `frontmatter.taskId` or `note_link` path (including short links only if the old file sat in that list’s notes folder) → update first line of `task.title` preserving multi-line breaks, set `note_link` → `updateTask` → `TASK_UPDATED`.
4. Delete task → `promptDeleteTaskWithLinkedNote`: no file → delete task immediately; else modal: cancel / task only / task+trash note.

## Side-effects API

| Method | Signature | Side-Effects |
|---|---|---|
| `markInternalRename` / `isInternalRename` | `(oldPath, newPath, windowMs?): void` / `(old, new): boolean` | In-memory TTL map |
| `sanitizeNoteTitle` | `(title: string): string` | Strips `<br>`, HTML, illegal characters |
| `getTaskNotesFolder` | `(categoryFilepath: string): string` | None (pure) |
| `ensureFolderExists` | `(app, folderPath): Promise<void>` | May `vault.createFolder` per segment |
| `findFileByTaskId` / `findFileByTaskIdAsync` | `(app, taskId, categoryFilepath?): TFile \| null` | Metadata / vault frontmatter lookup |
| `resolveLinkedNoteFile` | `(app, noteLink?, sourcePath?, taskId?): TFile \| null` | Path lookup with `taskId` fallback |
| `openLinkedNoteFile` | `(app, file): Promise<void>` | Focus existing markdown leaf or `getLeaf("tab").openFile` |
| `trashTaskNoteFile` | `(app, file): Promise<"local-trash" \| "file-manager">` | Moves note to `.trash/` if `obsidian-trash-explorer` is active, else `fileManager.trashFile` |
| `getAvailableNotePath` | `(app, folder, baseTitle, currentFilePath?): string` | None (lookup) |
| `createOrGetLinkedNote` | `(app, task, categoryFilepath, dataService?)` | May create folder + `.md` named `<List>_<SanitizedTitle>` with tag `<title5>_<List>_<Group>_<id>` |
| `syncTaskTitleToNote` | `(app, task, categoryFilepath, dataService?)` | May `renameFile`, auto-heals `note_link` |
| `syncNoteRenameToTasks` | `(app, dataService, oldPath, newFile)` | May `updateTask` + EventBus, preserves lines |
| `promptDeleteTaskWithLinkedNote` | `(app, task, categoryFilepath, dataService, onDeleted?)` | Modal; optional `trashFile`; `deleteTask`; `TASK_DELETED` |

## Recipes

1. **Bind a note from detail** — header click `handleLinkNoteClick` → `createOrGetLinkedNote` → save `note_link` → open tab.
2. **Rename task and note together** — `TaskDetailView` keeps mid-typing `scheduleSave` silent (task text only), skips linked-note rename on Alt-Tab window blur while editing the title, and calls serialized `syncTaskTitleToNote` via `flushSaveSync` / trailing passive-blur sync once title editing finishes.
3. **Rename note in file explorer** — vault `rename` → `LinkedNoteService.syncNoteRenameToTasks`.
4. **Delete with prompt** — `TaskMainView` / `TaskDetailView` / Quick Task modal call `promptDeleteTaskWithLinkedNote`.

<!-- BEGIN USER-SPECIFIED -->
<!-- END USER-SPECIFIED -->
