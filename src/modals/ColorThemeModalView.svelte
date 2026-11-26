<script lang="ts">
    import { onMount, onDestroy } from "svelte";
    import type { EventRef } from "obsidian";
    import type FluentTasksPlugin from "../main";
    import { resolveTaskLayoutConfig } from "../utils/layoutPresetUtils";
    import {
        MARKDOWN_COLOR_FIELDS,
        MARKDOWN_THEME_OPTIONS,
        MARKDOWN_THEME_PRESETS,
        countCustomColorOverrides,
        normalizeHexColor,
        renderTaskMarkdown,
        resolveMarkdownColors,
        type MarkdownColorKey,
        type MarkdownCustomColors,
        type MarkdownThemeId,
    } from "../utils/markdownRenderUtils";

    export let plugin: FluentTasksPlugin;

    const SAMPLE_ACTIVE_MARKDOWN = [
        "### Release Checklist",
        "Ship **Markdown color themes** with `renderTaskMarkdown` and `css-change` sync",
        "1. Pick a **preset palette** or custom `Hex` token",
        "2. Fine-tune `inline code`, **bold**, and ==highlight== colors",
        "- [Read Obsidian guide](https://obsidian.md) before publishing",
        "---",
        "> Live preview updates task cards, steps, and detail views at 0ms latency.",
    ].join("\n");

    const SAMPLE_COMPLETED_MARKDOWN =
        "### Completed Milestone\nVerified **smart centering** for `.fluent-md-ol` and `blockquote` cards";

    let enableMarkdownRendering: boolean = plugin?.settings?.enableMarkdownRendering !== false;
    let markdownDarkModeOnly: boolean = plugin?.settings?.markdownDarkModeOnly !== false;
    let markdownTheme: MarkdownThemeId = plugin?.settings?.markdownTheme || "opencode-sky";
    let customColors: MarkdownCustomColors = { ...(plugin?.settings?.markdownCustomColors || {}) };
    let previewLayout: "reading" | "smart-center" =
        resolveTaskLayoutConfig(plugin?.settings).config.textAlign === "center"
            ? "smart-center"
            : "reading";
    let isDarkTheme: boolean =
        typeof document !== "undefined" ? document.body.classList.contains("theme-dark") : true;

    let hexDrafts: Partial<Record<MarkdownColorKey, string>> = {};
    let saveTimer: number | null = null;
    let hasUnsavedChanges = false;
    let cssChangeRef: EventRef | null = null;

    const colorSections = [
        {
            id: "headings",
            title: "Headings & Text Emphasis",
            fields: MARKDOWN_COLOR_FIELDS.filter((f) => f.section === "headings"),
        },
        {
            id: "accents",
            title: "Code, Lists & Accents",
            fields: MARKDOWN_COLOR_FIELDS.filter((f) => f.section === "accents"),
        },
    ];

    $: resolvedColors = resolveMarkdownColors(markdownTheme, customColors);
    $: overrideCount = countCustomColorOverrides(customColors);
    $: colorsActiveInObsidian = enableMarkdownRendering && (!markdownDarkModeOnly || isDarkTheme);
    $: previewStyleString = buildPreviewInlineVars(customColors);
    $: renderedActiveHtml = enableMarkdownRendering ? renderTaskMarkdown(SAMPLE_ACTIVE_MARKDOWN) : "";
    $: renderedCompletedHtml = enableMarkdownRendering ? renderTaskMarkdown(SAMPLE_COMPLETED_MARKDOWN) : "";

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

    function hasOverride(overrides: MarkdownCustomColors, key: MarkdownColorKey): boolean {
        return Boolean(normalizeHexColor(overrides[key]));
    }

    function getHexDisplayValue(
        key: MarkdownColorKey,
        drafts: Partial<Record<MarkdownColorKey, string>>,
        resolved: Record<MarkdownColorKey, string>
    ): string {
        return drafts[key] !== undefined ? (drafts[key] as string) : resolved[key];
    }

    function getPresetDefaultHex(key: MarkdownColorKey): string {
        const preset = MARKDOWN_THEME_PRESETS[markdownTheme] || MARKDOWN_THEME_PRESETS["opencode-sky"];
        return preset.colors[key];
    }

    function syncPluginSettingsImmediate(shouldSave: boolean) {
        if (!plugin?.settings) return;
        plugin.settings.enableMarkdownRendering = enableMarkdownRendering;
        plugin.settings.markdownDarkModeOnly = markdownDarkModeOnly;
        plugin.settings.markdownTheme = markdownTheme;
        plugin.settings.markdownCustomColors = { ...customColors };
        plugin.applySettings();

        if (shouldSave) {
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

    function handleToggleMarkdown() {
        enableMarkdownRendering = !enableMarkdownRendering;
        syncPluginSettingsImmediate(true);
    }

    function handleToggleDarkOnly() {
        markdownDarkModeOnly = !markdownDarkModeOnly;
        syncPluginSettingsImmediate(true);
    }

    function handlePresetChange(e: Event) {
        const nextTheme = (e.currentTarget as HTMLSelectElement).value as MarkdownThemeId;
        markdownTheme = nextTheme;
        customColors = {};
        hexDrafts = {};
        syncPluginSettingsImmediate(true);
    }

    function handleResetAllOverrides() {
        customColors = {};
        hexDrafts = {};
        syncPluginSettingsImmediate(true);
    }

    function applyTokenColor(key: MarkdownColorKey, hex: string, saveNow: boolean) {
        customColors = { ...customColors, [key]: hex };
        hexDrafts = { ...hexDrafts, [key]: hex };
        syncPluginSettingsImmediate(saveNow);
    }

    function handleColorPickerInput(key: MarkdownColorKey, e: Event) {
        const raw = (e.currentTarget as HTMLInputElement).value;
        const normalized = normalizeHexColor(raw);
        if (!normalized) return;
        applyTokenColor(key, normalized, false);
    }

    function handleColorPickerChange(key: MarkdownColorKey, e: Event) {
        const raw = (e.currentTarget as HTMLInputElement).value;
        const normalized = normalizeHexColor(raw);
        if (!normalized) return;
        applyTokenColor(key, normalized, true);
    }

    function handleHexInput(key: MarkdownColorKey, e: Event) {
        const raw = (e.currentTarget as HTMLInputElement).value;
        hexDrafts = { ...hexDrafts, [key]: raw };
        const stripped = raw.trim().replace(/^#/, "");
        if (/^[0-9a-fA-F]{6}$/.test(stripped)) {
            const normalized = `#${stripped.toUpperCase()}`;
            customColors = { ...customColors, [key]: normalized };
            syncPluginSettingsImmediate(false);
        }
    }

    function commitHexDraft(key: MarkdownColorKey) {
        const draft = hexDrafts[key];
        if (draft === undefined) return;
        const normalized = normalizeHexColor(draft);
        if (normalized) {
            applyTokenColor(key, normalized, true);
        } else {
            const nextDrafts = { ...hexDrafts };
            delete nextDrafts[key];
            hexDrafts = nextDrafts;
        }
    }

    function handleHexKeydown(key: MarkdownColorKey, e: KeyboardEvent) {
        if (e.key === "Enter") {
            e.preventDefault();
            commitHexDraft(key);
            (e.currentTarget as HTMLInputElement).blur();
        }
    }

    function handleResetSingleColor(key: MarkdownColorKey) {
        if (!hasOverride(customColors, key)) return;
        const nextCustom = { ...customColors };
        delete nextCustom[key];
        customColors = nextCustom;

        const nextDrafts = { ...hexDrafts };
        delete nextDrafts[key];
        hexDrafts = nextDrafts;
        syncPluginSettingsImmediate(true);
    }
</script>

<div class="color-modal-shell">
    <!-- Top Header Bar (zero duplicate close button; Obsidian native .modal-close-button owns right edge) -->
    <header class="color-modal-header">
        <div class="color-modal-header-left">
            <span class="color-modal-icon" aria-hidden="true">
                <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <circle cx="13.5" cy="6.5" r=".5" fill="currentColor"></circle>
                    <circle cx="17.5" cy="10.5" r=".5" fill="currentColor"></circle>
                    <circle cx="8.5" cy="7.5" r=".5" fill="currentColor"></circle>
                    <circle cx="6.5" cy="12.5" r=".5" fill="currentColor"></circle>
                    <path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"></path>
                </svg>
            </span>
            <h2 class="color-modal-title">Color Theme</h2>
            {#if overrideCount > 0}
                <span class="color-header-badge is-modified">{overrideCount} custom</span>
            {:else}
                <span class="color-header-badge">Preset</span>
            {/if}
        </div>

        <div class="color-modal-header-actions">
            <button
                type="button"
                class="color-header-reset-btn"
                disabled={overrideCount === 0}
                on:click={handleResetAllOverrides}
                title="Reset all custom color tokens back to preset defaults"
            >
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path>
                    <path d="M3 3v5h5"></path>
                </svg>
                <span>Reset all</span>
            </button>
        </div>
    </header>

    <div class="color-modal-divider"></div>

    <!-- Split Workspace: Sticky Preview on Left, Image-1 Card Controls on Right -->
    <div class="color-modal-workspace">
        <!-- Left: Live Style Preview -->
        <aside class="color-preview-column">
            <div class="color-preview-toolbar">
                <div class="color-preview-title-group">
                    <span class="color-preview-heading">Live Preview</span>
                    {#if !enableMarkdownRendering}
                        <span class="color-status-pill is-muted">Markdown disabled</span>
                    {:else if !colorsActiveInObsidian}
                        <span class="color-status-pill is-warning" title="Obsidian is currently in Light mode while Dark mode only is enabled">
                            Paused in light mode
                        </span>
                    {:else}
                        <span class="color-status-pill is-live">Live</span>
                    {/if}
                </div>

                <div class="color-align-segment" role="group" aria-label="Preview layout">
                    <button
                        type="button"
                        class="color-align-btn"
                        class:is-active={previewLayout === "reading"}
                        on:click={() => (previewLayout = "reading")}
                    >
                        Reading
                    </button>
                    <button
                        type="button"
                        class="color-align-btn"
                        class:is-active={previewLayout === "smart-center"}
                        on:click={() => (previewLayout = "smart-center")}
                    >
                        Smart Center
                    </button>
                </div>
            </div>

            <div
                class="color-preview-stage"
                class:is-reading-layout={previewLayout === "reading"}
                class:is-light-preview={markdownDarkModeOnly && !isDarkTheme}
                data-preview-theme={enableMarkdownRendering ? markdownTheme : "minimal"}
                style={enableMarkdownRendering ? previewStyleString : ""}
            >
                <!-- Sample Active Task Card -->
                <div class="color-preview-card task-item" class:is-center-aligned={previewLayout === "smart-center"}>
                    <div class="color-preview-card-row">
                        <span class="color-preview-checkbox" aria-hidden="true"></span>
                        <div class="color-preview-task-body">
                            {#if enableMarkdownRendering}
                                <div class="task-title fluent-md-content" class:is-center-aligned={previewLayout === "smart-center"}>
                                    <!-- eslint-disable-next-line svelte/no-at-html-tags -->
                                    {@html renderedActiveHtml}
                                </div>
                            {:else}
                                <div class="task-title color-preview-raw-text">{SAMPLE_ACTIVE_MARKDOWN}</div>
                            {/if}
                        </div>
                        <span class="color-preview-weight" title="Weight badge preview">9</span>
                    </div>
                </div>

                <!-- Sample Completed Task Card -->
                <div class="color-preview-card task-item completed" class:is-center-aligned={previewLayout === "smart-center"}>
                    <div class="color-preview-card-row">
                        <span class="color-preview-checkbox is-checked" aria-hidden="true">
                            <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
                                <polyline points="20 6 9 17 4 12"></polyline>
                            </svg>
                        </span>
                        <div class="color-preview-task-body">
                            {#if enableMarkdownRendering}
                                <div class="task-title fluent-md-content" class:is-center-aligned={previewLayout === "smart-center"}>
                                    <!-- eslint-disable-next-line svelte/no-at-html-tags -->
                                    {@html renderedCompletedHtml}
                                </div>
                            {:else}
                                <div class="task-title color-preview-raw-text">{SAMPLE_COMPLETED_MARKDOWN}</div>
                            {/if}
                        </div>
                    </div>
                </div>

                <p class="color-preview-footnote">
                    Changes update your Fluent Tasks lists, steps, and detail views immediately.
                </p>
            </div>
        </aside>

        <!-- Right: Settings Cards matching Image 1 -->
        <div class="color-controls-column">
            <!-- Section 1: Basic Controls & Presets -->
            <section class="color-section">
                <h3 class="color-section-title">Basic Controls &amp; Presets</h3>

                <div class="color-card-list">
                    <!-- Toggle 1: Enable Markdown styling -->
                    <div class="color-setting-card">
                        <div class="color-setting-info">
                            <div class="color-setting-name">Enable Markdown styling</div>
                            <div class="color-setting-desc">
                                Turn off to render plain unstyled text across task cards and detail panels.
                            </div>
                        </div>
                        <div class="color-setting-control">
                            <button
                                type="button"
                                role="switch"
                                aria-checked={enableMarkdownRendering}
                                aria-label="Enable Markdown styling"
                                class="color-toggle-switch"
                                class:is-enabled={enableMarkdownRendering}
                                on:click={handleToggleMarkdown}
                            >
                                <span class="color-toggle-thumb"></span>
                            </button>
                        </div>
                    </div>

                    <!-- Toggle 2: Dark mode only -->
                    <div class="color-setting-card">
                        <div class="color-setting-info">
                            <div class="color-setting-name">Dark mode only</div>
                            <div class="color-setting-desc">
                                Recommended to avoid low contrast from bright blue text on light themes.
                            </div>
                        </div>
                        <div class="color-setting-control">
                            <button
                                type="button"
                                role="switch"
                                aria-checked={markdownDarkModeOnly}
                                aria-label="Dark mode only"
                                class="color-toggle-switch"
                                class:is-enabled={markdownDarkModeOnly}
                                on:click={handleToggleDarkOnly}
                            >
                                <span class="color-toggle-thumb"></span>
                            </button>
                        </div>
                    </div>

                    <!-- Preset Selector + Reset -->
                    <div class="color-setting-card">
                        <div class="color-setting-info">
                            <div class="color-setting-name">Quick color preset</div>
                            <div class="color-setting-desc">
                                Apply a curated palette in one click, then fine-tune individual color tokens below.
                            </div>
                        </div>
                        <div class="color-setting-control">
                            <select
                                class="color-preset-select"
                                aria-label="Quick color preset"
                                value={markdownTheme}
                                on:change={handlePresetChange}
                            >
                                {#each MARKDOWN_THEME_OPTIONS as option (option.id)}
                                    <option value={option.id}>{option.label}</option>
                                {/each}
                            </select>
                            <button
                                type="button"
                                class="color-reset-icon-btn"
                                disabled={overrideCount === 0}
                                on:click={handleResetAllOverrides}
                                title="Reset custom overrides to active preset"
                                aria-label="Reset custom overrides to active preset"
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path>
                                    <path d="M3 3v5h5"></path>
                                </svg>
                            </button>
                        </div>
                    </div>
                </div>
            </section>

            <!-- Sections 2 & 3: Token Color Pickers -->
            {#each colorSections as section (section.id)}
                <section class="color-section">
                    <h3 class="color-section-title">{section.title}</h3>
                    <div class="color-card-list">
                        {#each section.fields as field (field.key)}
                            {@const activeHex = resolvedColors[field.key]}
                            {@const modified = hasOverride(customColors, field.key)}
                            <div class="color-setting-card" class:is-dimmed={!enableMarkdownRendering}>
                                <div class="color-setting-info">
                                    <div class="color-setting-name">
                                        <span>{field.label}</span>
                                        {#if modified}
                                            <span class="color-modified-dot" title="Custom override active (preset default: {getPresetDefaultHex(field.key)})"></span>
                                        {/if}
                                    </div>
                                    <div class="color-setting-desc">{field.description}</div>
                                </div>
                                <div class="color-setting-control">
                                    <input
                                        type="text"
                                        class="color-hex-input"
                                        maxlength="7"
                                        spellcheck={false}
                                        aria-label="{field.label} hex value"
                                        value={getHexDisplayValue(field.key, hexDrafts, resolvedColors)}
                                        on:input={(e) => handleHexInput(field.key, e)}
                                        on:blur={() => commitHexDraft(field.key)}
                                        on:keydown={(e) => handleHexKeydown(field.key, e)}
                                    />
                                    <label
                                        class="color-swatch-picker"
                                        style="background-color: {activeHex};"
                                        title="Pick color for {field.label}"
                                    >
                                        <input
                                            type="color"
                                            class="color-native-input"
                                            aria-label="{field.label} color picker"
                                            value={activeHex.toLowerCase()}
                                            on:input={(e) => handleColorPickerInput(field.key, e)}
                                            on:change={(e) => handleColorPickerChange(field.key, e)}
                                        />
                                    </label>
                                    <button
                                        type="button"
                                        class="color-reset-icon-btn"
                                        disabled={!modified}
                                        on:click={() => handleResetSingleColor(field.key)}
                                        title="Reset {field.label} to preset default ({getPresetDefaultHex(field.key)})"
                                        aria-label="Reset {field.label}"
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                            <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path>
                                            <path d="M3 3v5h5"></path>
                                        </svg>
                                    </button>
                                </div>
                            </div>
                        {/each}
                    </div>
                </section>
            {/each}
        </div>
    </div>
</div>
