/**
 * listDescriptionUtils.ts
 * Pure helpers for normalizing, reading, updating, and migrating optional
 * per-list descriptions stored by category filepath in plugin settings.
 */

/**
 * Normalizes a raw list description: converts CRLF/CR to LF and trims
 * trailing whitespace/newlines. Returns empty string when blank.
 */
export function normalizeListDescription(raw?: string | null): string {
    if (!raw || typeof raw !== "string") return "";
    const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
    return normalized;
}

/**
 * Returns the normalized description for a list filepath, or empty string if unset.
 */
export function getListDescription(
    map: Record<string, string> | undefined | null,
    filepath?: string | null
): string {
    if (!map || typeof map !== "object" || !filepath) return "";
    return normalizeListDescription(map[filepath]);
}

/**
 * Returns a new map with the normalized description stored for `filepath`,
 * or removes the key if the description is empty.
 */
export function setListDescription(
    map: Record<string, string> | undefined | null,
    filepath: string,
    rawDescription: string
): Record<string, string> {
    const next: Record<string, string> = map && typeof map === "object" ? { ...map } : {};
    if (!filepath) return next;
    const cleaned = normalizeListDescription(rawDescription);
    if (!cleaned) {
        delete next[filepath];
    } else {
        next[filepath] = cleaned;
    }
    return next;
}

/**
 * Normalizes a raw `listDescriptions` map from disk or memory into a clean
 * Record<filepath, normalizedDescription>, omitting invalid or blank entries.
 */
export function normalizeListDescriptionsMap(raw: unknown): Record<string, string> {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return {};
    }
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        if (!key || typeof value !== "string") continue;
        const cleaned = normalizeListDescription(value);
        if (cleaned) {
            out[key] = cleaned;
        }
    }
    return out;
}

/**
 * Compares two list description maps after normalization for exact key-value equality.
 */
export function areListDescriptionsEqual(
    a: Record<string, string> | undefined | null,
    b: Record<string, string> | undefined | null
): boolean {
    const normA = normalizeListDescriptionsMap(a);
    const normB = normalizeListDescriptionsMap(b);
    const keysA = Object.keys(normA);
    const keysB = Object.keys(normB);
    if (keysA.length !== keysB.length) return false;
    for (const k of keysA) {
        if (normA[k] !== normB[k]) return false;
    }
    return true;
}

function sortJsonValue(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(sortJsonValue);
    }
    if (value && typeof value === "object") {
        const sorted: Record<string, unknown> = {};
        const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
        for (const [key, v] of entries) {
            if (v !== undefined) {
                sorted[key] = sortJsonValue(v);
            }
        }
        return sorted;
    }
    return value;
}

/**
 * Deterministic JSON serialization immune to object key ordering and formatting whitespace.
 */
export function stableStringify(value: unknown): string {
    return JSON.stringify(sortJsonValue(value));
}

/**
 * Merges `listDescriptions` using valid disk JSON data as the source of truth so external
 * additions, edits, and deletions are preserved; falls back to memory only when disk read fails.
 */
export function mergeDiskListDescriptions(
    diskData: unknown,
    fallbackMemoryMap: Record<string, string> | undefined | null
): Record<string, string> {
    if (diskData && typeof diskData === "object" && !Array.isArray(diskData)) {
        return normalizeListDescriptionsMap((diskData as Record<string, unknown>).listDescriptions);
    }
    return normalizeListDescriptionsMap(fallbackMemoryMap);
}

/**
 * Reads disk `listDescriptions` as baseline and applies a single list's description edit,
 * leaving all externally modified descriptions on other lists intact.
 */
export function mergeSingleListDescriptionPatch(
    diskData: unknown,
    fallbackMemoryMap: Record<string, string> | undefined | null,
    filepath: string,
    rawDescription: string
): Record<string, string> {
    const baseline = mergeDiskListDescriptions(diskData, fallbackMemoryMap);
    return setListDescription(baseline, filepath, rawDescription);
}

/**
 * Migrates a list description key on rename against the latest disk baseline so external
 * updates to other lists or this list are preserved.
 */
export function mergeMigratedListDescriptionPatch(
    diskData: unknown,
    fallbackMemoryMap: Record<string, string> | undefined | null,
    oldFilepath: string,
    newFilepath: string
): { next: Record<string, string>; changed: boolean } {
    const baseline = mergeDiskListDescriptions(diskData, fallbackMemoryMap);
    return migrateListDescription(baseline, oldFilepath, newFilepath);
}

/**
 * Migrates a list description key when a category file is renamed/moved.
 */
export function migrateListDescription(
    map: Record<string, string> | undefined | null,
    oldFilepath: string,
    newFilepath: string
): { next: Record<string, string>; changed: boolean } {
    const next: Record<string, string> = map && typeof map === "object" ? { ...map } : {};
    if (!oldFilepath || !newFilepath || oldFilepath === newFilepath) {
        return { next, changed: false };
    }
    const existing = normalizeListDescription(next[oldFilepath]);
    if (!existing) {
        if (oldFilepath in next) {
            delete next[oldFilepath];
            return { next, changed: true };
        }
        return { next, changed: false };
    }
    delete next[oldFilepath];
    if (!next[newFilepath]) {
        next[newFilepath] = existing;
    }
    return { next, changed: true };
}
