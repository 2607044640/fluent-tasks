import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import type FluentTasksPlugin from "./main";
import { disableSpellcheck } from "./utils/domUtils";
import { t } from "./lang/helpers";
import { MarkdownParser } from "./MarkdownParser";
import {
    MARKDOWN_THEME_OPTIONS,
    type MarkdownCustomColors,
    type MarkdownThemeId,
} from "./utils/markdownRenderUtils";
import {
    getAllLayoutPresets,
    resolveActiveLayoutPresetId,
    resolveTaskLayoutConfig,
    type LayoutPreset,
    type LayoutPresetConfig,
    type LayoutPresetId,
} from "./utils/layoutPresetUtils";
import {
    DEFAULT_EXPAND_ALL_SHORTCUT,
    DEFAULT_FOLD_ALL_SHORTCUT,
    DEFAULT_RESET_FOLD_LAYOUT_SHORTCUT,
    formatShortcutFromEvent,
    type ListFoldState,
} from "./utils/taskFoldUtils";

export type TaskReadingLayout = LayoutPresetId;
export type { LayoutPresetId, LayoutPresetConfig, LayoutPreset };
export { resolveTaskLayoutConfig, getAllLayoutPresets };

export interface FluentTasksSettings {
    accentColor: string;
    openDetailInModal: boolean;
    fullscreenDetailModal: boolean;
    hideLeftSidebar: boolean;
    autoExpandSidebarOnDrag: boolean;
    dragToEdgeToExpandSidebar: boolean;
    autoExpandSidebar: boolean;
    autoCollapseSidebarOnSwitch: boolean;
    searchHideCompleted: boolean;
    hideRibbonIcon: boolean;
    wrapTaskTitles: boolean;
    enableTaskFoldMode: boolean;
    taskFoldToggleMode: boolean;
    taskFoldDefaultCollapsed: boolean;
    taskFoldShowSteps: boolean;
    taskFoldCollapseAllShortcut: string;
    taskFoldExpandAllShortcut: string;
    taskFoldResetShortcut: string;
    listFoldStates: Record<string, ListFoldState>;
    listDescriptions: Record<string, string>;
    quickModalAction: 'direct' | 'navigate';
    quickModalTipCount: number;
    quickListGridLayout: boolean;
    quickListLayoutMode: 'grid' | 'table' | 'list';
    quickListGroupPositions: Record<string, [number, number]>;
    quickListColumnTitles: Record<string, string>;
    quickListMinColGap: number;
    quickListMinRowGap: number;
    quickListFocusCenter: boolean;
    defaultQuickListFocusFilepath: string;
    dailyBackupEnabled: boolean;
    lastDailyBackupDate: string;
    undoDurationSeconds: number;
    enableTaskWeightMode: boolean;
    quickListSearchMode: 'list' | 'task';
    taskReadingLayout: TaskReadingLayout;
    listReadingLayouts: Record<string, TaskReadingLayout>;
    layoutPresetOverrides: Record<string, Partial<LayoutPresetConfig>>;
    customLayoutPresets: LayoutPreset[];
    centerAlignTasks: boolean;
    disableStars: boolean;
    hiddenStarMode: boolean;
    quickListTitleAlignment: 'center' | 'left';
    quickListMaxCardWidth: number;
    showStepsProgressPill: boolean;
    enableFocusedLists: boolean;
    focusedLists: string[];
    mainListTitleSize: 'small' | 'medium' | 'large';
    showListTitleInHeader: boolean;
    taskSeparatorWidth: number;
    collapseCompletedSteps: boolean;
    hideDetailBadge: boolean;
    enableCtrlHoverQuickPeek: boolean;
    minimalPlaceholders: boolean;
    injectAiArchiveDirective: boolean;
    openListFilesInPluginView: boolean;
    enableMarkdownRendering: boolean;
    markdownTheme: MarkdownThemeId;
    markdownDarkModeOnly: boolean;
    markdownCustomColors: MarkdownCustomColors;
    zenHoverRevealChrome: boolean;
    zenMainListHoverReveal: boolean;
}

export const DEFAULT_SETTINGS: FluentTasksSettings = {
    accentColor: "#8b5cf6",
    openDetailInModal: false,
    fullscreenDetailModal: true,
    collapseCompletedSteps: true,
    hideDetailBadge: false,
    enableCtrlHoverQuickPeek: false,
    minimalPlaceholders: false,
    injectAiArchiveDirective: true,
    openListFilesInPluginView: false,
    enableMarkdownRendering: true,
    markdownTheme: "opencode-sky",
    markdownDarkModeOnly: true,
    markdownCustomColors: {},
    zenHoverRevealChrome: true,
    zenMainListHoverReveal: false,
    hideLeftSidebar: false,
    autoExpandSidebarOnDrag: false,
    dragToEdgeToExpandSidebar: false,
    autoExpandSidebar: true,
    autoCollapseSidebarOnSwitch: true,
    searchHideCompleted: true,
    hideRibbonIcon: false,
    wrapTaskTitles: true,
    enableTaskFoldMode: true,
    taskFoldToggleMode: false,
    taskFoldDefaultCollapsed: false,
    taskFoldShowSteps: true,
    taskFoldCollapseAllShortcut: DEFAULT_FOLD_ALL_SHORTCUT,
    taskFoldExpandAllShortcut: DEFAULT_EXPAND_ALL_SHORTCUT,
    taskFoldResetShortcut: DEFAULT_RESET_FOLD_LAYOUT_SHORTCUT,
    listFoldStates: {},
    listDescriptions: {},
    taskReadingLayout: "reading",
    listReadingLayouts: {},
    layoutPresetOverrides: {},
    customLayoutPresets: [],
    centerAlignTasks: false,
    disableStars: false,
    hiddenStarMode: false,
    showStepsProgressPill: false,
    mainListTitleSize: 'medium',
    showListTitleInHeader: false,
    quickModalAction: 'direct',
    quickModalTipCount: 0,
    quickListGridLayout: true,
    quickListLayoutMode: 'grid',
    quickListGroupPositions: {},
    quickListColumnTitles: {},
    quickListMinColGap: 14,
    quickListMinRowGap: 10,
    quickListMaxCardWidth: 380,
    quickListFocusCenter: false,
    defaultQuickListFocusFilepath: "",
    dailyBackupEnabled: true,
    lastDailyBackupDate: "",
    undoDurationSeconds: 2.5,
    enableTaskWeightMode: false,
    quickListSearchMode: 'list',
    quickListTitleAlignment: 'center',
    enableFocusedLists: false,
    focusedLists: [],
    taskSeparatorWidth: 90,
}

export class FluentTasksSettingTab extends PluginSettingTab {
    plugin: FluentTasksPlugin;
    private openGroups = new Set<string>(["appearance-reading", "markdown-theme"]);

    constructor(app: App, plugin: FluentTasksPlugin) {
        super(app, plugin);
        this.plugin = plugin;
    }

    private createSettingsGroup(
        parent: HTMLElement,
        id: string,
        title: string,
        subtitle: string
    ): HTMLElement {
        const details = parent.createEl("details", { cls: "ft-settings-group" });
        details.open = this.openGroups.has(id);
        details.addEventListener("toggle", () => {
            if (details.open) {
                this.openGroups.add(id);
            } else {
                this.openGroups.delete(id);
            }
        });
        const summary = details.createEl("summary", { cls: "ft-settings-summary" });
        summary.createSpan({ cls: "ft-settings-summary-title", text: title });
        summary.createSpan({ cls: "ft-settings-summary-desc", text: subtitle });
        return details.createDiv({ cls: "ft-settings-group-body" });
    }

    private addShortcutRecorderSetting(
        parent: HTMLElement,
        name: string,
        desc: string,
        currentValue: string,
        defaultValue: string,
        onSave: (nextShortcut: string) => Promise<void>
    ): void {
        let inputElRef: HTMLInputElement | null = null;
        new Setting(parent)
            .setName(name)
            .setDesc(desc)
            .addText((text) => {
                text.setPlaceholder(`Click & press (e.g. ${defaultValue})`)
                    .setValue(currentValue);
                const inputEl = text.inputEl;
                inputElRef = inputEl;
                inputEl.readOnly = true;
                inputEl.classList.add("ft-shortcut-recorder-input");
                inputEl.addEventListener("keydown", async (e: KeyboardEvent) => {
                    if (e.key === "Tab") return;
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.key === "Escape") {
                        inputEl.blur();
                        return;
                    }
                    if (e.key === "Backspace" || e.key === "Delete") {
                        inputEl.value = "";
                        await onSave("");
                        return;
                    }
                    const formatted = formatShortcutFromEvent(e);
                    if (!formatted) return;
                    inputEl.value = formatted;
                    await onSave(formatted);
                });
            })
            .addExtraButton((btn) =>
                btn
                    .setIcon("rotate-ccw")
                    .setTooltip(`Reset to ${defaultValue}`)
                    .onClick(async () => {
                        if (inputElRef) inputElRef.value = defaultValue;
                        await onSave(defaultValue);
                    })
            )
            .addExtraButton((btn) =>
                btn
                    .setIcon("x")
                    .setTooltip("Disable shortcut")
                    .onClick(async () => {
                        if (inputElRef) inputElRef.value = "";
                        await onSave("");
                    })
            );
    }

    display(): void {
        const { containerEl } = this;
        containerEl.empty();
        disableSpellcheck(containerEl);

        // =============================================
        // 1. Reading Layout & Zen UI
        // =============================================
        const readingEl = this.createSettingsGroup(
            containerEl,
            "appearance-reading",
            "Reading layout & zen UI",
            "Layout modes, hover-reveal controls, dividers, and placeholders"
        );

        new Setting(readingEl)
            .setName("Task list: Default reading layout")
            .setDesc("Default reading layout preset for task lists (customizable inside Layout studio). Individual lists can remember their own override from the list menu or Layout studio.")
            .addDropdown(dropdown => {
                const presets = getAllLayoutPresets(this.plugin.settings);
                for (const preset of presets) {
                    const suffix = preset.id === "reading" ? " (Default)" : "";
                    dropdown.addOption(preset.id, `${preset.name}${suffix}`);
                }
                dropdown
                    .setValue(resolveActiveLayoutPresetId(this.plugin.settings))
                    .onChange(async (value: string) => {
                        this.plugin.settings.taskReadingLayout = value;
                        const resolved = resolveTaskLayoutConfig(this.plugin.settings);
                        this.plugin.settings.centerAlignTasks = resolved.config.textAlign === "center";
                        await this.plugin.saveSettings();
                    });
            })
            .addExtraButton(button => button
                .setIcon("rotate-ccw")
                .setTooltip("Reset per-list layout overrides")
                .onClick(async () => {
                    this.plugin.settings.listReadingLayouts = {};
                    await this.plugin.saveSettings();
                }));

        new Setting(readingEl)
            .setName("Task list: Layout studio")
            .setDesc("Open the full-screen layout editor with live preview, column width controls, and customizable presets.")
            .addButton(button => button
                .setButtonText("Open layout studio")
                .setCta()
                .onClick(() => {
                    this.plugin.openLayoutModal(this.plugin.lastSelectedCategoryFilepath);
                }));

        new Setting(readingEl)
            .setName("Zen mode: Hover-reveal controls")
            .setDesc("Dim secondary action buttons, footer bars, and empty add-step or add-note bars in Task detail and SideSteps until hovered or focused.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.zenHoverRevealChrome ?? true)
                .onChange(async (value) => {
                    this.plugin.settings.zenHoverRevealChrome = value;
                    await this.plugin.saveSettings();
                    this.plugin.applySettings();
                }));

        new Setting(readingEl)
            .setName("Zen mode: Hover-reveal main list controls")
            .setDesc("Keep task titles and separator lines clearly visible while dimming individual surrounding controls (checkbox circles across main list/detail/SideSteps, priority weights, badges, top bar, add-task bar, and Completed header) until that specific control is hovered or focused.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.zenMainListHoverReveal ?? false)
                .onChange(async (value) => {
                    this.plugin.settings.zenMainListHoverReveal = value;
                    await this.plugin.saveSettings();
                    this.plugin.applySettings();
                }));

        new Setting(readingEl)
            .setName(t("setting_task_separator_width_title") || "Task List: Separator Line Width")
            .setDesc(t("setting_task_separator_width_desc") || "Adjust the horizontal width percentage of the subtle hairline gradient separator between tasks (0% to 100%, 0% hides the line, default: 90%).")
            .addSlider(slider => slider
                .setLimits(0, 100, 5)
                .setValue(resolveTaskLayoutConfig(this.plugin.settings).config.separatorWidth ?? 90)
                .setDynamicTooltip()
                .onChange(async (value) => {
                    this.plugin.settings.taskSeparatorWidth = value;
                    const activeId = resolveActiveLayoutPresetId(this.plugin.settings);
                    const customIdx = (this.plugin.settings.customLayoutPresets || []).findIndex((p) => p.id === activeId);
                    if (customIdx >= 0) {
                        const nextCustom = [...this.plugin.settings.customLayoutPresets];
                        nextCustom[customIdx] = {
                            ...nextCustom[customIdx],
                            config: {
                                ...nextCustom[customIdx].config,
                                separatorWidth: value,
                            },
                        };
                        this.plugin.settings.customLayoutPresets = nextCustom;
                    } else {
                        this.plugin.settings.layoutPresetOverrides = {
                            ...(this.plugin.settings.layoutPresetOverrides || {}),
                            [activeId]: {
                                ...(this.plugin.settings.layoutPresetOverrides?.[activeId] || {}),
                                separatorWidth: value,
                            },
                        };
                    }
                    await this.plugin.saveSettings();
                    this.plugin.applySettings();
                }));

        new Setting(readingEl)
            .setName(t("setting_minimal_placeholders_title") || "Task List: Minimal Input Placeholders")
            .setDesc(t("setting_minimal_placeholders_desc") || "Strip shortcut hints in parentheses (e.g. Press Enter to add, Ctrl+V to paste image) from task, step, and note placeholders, keeping concise action labels with reduced opacity.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.minimalPlaceholders ?? false)
                .onChange(async (value) => {
                    this.plugin.settings.minimalPlaceholders = value;
                    await this.plugin.saveSettings();
                    this.plugin.applySettings();
                }));

        new Setting(readingEl)
            .setName(t("setting_wrap_titles_title") || "Task List: Wrap Task Titles")
            .setDesc(t("setting_wrap_titles_desc") || "Wrap long task titles across multiple lines in the task list instead of truncating with ellipsis.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.wrapTaskTitles ?? true)
                .onChange(async (value) => {
                    this.plugin.settings.wrapTaskTitles = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(readingEl)
            .setName("Task fold mode")
            .setHeading();

        new Setting(readingEl)
            .setName("Task List: Enable fold mode shortcuts")
            .setDesc("Lists stay in the normal layout by default. Press Fold All or Expand All inside Fluent Tasks to enter Fold mode on the active list, and press Restore Normal Layout to exit.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.enableTaskFoldMode ?? true)
                .onChange(async (value) => {
                    this.plugin.settings.enableTaskFoldMode = value;
                    await this.plugin.saveSettings();
                }))
            .addExtraButton(button => button
                .setIcon("rotate-ccw")
                .setTooltip("Restore all lists to normal layout")
                .onClick(async () => {
                    this.plugin.settings.listFoldStates = {};
                    await this.plugin.saveSettings();
                    new Notice("Restored all lists to normal layout");
                }));

        new Setting(readingEl)
            .setName("Fold mode: Single-key toggle (Ctrl+Shift+C)")
            .setDesc("When enabled, pressing the Fold all shortcut (default Ctrl+Shift+C) toggles between folding and unfolding all items — both inside Fluent Tasks lists and in Markdown notes.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.taskFoldToggleMode ?? false)
                .onChange(async (value) => {
                    this.plugin.settings.taskFoldToggleMode = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(readingEl)
            .setName("Fold mode: Expand SideSteps inline")
            .setDesc("When a task is expanded in Fold mode, display its subtasks (SideSteps) directly below the title and temporarily hide the redundant step counter badge.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.taskFoldShowSteps ?? true)
                .onChange(async (value) => {
                    this.plugin.settings.taskFoldShowSteps = value;
                    await this.plugin.saveSettings();
                }));

        this.addShortcutRecorderSetting(
            readingEl,
            "Fold mode: Fold all shortcut (in-plugin)",
            "Only active inside Fluent Tasks main view when Fold mode shortcuts are enabled. Click the box and press a key combination to rebind.",
            this.plugin.settings.taskFoldCollapseAllShortcut ?? DEFAULT_FOLD_ALL_SHORTCUT,
            DEFAULT_FOLD_ALL_SHORTCUT,
            async (next) => {
                this.plugin.settings.taskFoldCollapseAllShortcut = next;
                await this.plugin.saveSettings();
            }
        );

        this.addShortcutRecorderSetting(
            readingEl,
            "Fold mode: Expand all shortcut (in-plugin)",
            "Only active inside Fluent Tasks main view when Fold mode shortcuts are enabled. Click the box and press a key combination to rebind.",
            this.plugin.settings.taskFoldExpandAllShortcut ?? DEFAULT_EXPAND_ALL_SHORTCUT,
            DEFAULT_EXPAND_ALL_SHORTCUT,
            async (next) => {
                this.plugin.settings.taskFoldExpandAllShortcut = next;
                await this.plugin.saveSettings();
            }
        );

        this.addShortcutRecorderSetting(
            readingEl,
            "Fold mode: Restore normal layout shortcut (in-plugin)",
            "Restores the current list to its original normal layout (exits Fold mode). Only active inside Fluent Tasks main view.",
            this.plugin.settings.taskFoldResetShortcut ?? DEFAULT_RESET_FOLD_LAYOUT_SHORTCUT,
            DEFAULT_RESET_FOLD_LAYOUT_SHORTCUT,
            async (next) => {
                this.plugin.settings.taskFoldResetShortcut = next;
                await this.plugin.saveSettings();
            }
        );

        // =============================================
        // 2. Markdown & Color Theme
        // =============================================
        const markdownEl = this.createSettingsGroup(
            containerEl,
            "markdown-theme",
            "Markdown & color theme",
            "Live Preview rendering, dark mode guard, presets, and studio"
        );

        new Setting(markdownEl)
            .setName("Appearance: Render Markdown in tasks")
            .setDesc("Render Markdown headings, inline code pills, bold highlights, and lists in task cards and detail/step views (clicking a detail or step field switches to raw text editing).")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.enableMarkdownRendering ?? true)
                .onChange(async (value) => {
                    this.plugin.settings.enableMarkdownRendering = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(markdownEl)
            .setName("Appearance: Dark mode only")
            .setDesc("Recommended to prevent low contrast of light-blue Markdown text on light Obsidian themes.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.markdownDarkModeOnly ?? true)
                .onChange(async (value) => {
                    this.plugin.settings.markdownDarkModeOnly = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(markdownEl)
            .setName("Appearance: Markdown theme")
            .setDesc("Preset palette used for rendered Markdown headings, inline code pills, and list markers.")
            .addDropdown(dropdown => {
                for (const opt of MARKDOWN_THEME_OPTIONS) {
                    dropdown.addOption(opt.id, opt.label);
                }
                dropdown
                    .setValue(this.plugin.settings.markdownTheme ?? "opencode-sky")
                    .onChange(async (value: string) => {
                        this.plugin.settings.markdownTheme = value as MarkdownThemeId;
                        await this.plugin.saveSettings();
                    });
            })
            .addExtraButton(button => button
                .setIcon("rotate-ccw")
                .setTooltip("Reset custom color overrides")
                .onClick(async () => {
                    this.plugin.settings.markdownCustomColors = {};
                    await this.plugin.saveSettings();
                }));

        new Setting(markdownEl)
            .setName("Appearance: Color theme studio")
            .setDesc("Open the full-screen color theme editor with live Markdown style preview and per-token pickers.")
            .addButton(button => button
                .setButtonText("Open color theme")
                .setCta()
                .onClick(() => {
                    this.plugin.openColorThemeModal();
                }));

        // =============================================
        // 3. Appearance & Header
        // =============================================
        const appearanceEl = this.createSettingsGroup(
            containerEl,
            "appearance-header",
            t("settings_section_appearance") || "Appearance & Accent",
            "Accent color, list title header, focused pills, stars, and weights"
        );

        const colorSetting = new Setting(appearanceEl)
            .setName(t("setting_accent_color_title") || "Appearance: Accent Color")
            .setDesc(t("setting_accent_color_desc") || "Choose the primary accent color for the plugin (e.g., active borders, stars).")
            .addColorPicker(color => color
                .setValue(this.plugin.settings.accentColor)
                .onChange(async (value) => {
                    this.plugin.settings.accentColor = value;
                    await this.plugin.saveSettings();
                    this.plugin.applySettings();
                }));

        const nativeInput = colorSetting.controlEl.querySelector('input[type="color"]');
        if (nativeInput) {
            nativeInput.addEventListener("input", async (e) => {
                const value = (e.target as HTMLInputElement).value;
                this.plugin.settings.accentColor = value;
                await this.plugin.saveSettings();
                this.plugin.applySettings();
            });
        }

        new Setting(appearanceEl)
            .setName(t("setting_list_title_size_title") || "Appearance: List Title Font Size")
            .setDesc(t("setting_list_title_size_desc") || "Choose the font size of the active list title in the main view (default: Medium 22px).")
            .addDropdown(dropdown => dropdown
                .addOption("small", "Small (18px)")
                .addOption("medium", "Medium (22px)")
                .addOption("large", "Large (28px - Classic)")
                .setValue(this.plugin.settings.mainListTitleSize ?? "medium")
                .onChange(async (value: string) => {
                    this.plugin.settings.mainListTitleSize = value as "small" | "medium" | "large";
                    await this.plugin.saveSettings();
                }));

        new Setting(appearanceEl)
            .setName(t("setting_show_list_title_header_title") || "Appearance: Show List Title in Top Header")
            .setDesc(t("setting_show_list_title_header_desc") || "Display the active list title in the pane's top navigation bar (replacing 'Tasks') with accent color, hiding the large in-body title to maximize vertical reading space.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.showListTitleInHeader ?? false)
                .onChange(async (value) => {
                    this.plugin.settings.showListTitleInHeader = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(appearanceEl)
            .setName(t("setting_focused_lists_title") || "Appearance: Focused Lists")
            .setDesc(t("setting_focused_lists_desc") || "Display focused list shortcuts and a quick selector next to the list title in the header. Disabled by default.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.enableFocusedLists ?? false)
                .onChange(async (value) => {
                    this.plugin.settings.enableFocusedLists = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(appearanceEl)
            .setName(t("setting_hidden_star_title") || "Task List: Hidden Star Mode")
            .setDesc(t("setting_hidden_star_desc") || "Hide the star (favorite) icon on tasks in the task list and modals, while still allowing starring via task context menu (first item) or hover hotkey. Disabled by default.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.hiddenStarMode ?? this.plugin.settings.disableStars ?? false)
                .onChange(async (value) => {
                    this.plugin.settings.hiddenStarMode = value;
                    this.plugin.settings.disableStars = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(appearanceEl)
            .setName(t("setting_task_weight_title") || "Task List: Task Weight Mode")
            .setDesc(t("setting_task_weight_desc") || "Enable 1-9 priority score ranking for tasks (9 is highest, default is 5). When enabled, tasks are dynamically prioritized by weight. Use mouse wheel or click the badge to edit the weight directly.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.enableTaskWeightMode ?? false)
                .onChange(async (value) => {
                    this.plugin.settings.enableTaskWeightMode = value;
                    await this.plugin.saveSettings();
                }));

        // =============================================
        // 4. Task Details & Subtasks
        // =============================================
        const detailEl = this.createSettingsGroup(
            containerEl,
            "task-detail",
            t("settings_section_task_detail") || "Task Details & Subtasks",
            "Floating modal, full-screen behavior, step collapse, and badges"
        );

        new Setting(detailEl)
            .setName(t("setting_open_detail_modal_title") || "Task Details: Open in Floating Modal")
            .setDesc(t("setting_open_detail_modal_desc") || "Open task details in a centered floating modal instead of expanding the right sidebar panel.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.openDetailInModal ?? false)
                .onChange(async (value) => {
                    this.plugin.settings.openDetailInModal = value;
                    await this.plugin.saveSettings();
                    if (value) {
                        this.plugin.handleDetailModalModeEnabled();
                    } else {
                        if (this.plugin.activeDetailModal) {
                            this.plugin.activeDetailModal.close();
                        }
                    }
                }));

        new Setting(detailEl)
            .setName(t("setting_fullscreen_detail_modal_title") || "Task Details: Full-Screen Modal")
            .setDesc(t("setting_fullscreen_detail_modal_desc") || "Open floating task details modal in full-screen mode (similar to Subtasks modal). When disabled, displays as a centered window card.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.fullscreenDetailModal ?? true)
                .onChange(async (value) => {
                    this.plugin.settings.fullscreenDetailModal = value;
                    await this.plugin.saveSettings();
                    if (this.plugin.activeDetailModal) {
                        this.plugin.activeDetailModal.setFullscreen(value);
                    }
                }));

        new Setting(detailEl)
            .setName(t("setting_collapse_completed_steps_title") || "Task Details: Collapse Completed Subtasks in Floating Modal")
            .setDesc(t("setting_collapse_completed_steps_desc") || "When enabled, completed checklist steps in the floating details modal automatically collapse into a compact single-line preview that can be clicked to expand. When disabled, completed steps remain fully expanded.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.collapseCompletedSteps ?? true)
                .onChange(async (value) => {
                    this.plugin.settings.collapseCompletedSteps = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(detailEl)
            .setName(t("setting_show_steps_progress_title") || "Task Details: Show Subtasks Progress Badge")
            .setDesc(t("setting_show_steps_progress_desc") || "Display step completion progress badge (e.g. 0/3 steps completed) at the bottom of the subtasks floating modal. Disabled by default.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.showStepsProgressPill ?? false)
                .onChange(async (value) => {
                    this.plugin.settings.showStepsProgressPill = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(detailEl)
            .setName(t("setting_hide_detail_badge_title") || "Task Details: Hide Detail Note Badge")
            .setDesc(t("setting_hide_detail_badge_desc") || "Hide the detail note badge (hoverable icon displaying task note preview) on task items in the task list and modals. Disabled by default.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.hideDetailBadge ?? false)
                .onChange(async (value) => {
                    this.plugin.settings.hideDetailBadge = value;
                    await this.plugin.saveSettings();
                    this.plugin.applySettings();
                }));

        new Setting(detailEl)
            .setName("Task Details: Ctrl+Hover Quick Peek")
            .setDesc("Hold Ctrl (Cmd on macOS) while hovering a task title to pop up a sticky quick-peek card with full title, steps, and notes. Disabled by default to prevent accidental popups.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.enableCtrlHoverQuickPeek ?? false)
                .onChange(async (value) => {
                    this.plugin.settings.enableCtrlHoverQuickPeek = value;
                    await this.plugin.saveSettings();
                }));

        // =============================================
        // 5. Quick List Board Modal
        // =============================================
        const quickListEl = this.createSettingsGroup(
            containerEl,
            "quick-list",
            t("settings_section_quick_list") || "Quick List Board Modal",
            "Board layout mode, card width, spacing, search, and selection behavior"
        );

        new Setting(quickListEl)
            .setName("Quick List: Layout Mode")
            .setDesc("Select layout mode for the Quick List modal: Grid (Auto Bin-Packing), Table (Custom Blueprint Grid), or Classic List.")
            .addDropdown(dropdown => dropdown
                .addOption("grid", "Grid Board (Auto)")
                .addOption("table", "Table Board (Custom)")
                .addOption("list", "Classic Single-Column List")
                .setValue(this.plugin.settings.quickListLayoutMode ?? (this.plugin.settings.quickListGridLayout ? "grid" : "list"))
                .onChange(async (value: string) => {
                    const mode = value as 'grid' | 'table' | 'list';
                    this.plugin.settings.quickListLayoutMode = mode;
                    this.plugin.settings.quickListGridLayout = (mode !== "list");
                    await this.plugin.saveSettings();
                }));

        new Setting(quickListEl)
            .setName(t("setting_quick_list_card_width_title") || "Quick List: Max Card Width")
            .setDesc(t("setting_quick_list_card_width_desc") || "Maximum width (in px) for cards in the Quick List grid board layout. Prevents excessive horizontal empty space on large displays (default: 380px).")
            .addSlider(slider => slider
                .setLimits(220, 600, 10)
                .setValue(this.plugin.settings.quickListMaxCardWidth ?? 380)
                .setDynamicTooltip()
                .onChange(async (value) => {
                    this.plugin.settings.quickListMaxCardWidth = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(quickListEl)
            .setName(t("setting_quick_list_col_gap_title") || "Quick List: Min Column Gap")
            .setDesc(t("setting_quick_list_col_gap_desc") || "Minimum horizontal gap (in px) between columns in the Quick List grid board layout (default: 14px).")
            .addSlider(slider => slider
                .setLimits(8, 64, 2)
                .setValue(this.plugin.settings.quickListMinColGap ?? 14)
                .setDynamicTooltip()
                .onChange(async (value) => {
                    this.plugin.settings.quickListMinColGap = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(quickListEl)
            .setName(t("setting_quick_list_row_gap_title") || "Quick List: Min Row Gap")
            .setDesc(t("setting_quick_list_row_gap_desc") || "Minimum vertical gap (in px) between stacked cards within the same column (default: 10px).")
            .addSlider(slider => slider
                .setLimits(6, 48, 2)
                .setValue(this.plugin.settings.quickListMinRowGap ?? 10)
                .setDynamicTooltip()
                .onChange(async (value) => {
                    this.plugin.settings.quickListMinRowGap = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(quickListEl)
            .setName(t("setting_quick_list_focus_center_title") || "Quick List: Focus Center List on Open")
            .setDesc(t("setting_quick_list_focus_center_desc") || "Automatically focus the visually centered list when opening the Quick List board instead of the top-left list, enabling immediate multi-directional arrow navigation.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.quickListFocusCenter ?? false)
                .onChange(async (value) => {
                    this.plugin.settings.quickListFocusCenter = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(quickListEl)
            .setName(t("setting_quick_list_search_mode_title") || "Quick List: Search Mode")
            .setDesc(t("setting_quick_list_search_mode_desc") || "Choose whether the search bar in the Quick List modal searches lists or tasks by default.")
            .addDropdown(dropdown => dropdown
                .addOption("list", "Search Lists")
                .addOption("task", "Search Tasks")
                .setValue(this.plugin.settings.quickListSearchMode ?? "list")
                .onChange(async (value: string) => {
                    this.plugin.settings.quickListSearchMode = value as "list" | "task";
                    await this.plugin.saveSettings();
                }));

        new Setting(quickListEl)
            .setName(t("setting_quick_list_title_align_title") || "Quick List: Title Alignment")
            .setDesc(t("setting_quick_list_title_align_desc") || "Choose whether list and group titles in the Quick List modal are centered or aligned to the left.")
            .addDropdown(dropdown => dropdown
                .addOption("center", "Center (Default)")
                .addOption("left", "Left")
                .setValue(this.plugin.settings.quickListTitleAlignment ?? "center")
                .onChange(async (value: string) => {
                    this.plugin.settings.quickListTitleAlignment = value as "center" | "left";
                    await this.plugin.saveSettings();
                }));

        new Setting(quickListEl)
            .setName(t("setting_quick_task_action_title") || "Quick List: Quick Task Modal Action")
            .setDesc(t("setting_quick_task_action_desc") || "Choose whether selecting a task/list in the Quick Task Modal manages it directly in the popup or navigates and reveals it in the main workspace.")
            .addDropdown(dropdown => dropdown
                .addOption("direct", "Direct In-Modal Management (Toggle & Add in popup)")
                .addOption("navigate", "Navigate Workspace (Open list & details in workspace)")
                .setValue(this.plugin.settings.quickModalAction ?? "direct")
                .onChange(async (value: string) => {
                    this.plugin.settings.quickModalAction = value as "direct" | "navigate";
                    await this.plugin.saveSettings();
                }));

        // =============================================
        // 6. Sidebar Behavior
        // =============================================
        const sidebarEl = this.createSettingsGroup(
            containerEl,
            "sidebar",
            t("settings_section_sidebar") || "Sidebar Behavior",
            "Left sidebar visibility, drag expansion, and auto-collapse timing"
        );

        new Setting(sidebarEl)
            .setName(t("setting_hide_left_sidebar_title") || "Sidebar: Hide Left Sidebar (Floating UI Mode)")
            .setDesc(t("setting_hide_left_sidebar_desc") || "Hide the left sidebar list view completely. Navigate lists using the Quick List Floating UI (modal). Recommended to bind a hotkey for quick access.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.hideLeftSidebar ?? false)
                .onChange(async (value) => {
                    this.plugin.settings.hideLeftSidebar = value;
                    await this.plugin.saveSettings();
                    this.plugin.applySettings();
                    await this.plugin.handleHideLeftSidebarChanged(value);
                }));

        new Setting(sidebarEl)
            .setName(t("setting_auto_expand_sidebar_on_drag_title") || "Sidebar: Auto-Expand on Task Drag")
            .setDesc(t("setting_auto_expand_sidebar_on_drag_desc") || "Temporarily expand the left sidebar when dragging a task to easily move it to other lists, and auto-collapse on release (if it was collapsed). If the sidebar is already open with Fluent Tasks, it only reveals the list.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.autoExpandSidebarOnDrag ?? false)
                .onChange(async (value) => {
                    this.plugin.settings.autoExpandSidebarOnDrag = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(sidebarEl)
            .setName("Sidebar: Only Expand Near Left Edge on Drag")
            .setDesc("When dragging a task, only expand the left sidebar if the cursor is dragged near the far left edge of the screen, instead of expanding immediately. Keeps in-list task reordering clean and distraction-free.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.dragToEdgeToExpandSidebar ?? false)
                .onChange(async (value) => {
                    this.plugin.settings.dragToEdgeToExpandSidebar = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(sidebarEl)
            .setName(t("setting_auto_expand_focus_title") || "Sidebar: Auto-Expand on Tab Focus")
            .setDesc(t("setting_auto_expand_focus_desc") || "Automatically expand the left sidebar list panel when switching to Fluent Tasks tab (via Ctrl+Tab, Ctrl+Shift+Tab, or clicking the tab).")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.autoExpandSidebar)
                .onChange(async (value) => {
                    this.plugin.settings.autoExpandSidebar = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(sidebarEl)
            .setName(t("setting_auto_collapse_switch_title") || "Sidebar: Auto-Collapse on Tab Switch")
            .setDesc(t("setting_auto_collapse_switch_desc") || "Automatically collapse the sidebar when switching away to other tabs (notes, settings) if the sidebar is currently displaying Fluent Tasks.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.autoCollapseSidebarOnSwitch ?? true)
                .onChange(async (value) => {
                    this.plugin.settings.autoCollapseSidebarOnSwitch = value;
                    await this.plugin.saveSettings();
                }));

        // =============================================
        // 7. System & AI Workflow
        // =============================================
        const systemEl = this.createSettingsGroup(
            containerEl,
            "system-ai",
            t("settings_section_system") || "System & Workflow",
            "AI archive directive, external links, search filter, undo timer, and ribbon"
        );

        new Setting(systemEl)
            .setName(t("setting_inject_ai_directive_title") || "AI Directive for Completed Tasks (Archive Guardrail)")
            .setDesc(t("setting_inject_ai_directive_desc") || "Automatically group completed tasks at the bottom of the Markdown file and inject an AI agent directive block above them, instructing external AI assistants to treat completed items as archived/disabled drafts rather than active specifications. Enabled by default.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.injectAiArchiveDirective ?? true)
                .onChange(async (value) => {
                    this.plugin.settings.injectAiArchiveDirective = value;
                    MarkdownParser.injectAiArchiveDirective = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(systemEl)
            .setName("System: Open external TodoData list links in Fluent Tasks")
            .setDesc("When enabled (off by default), external links opening top-level TodoData list markdown files (e.g. obsidian://open) redirect to the Fluent Tasks view instead of the raw Markdown editor, without interrupting in-app search results.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.openListFilesInPluginView ?? false)
                .onChange(async (value) => {
                    this.plugin.settings.openListFilesInPluginView = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(systemEl)
            .setName(t("setting_search_hide_completed_title") || "System: Search Hide Completed Tasks")
            .setDesc(t("setting_search_hide_completed_desc") || "When searching, hide completed tasks by default. Can also be toggled directly in the search modal.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.searchHideCompleted)
                .onChange(async (value) => {
                    this.plugin.settings.searchHideCompleted = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(systemEl)
            .setName(t("setting_undo_duration_title") || "System: Deletion Undo Duration")
            .setDesc(t("setting_undo_duration_desc") || "Duration in seconds that the floating undo toast remains visible after deleting a task, step, or list (default: 2.5s).")
            .addSlider(slider => slider
                .setLimits(0.1, 10, 0.1)
                .setValue(this.plugin.settings.undoDurationSeconds ?? 2.5)
                .setDynamicTooltip()
                .onChange(async (value) => {
                    this.plugin.settings.undoDurationSeconds = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(systemEl)
            .setName(t("setting_hide_ribbon_title") || "System: Hide Ribbon Icon")
            .setDesc(t("setting_hide_ribbon_desc") || "Hide the Fluent Tasks icon in the left ribbon.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.hideRibbonIcon ?? false)
                .onChange(async (value) => {
                    this.plugin.settings.hideRibbonIcon = value;
                    await this.plugin.saveSettings();
                    this.plugin.refreshRibbonIcon();
                }));
    }
}

/** Resolve effective reading layout preset ID for a list (per-list override > global default). */
export function resolveTaskReadingLayout(
    settings: Partial<FluentTasksSettings> | undefined,
    categoryFilepath?: string | null
): TaskReadingLayout {
    return resolveActiveLayoutPresetId(settings, categoryFilepath);
}

