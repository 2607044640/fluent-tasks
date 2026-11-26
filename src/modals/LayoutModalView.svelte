<script lang="ts">
    import { onMount, onDestroy } from "svelte";
    import type { EventRef } from "obsidian";
    import type FluentTasksPlugin from "../main";
    import {
        MARKDOWN_COLOR_FIELDS,
        normalizeHexColor,
        renderTaskMarkdown,
        type MarkdownCustomColors,
        type MarkdownThemeId,
    } from "../utils/markdownRenderUtils";
    import {
        createCustomPresetId,
        getAllLayoutPresets,
        getBuiltInLayoutPreset,
        isBuiltInPresetModified,
        countModifiedLayoutFields,
        resolveActiveLayoutPresetId,
        resolveTaskLayoutConfig,
        type LayoutCardDensity,
        type LayoutPreset,
        type LayoutPresetConfig,
        type LayoutPresetId,
    } from "../utils/layoutPresetUtils";

    export let plugin: FluentTasksPlugin;
    export let categoryFilepath: string | null = null;
    export let categoryName: string | null = null;

    const SAMPLE_LONG_MARKDOWN = [
        "### Human Anti-Drift Protocol",
        "Keep at most `2 AI chats` open and preserve `100% lossless context`.",
        "1. Rest eyes (`tension--`, `clarity++`)",
        "2. Let the active agent finish cleanly",
    ].join("\n");

    const SAMPLE_SHORT_MARKDOWN = "### Release Polish\nTighten layout spacing & preset defaults";

    function cloneOverrides(
        raw?: Record<string, Partial<LayoutPresetConfig>>
    ): Record<string, Partial<LayoutPresetConfig>> {
        const next: Record<string, Partial<LayoutPresetConfig>> = {};
        if (!raw || typeof raw !== "object") return next;
        for (const [key, val] of Object.entries(raw)) {
            if (val && typeof val === "object") {
                next[key] = { ...val };
            }
        }
        return next;
    }

    function cloneCustomPresets(raw?: LayoutPreset[]): LayoutPreset[] {
        if (!Array.isArray(raw)) return [];
        return raw.map((item) => ({
            ...item,
            builtIn: false,
            config: { ...item.config },
        }));
    }

    let scopeMode: "list" | "global" = categoryFilepath ? "list" : "global";
    let defaultPresetId: LayoutPresetId = plugin?.settings?.taskReadingLayout || "reading";
    let listReadingLayouts: Record<string, LayoutPresetId> = {
        ...(plugin?.settings?.listReadingLayouts || {}),
    };
    let layoutPresetOverrides: Record<string, Partial<LayoutPresetConfig>> = cloneOverrides(
        plugin?.settings?.layoutPresetOverrides
    );
    let customLayoutPresets: LayoutPreset[] = cloneCustomPresets(
        plugin?.settings?.customLayoutPresets
    );
    let taskSeparatorWidth: number = plugin?.settings?.taskSeparatorWidth ?? 90;

    let enableMarkdownRendering: boolean = plugin?.settings?.enableMarkdownRendering !== false;
    let markdownDarkModeOnly: boolean = plugin?.settings?.markdownDarkModeOnly !== false;
    let markdownTheme: MarkdownThemeId = plugin?.settings?.markdownTheme || "opencode-sky";
    let customColors: MarkdownCustomColors = { ...(plugin?.settings?.markdownCustomColors || {}) };
    let isDarkTheme: boolean =
        typeof document !== "undefined" ? document.body.classList.contains("theme-dark") : true;

    let presetNameDraft = "";
    let lastSyncedPresetId = "";
    let isComposingPresetName = false;
    let saveTimer: number | null = null;
    let hasUnsavedChanges = false;
    let cssChangeRef: EventRef | null = null;

    const DENSITY_OPTIONS: Array<{ id: LayoutCardDensity; label: string }> = [
        { id: "compact", label: "Compact" },
        { id: "comfortable", label: "Balanced" },
        { id: "spacious", label: "Spacious" },
    ];

    $: settingsSnapshot = {
        taskReadingLayout: defaultPresetId,
        listReadingLayouts,
        layoutPresetOverrides,
        customLayoutPresets,
        taskSeparatorWidth,
    };

    $: allPresets = getAllLayoutPresets(settingsSnapshot);
    $: listDisplayName = categoryName || categoryFilepath?.split("/").pop()?.replace(/\.md$/i, "") || "Current list";
    $: activeListOverrideId =
        categoryFilepath && listReadingLayouts[categoryFilepath] && allPresets.some((p) => p.id === listReadingLayouts[categoryFilepath])
            ? listReadingLayouts[categoryFilepath]
            : null;
    $: activePresetId =
        scopeMode === "list" && categoryFilepath
            ? resolveActiveLayoutPresetId(settingsSnapshot, categoryFilepath)
            : resolveActiveLayoutPresetId(settingsSnapshot);
    $: activePreset = allPresets.find((p) => p.id === activePresetId) || allPresets[0];
    $: activeConfig = activePreset.config;
    $: activeIsBuiltIn = Boolean(activePreset?.builtIn);
    $: activeIsModified = activeIsBuiltIn ? isBuiltInPresetModified(activePreset.id, settingsSnapshot) : false;
    $: modifiedFieldCount = activeIsBuiltIn ? countModifiedLayoutFields(activePreset.id, settingsSnapshot) : 0;

    $: if (activePreset && activePreset.id !== lastSyncedPresetId) {
        lastSyncedPresetId = activePreset.id;
        presetNameDraft = activePreset.name;
    }

    $: previewColPct = activeConfig.constrainColumnWidth
        ? Math.round(Math.min(96, Math.max(54, (activeConfig.columnMaxWidth / 1160) * 100)))
        : 100;
    $: previewColorStyle = enableMarkdownRendering ? buildPreviewInlineVars(customColors) : "";
    $: renderedLongHtml = enableMarkdownRendering ? renderTaskMarkdown(SAMPLE_LONG_MARKDOWN) : "";
    $: renderedShortHtml = enableMarkdownRendering ? renderTaskMarkdown(SAMPLE_SHORT_MARKDOWN) : "";

    onMount(() => {
        if (plugin?.app?.workspace) {
            cssChangeRef = plugin.app.workspace.on("css-change", () => {
                isDarkTheme = document.body.classList.contains("theme-dark");
            });
        }
    });

    onDestroy(() => {
        if (cssChangeRef && plugin?.app?.workspace) {
            plugin.app.workspace.offref(cssChangeRef);
            cssChangeRef = null;
        }
        if (saveTimer !== null) {
            window.clearTimeout(saveTimer);
            saveTimer = null;
        }
        if (hasUnsavedChanges && plugin) {
            hasUnsavedChanges = false;
            void plugin.saveSettings();
        }
    });

    function buildPreviewInlineVars(overrides: MarkdownCustomColors): string {
        const declarations: string[] = [];
        for (const field of MARKDOWN_COLOR_FIELDS) {
            const hex = normalizeHexColor(overrides[field.key]);
            if (!hex) continue;
            declarations.push(`${field.cssVar}: ${hex}`);
            if (field.key === "headingColor") {
                declarations.push(`--fmd-h2: ${hex}`);
                declarations.push(`--fmd-h3: ${hex}`);
                declarations.push(`--fmd-h4: ${hex}`);
                declarations.push(`--fmd-h1-border: ${hex}38`);
                declarations.push(`--fmd-h2-border: ${hex}29`);
            } else if (field.key === "markColor") {
                declarations.push(`--fmd-mark-bg: ${hex}33`);
            } else if (field.key === "quoteBorderColor") {
                declarations.push(`--fmd-quote-bg: ${hex}14`);
            }
        }
        return declarations.join("; ");
    }

    function syncPluginSettings(saveImmediately: boolean) {
        if (!plugin?.settings) return;
        plugin.settings.taskReadingLayout = defaultPresetId;
        plugin.settings.listReadingLayouts = { ...listReadingLayouts };
        plugin.settings.layoutPresetOverrides = cloneOverrides(layoutPresetOverrides);
        plugin.settings.customLayoutPresets = cloneCustomPresets(customLayoutPresets);
        plugin.settings.taskSeparatorWidth = taskSeparatorWidth;
        plugin.settings.centerAlignTasks =
            resolveTaskLayoutConfig(plugin.settings).config.textAlign === "center";

        plugin.broadcastLayoutSettingsLive?.();

        if (saveImmediately) {
            if (saveTimer !== null) {
                window.clearTimeout(saveTimer);
                saveTimer = null;
            }
            hasUnsavedChanges = false;
            void plugin.saveSettings();
        } else {
            hasUnsavedChanges = true;
            if (saveTimer !== null) {
                window.clearTimeout(saveTimer);
            }
            saveTimer = window.setTimeout(() => {
                saveTimer = null;
                hasUnsavedChanges = false;
                void plugin.saveSettings();
            }, 160);
        }
    }

    function selectPreset(presetId: LayoutPresetId) {
        if (scopeMode === "list" && categoryFilepath) {
            const next = { ...listReadingLayouts };
            if (presetId === defaultPresetId) {
                delete next[categoryFilepath];
            } else {
                next[categoryFilepath] = presetId;
            }
            listReadingLayouts = next;
        } else {
            defaultPresetId = presetId;
        }
        syncPluginSettings(true);
    }

    function handleUseGlobalDefaultForList() {
        if (!categoryFilepath || !listReadingLayouts[categoryFilepath]) return;
        const next = { ...listReadingLayouts };
        delete next[categoryFilepath];
        listReadingLayouts = next;
        syncPluginSettings(true);
    }

    function updateActiveConfig<K extends keyof LayoutPresetConfig>(
        key: K,
        value: LayoutPresetConfig[K],
        saveImmediately: boolean
    ) {
        if (key === "separatorWidth" && activePreset.id === defaultPresetId) {
            taskSeparatorWidth = value as number;
        }

        if (!activePreset.builtIn) {
            customLayoutPresets = customLayoutPresets.map((item) => {
                if (item.id !== activePreset.id) return item;
                return {
                    ...item,
                    config: {
                        ...item.config,
                        [key]: value,
                    },
                };
            });
            syncPluginSettings(saveImmediately);
            return;
        }

        const factory = getBuiltInLayoutPreset(activePreset.id);
        const nextConfig: LayoutPresetConfig = {
            ...activeConfig,
            [key]: value,
        };
        const nextOverrides = cloneOverrides(layoutPresetOverrides);
        const currentOverride: Partial<LayoutPresetConfig> = {};

        if (factory) {
            const keys = Object.keys(factory.config) as (keyof LayoutPresetConfig)[];
            for (const cfgKey of keys) {
                if (nextConfig[cfgKey] !== factory.config[cfgKey]) {
                    (currentOverride as Record<string, unknown>)[cfgKey] = nextConfig[cfgKey];
                }
            }
        } else {
            (currentOverride as Record<string, unknown>)[key] = value;
        }

        if (Object.keys(currentOverride).length === 0) {
            delete nextOverrides[activePreset.id];
        } else {
            nextOverrides[activePreset.id] = currentOverride;
        }

        layoutPresetOverrides = nextOverrides;
        syncPluginSettings(saveImmediately);
    }

    function handleResetActivePreset() {
        if (!activePreset.builtIn || !activeIsModified) return;
        const nextOverrides = cloneOverrides(layoutPresetOverrides);
        delete nextOverrides[activePreset.id];
        layoutPresetOverrides = nextOverrides;
        if (activePreset.id === defaultPresetId) {
            taskSeparatorWidth = getBuiltInLayoutPreset(activePreset.id)?.config.separatorWidth ?? 90;
        }
        syncPluginSettings(true);
    }

    function buildUniqueCustomName(baseName?: string): string {
        const existingNames = new Set(allPresets.map((p) => p.name.toLowerCase()));
        if (baseName) {
            const copyBase = `${baseName} Copy`;
            if (!existingNames.has(copyBase.toLowerCase())) return copyBase;
            let idx = 2;
            while (existingNames.has(`${copyBase} ${idx}`.toLowerCase())) {
                idx++;
            }
            return `${copyBase} ${idx}`;
        }
        let idx = 1;
        while (existingNames.has(`Custom ${idx}`.toLowerCase())) {
            idx++;
        }
        return `Custom ${idx}`;
    }

    function handleCreateCustomPreset(duplicateActive = false) {
        const newId = createCustomPresetId(allPresets.map((p) => p.id));
        const newName = buildUniqueCustomName(duplicateActive ? activePreset.name : undefined);
        const newPreset: LayoutPreset = {
            id: newId,
            name: newName,
            description: `Custom layout cloned from ${activePreset.name}.`,
            builtIn: false,
            config: { ...activeConfig },
        };
        customLayoutPresets = [...customLayoutPresets, newPreset];
        if (scopeMode === "list" && categoryFilepath) {
            listReadingLayouts = {
                ...listReadingLayouts,
                [categoryFilepath]: newId,
            };
        } else {
            defaultPresetId = newId;
        }
        lastSyncedPresetId = newId;
        presetNameDraft = newName;
        syncPluginSettings(true);
    }

    function handleDeleteActiveCustomPreset() {
        if (activePreset.builtIn) return;
        const deletedId = activePreset.id;
        customLayoutPresets = customLayoutPresets.filter((p) => p.id !== deletedId);

        const nextListLayouts = { ...listReadingLayouts };
        for (const [path, mappedId] of Object.entries(nextListLayouts)) {
            if (mappedId === deletedId) {
                delete nextListLayouts[path];
            }
        }
        listReadingLayouts = nextListLayouts;

        if (defaultPresetId === deletedId) {
            defaultPresetId = "reading";
        }
        syncPluginSettings(true);
    }

    function handleCustomNameInput(e: Event) {
        const raw = (e.currentTarget as HTMLInputElement).value;
        presetNameDraft = raw;
        if (activePreset.builtIn) return;
        const trimmed = raw.trim();
        if (!trimmed) return;
        customLayoutPresets = customLayoutPresets.map((item) =>
            item.id === activePreset.id ? { ...item, name: trimmed } : item
        );
        syncPluginSettings(false);
    }

    function commitCustomName() {
        if (activePreset.builtIn) return;
        const trimmed = presetNameDraft.trim() || "Custom Layout";
        presetNameDraft = trimmed;
        customLayoutPresets = customLayoutPresets.map((item) =>
            item.id === activePreset.id ? { ...item, name: trimmed } : item
        );
        syncPluginSettings(true);
    }

    function handleCustomNameKeydown(e: KeyboardEvent) {
        if (e.isComposing || isComposingPresetName || e.keyCode === 229) {
            return;
        }
        if (e.key === "Enter") {
            e.preventDefault();
            commitCustomName();
            (e.currentTarget as HTMLInputElement).blur();
        }
    }

    function formatPresetMeta(preset: LayoutPreset): string {
        const widthTag = preset.config.constrainColumnWidth
            ? `${preset.config.columnMaxWidth}px`
            : "Full width";
        const alignTag = preset.config.textAlign === "center" ? "Center" : "Left";
        return `${widthTag} · ${alignTag}`;
    }

    function formatNumberSliderValue(e: Event): number {
        return Number((e.currentTarget as HTMLInputElement).value);
    }
</script>

<div class="color-modal-shell layout-modal-shell">
    <!-- Top Header Bar (zero duplicate close button; native .modal-close-button owns right edge) -->
    <header class="color-modal-header">
        <div class="color-modal-header-left">
            <span class="color-modal-icon" aria-hidden="true">
                <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="3" y="3" width="18" height="18" rx="2"></rect>
                    <line x1="9" y1="3" x2="9" y2="21"></line>
                    <line x1="15" y1="3" x2="15" y2="21"></line>
                </svg>
            </span>
            <h2 class="color-modal-title">Layout Studio</h2>
            <span class="color-header-badge">{activePreset.name}</span>
            {#if !activeIsBuiltIn}
                <span class="color-header-badge is-modified">Custom preset</span>
            {:else if activeIsModified}
                <span class="color-header-badge is-modified">{modifiedFieldCount} customized</span>
            {:else if activePreset.id === "reading"}
                <span class="color-header-badge">Recommended default</span>
            {/if}
        </div>

        <div class="color-modal-header-actions">
            {#if activeIsBuiltIn}
                <button
                    type="button"
                    class="color-header-reset-btn"
                    disabled={!activeIsModified}
                    on:click={handleResetActivePreset}
                    title="Reset {activePreset.name} back to factory defaults"
                >
                    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path>
                        <path d="M3 3v5h5"></path>
                    </svg>
                    <span>Reset preset</span>
                </button>
            {:else}
                <button
                    type="button"
                    class="color-header-reset-btn layout-danger-btn"
                    on:click={handleDeleteActiveCustomPreset}
                    title="Delete custom preset {activePreset.name}"
                >
                    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <polyline points="3 6 5 6 21 6"></polyline>
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                    </svg>
                    <span>Delete preset</span>
                </button>
            {/if}
        </div>
    </header>

    <div class="color-modal-divider"></div>

    <!-- Split Workspace: Sticky Spatial Preview on Left, Card Controls on Right -->
    <div class="color-modal-workspace layout-modal-workspace">
        <!-- Left: Live Spatial Preview -->
        <aside class="color-preview-column">
            <div class="color-preview-toolbar">
                <div class="color-preview-title-group">
                    <span class="color-preview-heading">Live Preview</span>
                    <span class="color-status-pill is-live">Live</span>
                    <span class="color-status-pill is-muted">
                        {activeConfig.constrainColumnWidth ? `${activeConfig.columnMaxWidth}px column` : "Full width"}
                    </span>
                </div>

                <span class="color-status-pill is-muted">
                    {activeConfig.textAlign === "center" ? "Center text" : "Left text"}
                </span>
            </div>

            <div
                class="color-preview-stage layout-preview-stage"
                class:is-light-preview={markdownDarkModeOnly && !isDarkTheme}
                data-preview-theme={enableMarkdownRendering ? markdownTheme : "minimal"}
                style="--ft-preview-col-width: {previewColPct}%; {previewColorStyle}"
            >
                <div class="layout-preview-frame">
                    <!-- Add Task Input Chrome -->
                    <div
                        class="layout-preview-add-bar"
                        class:is-column-matched={activeConfig.constrainColumnWidth && activeConfig.alignChromeToColumn}
                    >
                        <span class="layout-preview-plus">+</span>
                        <span>Add a task</span>
                    </div>

                    <!-- Sample Multi-Line Markdown Task -->
                    <div
                        class="layout-preview-task"
                        class:is-constrained={activeConfig.constrainColumnWidth}
                        class:is-center={activeConfig.textAlign === "center"}
                        class:is-no-smart={activeConfig.textAlign === "center" && !activeConfig.smartCenterBlocks}
                        class:is-controls-top={activeConfig.controlsVerticalAlign === "top"}
                        class:is-density-compact={activeConfig.cardDensity === "compact"}
                        class:is-density-spacious={activeConfig.cardDensity === "spacious"}
                    >
                        <div class="layout-preview-task-row">
                            <span class="color-preview-checkbox layout-preview-check" aria-hidden="true"></span>
                            <div class="layout-preview-body">
                                {#if enableMarkdownRendering}
                                    <div
                                        class="task-title fluent-md-content layout-preview-md"
                                        class:is-center-aligned={activeConfig.textAlign === "center"}
                                    >
                                        <!-- eslint-disable-next-line svelte/no-at-html-tags -->
                                        {@html renderedLongHtml}
                                    </div>
                                {:else}
                                    <div class="task-title color-preview-raw-text">{SAMPLE_LONG_MARKDOWN}</div>
                                {/if}
                            </div>
                            <span class="color-preview-weight layout-preview-badge">9</span>
                        </div>
                        {#if activeConfig.separatorWidth > 0}
                            <div
                                class="layout-preview-divider"
                                style="width: {activeConfig.separatorWidth}%;"
                            ></div>
                        {/if}
                    </div>

                    <!-- Sample Short Single-Line Task -->
                    <div
                        class="layout-preview-task"
                        class:is-constrained={activeConfig.constrainColumnWidth}
                        class:is-center={activeConfig.textAlign === "center"}
                        class:is-no-smart={activeConfig.textAlign === "center" && !activeConfig.smartCenterBlocks}
                        class:is-controls-top={activeConfig.controlsVerticalAlign === "top"}
                        class:is-density-compact={activeConfig.cardDensity === "compact"}
                        class:is-density-spacious={activeConfig.cardDensity === "spacious"}
                    >
                        <div class="layout-preview-task-row">
                            <span class="color-preview-checkbox layout-preview-check" aria-hidden="true"></span>
                            <div class="layout-preview-body">
                                {#if enableMarkdownRendering}
                                    <div
                                        class="task-title fluent-md-content layout-preview-md"
                                        class:is-center-aligned={activeConfig.textAlign === "center"}
                                    >
                                        <!-- eslint-disable-next-line svelte/no-at-html-tags -->
                                        {@html renderedShortHtml}
                                    </div>
                                {:else}
                                    <div class="task-title color-preview-raw-text">{SAMPLE_SHORT_MARKDOWN}</div>
                                {/if}
                            </div>
                            <span class="color-preview-weight layout-preview-badge">7</span>
                        </div>
                        {#if activeConfig.separatorWidth > 0}
                            <div
                                class="layout-preview-divider"
                                style="width: {activeConfig.separatorWidth}%;"
                            ></div>
                        {/if}
                    </div>

                    <!-- Completed Footer Chrome -->
                    <div
                        class="layout-preview-completed"
                        class:is-column-matched={activeConfig.constrainColumnWidth && activeConfig.alignChromeToColumn}
                    >
                        <span>› Completed 14</span>
                    </div>
                </div>

                <p class="color-preview-footnote">
                    Preset edits apply immediately across your active Fluent Tasks views.
                </p>
            </div>
        </aside>

        <!-- Right: Preset Picker & Granular Layout Switches -->
        <div class="color-controls-column">
            <!-- Section 1: Presets & Scope -->
            <section class="color-section">
                <div class="layout-section-header">
                    <h3 class="color-section-title">Presets &amp; Scope</h3>
                    <button
                        type="button"
                        class="layout-new-preset-btn"
                        on:click={() => handleCreateCustomPreset(false)}
                        title="Create a new custom layout preset cloned from current settings"
                    >
                        <span>+ New preset</span>
                    </button>
                </div>

                <div class="color-card-list">
                    {#if categoryFilepath}
                        <div class="color-setting-card">
                            <div class="color-setting-info">
                                <div class="color-setting-name">
                                    <span>Target scope</span>
                                    {#if scopeMode === "list"}
                                        <span class="color-status-pill {activeListOverrideId ? 'is-live' : 'is-muted'}">
                                            {activeListOverrideId ? "List override" : "Inherits default"}
                                        </span>
                                    {/if}
                                </div>
                                <div class="color-setting-desc">
                                    {#if scopeMode === "list"}
                                        Choose a preset specifically for "{listDisplayName}".
                                    {:else}
                                        Choose the default preset shared across all lists without overrides.
                                    {/if}
                                </div>
                            </div>
                            <div class="color-setting-control layout-scope-controls">
                                <div class="color-align-segment" role="group" aria-label="Layout target scope">
                                    <button
                                        type="button"
                                        class="color-align-btn"
                                        class:is-active={scopeMode === "list"}
                                        on:click={() => (scopeMode = "list")}
                                    >
                                        This list
                                    </button>
                                    <button
                                        type="button"
                                        class="color-align-btn"
                                        class:is-active={scopeMode === "global"}
                                        on:click={() => (scopeMode = "global")}
                                    >
                                        All lists
                                    </button>
                                </div>
                                {#if scopeMode === "list" && activeListOverrideId}
                                    <button
                                        type="button"
                                        class="color-header-reset-btn layout-compact-btn"
                                        on:click={handleUseGlobalDefaultForList}
                                        title="Clear list override and follow global default"
                                    >
                                        Use default
                                    </button>
                                {/if}
                            </div>
                        </div>
                    {/if}

                    <!-- Preset Card Grid -->
                    <div class="layout-preset-grid" role="radiogroup" aria-label="Layout presets">
                        {#each allPresets as preset (preset.id)}
                            {@const isSelected = preset.id === activePreset.id}
                            {@const isMod = preset.builtIn ? isBuiltInPresetModified(preset.id, settingsSnapshot) : false}
                            <button
                                type="button"
                                role="radio"
                                aria-checked={isSelected}
                                class="layout-preset-card"
                                class:is-active={isSelected}
                                on:click={() => selectPreset(preset.id)}
                            >
                                <div class="layout-preset-card-top">
                                    <span class="layout-preset-card-name">{preset.name}</span>
                                    {#if !preset.builtIn}
                                        <span class="layout-preset-tag is-custom">Custom</span>
                                    {:else if isMod}
                                        <span class="layout-preset-tag is-modified">Modified</span>
                                    {:else if preset.id === "reading"}
                                        <span class="layout-preset-tag is-default">Best</span>
                                    {/if}
                                </div>
                                <div class="layout-preset-card-meta">{formatPresetMeta(preset)}</div>
                            </button>
                        {/each}
                    </div>

                    <!-- Preset Details / Rename Bar -->
                    <div class="color-setting-card">
                        {#if !activePreset.builtIn}
                            <div class="color-setting-info">
                                <div class="color-setting-name">Preset name</div>
                                <div class="color-setting-desc">
                                    Customizing "{activePreset.name}" updates your settings immediately.
                                </div>
                            </div>
                            <div class="color-setting-control">
                                <input
                                    type="text"
                                    class="layout-name-input"
                                    maxlength="40"
                                    aria-label="Custom preset name"
                                    value={presetNameDraft}
                                    on:compositionstart={() => { isComposingPresetName = true; }}
                                    on:compositionend={() => { isComposingPresetName = false; }}
                                    on:input={handleCustomNameInput}
                                    on:blur={commitCustomName}
                                    on:keydown={handleCustomNameKeydown}
                                />
                            </div>
                        {:else}
                            <div class="color-setting-info">
                                <div class="color-setting-name">About "{activePreset.name}"</div>
                                <div class="color-setting-desc">{activePreset.description}</div>
                            </div>
                            <div class="color-setting-control">
                                <button
                                    type="button"
                                    class="color-header-reset-btn layout-compact-btn"
                                    on:click={() => handleCreateCustomPreset(true)}
                                    title="Save a separate custom copy of this preset"
                                >
                                    Duplicate
                                </button>
                            </div>
                        {/if}
                    </div>
                </div>
            </section>

            <!-- Section 2: Column & Framing -->
            <section class="color-section">
                <h3 class="color-section-title">Column &amp; Framing</h3>

                <div class="color-card-list">
                    <div class="color-setting-card">
                        <div class="color-setting-info">
                            <div class="color-setting-name">Centered reading column</div>
                            <div class="color-setting-desc">
                                Pull checkboxes, task text, and weight badges into a comfortable centered column instead of screen edges.
                            </div>
                        </div>
                        <div class="color-setting-control">
                            <button
                                type="button"
                                role="switch"
                                aria-checked={activeConfig.constrainColumnWidth}
                                aria-label="Centered reading column"
                                class="color-toggle-switch"
                                class:is-enabled={activeConfig.constrainColumnWidth}
                                on:click={() => updateActiveConfig("constrainColumnWidth", !activeConfig.constrainColumnWidth, true)}
                            >
                                <span class="color-toggle-thumb"></span>
                            </button>
                        </div>
                    </div>

                    <div class="color-setting-card" class:is-dimmed={!activeConfig.constrainColumnWidth}>
                        <div class="color-setting-info">
                            <div class="color-setting-name">Column max width</div>
                            <div class="color-setting-desc">
                                Maximum reading column width in pixels (recommended: 760px, Obsidian note standard).
                            </div>
                        </div>
                        <div class="color-setting-control layout-range-wrap">
                            <input
                                type="range"
                                class="layout-range-slider"
                                min="560"
                                max="1100"
                                step="20"
                                disabled={!activeConfig.constrainColumnWidth}
                                aria-label="Column max width"
                                value={activeConfig.columnMaxWidth}
                                on:input={(e) => updateActiveConfig("columnMaxWidth", formatNumberSliderValue(e), false)}
                                on:change={(e) => updateActiveConfig("columnMaxWidth", formatNumberSliderValue(e), true)}
                            />
                            <span class="layout-range-value">{activeConfig.columnMaxWidth}px</span>
                        </div>
                    </div>

                    <div class="color-setting-card" class:is-dimmed={!activeConfig.constrainColumnWidth}>
                        <div class="color-setting-info">
                            <div class="color-setting-name">Match Add Task &amp; Completed bar</div>
                            <div class="color-setting-desc">
                                Align the top input bar, search bar, and Completed toggle to the same reading column width.
                            </div>
                        </div>
                        <div class="color-setting-control">
                            <button
                                type="button"
                                role="switch"
                                aria-checked={activeConfig.alignChromeToColumn}
                                aria-label="Match Add Task and Completed bar"
                                disabled={!activeConfig.constrainColumnWidth}
                                class="color-toggle-switch"
                                class:is-enabled={activeConfig.alignChromeToColumn}
                                on:click={() => updateActiveConfig("alignChromeToColumn", !activeConfig.alignChromeToColumn, true)}
                            >
                                <span class="color-toggle-thumb"></span>
                            </button>
                        </div>
                    </div>

                    <div class="color-setting-card">
                        <div class="color-setting-info">
                            <div class="color-setting-name">Apply to Detail &amp; SideSteps</div>
                            <div class="color-setting-desc">
                                Mirror column framing and alignment inside floating Task Detail and SideSteps modals.
                            </div>
                        </div>
                        <div class="color-setting-control">
                            <button
                                type="button"
                                role="switch"
                                aria-checked={activeConfig.applyToDetailAndSteps}
                                aria-label="Apply to Detail and SideSteps"
                                class="color-toggle-switch"
                                class:is-enabled={activeConfig.applyToDetailAndSteps}
                                on:click={() => updateActiveConfig("applyToDetailAndSteps", !activeConfig.applyToDetailAndSteps, true)}
                            >
                                <span class="color-toggle-thumb"></span>
                            </button>
                        </div>
                    </div>
                </div>
            </section>

            <!-- Section 3: Text & Alignment -->
            <section class="color-section">
                <h3 class="color-section-title">Text &amp; Alignment</h3>

                <div class="color-card-list">
                    <div class="color-setting-card">
                        <div class="color-setting-info">
                            <div class="color-setting-name">Text alignment</div>
                            <div class="color-setting-desc">
                                Left-align prose for fast long-note scanning, or center headings and short tasks.
                            </div>
                        </div>
                        <div class="color-setting-control">
                            <div class="color-align-segment" role="group" aria-label="Text alignment">
                                <button
                                    type="button"
                                    class="color-align-btn"
                                    class:is-active={activeConfig.textAlign === "left"}
                                    on:click={() => updateActiveConfig("textAlign", "left", true)}
                                >
                                    Left
                                </button>
                                <button
                                    type="button"
                                    class="color-align-btn"
                                    class:is-active={activeConfig.textAlign === "center"}
                                    on:click={() => updateActiveConfig("textAlign", "center", true)}
                                >
                                    Center
                                </button>
                            </div>
                        </div>
                    </div>

                    <div class="color-setting-card" class:is-dimmed={activeConfig.textAlign !== "center"}>
                        <div class="color-setting-info">
                            <div class="color-setting-name">Smart-align lists &amp; quotes</div>
                            <div class="color-setting-desc">
                                Keep numbered lists and blockquotes centered as a neat left-aligned block instead of staircase lines.
                            </div>
                        </div>
                        <div class="color-setting-control">
                            <button
                                type="button"
                                role="switch"
                                aria-checked={activeConfig.smartCenterBlocks}
                                aria-label="Smart-align lists and quotes"
                                disabled={activeConfig.textAlign !== "center"}
                                class="color-toggle-switch"
                                class:is-enabled={activeConfig.smartCenterBlocks}
                                on:click={() => updateActiveConfig("smartCenterBlocks", !activeConfig.smartCenterBlocks, true)}
                            >
                                <span class="color-toggle-thumb"></span>
                            </button>
                        </div>
                    </div>

                    <div class="color-setting-card">
                        <div class="color-setting-info">
                            <div class="color-setting-name">Checkbox &amp; badge position</div>
                            <div class="color-setting-desc">
                                Anchor checkboxes and weight badges to the first line (Top) or vertical center (Middle).
                            </div>
                        </div>
                        <div class="color-setting-control">
                            <div class="color-align-segment" role="group" aria-label="Checkbox and badge position">
                                <button
                                    type="button"
                                    class="color-align-btn"
                                    class:is-active={activeConfig.controlsVerticalAlign === "top"}
                                    on:click={() => updateActiveConfig("controlsVerticalAlign", "top", true)}
                                >
                                    Top
                                </button>
                                <button
                                    type="button"
                                    class="color-align-btn"
                                    class:is-active={activeConfig.controlsVerticalAlign === "center"}
                                    on:click={() => updateActiveConfig("controlsVerticalAlign", "center", true)}
                                >
                                    Middle
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </section>

            <!-- Section 4: Spacing & Dividers -->
            <section class="color-section">
                <h3 class="color-section-title">Spacing &amp; Dividers</h3>

                <div class="color-card-list">
                    <div class="color-setting-card">
                        <div class="color-setting-info">
                            <div class="color-setting-name">Card spacing density</div>
                            <div class="color-setting-desc">
                                Adjust vertical breathing room inside each task row.
                            </div>
                        </div>
                        <div class="color-setting-control">
                            <div class="color-align-segment" role="group" aria-label="Card spacing density">
                                {#each DENSITY_OPTIONS as opt (opt.id)}
                                    <button
                                        type="button"
                                        class="color-align-btn"
                                        class:is-active={activeConfig.cardDensity === opt.id}
                                        on:click={() => updateActiveConfig("cardDensity", opt.id, true)}
                                    >
                                        {opt.label}
                                    </button>
                                {/each}
                            </div>
                        </div>
                    </div>

                    <div class="color-setting-card">
                        <div class="color-setting-info">
                            <div class="color-setting-name">Task divider width</div>
                            <div class="color-setting-desc">
                                Horizontal width percentage of subtle hairline separators between tasks (0% hides dividers).
                            </div>
                        </div>
                        <div class="color-setting-control layout-range-wrap">
                            <input
                                type="range"
                                class="layout-range-slider"
                                min="0"
                                max="100"
                                step="5"
                                aria-label="Task divider width"
                                value={activeConfig.separatorWidth}
                                on:input={(e) => updateActiveConfig("separatorWidth", formatNumberSliderValue(e), false)}
                                on:change={(e) => updateActiveConfig("separatorWidth", formatNumberSliderValue(e), true)}
                            />
                            <span class="layout-range-value">{activeConfig.separatorWidth}%</span>
                        </div>
                    </div>
                </div>
            </section>
        </div>
    </div>
</div>
