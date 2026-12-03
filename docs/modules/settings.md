# Settings and Configuration

Plugin settings are `FluentTasksSettings` stored by Obsidian `Plugin.saveData` / `loadData` (typically the plugin `data.json`). Not the task store (`TodoData/`).

## Scope Boundaries

| Component | Responsible For | MUST NOT Contain |
|---|---|---|
| `FluentTasksSettings` + `DEFAULT_SETTINGS` (`src/settings.ts`) | Shape and defaults | Vault task files |
| `FluentTasksSettingTab.display` | Color picker, toggles, dropdown, Quick List gap sliders | View mounting, EventBus subscriptions |
| `FluentTasksPlugin.loadSettings` / `saveSettings` / `applySettings` | Merge defaults, persist, CSS vars, emit `SETTINGS_CHANGED` | Defining new keys without the interface |
| `quickModalTipCount` | Incremented by `recordHotkeyTipShown` (`src/utils/hotkeyUtils.ts`), not shown as a Setting control | User-facing tip copy (lives in Quick modals) |

## Key Invariants

1. `loadSettings` is `Object.assign({}, DEFAULT_SETTINGS, await loadData())`. Missing keys get defaults. (Why chosen over requiring a full `data.json`: upgrades add fields.)
2. Accent color is applied as CSS custom properties on `document.body`, not Svelte theme stores. (Why chosen over per-component props: one paint for all leaves.)
3. Turning **on** `openDetailInModal` calls `handleDetailModalModeEnabled` (detach detail leaves, collapse right split if it was showing plugin detail). Turning **off** closes `activeDetailModal` if any. (Why chosen over leaving both UIs open: two detail surfaces would diverge.)
4. Categorized settings structure: the setting tab organizes all controls into 6 standardized sections with uniform prefixes: 1. `Appearance / 外观` (Prefix: `Appearance: ` / `外观：`), 2. `Sidebar & Lists / 侧边栏与清单` (Prefix: `Sidebar: ` / `侧边栏：`), 3. `Board & Quick Modals / 任务看板与浮窗` (Prefix: `Board: ` / `看板：`), 4. `Details & Cards / 任务详情与卡片` (Prefix: `Details: ` / `详情：`), 5. `Data & Safety / 数据与安全` (Prefix: `Data: ` / `数据：`), 6. `Developer & Debug / 开发者与调试` (Prefix: `Debug: ` / `调试：`). This ensures intuitive discovery and consistent naming across languages.

## Numbered Data Flow

1. `onload` (sync) `addSettingTab` then `await loadSettings()`. Layout-ready loads again and `applySettings()`.
2. Each control `onChange` writes `plugin.settings.*`, `await saveSettings()` (`saveData` + `SETTINGS_CHANGED`).
3. Color picker also listens native `input` for live drag.
4. `hideRibbonIcon` change calls `refreshRibbonIcon()`.
5. `TaskMainView` listens `SETTINGS_CHANGED` to refresh `wrapTaskTitles`.
6. Quick List grid toggle in the tab updates `quickListGridLayout`; the modal also has `toggleLayoutMode` which writes the same key. Gap sliders write `quickListMinColGap` / `quickListMinRowGap` (read by `QuickListModalView` when packing the board).

## Side-effects API

| Method | Signature | Side-Effects |
|---|---|---|
| `FluentTasksPlugin.loadSettings` | `(): Promise<void>` | Reads plugin data; assigns `this.settings` |
| `FluentTasksPlugin.saveSettings` | `(): Promise<void>` | Writes plugin data; EventBus `SETTINGS_CHANGED` |
| `FluentTasksPlugin.applySettings` | `(): void` | `--todo-accent`, `--todo-accent-glow`, `--todo-accent-light` |
| `FluentTasksPlugin.refreshRibbonIcon` | `(): void` | Add/remove ribbon |
| `FluentTasksPlugin.handleDetailModalModeEnabled` | `(): void` | Detach `VIEW_TYPE_DETAIL`; maybe collapse right split |
| `FluentTasksSettingTab.display` | `(): void` | Rebuilds settings DOM |
| `getModalHotkeyTipInfo` | `(app, plugin, commandId): HotkeyTipInfo` | Reads `hotkeyManager.customKeys` and `quickModalTipCount` |
| `recordHotkeyTipShown` | `(plugin): void` | Increments `quickModalTipCount`; `saveSettings` |

## Recipes

1. **Change accent** — Settings → Accent Color → `saveSettings` + `applySettings`.
2. **Details as modal** — toggle “Open Task Details in Floating Modal”; enabling detaches the right pane.
3. **Hide ribbon** — toggle → `refreshRibbonIcon`.
4. **Quick List board** — “Quick List: Layout Mode” selects between Grid Board (Auto), Table Board (Custom), and Classic Single-Column List. Gaps: “Min Column Gap” (10–64, step 2) and “Min Row Gap” (8–48, step 2). Group positions in Table mode are persisted into `quickListGroupPositions`, and custom column titles (defaulting to `Column 1`, `Column 2`, ...) are persisted into `quickListColumnTitles`.
5. **Edge drag sidebar expansion** — “Sidebar: Only Expand Near Left Edge on Drag” (`dragToEdgeToExpandSidebar`) prevents premature left sidebar drawer opening during in-list reordering, waiting until cursor nears screen left edge.
6. **Hotkey tip cap** — Quick List/Task `onOpen` uses `getModalHotkeyTipInfo(..., "fluent-tasks:open-quick-list-modal" \| "...open-quick-task-modal")`; `MAX_TIP_COUNT = 5`; skipped if a custom hotkey already exists.
7. **Task separator line width** — Settings → Appearance: Task Separator Line Width (`taskSeparatorWidth`, 20–100%, step 5, default 60%) updates CSS property `--task-separator-width` to customize hairline divider length between tasks.
8. **List file view redirect** — Settings → System & Workflow: “System: Open external TodoData list links in Fluent Tasks” (`openListFilesInPluginView`, default `false`) redirects external opens of top-level `TodoData/*.md` (e.g. `obsidian://open` without recent in-app input) into the Fluent Tasks main view while keeping internal opens like Global Search (`Ctrl+Shift+F`) in raw Markdown.
9. **Task Markdown rendering, themes & Color Theme studio** — Settings → Appearance (`enableMarkdownRendering`, `markdownDarkModeOnly`, `markdownTheme`, `markdownCustomColors`) and the full-screen `ColorThemeModal` (launched via the main list `⋮` menu → `Color`, Settings → `Open color theme`, or command `open-color-theme-modal`) provide 6 preset palettes (`opencode-sky | ice-blue | github-dark | tokyo-night | catppuccin-mocha | minimal`), live rendered Markdown preview, and per-token hex/picker customization with 0ms live updates via `document.body.setCssProps`.
10. **Task reading layout, presets & Layout Studio** — Settings → Reading layout & zen UI (`taskReadingLayout`: `'reading'` default 760px left-aligned column | `'smart-center'` 760px reading-framed centered layout | `'wide-left'` | `'wide-center'`), customizable built-in preset overrides (`layoutPresetOverrides`), user-created custom presets (`customLayoutPresets`), and per-list `categoryFilepath` overrides (`listReadingLayouts`) resolve via `resolveTaskLayoutConfig` (`src/utils/layoutPresetUtils.ts`) and can be edited live inside the full-screen `LayoutModal` (`⋮` menu → `Layout`, command `open-layout-modal`, or Settings).
11. **Zen hover-reveal chrome & categorized Settings** — Settings → Reading layout & zen UI (`zenHoverRevealChrome`, default `true`) applies `body.fluent-zen-chrome` so Detail (`TaskDetailView`) and SideSteps (`TaskStepsModalView`) fade secondary buttons, footers, and empty add-step/add-note bars until hovered or focused, alongside a clean two-hairline transparent `.note-section`. `FluentTasksSettingTab` groups all options into 7 collapsible `<details class="ft-settings-group">` categories.
12. **On-demand Task Fold Mode & inline SideSteps** — Settings → Reading layout & zen UI (`enableTaskFoldMode`, `taskFoldShowSteps`, `taskFoldCollapseAllShortcut`, `taskFoldExpandAllShortcut`, `taskFoldResetShortcut`, `listFoldStates`). Lists stay in the original normal layout until Fold Mode is activated per list via `Ctrl+Shift+C` (Fold all) or `Ctrl+Shift+O` (Expand all); pressing `Ctrl+Shift+R` restores the normal layout (`listFoldStates` key removed). When inline SideSteps are expanded on a task, the redundant `0/4` steps counter badge hides automatically.
13. **Optional per-list descriptions** — Stored in `listDescriptions` (`Record<filepath, string>`, auto-migrated on list rename). Empty by default with zero visible UI; added/edited discreetly via the main list `⋮` menu (`Add/Edit list description`) or command `edit-list-description`. When set, a subtle note icon appears beside the list title (leaf header or in-body `<h1>`) that reveals the Markdown-rendered description on hover and opens the editor on click.

### Default values (`DEFAULT_SETTINGS`)

| Key | Default |
|---|---|
| `accentColor` | `"#8b5cf6"` |
| `enableMarkdownRendering` | `true` |
| `markdownTheme` | `'opencode-sky'` |
| `markdownDarkModeOnly` | `true` |
| `markdownCustomColors` | `{}` |
| `taskSeparatorWidth` | `90` |
| `openDetailInModal` | `false` |
| `fullscreenDetailModal` | `true` |
| `collapseCompletedSteps` | `true` |
| `hideDetailBadge` | `false` |
| `enableCtrlHoverQuickPeek` | `false` |
| `minimalPlaceholders` | `false` |
| `zenHoverRevealChrome` | `true` |
| `injectAiArchiveDirective` | `true` |
| `openListFilesInPluginView` | `false` |
| `hideLeftSidebar` | `false` |
| `autoExpandSidebarOnDrag` | `false` |
| `dragToEdgeToExpandSidebar` | `false` |
| `autoExpandSidebar` | `true` |
| `autoCollapseSidebarOnSwitch` | `true` |
| `searchHideCompleted` | `true` |
| `hideRibbonIcon` | `false` |
| `wrapTaskTitles` | `true` |
| `enableTaskFoldMode` | `true` |
| `taskFoldDefaultCollapsed` | `false` |
| `taskFoldShowSteps` | `true` |
| `taskFoldCollapseAllShortcut` | `'Ctrl+Shift+C'` |
| `taskFoldExpandAllShortcut` | `'Ctrl+Shift+O'` |
| `taskFoldResetShortcut` | `'Ctrl+Shift+R'` |
| `listFoldStates` | `{}` |
| `listDescriptions` | `{}` |
| `taskReadingLayout` | `'reading'` |
| `listReadingLayouts` | `{}` |
| `layoutPresetOverrides` | `{}` |
| `customLayoutPresets` | `[]` |
| `centerAlignTasks` | `false` |
| `disableStars` | `false` |
| `hiddenStarMode` | `false` |
| `showStepsProgressPill` | `false` |
| `mainListTitleSize` | `'medium'` |
| `showListTitleInHeader` | `false` |
| `quickModalAction` | `'direct'` |
| `quickModalTipCount` | `0` |
| `quickListGridLayout` | `true` |
| `quickListLayoutMode` | `'grid'` |
| `quickListGroupPositions` | `{}` |
| `quickListColumnTitles` | `{}` |
| `quickListMinColGap` | `16` |
| `quickListMinRowGap` | `12` |
| `quickListMaxCardWidth` | `320` |
| `quickListFocusCenter` | `false` |
| `dailyBackupEnabled` | `true` |
| `undoDurationSeconds` | `2.5` |
| `enableTaskWeightMode` | `false` |
| `enableFocusedLists` | `false` |
| `focusedLists` | `[]` |

<!-- BEGIN USER-SPECIFIED -->
<!-- END USER-SPECIFIED -->
