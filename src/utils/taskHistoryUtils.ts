import { App, normalizePath } from "obsidian";
import { BackupService, type BackupDataPayload } from "../services/BackupService";
import { MarkdownParser } from "../MarkdownParser";
import { STARRED_CATEGORY_PATH, type TaskItem } from "../types";
import { isChinese } from "../lang/helpers";
import { cleanDisplayTitle } from "./imageAttachmentUtils";

export interface TaskHistorySnapshot {
    id: string;
    backupFilepath: string;
    backupFilename: string;
    createdAt: string;
    createdAtMs: number;
    relativeTimeLabel: string;
    exactTimeLabel: string;
    isDaily: boolean;
    sourceCategoryPath: string;
    task: TaskItem;
    differsFromCurrent: boolean;
    changedFields: string[];
    fingerprint: string;
    collapsedCount: number;
}

function getNormalizedWhys(task: TaskItem): string[] {
    if (task.whys && task.whys.length > 0) return task.whys;
    return task.why ? [task.why] : [];
}

function getNormalizedNoteLinks(task: TaskItem): string[] {
    if (task.note_links && task.note_links.length > 0) return task.note_links;
    return task.note_link ? [task.note_link] : [];
}

/** Canonical content fingerprint ignoring ephemeral IDs/paths so unchanged backups collapse cleanly. */
export function getTaskContentFingerprint(task: TaskItem): string {
    return JSON.stringify({
        title: task.title || "",
        completed: Boolean(task.completed),
        starred: Boolean(task.starred),
        weight: task.weight ?? 5,
        dueDate: task.dueDate || "",
        recurrence: task.recurrence || null,
        whys: getNormalizedWhys(task),
        svgs: task.svgs || [],
        steps: (task.steps || []).map((s) => ({
            text: s.text || "",
            done: Boolean(s.done),
            images: s.images || [],
        })),
        note: task.note || "",
        note_links: getNormalizedNoteLinks(task),
        task_note: task.task_note || "",
        titleImages: task.titleImages || [],
        images: task.images || [],
        customMeta: task.customMeta || {},
    });
}

/** Identify which user-visible fields differ between the current task and a historical snapshot. */
export function getChangedTaskFields(current: TaskItem, historical: TaskItem): string[] {
    const changed: string[] = [];
    if ((current.title || "") !== (historical.title || "")) changed.push("title");
    if (
        JSON.stringify((current.steps || []).map((s) => ({ text: s.text || "", done: Boolean(s.done), images: s.images || [] }))) !==
        JSON.stringify((historical.steps || []).map((s) => ({ text: s.text || "", done: Boolean(s.done), images: s.images || [] })))
    ) {
        changed.push("steps");
    }
    if ((current.note || "") !== (historical.note || "")) changed.push("note");
    if (JSON.stringify(getNormalizedWhys(current)) !== JSON.stringify(getNormalizedWhys(historical))) changed.push("why");
    if ((current.weight ?? 5) !== (historical.weight ?? 5)) changed.push("weight");
    if (Boolean(current.completed) !== Boolean(historical.completed)) changed.push("completed");
    if (Boolean(current.starred) !== Boolean(historical.starred)) changed.push("starred");
    if ((current.dueDate || "") !== (historical.dueDate || "") || JSON.stringify(current.recurrence || null) !== JSON.stringify(historical.recurrence || null)) {
        changed.push("schedule");
    }
    if (
        JSON.stringify(current.titleImages || []) !== JSON.stringify(historical.titleImages || []) ||
        JSON.stringify(current.images || []) !== JSON.stringify(historical.images || [])
    ) {
        changed.push("images");
    }
    if (
        (current.task_note || "") !== (historical.task_note || "") ||
        JSON.stringify(getNormalizedNoteLinks(current)) !== JSON.stringify(getNormalizedNoteLinks(historical))
    ) {
        changed.push("links");
    }
    if (JSON.stringify(current.customMeta || {}) !== JSON.stringify(historical.customMeta || {})) {
        changed.push("custom");
    }
    return changed;
}

export function formatConciseRelativeTime(createdAtMs: number, nowMs: number = Date.now(), zh: boolean = isChinese()): string {
    const diffMs = Math.max(0, nowMs - createdAtMs);
    const mins = Math.floor(diffMs / 60000);
    if (mins < 1) return zh ? "刚刚" : "now";
    if (mins < 60) return zh ? `${mins}分钟前` : `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return zh ? `${hours}小时前` : `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 30) return zh ? `${days}天前` : `${days}d ago`;
    const months = Math.floor(days / 30);
    if (months < 12) return zh ? `${months}个月前` : `${months}mo ago`;
    const years = Math.floor(days / 365);
    return zh ? `${years}年前` : `${years}y ago`;
}

function formatExactTime(d: Date): string {
    const pad = (n: number) => n.toString().padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function extractFilenameTimestampHint(filename: string): number {
    // daily-backup-2026-12-10.json or backup-2026-12-01_041357.json
    const full = filename.match(/(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})(\d{2})/);
    if (full) {
        return new Date(
            Number(full[1]),
            Number(full[2]) - 1,
            Number(full[3]),
            Number(full[4]),
            Number(full[5]),
            Number(full[6])
        ).getTime();
    }
    const dateOnly = filename.match(/(\d{4})-(\d{2})-(\d{2})/);
    if (dateOnly) {
        return new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]), 23, 59, 59).getTime();
    }
    return 0;
}

function findMatchingTaskInBackup(
    files: Record<string, string>,
    targetTask: TaskItem,
    preferredCategoryPath: string
): { task: TaskItem; sourceCategoryPath: string } | null {
    const candidatePaths: string[] = [];
    if (preferredCategoryPath && preferredCategoryPath !== STARRED_CATEGORY_PATH && typeof files[preferredCategoryPath] === "string") {
        candidatePaths.push(preferredCategoryPath);
    }
    for (const path of Object.keys(files)) {
        if (path === preferredCategoryPath) continue;
        // Only check top-level list markdown files under TodoData/ (not dedicated subfolder notes)
        if (!path.endsWith(".md")) continue;
        const slashCount = (path.match(/\//g) || []).length;
        if (slashCount <= 1) {
            candidatePaths.push(path);
        }
    }

    // Pass 1: Fast ID match across preferred list first, then any list (handles moved tasks)
    for (const path of candidatePaths) {
        const content = files[path];
        if (typeof content !== "string" || !content.includes(targetTask.id)) continue;
        const parsed = MarkdownParser.parseTasksFromMarkdown(content);
        const found = parsed.find((t) => t.id === targetTask.id);
        if (found) {
            return { task: found, sourceCategoryPath: path };
        }
    }

    // Pass 2: Fallback exact normalized first-line title match in preferred list only
    const targetFirstLine = cleanDisplayTitle(targetTask.title || "").split(/\r?\n/)[0]?.trim();
    if (targetFirstLine && preferredCategoryPath && typeof files[preferredCategoryPath] === "string") {
        const parsed = MarkdownParser.parseTasksFromMarkdown(files[preferredCategoryPath]);
        const found = parsed.find((t) => cleanDisplayTitle(t.title || "").split(/\r?\n/)[0]?.trim() === targetFirstLine);
        if (found) {
            return { task: found, sourceCategoryPath: preferredCategoryPath };
        }
    }

    return null;
}

export async function scanTaskHistoryFromBackups(
    app: App,
    currentTask: TaskItem,
    categoryFilepath: string,
    options?: {
        isCancelled?: () => boolean;
        onPartialUpdate?: (snapshots: TaskHistorySnapshot[], scanned: number, total: number) => void;
    }
): Promise<TaskHistorySnapshot[]> {
    const folders = [BackupService.BACKUP_FOLDER, BackupService.LEGACY_BACKUP_FOLDER];
    const backupPaths: { filepath: string; filename: string; sortHint: number }[] = [];

    for (const folder of folders) {
        try {
            if (await app.vault.adapter.exists(folder)) {
                const listing = await app.vault.adapter.list(folder);
                for (const rawPath of listing.files) {
                    if (!rawPath.endsWith(".json")) continue;
                    const normPath = normalizePath(rawPath);
                    const filename = normPath.split("/").pop() || normPath;
                    backupPaths.push({
                        filepath: normPath,
                        filename,
                        sortHint: extractFilenameTimestampHint(filename),
                    });
                }
            }
        } catch (err) {
            console.warn(`[TaskHistory] Failed listing ${folder}:`, err);
        }
    }

    backupPaths.sort((a, b) => b.sortHint - a.sortHint);

    const effectiveCategory =
        categoryFilepath === STARRED_CATEGORY_PATH && currentTask.sourceFilepath
            ? currentTask.sourceFilepath
            : categoryFilepath;
    const currentFingerprint = getTaskContentFingerprint(currentTask);
    const nowMs = Date.now();
    const zh = isChinese();
    const results: TaskHistorySnapshot[] = [];

    const BATCH_SIZE = 6;
    for (let i = 0; i < backupPaths.length; i += BATCH_SIZE) {
        if (options?.isCancelled?.()) break;
        const batch = backupPaths.slice(i, i + BATCH_SIZE);

        const batchSnapshots = await Promise.all(
            batch.map(async (entry): Promise<TaskHistorySnapshot | null> => {
                try {
                    const raw = await app.vault.adapter.read(entry.filepath);
                    const parsed = JSON.parse(raw) as BackupDataPayload;
                    if (!parsed || typeof parsed !== "object" || !parsed.files) return null;

                    const match = findMatchingTaskInBackup(parsed.files, currentTask, effectiveCategory);
                    if (!match) return null;

                    let createdAtMs = parsed.createdAt ? new Date(parsed.createdAt).getTime() : NaN;
                    if (!Number.isFinite(createdAtMs) || createdAtMs <= 0) {
                        const stat = await app.vault.adapter.stat(entry.filepath);
                        createdAtMs = stat?.mtime || entry.sortHint || nowMs;
                    }
                    const d = new Date(createdAtMs);
                    const fingerprint = getTaskContentFingerprint(match.task);
                    const changedFields = getChangedTaskFields(currentTask, match.task);

                    return {
                        id: `${entry.filepath}::${match.task.id}`,
                        backupFilepath: entry.filepath,
                        backupFilename: entry.filename,
                        createdAt: d.toISOString(),
                        createdAtMs,
                        relativeTimeLabel: formatConciseRelativeTime(createdAtMs, nowMs, zh),
                        exactTimeLabel: formatExactTime(d),
                        isDaily: Boolean(parsed.isDaily ?? entry.filename.startsWith("daily-")),
                        sourceCategoryPath: match.sourceCategoryPath,
                        task: match.task,
                        differsFromCurrent: fingerprint !== currentFingerprint,
                        changedFields,
                        fingerprint,
                        collapsedCount: 1,
                    };
                } catch {
                    return null;
                }
            })
        );

        for (const snap of batchSnapshots) {
            if (snap) results.push(snap);
        }
        results.sort((a, b) => b.createdAtMs - a.createdAtMs);
        options?.onPartialUpdate?.([...results], Math.min(i + batch.length, backupPaths.length), backupPaths.length);
    }

    return results;
}

/**
 * Filter & collapse consecutive identical snapshots for concise timeline browsing.
 * When onlyChanged=true, hides backups identical to currentTask and merges consecutive duplicate versions.
 */
export function buildVisibleHistorySnapshots(
    allSnapshots: TaskHistorySnapshot[],
    onlyChanged: boolean
): TaskHistorySnapshot[] {
    if (!onlyChanged) {
        return allSnapshots.map((s) => ({ ...s, collapsedCount: 1 }));
    }

    const visible: TaskHistorySnapshot[] = [];
    for (const snap of allSnapshots) {
        if (!snap.differsFromCurrent) continue;
        const prev = visible[visible.length - 1];
        if (prev && prev.fingerprint === snap.fingerprint) {
            prev.collapsedCount += 1;
            continue;
        }
        visible.push({ ...snap, collapsedCount: 1 });
    }
    return visible;
}

/**
 * Build a clean restored TaskItem preserving currentTask's persistent identity & source path
 * while restoring all content, steps, notes, priority, and metadata from the chosen backup snapshot.
 */
export function buildRestoredTaskSnapshot(currentTask: TaskItem, historicalTask: TaskItem): TaskItem {
    const clonedSteps = historicalTask.steps
        ? historicalTask.steps.map((s) => ({
            ...s,
            ...(s.images ? { images: [...s.images] } : {}),
        }))
        : [];

    const restored: TaskItem = {
        ...historicalTask,
        id: currentTask.id,
        createdAt: currentTask.createdAt || historicalTask.createdAt,
        steps: clonedSteps,
        ...(historicalTask.whys ? { whys: [...historicalTask.whys] } : {}),
        ...(historicalTask.svgs ? { svgs: [...historicalTask.svgs] } : {}),
        ...(historicalTask.note_links ? { note_links: [...historicalTask.note_links] } : {}),
        ...(historicalTask.titleImages ? { titleImages: [...historicalTask.titleImages] } : {}),
        ...(historicalTask.images ? { images: [...historicalTask.images] } : {}),
        ...(historicalTask.customMeta ? { customMeta: { ...historicalTask.customMeta } } : {}),
        ...(historicalTask.recurrence ? { recurrence: { ...historicalTask.recurrence } } : {}),
    };

    if (currentTask.sourceFilepath) {
        restored.sourceFilepath = currentTask.sourceFilepath;
    }
    if (currentTask.sourceCategoryName) {
        restored.sourceCategoryName = currentTask.sourceCategoryName;
    }

    return restored;
}
