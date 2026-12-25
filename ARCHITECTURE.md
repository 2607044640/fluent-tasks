# fluent-tasks Architecture

Fluent Tasks (`manifest.json` id `fluent-tasks`, v1.0.60) is an Obsidian plugin. Tasks are Markdown checklists under `TodoData/*.md`. Cross-view traffic uses the `EventBus` singleton. Vault I/O uses `DataService`. There is **no** Microsoft Graph / To Do sync client; `TaskItem.msGraphId` / `msGraphListId` are optional serialized fields only. Cross-pane drag uses `window.__mstodo_drag_data` (legacy name).

## Global Invariants

1. Flat `TodoData/*.md` files are the only task store. Sidebar grouping lives in `TodoData/.metadata.json` via `vault.adapter` (Obsidian Vault API ignores dotfiles). Every list has a globally unique display name that strictly corresponds 1:1 with its physical disk filename `TodoData/<name>.md` across all groups and root, with automated collision disambiguation (`name(1)`). Each task occupies exactly one physical line; title newlines encode as `<br>` to ensure checklist metadata stays aligned. (Why chosen over a JSON/DB store: lists remain editable as ordinary checklists.)
2. Views never call `vault.modify` themselves. Mutations go `UI → DataService → AtomicIOPipeline.processFile` (or adapter for metadata), then `EventBus` notifies peers. Internal-write windows (5000ms for rename/move) suppress echo reloads. Window blur and external clipboard events (Ditto, Win+V) do not trigger premature writes. (Why chosen over per-view writes: concurrent edit + vault `modify` events would duplicate or drop tasks.)
3. Recurrence uses local calendar dates (`YYYY-MM-DD` via `timeUtils`). Rollover runs inside `TaskService.getTasks`, on a 10s interval, and on window focus. (Why chosen over UTC `Date` math: due dates must not shift by timezone.)

## Progressive Router

| Subsystem | Doc | Owns | Do not put here |
|---|---|---|---|
| Plugin lifecycle | [plugin-lifecycle](./docs/modules/plugin-lifecycle.md) | `src/main.ts` `FluentTasksPlugin`, wrappers, `EventBus` | Markdown parse, task CRUD |
| Action history (undo/redo) | [history-service](./docs/modules/history-service.md) | `HistoryService`, `HistoryToastContainer` | Task CRUD, Markdown parse |
| Sidebar coordinator | [sidebar-coordinator](./docs/modules/sidebar-coordinator.md) | `src/services/SidebarCoordinator.ts` (sidebar split checks, drag-expand, auto-collapse/expand lifecycle) | Task CRUD, Markdown parse |
| Backup service | [backup-service](./docs/modules/backup-service.md) | `BackupService`, `BackupModal` (`TodoData/Backups`) | Task domain rules, Svelte DOM |
| Markdown parser | [markdown-parser](./docs/modules/markdown-parser.md) | `src/MarkdownParser.ts` codec | Vault I/O, EventBus |
| Data facade + atomic I/O | [data-service](./docs/modules/data-service.md) | `DataService`, `AtomicIOPipeline` | Recurrence math, Svelte |
| Task CRUD | [task-service](./docs/modules/task-service.md) | `src/services/TaskService.ts` | Sidebar metadata, linked-note create |
| Lists & groups | [category-service](./docs/modules/category-service.md) | `CategoryService`, `.metadata.json` | Task line parse |
| Recurrence | [recurrence-engine](./docs/modules/recurrence-engine.md) | `RecurrenceService`, `timeUtils` | File writes, Svelte widgets |
| Linked notes | [linked-notes](./docs/modules/linked-notes.md) | `LinkedNoteService`, delete-confirm modal | List parse, recurrence |
| Search & filter | [query-search](./docs/modules/query-search.md) | `searchTasks`, `TaskSearchModal`, `filterSidebarTree` | Ranking / query language |
| Svelte UI | [svelte-ui](./docs/modules/svelte-ui.md) | ItemViews, Quick/Detail/Steps/History/Color modals, UI utils | Settings tab widgets |
| Settings | [settings](./docs/modules/settings.md) | `FluentTasksSettings`, `saveData` | Task file schema |

## Runtime Surface

View types (`src/types.ts`): `fluent-tasks-sidebar` (left), `fluent-tasks-main` (center), `fluent-tasks-detail` (right leaf, or `TaskDetailModal` when `openDetailInModal`).

Static commands: `open-all-views`, `open-sidebar`, `open-main-view`, `open-detail-view`, `search-all-tasks`, `search-current-list`, `rename-hovered-list-or-group`, `open-quick-list-modal`, `open-quick-task-modal`, `open-backup-modal`, `open-color-theme-modal`, `open-layout-modal`, `open-staged-review-modal`, `toggle-task-star-hover`, `toggle-fold-all-tasks`, `toggle-fold-markdown-note`, `undo-action`, `redo-action`, `navigate-list-back`, `navigate-list-forward`. Dynamic: `z-jump-to-list-*` from `registerCategoryCommands`.

Models in `src/types.ts`: `TaskItem` and `TaskStep` (both support optional `images?: string[]` attachments), `RecurrenceRule` (`daily` | `weekdays` | `weekly` | `custom`), `CategoryInfo`, `GroupInfo`, `SidebarItem`. Virtual category: `STARRED_CATEGORY_PATH = "__starred__"` aggregates starred tasks across all lists into a unified view. Context menu: task right-click places `Add side step (A)` (`TaskStepsModal`) as item 1, `Star task (S)` / `Remove star (S)` as item 2, `Move to... (M)` as item 3, and `Delete task (D)` as item 4, with active window single-key accelerators. Floating UI: `TaskDetailView` features an XML Copy-All button for AI prompt ingestion, completed steps collapse to single lines with expand arrows (`∨`) controlled by `collapseCompletedSteps` setting toggle, maintaining reactivity via `expandedStepIds`, a two-hairline transparent `.note-section`, and `zenHoverRevealChrome` (`body.fluent-zen-chrome`, default `true`) dimming secondary controls, footers, and empty add-step/add-note inputs in Detail and SideSteps until hovered or focused. Settings (`FluentTasksSettingTab`) are organized into 7 collapsible `<details class="ft-settings-group">` categories. Quick List Modal features 3-way layout switching (`quickListLayoutMode`: `grid` bin-packing | `table` custom blueprint board | `list` single column) with persistent group coordinate mapping (`quickListGroupPositions`), bold centered column headers (`quickListColumnTitles`, hover + `F2` rename), bidirectional wheel scrolling (`Shift+Wheel` for X), empty column compaction, zero-dead-zone glowing insertion lines with leading pips, in-flight wheel panning via window capture, RTS screen edge auto-panning (StarCraft engine with dynamic 8-directional cursors and HUD badges), inter-column drop zones, and mode-tailored status bar hints. Sidebar Coordinator features edge-only drag detection (`dragToEdgeToExpandSidebar`) with dynamic Ribbon/margin threshold calculation (`isNearLeftEdge`) to prevent premature list drawer expansion during in-list reordering. Markdown rendering (`markdownRenderUtils.ts`) formats task titles, steps, and notes across `TaskMainView`, `TaskDetailView`, and `TaskStepsModalView` (using CM6 `LiveMarkdownEditor` Live Preview on edit with click-to-caret mapping via `markdownCaretUtils.ts`, or raw `<textarea>` when Markdown rendering is disabled) styled via CSS theme tokens on `body[data-fluent-md-theme]` (`opencode-sky` default, optional `markdownDarkModeOnly` theme guard, and per-token `markdownCustomColors` overrides editable in the full-screen `ColorThemeModal` accessible from the main view header `⋮` menu -> `Color` or Settings). Task reading layout (`layoutPresetUtils.ts`, `taskReadingLayout`: built-in `'reading'` 760px left-aligned column default | `'smart-center'` 760px reading-framed centered layout | `'wide-left'` | `'wide-center'`, plus customizable built-in overrides `layoutPresetOverrides`, user-created `customLayoutPresets`, and per-list `listReadingLayouts`) resolves via `resolveTaskLayoutConfig` and is editable from the full-screen `LayoutModal` (`⋮` menu -> `Layout`, command `open-layout-modal`, or Settings). Timing: `src/constants.ts`.

On disk: `TodoData/<List>.md` (tasks), `TodoData/.metadata.json` (tree), `TodoData/.staging.json` (AI pre-write staging queue watched by `StagingService` and excluded from `BackupService`), `TodoData/<List>/<List>_<SanitizedTitle>.md` (bound notes; frontmatter `title` is the full task title and frontmatter `tags` holds `<title5>_<List>_<Group>_<taskId>`), `TodoData/attachments/` (or vault attachment path for pasted/dragged images), `TodoData/Backups/` (JSON snapshot archives), `TodoData/debug.log` (`Logger`). Plugin options: Obsidian `saveData` (`FluentTasksSettings`).

`onload` (sync): `new DataService(app)`, `new StagingService(app, dataService)`, `new SidebarCoordinator(this)`, setting tab, `Logger.init`, `loadSettings`, `registerView` ×3, global toasts (`UndoToastContainer`, `HistoryToastContainer`), `HistoryService` wiring + capture keydown for `Ctrl+Z`/`Ctrl+Y`, ribbon, commands. `onLayoutReady`: `ensureDataFolder`, `BackupService.checkDailyBackup`, vault `modify`/`create`/`delete`/`rename`/`raw` (`.staging.json` watcher + 2.5s stat check), EventBus wiring, `registerCategoryCommands`, `checkRecurringTasksRollover(true)` then 10s interval + `focus`. `onunload`: ribbon off, `EventBus.destroy()`, destroy toasts and `HistoryService`, clear `__mstodo_drag_data`.

## EventBus (`src/EventBus.ts` + `EventName`)

| Event | Typical producer → consumer |
|---|---|
| `category:selected` | Sidebar / search / jump → plugin + main `loadCategory` |
| `category:list-changed` | CategoryService → plugin `registerCategoryCommands` |
| `task:selected` | Main / search → detail leaf or modal |
| `task:updated` | CRUD + rollover + external `modify` → main/detail reload |
| `task:moved` | Sidebar drop / context move → main optimistic lists |
| `task:deleted` | Delete prompt → main/detail close |
| `task:navigate` | Search hit → main scroll/highlight |
| `detail:close` | Detail UI → detach leaf or close modal |
| `settings:changed` | `saveSettings` → main wrap-titles |
| `sidebar:trigger-rename` / `sidebar:reveal-category` | Plugin → sidebar F2 / locate |
| `staging:changed` | `StagingService` → `TaskMainView` green dot + `StagedReviewModalView` live queue |

`task:completed` is declared on `EventName` and is unused. Handlers run synchronously; `EventBus.destroy()` clears the map.

Build: `npm run dev` / `npm run build` → `esbuild.config.mjs` bundles `src/main.ts` to `main.js` (Svelte CSS injected; `copyCssPlugin` copies `main.css` → `styles.css` if present). User onboarding: [README.md](./README.md).
