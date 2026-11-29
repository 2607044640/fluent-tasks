# Svelte UI Views

Obsidian `ItemView` wrappers in `src/main.ts` mount Svelte 4 components. Cross-pane task drag uses `window.__mstodo_drag_data` (legacy name, not a To Do API). List/group drag uses HTML5 DnD in the sidebar and Quick modals.

## Scope Boundaries

| Component | Responsible For | MUST NOT Contain |
|---|---|---|
| `TaskSidebarView.svelte` | Tree of lists/groups, F2 rename, create list/group, drop radar for tasks, HTML5 reorder | Markdown parse |
| `TaskMainView.svelte` | Task list, add/toggle/star, svelte-dnd-action reorder, popovers, SVG lightbox, multi-select batch toolbar, bottom-right 5s undo toast, hints modal | Settings tab DOM |
| `TaskDetailView.svelte` | Title/steps/note, schedule + recurrence UI, metadata modal, linked-note button, debounced save | Category tree |
| `TaskSearchModal` | SuggestModal search (see [query-search](./query-search.md)) | — |
| `QuickListModal` + `QuickListModalView.svelte` | Keyboard list board; `filterSidebarTree`; grid spacing via `quickListMinColGap` / `quickListMinRowGap`; open list in center | Task body editor |
| `QuickTaskModal` + `QuickTaskModalView.svelte` | In-modal list+task management or navigate (`quickModalAction`) | Recurrence picker |
| `TaskDetailModal` | Hosts `TaskDetailView` with `isModal: true` | Own save path |
| `TaskStepsModal` + `TaskStepsModalView.svelte` | Large-type step editor with compact image thumbnails placed above step descriptions, draft input image previews above add-step card, `Ctrl+V` clipboard paste; `flushSaveSync` on close | Creating notes |
| `TaskImageThumbnail.svelte` | Compact thumbnail card (38px/44px) placed top-aligned above step/note text; hover + Ctrl+C copy, hover + Ctrl+X cut, click to open preview | Binary file I/O |
| `ImagePreviewModal` + `ImagePreviewModalView.svelte` | Full-screen image preview lightbox with zoom/pan and toolbar | Note parsing |
| `HistoryToastContainer.svelte` | Top-right acrylic floating toast for `Ctrl+Z` / `Ctrl+Y` action feedback | Stack management |
| `UndoToastContainer.svelte` | Bottom-right 2.5s floating undo bar for deleted task/step/list restoration | History stack storage |
| Utils `dndUtils` / `domUtils` / `popoverUtils` / `sidebarTreeUtils` / `hotkeyUtils` / `timeUtils` / `imageAttachmentUtils` | Ghost kill, portal, autosize, popover coords, tree move/filter, hotkey tips, labels, image attachment saving/clipboard | Vault writes |

## Key Invariants

1. Wrappers destroy Svelte with `$destroy()` in `onClose`. (Why chosen over leaving the component: ItemView recycle would duplicate EventBus handlers.)
2. Optimistic UI updates local arrays first, then `DataService`; main-view `addTask` does not `loadTasks()` immediately. Cross-pane finalize **must not** `saveTasks` if `movedToTarget` is set. (Why chosen over reload-after-every-write: `vault.process` races with stale reads.)
3. `TaskMainViewWrapper.navigation = true` and `getState`/`setState` persist `categoryFilepath` for Obsidian history. History restores emit `CATEGORY_SELECTED` with `fromHistory: true` so the plugin does not `setViewState` again. (Why chosen over only EventBus: back/forward would desync the leaf header.)
4. SVG lightbox modal captures window keydown and wheel events with `{ capture: true }`; Ctrl+Scroll forwards to `quickEditor.scaleHoveredBox`; exit prompts save confirmation only when `isDirty` is true.
5. Quick List Modal 3-way layouts: Supports 3 layout modes (`quickListLayoutMode`: `'grid'` | `'table'` | `'list'`). In `'grid'` mode, cards auto-bin pack into dynamic columns and group dragging is disabled to preserve layout calculation. Every column in both `'grid'` and `'table'` boards renders a bold, centered `.quick-grid-column-header` at the top (`Column 1`, `Column 2`, ... by default), supporting hover + `F2` inline renaming (plus right-click rename / reset) persisted to `plugin.settings.quickListColumnTitles` and remapped across Table column insertions/deletions via `remapTableColumnTitles`. In `'table'` mode (Custom Blueprint Grid), groups are freely positioned into columns and rows via drag-and-drop auto-snapping (`moveGroupInTable`, `moveGroupToColumnBottom`, `moveGroupToNewColumn`, `moveGroupToNewColumnAt`), automatically pruning empty columns and persisting coordinates to `plugin.settings.quickListGroupPositions`. Group card headers (`.quick-grid-card-header`), child title-wrap, title text, and count badge all declare unified `draggable="true"`, `-webkit-user-drag: element !important`, `user-select: none !important`, and `cursor: grab !important;`, accompanied by dynamic `setDragImage(headerEl)` in `handleListDragStart` so clicking and dragging anywhere across the title, count badge, or header background starts group dragging with 100% reliability, exactly mirroring `.quick-modal-list-item`; the fold chevron (`.quick-modal-group-chevron`) is strictly isolated with `cursor: pointer !important`, `draggable="false"`, and `on:dragstart|stopPropagation|preventDefault` so clicking toggles expansion without drag interference, and inline renaming (F2) continues to function seamlessly with an isolated editable input box (`-webkit-user-drag: none`). Dragging displays zero-dead-zone glowing insertion lines with leading pips (`::before` 3px accent line, `::after` 11px circular pip) in inter-card gaps; column-level `dragover` hit-testing eliminates forbidden `dropEffect = "none"` dead zones in vertical gaps; dedicated inter-column drop zones (`.quick-table-col-insert-zone`) support spawning new columns. In-flight drag wheel panning captures window wheel events with `{ capture: true }` so users can scroll or `Shift+Wheel` horizontal-pan the board while holding a drag. RTS screen edge auto-panning (StarCraft engine) triggers within 56px of the screen edge, showing dynamic 8-directional resize cursors, visual HUD arrow overlays (`◀`, `▶`, `▲`, `▼`), and proportional rAF scroll acceleration (8px~30px/frame). In `'list'` mode, renders a classic single-column layout. Bidirectional mouse wheel scrolling (`Shift+Wheel` for horizontal panning) navigates the board smoothly while isolating internal list scrolling. Status bar dynamically renders mode-specific shortcut lists.
6. Star mode (`STARRED_CATEGORY_PATH = "__starred__"`) provides a virtual aggregated view of all starred tasks across all lists; task updates route to their underlying `sourceFilepath`; settings changes propagate immediately to active leaves via `applySettingsUpdate`.
7. Inline renaming (F2 / `rename-hovered-list-or-group`) works consecutively across lists and groups in both `TaskSidebarView` and `TaskMainView` via container capture-phase keydown listeners and hover/focus tracking.
8. Context menu ordering & single-key accelerators: task right-click menu places `Add side step (A)` (opening `TaskStepsModal`) as item 1, `Star task (S)` / `Remove star (S)` as item 2, `Move to... (M)` as item 3, and `Delete task (D)` as item 4. An active window capture-phase keydown listener binds `A`, `S`, `M`, `D` strictly while the context menu is open, executing the selected operation immediately.
9. Image attachments: images pasted via `Ctrl+V` or dragged into `TaskStepsModal` or `TaskDetailView` are stored directly in the vault attachment directory (or `TodoData/attachments/`). Thumbnails are positioned strictly above the step/note text for a clean, Antigravity-style top-aligned preview. Hover shortcuts (`Ctrl+X` / `Ctrl+C`) respect active text selections in input fields. Clicking thumbnails opens `ImagePreviewModal`.
10. Header list title mode: When `showListTitleInHeader` is active, the active list name renders directly into `.view-header-title` with accent color, click-to-rename tooltip, and reduced canvas margins.
11. Compact quick-add box: The add-task input stays squished (28px height, 12px font) while empty and unfocused, smoothly animating to full size on interaction.
12. Priority weight scoring: 1–9 stepper next to task star allows direct digit presses or wheel rolling to adjust task score with stable sorting.
13. Focus isolation in `TaskDetailView`: `handleDetailHeaderClick` specifically excludes `.steps-container`, `.step-item`, `.add-step-card`, and non-title inputs (`INPUT`, non-title `TEXTAREA`). In addition, `.steps-container` has `on:click|stopPropagation` so clicking step items, the add-step card, or step textareas never hijacks the caret to the task title.
14. External clipboard & window blur guard in `TaskMainView`: `handleAddTaskBlur` checks `document.hasFocus()` and ignores window-level blur (e.g. summoning Ditto, `Win+V`, or switching windows). `handleWindowBlur` does not auto-submit unfinished drafts. `handleAddTaskKeydown` ignores `Enter` keystrokes arriving within 350ms of window focus or paste (and while `isPastingImage` is saving), preventing selection-confirm Enter keys from external clipboards from triggering premature duplicate task creation.
15. Drafting image attachments in main input: `newTaskImages` allows pasting/dropping image attachments directly into the main add-task row before title submission.
16. Creation highlight & scroll: New tasks set `justCreatedTaskId` for 1000ms, triggering a 0.2s theme accent glow border animation and smooth scrolling into view.
17. Subtle hairline separator: task cards in `TaskMainView` feature a centered hairline gradient divider (`--task-separator-width` driven by setting `taskSeparatorWidth`, default 60%) that separates tasks cleanly without altering row heights or vertical margins.
18. Completed step auto-collapse in floating detail modal (`isModal: true`): completed steps collapse into a single-line strikethrough preview row with an expand chevron (`∨`). Clicking anywhere on the row or chevron expands the step; Svelte 4 reactivity is explicitly guaranteed by passing `expandedStepIds` to `isStepCollapsed(step, expandedStepIds)` and reassigning `task = task`. Expanded completed steps render a collapse chevron (`∧`) in the right control group.
19. Tight detail footer & dimmed placeholder: `.detail-footer` uses ultra-compact padding (4px top / 2px bottom, 4px margin, 22px min-height, 6px bottom padding in fullscreen mode); footer icons are scaled down to 14px (schedule/trash) and 11px (clock/metadata add); `.note-textarea::placeholder` is softened to `opacity: 0.38` with hover (`0.65`) and focus (`0.8`) transitions.
20. Floating detail modal in-task search (`isModal: true`): `Ctrl/Cmd+F` or the header search icon opens `.task-detail-search-bar` strictly scoped to the modal detail view (`TaskDetailModal`), searching Title, Steps, Note, Why chips, and Custom metadata chips across both Markdown preview and plain-text `<textarea>` modes via `detailSearchUtils.ts`; `Enter` / `Shift+Enter` step through matches (auto-expanding collapsed completed steps before scrolling into view), while `Esc` dismisses the search bar before closing the modal.

## Numbered Data Flow

1. Plugin `registerView` → wrapper `onOpen` mounts Svelte with `{ app?, dataService, plugin }`.
2. Sidebar `selectCategory` → `CATEGORY_SELECTED` → plugin sets main leaf state → `loadCategory` → `getTasks` → split incomplete/completed.
3. Row click emits `TASK_SELECTED` → detail leaf or `TaskDetailModal` → `loadTask` (deep-copies `steps`).
4. Edits: main toggle/star/DND call `updateTask`/`saveTasks`; detail uses `scheduleSave` (`SAVE_DEBOUNCE_MS` 600) or `immediateSave`; steps modal uses 400ms debounce and `flushSaveSync` on close.
5. In-list DND: `handleDndConsider` writes `__mstodo_drag_data`; sidebar `pointermove` highlights `.category-item`; `handleGlobalPointerUp` `moveTask` + `TASK_MOVED`.
6. Quick List Enter → `openCategoryInCenterOnly` (collapse sidebars, reveal main, emit select, close). Quick Task `handlePrimaryAction` either toggles in-modal (`direct`) or navigates (`navigate`).

## Side-effects API

| Method | Signature | Side-Effects |
|---|---|---|
| `TaskMainView.loadCategory` | `(cat: CategoryInfo): Promise<void>` | Reads list file via `getTasks` |
| `TaskMainView.getCurrentCategory` | `(): CategoryInfo \| null` | None |
| `TaskMainView.addTask` / `toggleComplete` / `toggleStar` | — | Vault write + EventBus |
| `TaskMainView.handleDndFinalize` | `(e, 'incomplete' \| 'completed')` | May `saveTasks` or skip if cross-pane |
| `TaskSidebarView.triggerRenameHoveredOrActive` | `(): boolean` | Starts inline rename |
| `TaskSidebarView.locateAndRevealCategory` | `(filepath: string): Promise<boolean>` | May expand group + `saveSidebarState`; DOM scroll |
| `TaskSidebarView.handleGlobalPointerUp` | `(e: PointerEvent)` | `moveTask` + `TASK_MOVED` |
| `TaskDetailView.loadTask` | `(t: TaskItem, filepath: string): void` | Local state only |
| `TaskDetailView.immediateSave` / `scheduleSave` | — | Optional note rename + `updateTask` + EventBus |
| `TaskDetailView.handleLinkNoteClick` | — | Create/open note + save `note_link` |
| `TaskStepsModalView.flushSaveSync` | `(): void` | `updateTask` if debounce pending |
| `QuickListModalView.openCategoryInCenterOnly` | `(cat): Promise<void>` | Collapse sidebars; EventBus; close modal |
| `QuickListModalView.toggleLayoutMode` | `(): Promise<void>` | Writes `quickListGridLayout`; `saveSettings` |
| `killDndGhostElement` / `injectDndGhostShield` / `removeDndGhostShield` | `(): void` | DOM/CSS only |
| `portal` / `autosize` | Svelte actions | Move node to `document.body` / resize textarea |

## Recipes

1. **Add a task** — Main input Enter → `TaskMainView.addTask` → `DataService.addTask`.
2. **Open details** — Click row → `TASK_SELECTED` → leaf or `FluentTasksPlugin.openTaskDetailModal`.
3. **Move task to another list** — Drag onto sidebar row (`__mstodo_drag_data`) or context menu → `moveTask`.
4. **Reorder lists** — Sidebar HTML5 DnD → `saveSidebarState`. Shared helper in Quick modals: `moveSidebarItem` (`sidebarTreeUtils.ts`).
5. **Edit steps in the large modal** — Click steps badge → `TaskStepsModal`; close calls `flushSaveSync`.
6. **Quick List board** — Command `open-quick-list-modal`; grid vs list is `plugin.settings.quickListGridLayout`; column/row gaps are `quickListMinColGap` / `quickListMinRowGap`.
7. **Ctrl-hover title peek** — `isQuickPeekModifierPressed` (Ctrl on Windows/Linux, not Win/Super; Meta or Ctrl on macOS) → `showPopover(..., 'title')`.
8. **Drag lists in Quick View** — Normal lists drag to reorder/move across groups; group dragging is blocked with notice.
9. **Move-to submenu** — Context menu hierarchical move-to with search modal fallback.
10. **Image attachments & shortcuts** — `Ctrl+V` pastes images into steps or notes; drag-and-drop file onto modal/detail adds image; hover thumbnail + `Ctrl+C` to copy to clipboard, hover + `Ctrl+X` to cut, click to open full-screen lightbox.
11. **Add side step from context menu** — Right-click any task → `Add side step (A)` (item 1) opens `TaskStepsModal`; `Star task (S)` is item 2.
12. **Single-key context accelerators** — Right-click any task card, then press `A` (side step), `S` (star), `M` (move), or `D` (delete).
13. **Step collapse & expand** — In floating modal mode, completed checklist steps collapse to single lines; click the chevron (`∨`) or text row to expand and edit, or click the collapse chevron (`∧`) to tuck it back.
14. **Quick List 3-way layout & Table board arrangement** — Click top-right layout button in Quick List modal to cycle Grid -> Table -> List. In Table mode, drag any group card header to snap above/below another group, drop onto the column bottom dropzone, or drop onto the right-hand new-column dropzone to spawn a new column. Dragging from anywhere along the group header bar initiates card drag reliably due to pointer delegation on child text/badges; click only the chevron icon (`▼`/`▶`) to collapse/expand. Column/row coordinates persist in settings without altering task or metadata files. Smooth bidirectional panning via mouse wheel (`Shift+Wheel` for horizontal).

<!-- BEGIN USER-SPECIFIED -->
<!-- END USER-SPECIFIED -->
