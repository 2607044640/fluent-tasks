export type BuiltInLayoutPresetId = "reading" | "smart-center" | "wide-left" | "wide-center";
export type LayoutPresetId = string;
export type LayoutCardDensity = "compact" | "comfortable" | "spacious";

export interface LayoutPresetConfig {
    constrainColumnWidth: boolean;
    columnMaxWidth: number;
    textAlign: "left" | "center";
    smartCenterBlocks: boolean;
    controlsVerticalAlign: "top" | "center";
    alignChromeToColumn: boolean;
    applyToDetailAndSteps: boolean;
    cardDensity: LayoutCardDensity;
    separatorWidth: number;
}

export interface LayoutPreset {
    id: LayoutPresetId;
    name: string;
    description: string;
    builtIn?: boolean;
    config: LayoutPresetConfig;
}

export interface LayoutSettingsLike {
    taskReadingLayout?: string;
    listReadingLayouts?: Record<string, string>;
    layoutPresetOverrides?: Record<string, Partial<LayoutPresetConfig>>;
    customLayoutPresets?: LayoutPreset[];
    taskSeparatorWidth?: number;
}

export const DEFAULT_LAYOUT_CONFIG: LayoutPresetConfig = {
    constrainColumnWidth: true,
    columnMaxWidth: 760,
    textAlign: "left",
    smartCenterBlocks: true,
    controlsVerticalAlign: "top",
    alignChromeToColumn: true,
    applyToDetailAndSteps: true,
    cardDensity: "comfortable",
    separatorWidth: 90,
};

export const BUILT_IN_LAYOUT_PRESETS: readonly LayoutPreset[] = [
    {
        id: "reading",
        name: "Reading",
        description: "Centered 760px reading column like Obsidian notes, left-aligned for crisp scanning.",
        builtIn: true,
        config: {
            constrainColumnWidth: true,
            columnMaxWidth: 760,
            textAlign: "left",
            smartCenterBlocks: true,
            controlsVerticalAlign: "top",
            alignChromeToColumn: true,
            applyToDetailAndSteps: true,
            cardDensity: "comfortable",
            separatorWidth: 90,
        },
    },
    {
        id: "smart-center",
        name: "Center",
        description: "Centered titles & smart-aligned lists framed inside a comfortable 760px reading column.",
        builtIn: true,
        config: {
            constrainColumnWidth: true,
            columnMaxWidth: 760,
            textAlign: "center",
            smartCenterBlocks: true,
            controlsVerticalAlign: "center",
            alignChromeToColumn: true,
            applyToDetailAndSteps: true,
            cardDensity: "comfortable",
            separatorWidth: 90,
        },
    },
    {
        id: "wide-left",
        name: "Wide Left",
        description: "Full-width left-aligned layout with edge controls for wide blocks and long single lines.",
        builtIn: true,
        config: {
            constrainColumnWidth: false,
            columnMaxWidth: 760,
            textAlign: "left",
            smartCenterBlocks: true,
            controlsVerticalAlign: "top",
            alignChromeToColumn: false,
            applyToDetailAndSteps: false,
            cardDensity: "comfortable",
            separatorWidth: 90,
        },
    },
    {
        id: "wide-center",
        name: "Wide Center",
        description: "Full-width centered layout keeping checkboxes and weight badges anchored at the outer edges.",
        builtIn: true,
        config: {
            constrainColumnWidth: false,
            columnMaxWidth: 760,
            textAlign: "center",
            smartCenterBlocks: true,
            controlsVerticalAlign: "center",
            alignChromeToColumn: false,
            applyToDetailAndSteps: false,
            cardDensity: "comfortable",
            separatorWidth: 90,
        },
    },
];

const BUILT_IN_PRESET_MAP = new Map<BuiltInLayoutPresetId, LayoutPreset>(
    BUILT_IN_LAYOUT_PRESETS.map((preset) => [preset.id as BuiltInLayoutPresetId, preset])
);

const LAYOUT_CONFIG_KEYS: readonly (keyof LayoutPresetConfig)[] = [
    "constrainColumnWidth",
    "columnMaxWidth",
    "textAlign",
    "smartCenterBlocks",
    "controlsVerticalAlign",
    "alignChromeToColumn",
    "applyToDetailAndSteps",
    "cardDensity",
    "separatorWidth",
];

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
    if (typeof value !== "number" || !Number.isFinite(value)) {
        return fallback;
    }
    return Math.min(max, Math.max(min, Math.round(value)));
}

export function sanitizeLayoutConfig(
    partial?: Partial<LayoutPresetConfig> | null,
    fallback: LayoutPresetConfig = DEFAULT_LAYOUT_CONFIG
): LayoutPresetConfig {
    const safeFallback: LayoutPresetConfig = {
        constrainColumnWidth: Boolean(fallback.constrainColumnWidth),
        columnMaxWidth: clampNumber(fallback.columnMaxWidth, 560, 1100, DEFAULT_LAYOUT_CONFIG.columnMaxWidth),
        textAlign: fallback.textAlign === "center" ? "center" : "left",
        smartCenterBlocks: Boolean(fallback.smartCenterBlocks),
        controlsVerticalAlign: fallback.controlsVerticalAlign === "center" ? "center" : "top",
        alignChromeToColumn: Boolean(fallback.alignChromeToColumn),
        applyToDetailAndSteps: Boolean(fallback.applyToDetailAndSteps),
        cardDensity:
            fallback.cardDensity === "compact" || fallback.cardDensity === "spacious"
                ? fallback.cardDensity
                : "comfortable",
        separatorWidth: clampNumber(fallback.separatorWidth, 0, 100, DEFAULT_LAYOUT_CONFIG.separatorWidth),
    };

    if (!partial || typeof partial !== "object") {
        return safeFallback;
    }

    return {
        constrainColumnWidth:
            typeof partial.constrainColumnWidth === "boolean"
                ? partial.constrainColumnWidth
                : safeFallback.constrainColumnWidth,
        columnMaxWidth: clampNumber(partial.columnMaxWidth, 560, 1100, safeFallback.columnMaxWidth),
        textAlign:
            partial.textAlign === "left" || partial.textAlign === "center"
                ? partial.textAlign
                : safeFallback.textAlign,
        smartCenterBlocks:
            typeof partial.smartCenterBlocks === "boolean"
                ? partial.smartCenterBlocks
                : safeFallback.smartCenterBlocks,
        controlsVerticalAlign:
            partial.controlsVerticalAlign === "top" || partial.controlsVerticalAlign === "center"
                ? partial.controlsVerticalAlign
                : safeFallback.controlsVerticalAlign,
        alignChromeToColumn:
            typeof partial.alignChromeToColumn === "boolean"
                ? partial.alignChromeToColumn
                : safeFallback.alignChromeToColumn,
        applyToDetailAndSteps:
            typeof partial.applyToDetailAndSteps === "boolean"
                ? partial.applyToDetailAndSteps
                : safeFallback.applyToDetailAndSteps,
        cardDensity:
            partial.cardDensity === "compact" ||
            partial.cardDensity === "comfortable" ||
            partial.cardDensity === "spacious"
                ? partial.cardDensity
                : safeFallback.cardDensity,
        separatorWidth: clampNumber(partial.separatorWidth, 0, 100, safeFallback.separatorWidth),
    };
}

export function isBuiltInLayoutPresetId(id: string): id is BuiltInLayoutPresetId {
    return BUILT_IN_PRESET_MAP.has(id as BuiltInLayoutPresetId);
}

export function getBuiltInLayoutPreset(id: string): LayoutPreset | undefined {
    const preset = BUILT_IN_PRESET_MAP.get(id as BuiltInLayoutPresetId);
    if (!preset) return undefined;
    return {
        ...preset,
        config: { ...preset.config },
    };
}

export function getAllLayoutPresets(settings?: LayoutSettingsLike): LayoutPreset[] {
    const overrides = settings?.layoutPresetOverrides;
    const legacySepWidth =
        typeof settings?.taskSeparatorWidth === "number" && Number.isFinite(settings.taskSeparatorWidth)
            ? settings.taskSeparatorWidth
            : undefined;

    const result: LayoutPreset[] = BUILT_IN_LAYOUT_PRESETS.map((preset) => {
        const override =
            overrides && typeof overrides === "object"
                ? overrides[preset.id]
                : undefined;
        let effectiveOverride: Partial<LayoutPresetConfig> | undefined = override
            ? { ...override }
            : undefined;
        if (
            override?.separatorWidth === undefined &&
            legacySepWidth !== undefined &&
            legacySepWidth !== preset.config.separatorWidth
        ) {
            effectiveOverride = {
                ...(effectiveOverride || {}),
                separatorWidth: legacySepWidth,
            };
        }
        return {
            id: preset.id,
            name: preset.name,
            description: preset.description,
            builtIn: true,
            config: sanitizeLayoutConfig(effectiveOverride, preset.config),
        };
    });

    const seenIds = new Set<string>(result.map((preset) => preset.id));
    const rawCustom = Array.isArray(settings?.customLayoutPresets)
        ? settings.customLayoutPresets
        : [];

    for (const entry of rawCustom) {
        if (!entry || typeof entry !== "object") continue;
        const id = typeof entry.id === "string" ? entry.id.trim() : "";
        if (!id || seenIds.has(id)) continue;
        seenIds.add(id);
        const rawName = typeof entry.name === "string" ? entry.name.trim() : "";
        const rawDesc = typeof entry.description === "string" ? entry.description.trim() : "";
        result.push({
            id,
            name: rawName || "Custom Layout",
            description: rawDesc || "Custom user layout preset.",
            builtIn: false,
            config: sanitizeLayoutConfig(entry.config, DEFAULT_LAYOUT_CONFIG),
        });
    }

    return result;
}

export function countModifiedLayoutFields(id: string, settings?: LayoutSettingsLike): number {
    const factory = BUILT_IN_PRESET_MAP.get(id as BuiltInLayoutPresetId);
    if (!factory) return 0;
    const merged = getAllLayoutPresets(settings).find((preset) => preset.id === id);
    if (!merged) return 0;

    let diffCount = 0;
    for (const key of LAYOUT_CONFIG_KEYS) {
        if (merged.config[key] !== factory.config[key]) {
            diffCount++;
        }
    }
    return diffCount;
}

export function isBuiltInPresetModified(id: string, settings?: LayoutSettingsLike): boolean {
    return countModifiedLayoutFields(id, settings) > 0;
}

export function resolveActiveLayoutPresetId(
    settings?: LayoutSettingsLike,
    categoryFilepath?: string | null
): LayoutPresetId {
    const availableIds = new Set(getAllLayoutPresets(settings).map((preset) => preset.id));

    if (categoryFilepath && settings?.listReadingLayouts && typeof settings.listReadingLayouts === "object") {
        const listOverride = settings.listReadingLayouts[categoryFilepath];
        if (typeof listOverride === "string" && availableIds.has(listOverride)) {
            return listOverride;
        }
    }

    const globalId = settings?.taskReadingLayout;
    if (typeof globalId === "string" && availableIds.has(globalId)) {
        return globalId;
    }

    return "reading";
}

export function resolveTaskLayoutConfig(
    settings?: LayoutSettingsLike,
    categoryFilepath?: string | null
): { preset: LayoutPreset; config: LayoutPresetConfig; isListOverride: boolean } {
    const allPresets = getAllLayoutPresets(settings);
    const presetMap = new Map(allPresets.map((preset) => [preset.id, preset]));

    const overrideId =
        categoryFilepath && settings?.listReadingLayouts && typeof settings.listReadingLayouts === "object"
            ? settings.listReadingLayouts[categoryFilepath]
            : undefined;
    const hasValidListOverride = typeof overrideId === "string" && presetMap.has(overrideId);

    const resolvedId = resolveActiveLayoutPresetId(settings, categoryFilepath);
    const matched = presetMap.get(resolvedId) || presetMap.get("reading") || allPresets[0];

    return {
        preset: {
            ...matched,
            config: { ...matched.config },
        },
        config: { ...matched.config },
        isListOverride: hasValidListOverride,
    };
}

export function createCustomPresetId(existingIds: string[]): string {
    const existingSet = new Set(existingIds);
    const stamp = Date.now().toString(36);
    let seq = 1;
    let candidate = `custom-${stamp}-${seq}`;
    while (existingSet.has(candidate)) {
        seq++;
        candidate = `custom-${stamp}-${seq}`;
    }
    return candidate;
}
