/**
 * taskFoldUtils.ts
 * Pure utilities for task fold-mode detection, per-list fold state persistence,
 * first-line extraction, and scoped in-plugin keyboard shortcut matching.
 */

import type { TaskItem } from "../types";
import { cleanDisplayTitle, getTitleImages } from "./imageAttachmentUtils";

export interface ListFoldState {
    defaultCollapsed: boolean;
    toggledTaskIds: string[];
}

export interface ParsedShortcut {
    ctrl: boolean;
    meta: boolean;
    mod: boolean;
    shift: boolean;
    alt: boolean;
    key: string; // normalized lowercase key name (e.g. "c", "o", "f1", "arrowup")
}

export interface FirstLineInfo {
    firstLine: string;
    hasExtraLines: boolean;
    extraLineCount: number;
}

export const DEFAULT_FOLD_ALL_SHORTCUT = "Ctrl+Shift+C";
export const DEFAULT_EXPAND_ALL_SHORTCUT = "Ctrl+Shift+O";
export const DEFAULT_RESET_FOLD_LAYOUT_SHORTCUT = "Ctrl+Shift+R";

export interface TaskFoldRenderMeta {
    displayTitle: string;
    firstLine: string;
    foldable: boolean;
    isFolded: boolean;
    showInlineSteps: boolean;
    titleImageCount: number;
}

export interface TaskMetaVisibility {
    showSourceCategory: boolean;
    showStepsBadge: boolean;
    showDetailBadge: boolean;
    showDueDate: boolean;
    showRecurrence: boolean;
    showMetaRow: boolean;
}

const FENCE_OPEN_RE = /^```([a-zA-Z0-9_-]*)/;

/**
 * Extracts the first non-empty trimmed line of a task title and reports whether
 * additional non-empty lines exist below it.
 */
export function extractTaskFirstLine(rawTitle: string): FirstLineInfo {
    if (!rawTitle) {
        return { firstLine: "", hasExtraLines: false, extraLineCount: 0 };
    }
    const lines = rawTitle.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    let firstIdx = -1;
    for (let i = 0; i < lines.length; i++) {
        if (lines[i].trim().length > 0) {
            firstIdx = i;
            break;
        }
    }
    if (firstIdx === -1) {
        return { firstLine: "", hasExtraLines: false, extraLineCount: 0 };
    }

    let extraLineCount = 0;
    for (let i = firstIdx + 1; i < lines.length; i++) {
        if (lines[i].trim().length > 0) {
            extraLineCount++;
        }
    }

    let firstLine = lines[firstIdx].trim();
    const fenceMatch = FENCE_OPEN_RE.exec(firstLine);
    if (fenceMatch) {
        const lang = fenceMatch[1]?.trim();
        firstLine = lang ? `\`[code: ${lang}]\`` : "`[code]`";
    }

    return {
        firstLine,
        hasExtraLines: extraLineCount > 0,
        extraLineCount,
    };
}

/**
 * Returns true if the task has collapsible detail beyond a single plain headline line
 * (multi-line title, SideSteps/subtasks when inline steps are enabled, or title images).
 */
export function isTaskFoldable(
    task: TaskItem | null | undefined,
    options?: { showStepsWhenExpanded?: boolean }
): boolean {
    if (!task) return false;
    const displayTitle = cleanDisplayTitle(task.title || "") || task.title || "";
    if (extractTaskFirstLine(displayTitle).hasExtraLines) {
        return true;
    }
    if ((options?.showStepsWhenExpanded ?? true) && Array.isArray(task.steps) && task.steps.length > 0) {
        return true;
    }
    if (getTitleImages(task).length > 0) {
        return true;
    }
    return false;
}

/**
 * Resolves whether a task should render in collapsed state given its list's persisted
 * fold state and the global default-collapsed setting.
 */
export function isTaskCollapsed(
    taskId: string,
    listState: ListFoldState | undefined,
    globalDefaultCollapsed: boolean
): boolean {
    const baseCollapsed = listState ? Boolean(listState.defaultCollapsed) : Boolean(globalDefaultCollapsed);
    if (!listState || !Array.isArray(listState.toggledTaskIds) || listState.toggledTaskIds.length === 0) {
        return baseCollapsed;
    }
    return listState.toggledTaskIds.includes(taskId) ? !baseCollapsed : baseCollapsed;
}

/**
 * Computes the updated per-list fold state after toggling a single task's collapsed flag.
 */
export function toggleTaskFoldState(
    taskId: string,
    listState: ListFoldState | undefined,
    globalDefaultCollapsed: boolean
): ListFoldState {
    const baseCollapsed = listState ? Boolean(listState.defaultCollapsed) : Boolean(globalDefaultCollapsed);
    const existing = Array.isArray(listState?.toggledTaskIds) ? listState.toggledTaskIds : [];
    const idx = existing.indexOf(taskId);
    const nextToggled =
        idx >= 0 ? [...existing.slice(0, idx), ...existing.slice(idx + 1)] : [...existing, taskId];
    return {
        defaultCollapsed: baseCollapsed,
        toggledTaskIds: nextToggled,
    };
}

/**
 * Returns a clean per-list fold state representing "Fold All".
 */
export function foldAllInList(): ListFoldState {
    return { defaultCollapsed: true, toggledTaskIds: [] };
}

/**
 * Returns a clean per-list fold state representing "Expand All".
 */
export function expandAllInList(): ListFoldState {
    return { defaultCollapsed: false, toggledTaskIds: [] };
}

/**
 * Toggles an entire list between folded and expanded states:
 * - Normal layout (no state yet) -> Fold All
 * - Any foldable task currently collapsed (or empty list with defaultCollapsed) -> Expand All
 * - Otherwise -> Fold All
 */
export function toggleAllInList(
    tasks: readonly TaskItem[],
    currentListState: ListFoldState | undefined,
    options?: { showStepsWhenExpanded?: boolean }
): ListFoldState {
    if (!currentListState) {
        return foldAllInList();
    }
    const showSteps = options?.showStepsWhenExpanded ?? true;
    let foldableCount = 0;
    let collapsedCount = 0;
    for (const task of tasks) {
        if (!isTaskFoldable(task, { showStepsWhenExpanded: showSteps })) continue;
        foldableCount++;
        if (isTaskCollapsed(task.id, currentListState, false)) {
            collapsedCount++;
        }
    }
    if (foldableCount === 0) {
        return currentListState.defaultCollapsed ? expandAllInList() : foldAllInList();
    }
    return collapsedCount > 0 ? expandAllInList() : foldAllInList();
}

/**
 * Removes deleted or unknown task IDs from a persisted ListFoldState while preserving
 * the list's defaultCollapsed flag. Returns undefined if input is undefined.
 */
export function pruneListFoldState(
    listState: ListFoldState | undefined,
    validTaskIds: Set<string>
): ListFoldState | undefined {
    if (!listState) return undefined;
    const prev = Array.isArray(listState.toggledTaskIds) ? listState.toggledTaskIds : [];
    const filtered = prev.filter((id) => validTaskIds.has(id));
    if (filtered.length === prev.length) {
        return listState;
    }
    return {
        defaultCollapsed: Boolean(listState.defaultCollapsed),
        toggledTaskIds: filtered,
    };
}

/**
 * Removes the per-list fold state so the list returns to its original normal layout.
 */
export function removeListFoldState(
    map: Record<string, ListFoldState> | undefined | null,
    filepath?: string | null
): { next: Record<string, ListFoldState>; changed: boolean } {
    const next: Record<string, ListFoldState> = map && typeof map === "object" ? { ...map } : {};
    if (!filepath || !(filepath in next)) {
        return { next, changed: false };
    }
    delete next[filepath];
    return { next, changed: true };
}

/**
 * Computes the complete fold/expand presentation state for a task row.
 * When `foldActiveForList` is false or `listState` is absent, returns normal-layout defaults.
 */
export function computeTaskFoldMeta(
    task: TaskItem,
    options: {
        foldActiveForList: boolean;
        listState: ListFoldState | undefined;
        showStepsWhenExpanded: boolean;
    }
): TaskFoldRenderMeta {
    const displayTitle = cleanDisplayTitle(task.title || "") || task.title || "";
    if (!options.foldActiveForList || !options.listState) {
        return {
            displayTitle,
            firstLine: displayTitle,
            foldable: false,
            isFolded: false,
            showInlineSteps: false,
            titleImageCount: 0,
        };
    }
    const firstLineInfo = extractTaskFirstLine(displayTitle);
    const titleImageCount = getTitleImages(task).length;
    const foldable = isTaskFoldable(task, { showStepsWhenExpanded: options.showStepsWhenExpanded });
    const isFolded = foldable && isTaskCollapsed(task.id, options.listState, false);
    const showInlineSteps =
        options.showStepsWhenExpanded &&
        !isFolded &&
        Array.isArray(task.steps) &&
        task.steps.length > 0;
    return {
        displayTitle,
        firstLine: firstLineInfo.firstLine,
        foldable,
        isFolded,
        showInlineSteps,
        titleImageCount,
    };
}

/**
 * Determines which metadata row badges should render beneath a task title/steps block.
 * Temporarily hides `0/4` steps badge when inline SideSteps are already expanded.
 */
export function getTaskMetaVisibility(
    task: TaskItem,
    options: {
        isStarredList: boolean;
        hideDetailBadge: boolean;
        hideStepsBadge: boolean;
    }
): TaskMetaVisibility {
    const showSourceCategory = Boolean(options.isStarredList && task.sourceCategoryName);
    const showStepsBadge = Boolean(!options.hideStepsBadge && Array.isArray(task.steps) && task.steps.length > 0);
    const showDetailBadge = Boolean(!options.hideDetailBadge && task.note && task.note.trim().length > 0);
    const showDueDate = Boolean(task.dueDate);
    const showRecurrence = Boolean(task.recurrence);
    return {
        showSourceCategory,
        showStepsBadge,
        showDetailBadge,
        showDueDate,
        showRecurrence,
        showMetaRow: showSourceCategory || showStepsBadge || showDetailBadge || showDueDate || showRecurrence,
    };
}

const MODIFIER_TOKENS = new Set([
    "ctrl",
    "control",
    "meta",
    "cmd",
    "command",
    "win",
    "mod",
    "shift",
    "alt",
    "option",
]);

/**
 * Parses a human-readable shortcut string such as "Ctrl+Shift+C" into modifier flags and key.
 */
export function parseShortcutString(shortcut?: string | null): ParsedShortcut | null {
    if (!shortcut || typeof shortcut !== "string") return null;
    const rawParts = shortcut
        .split("+")
        .map((p) => p.trim())
        .filter((p) => p.length > 0);
    if (rawParts.length === 0) return null;

    let ctrl = false;
    let meta = false;
    let mod = false;
    let shift = false;
    let alt = false;
    let key = "";

    for (const part of rawParts) {
        const lower = part.toLowerCase();
        if (lower === "ctrl" || lower === "control") {
            ctrl = true;
        } else if (lower === "meta" || lower === "cmd" || lower === "command" || lower === "win") {
            meta = true;
        } else if (lower === "mod") {
            mod = true;
        } else if (lower === "shift") {
            shift = true;
        } else if (lower === "alt" || lower === "option") {
            alt = true;
        } else {
            key = normalizeShortcutKeyToken(lower);
        }
    }

    if (!key) return null;
    return { ctrl, meta, mod, shift, alt, key };
}

function normalizeShortcutKeyToken(token: string): string {
    if (token === "space" || token === "spacebar") return " ";
    if (token === "esc") return "escape";
    if (token === "up") return "arrowup";
    if (token === "down") return "arrowdown";
    if (token === "left") return "arrowleft";
    if (token === "right") return "arrowright";
    return token;
}

/**
 * Checks whether a KeyboardEvent matches a configured shortcut string.
 * Falls back to `e.code` for ASCII letters and digits so Windows Shift/IME/CapsLock
 * variations still match reliably.
 */
export function matchesKeyboardShortcut(
    e: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "shiftKey" | "altKey" | "key" | "code">,
    shortcut?: string | null,
    isMac: boolean = false
): boolean {
    const parsed = parseShortcutString(shortcut);
    if (!parsed) return false;

    if (Boolean(e.shiftKey) !== parsed.shift) return false;
    if (Boolean(e.altKey) !== parsed.alt) return false;

    if (parsed.mod) {
        if (isMac) {
            if (!e.metaKey || e.ctrlKey) return false;
        } else {
            if (!e.ctrlKey || e.metaKey) return false;
        }
    } else if (isMac && parsed.ctrl && !parsed.meta) {
        if (!(e.ctrlKey || e.metaKey)) return false;
    } else {
        if (Boolean(e.ctrlKey) !== parsed.ctrl) return false;
        if (Boolean(e.metaKey) !== parsed.meta) return false;
    }

    const eventKey = typeof e.key === "string" ? e.key.toLowerCase() : "";
    if (eventKey === parsed.key) {
        return true;
    }

    const code = typeof e.code === "string" ? e.code : "";
    if (parsed.key.length === 1 && parsed.key >= "a" && parsed.key <= "z") {
        return code === `Key${parsed.key.toUpperCase()}`;
    }
    if (parsed.key.length === 1 && parsed.key >= "0" && parsed.key <= "9") {
        return code === `Digit${parsed.key}`;
    }
    return false;
}

/**
 * Converts a human-readable shortcut string (e.g. "Ctrl+Shift+C") into Obsidian Scope.register args.
 */
export function toObsidianScopeBinding(
    shortcut?: string | null
): { modifiers: Array<"Mod" | "Ctrl" | "Meta" | "Shift" | "Alt">; key: string } | null {
    const parsed = parseShortcutString(shortcut);
    if (!parsed) return null;

    const modifiers: Array<"Mod" | "Ctrl" | "Meta" | "Shift" | "Alt"> = [];
    if (parsed.mod) modifiers.push("Mod");
    if (parsed.ctrl) modifiers.push("Ctrl");
    if (parsed.meta) modifiers.push("Meta");
    if (parsed.alt) modifiers.push("Alt");
    if (parsed.shift) modifiers.push("Shift");

    let key = parsed.key;
    if (key === " ") key = "Space";
    else if (key === "escape") key = "Escape";
    else if (key === "arrowup") key = "ArrowUp";
    else if (key === "arrowdown") key = "ArrowDown";
    else if (key === "arrowleft") key = "ArrowLeft";
    else if (key === "arrowright") key = "ArrowRight";
    else if (/^f([1-9]|1[0-2])$/.test(key)) key = key.toUpperCase();
    else if (key.length === 1 && key >= "a" && key <= "z") key = key.toUpperCase();

    return { modifiers, key };
}

/**
 * Formats a KeyboardEvent captured by a Settings shortcut recorder into a canonical
 * string like "Ctrl+Shift+C", or returns null for bare modifiers / unsupported keys.
 */
export function formatShortcutFromEvent(
    e: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "shiftKey" | "altKey" | "key" | "code">
): string | null {
    const rawKey = typeof e.key === "string" ? e.key : "";
    const lowerKey = rawKey.toLowerCase();
    if (
        !rawKey ||
        MODIFIER_TOKENS.has(lowerKey) ||
        lowerKey === "escape" ||
        lowerKey === "tab" ||
        lowerKey === "process" ||
        lowerKey === "dead" ||
        lowerKey === "capslock" ||
        lowerKey === "unidentified"
    ) {
        return null;
    }

    let keyLabel = "";
    const code = typeof e.code === "string" ? e.code : "";
    if (/^Key[A-Z]$/.test(code)) {
        keyLabel = code.slice(3);
    } else if (/^Digit[0-9]$/.test(code)) {
        keyLabel = code.slice(5);
    } else if (/^F([1-9]|1[0-2])$/i.test(rawKey)) {
        keyLabel = rawKey.toUpperCase();
    } else if (rawKey === " ") {
        keyLabel = "Space";
    } else if (rawKey.length === 1) {
        keyLabel = rawKey.toUpperCase();
    } else {
        keyLabel = rawKey;
    }

    const isFnKey = /^F([1-9]|1[0-2])$/.test(keyLabel);
    const hasModifier = Boolean(e.ctrlKey || e.metaKey || e.altKey || e.shiftKey);
    if (!hasModifier && !isFnKey) {
        return null;
    }

    const parts: string[] = [];
    if (e.ctrlKey) parts.push("Ctrl");
    if (e.metaKey) parts.push("Meta");
    if (e.altKey) parts.push("Alt");
    if (e.shiftKey) parts.push("Shift");
    parts.push(keyLabel);
    return parts.join("+");
}
