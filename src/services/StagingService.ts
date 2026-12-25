import { App, normalizePath } from "obsidian";
import { DATA_FOLDER, EventName, type TaskItem } from "../types";
import type { DataService } from "../DataService";
import { EventBus } from "../EventBus";
import { Logger } from "../Logger";
import {
    buildRestoredTaskSnapshot,
    getChangedTaskFields,
    getTaskContentFingerprint,
} from "../utils/taskHistoryUtils";

export type StagedOp = "add" | "update" | "move";

export interface StagedTaskEntry {
    stageId: string;
    op: StagedOp;
    createdAt: string;
    updatedAt: string;
    category: string;
    categoryFilepath: string;
    toCategory?: string;
    toCategoryFilepath?: string;
    taskId: string;
    baseLockHash?: string | null;
    reason?: string | null;
    baseTask: TaskItem | null;
    proposedTask: TaskItem;
    changedFields: string[];
}

export interface StagedQueueFile {
    version: number;
    updatedAt: string;
    items: StagedTaskEntry[];
}

export type StagedLiveStatus =
    | "clean"
    | "drifted"
    | "missing_task"
    | "missing_category"
    | "target_conflict";

export interface StagedInspectionResult {
    status: StagedLiveStatus;
    liveTask: TaskItem | null;
    effectiveChangedFields: string[];
    warningMessage?: string;
}

export interface AcceptResult {
    ok: boolean;
    status: "accepted" | "drifted" | "missing_task" | "missing_category" | "target_conflict" | "error";
    message?: string;
}

export interface AcceptAllResult {
    accepted: number;
    skippedConflict: number;
    skippedMissing: number;
    failed: number;
}

export class StagingService {
    public static readonly STAGING_FILE_PATH = `${DATA_FOLDER}/.staging.json`;

    private app: App;
    private dataService: DataService;
    private cachedItems: StagedTaskEntry[] = [];
    private lastStatSignature = "";
    private isRefreshing = false;

    constructor(app: App, dataService: DataService) {
        this.app = app;
        this.dataService = dataService;
    }

    public getCachedItems(): StagedTaskEntry[] {
        return this.cachedItems;
    }

    public getCachedCount(): number {
        return this.cachedItems.length;
    }

    public buildSummaryTooltip(zh: boolean): string {
        const items = this.cachedItems;
        if (items.length === 0) return "";
        const counts = new Map<string, number>();
        for (const it of items) {
            const label = it.op === "move" && it.toCategory
                ? `${it.category}→${it.toCategory}`
                : (it.category || "TodoData");
            counts.set(label, (counts.get(label) || 0) + 1);
        }
        const summary = Array.from(counts.entries())
            .slice(0, 4)
            .map(([name, cnt]) => `${name} (${cnt})`)
            .join(zh ? "、" : ", ");
        const extra = counts.size > 4 ? (zh ? " 等" : " ...") : "";
        return zh
            ? `待审 AI 预写入 (${items.length})：${summary}${extra} — 点击预览 Diff 并采用或拒绝`
            : `Pending AI staged changes (${items.length}): ${summary}${extra} — click to review diff`;
    }

    /** Check file mtime/size first so background interval polling costs near zero when idle. */
    public async refreshIfChanged(): Promise<StagedTaskEntry[]> {
        if (this.isRefreshing) return this.cachedItems;
        const normPath = normalizePath(StagingService.STAGING_FILE_PATH);
        try {
            const stat = await this.app.vault.adapter.stat(normPath);
            const sig = stat ? `${stat.mtime}:${stat.size}` : "absent";
            if (sig === this.lastStatSignature) {
                return this.cachedItems;
            }
            return await this.refreshNow(sig);
        } catch {
            return this.cachedItems;
        }
    }

    /** Force-read `.staging.json` and emit STAGED_QUEUE_CHANGED if contents changed. */
    public async refreshNow(precomputedSig?: string): Promise<StagedTaskEntry[]> {
        if (this.isRefreshing) return this.cachedItems;
        this.isRefreshing = true;
        const normPath = normalizePath(StagingService.STAGING_FILE_PATH);
        try {
            if (!precomputedSig) {
                const stat = await this.app.vault.adapter.stat(normPath);
                this.lastStatSignature = stat ? `${stat.mtime}:${stat.size}` : "absent";
            } else {
                this.lastStatSignature = precomputedSig;
            }

            const prevSig = this.computeItemsSignature(this.cachedItems);
            const nextItems = await this.readQueueItemsFromDisk();
            this.cachedItems = nextItems;
            const nextSig = this.computeItemsSignature(nextItems);

            if (prevSig !== nextSig) {
                EventBus.emit(EventName.STAGED_QUEUE_CHANGED, {
                    count: nextItems.length,
                    items: nextItems,
                });
            }
            return nextItems;
        } catch (err) {
            void Logger.log("[StagingService] Failed to refresh staging queue:", err);
            return this.cachedItems;
        } finally {
            this.isRefreshing = false;
        }
    }

    private computeItemsSignature(items: StagedTaskEntry[]): string {
        return items.map((i) => `${i.stageId}:${i.updatedAt}:${i.op}`).join("|");
    }

    private normalizeEntry(raw: unknown): StagedTaskEntry | null {
        if (!raw || typeof raw !== "object") return null;
        const obj = raw as Record<string, unknown>;
        const stageId = typeof obj.stageId === "string" ? obj.stageId.trim() : "";
        const op = obj.op === "add" || obj.op === "update" || obj.op === "move" ? obj.op : null;
        const categoryFilepath = typeof obj.categoryFilepath === "string"
            ? normalizePath(obj.categoryFilepath)
            : "";
        const proposedRaw = obj.proposedTask;
        if (!stageId || !op || !categoryFilepath || !proposedRaw || typeof proposedRaw !== "object") {
            return null;
        }
        const proposedTask = this.normalizeTaskItem(proposedRaw as Record<string, unknown>);
        const baseTask = obj.baseTask && typeof obj.baseTask === "object"
            ? this.normalizeTaskItem(obj.baseTask as Record<string, unknown>)
            : null;
        const category = typeof obj.category === "string" && obj.category.trim()
            ? obj.category.trim()
            : (categoryFilepath.split("/").pop()?.replace(/\.md$/i, "") || categoryFilepath);

        return {
            stageId,
            op,
            createdAt: typeof obj.createdAt === "string" ? obj.createdAt : new Date().toISOString(),
            updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : new Date().toISOString(),
            category,
            categoryFilepath,
            toCategory: typeof obj.toCategory === "string" ? obj.toCategory : undefined,
            toCategoryFilepath: typeof obj.toCategoryFilepath === "string"
                ? normalizePath(obj.toCategoryFilepath)
                : undefined,
            taskId: typeof obj.taskId === "string" ? obj.taskId : proposedTask.id,
            baseLockHash: typeof obj.baseLockHash === "string" ? obj.baseLockHash : null,
            reason: typeof obj.reason === "string" && obj.reason.trim() ? obj.reason.trim() : null,
            baseTask,
            proposedTask,
            changedFields: Array.isArray(obj.changedFields)
                ? obj.changedFields.filter((x): x is string => typeof x === "string")
                : [],
        };
    }

    private normalizeTaskItem(raw: Record<string, unknown>): TaskItem {
        const rawSteps = Array.isArray(raw.steps) ? raw.steps : [];
        const steps = rawSteps.map((s) => {
            if (s && typeof s === "object") {
                const so = s as Record<string, unknown>;
                return {
                    ...(typeof so.id === "string" ? { id: so.id } : {}),
                    text: typeof so.text === "string" ? so.text : "",
                    done: Boolean(so.done),
                    ...(Array.isArray(so.images) && so.images.length > 0
                        ? { images: so.images.filter((x): x is string => typeof x === "string") }
                        : {}),
                };
            }
            return { text: String(s ?? ""), done: false };
        });

        return {
            ...(raw as unknown as TaskItem),
            id: typeof raw.id === "string" ? raw.id : "",
            title: typeof raw.title === "string" ? raw.title : "",
            completed: Boolean(raw.completed),
            starred: Boolean(raw.starred),
            steps,
            note: typeof raw.note === "string" ? raw.note : "",
            createdAt: typeof raw.createdAt === "string" ? raw.createdAt : new Date().toISOString(),
        };
    }

    private async readQueueItemsFromDisk(): Promise<StagedTaskEntry[]> {
        const normPath = normalizePath(StagingService.STAGING_FILE_PATH);
        try {
            if (!(await this.app.vault.adapter.exists(normPath))) {
                return [];
            }
            const raw = await this.app.vault.adapter.read(normPath);
            if (!raw || !raw.trim()) return [];
            const parsed = JSON.parse(raw) as Partial<StagedQueueFile>;
            if (!parsed || !Array.isArray(parsed.items)) return [];
            const valid: StagedTaskEntry[] = [];
            for (const item of parsed.items) {
                const norm = this.normalizeEntry(item);
                if (norm) valid.push(norm);
            }
            return valid;
        } catch (err) {
            void Logger.log("[StagingService] Error parsing .staging.json:", err);
            return [];
        }
    }

    /** Re-read fresh `.staging.json` and remove ONLY specified stageIds so concurrent AI stages survive. */
    private async removeStageIdsFromDisk(stageIds: Set<string>): Promise<StagedTaskEntry[]> {
        const normPath = normalizePath(StagingService.STAGING_FILE_PATH);
        const latest = await this.readQueueItemsFromDisk();
        const remaining = latest.filter((it) => !stageIds.has(it.stageId));
        const payload: StagedQueueFile = {
            version: 1,
            updatedAt: new Date().toISOString(),
            items: remaining,
        };
        await this.app.vault.adapter.write(normPath, JSON.stringify(payload, null, 2) + "\n");
        const stat = await this.app.vault.adapter.stat(normPath);
        this.lastStatSignature = stat ? `${stat.mtime}:${stat.size}` : "absent";
        this.cachedItems = remaining;
        EventBus.emit(EventName.STAGED_QUEUE_CHANGED, {
            count: remaining.length,
            items: remaining,
        });
        return remaining;
    }

    /** Inspect a staged item against live disk state to detect drift, missing task, or missing list. */
    public async inspectItem(entry: StagedTaskEntry, zh: boolean): Promise<StagedInspectionResult> {
        const categoryExists = await this.app.vault.adapter.exists(entry.categoryFilepath);
        if (!categoryExists) {
            return {
                status: "missing_category",
                liveTask: null,
                effectiveChangedFields: entry.changedFields,
                warningMessage: zh
                    ? `目标清单「${entry.category}」已不存在或已重命名。`
                    : `Target list "${entry.category}" no longer exists.`,
            };
        }

        if (entry.op === "add") {
            return {
                status: "clean",
                liveTask: null,
                effectiveChangedFields: ["new"],
            };
        }

        const diskTasks = await this.dataService.getTasks(entry.categoryFilepath);
        const liveTask = diskTasks.find((t) => t.id === entry.taskId) ?? null;
        if (!liveTask) {
            return {
                status: "missing_task",
                liveTask: null,
                effectiveChangedFields: entry.changedFields,
                warningMessage: zh
                    ? `原任务在「${entry.category}」中已不存在（可能已被删除或移动）。`
                    : `Original task was not found in "${entry.category}" (deleted or moved).`,
            };
        }

        if (entry.op === "move") {
            const targetPath = entry.toCategoryFilepath || "";
            if (!targetPath || !(await this.app.vault.adapter.exists(targetPath))) {
                return {
                    status: "missing_category",
                    liveTask,
                    effectiveChangedFields: ["move"],
                    warningMessage: zh
                        ? `目标清单「${entry.toCategory || targetPath}」已不存在。`
                        : `Destination list "${entry.toCategory || targetPath}" no longer exists.`,
                };
            }
            const dstTasks = await this.dataService.getTasks(targetPath);
            if (dstTasks.some((t) => t.id === liveTask.id)) {
                return {
                    status: "target_conflict",
                    liveTask,
                    effectiveChangedFields: ["move"],
                    warningMessage: zh
                        ? `目标清单「${entry.toCategory}」中已存在同 ID 任务。`
                        : `Destination list "${entry.toCategory}" already contains this task ID.`,
                };
            }
        }

        const liveFingerprint = getTaskContentFingerprint(liveTask);
        const baseFingerprint = entry.baseTask ? getTaskContentFingerprint(entry.baseTask) : null;
        const drifted = Boolean(baseFingerprint && liveFingerprint !== baseFingerprint);
        const effectiveChangedFields = entry.op === "move"
            ? ["move"]
            : getChangedTaskFields(liveTask, entry.proposedTask);

        if (drifted) {
            return {
                status: "drifted",
                liveTask,
                effectiveChangedFields,
                warningMessage: zh
                    ? "该任务在 AI 预写入之后被手动修改过。左侧已展示当前最新磁盘版本，请仔细对比后再决定是否覆盖。"
                    : "This task was modified on disk after AI staged it. Left pane shows the latest live version—review carefully before accepting.",
            };
        }

        return {
            status: "clean",
            liveTask,
            effectiveChangedFields,
        };
    }

    /** Accept one staged proposal, commit via DataService (with Undo support), and remove from queue. */
    public async acceptItem(
        entry: StagedTaskEntry,
        options?: { allowDrifted?: boolean; zh?: boolean }
    ): Promise<AcceptResult> {
        const zh = options?.zh ?? true;
        const inspection = await this.inspectItem(entry, zh);

        if (inspection.status === "missing_category") {
            return { ok: false, status: "missing_category", message: inspection.warningMessage };
        }
        if (inspection.status === "missing_task") {
            return { ok: false, status: "missing_task", message: inspection.warningMessage };
        }
        if (inspection.status === "target_conflict") {
            return { ok: false, status: "target_conflict", message: inspection.warningMessage };
        }
        if (inspection.status === "drifted" && !options?.allowDrifted) {
            return { ok: false, status: "drifted", message: inspection.warningMessage };
        }

        try {
            if (entry.op === "add") {
                const p = entry.proposedTask;
                const existingInTarget = await this.dataService.getTasks(entry.categoryFilepath);
                const canReuseId = Boolean(p.id && !existingInTarget.some((t) => t.id === p.id));
                const addOptions: Partial<TaskItem> = {
                    ...(canReuseId ? { id: p.id } : {}),
                    ...(p.createdAt ? { createdAt: p.createdAt } : {}),
                    completed: Boolean(p.completed),
                    starred: Boolean(p.starred),
                    steps: (p.steps || []).map((s) => ({
                        ...s,
                        ...(s.images ? { images: [...s.images] } : {}),
                    })),
                    note: p.note || "",
                    ...(typeof p.weight === "number" ? { weight: p.weight } : {}),
                    ...(p.why ? { why: p.why } : {}),
                    ...(p.whys && p.whys.length > 0 ? { whys: [...p.whys] } : {}),
                    ...(p.svgs && p.svgs.length > 0 ? { svgs: [...p.svgs] } : {}),
                    ...(p.task_note ? { task_note: p.task_note } : {}),
                    ...(p.note_link ? { note_link: p.note_link } : {}),
                    ...(p.note_links && p.note_links.length > 0 ? { note_links: [...p.note_links] } : {}),
                    ...(p.dueDate ? { dueDate: p.dueDate } : {}),
                    ...(p.recurrence ? { recurrence: { ...p.recurrence } } : {}),
                    ...(p.images && p.images.length > 0 ? { images: [...p.images] } : {}),
                    ...(p.titleImages && p.titleImages.length > 0 ? { titleImages: [...p.titleImages] } : {}),
                    ...(p.customMeta && Object.keys(p.customMeta).length > 0 ? { customMeta: { ...p.customMeta } } : {}),
                };
                const created = await this.dataService.addTask(entry.categoryFilepath, p.title || "", addOptions);
                EventBus.emit(EventName.TASK_UPDATED, {
                    task: created,
                    categoryFilepath: entry.categoryFilepath,
                    isExternal: true,
                });
            } else if (entry.op === "update") {
                const liveTask = inspection.liveTask!;
                const updatedTask = buildRestoredTaskSnapshot(liveTask, entry.proposedTask);
                await this.dataService.updateTask(entry.categoryFilepath, updatedTask);
                EventBus.emit(EventName.TASK_UPDATED, {
                    task: updatedTask,
                    categoryFilepath: entry.categoryFilepath,
                    isExternal: true,
                });
            } else if (entry.op === "move") {
                const liveTask = inspection.liveTask!;
                const targetPath = entry.toCategoryFilepath!;
                await this.dataService.moveTask(liveTask, entry.categoryFilepath, targetPath);
                EventBus.emit(EventName.TASK_UPDATED, {
                    task: liveTask,
                    categoryFilepath: entry.categoryFilepath,
                    isExternal: true,
                });
                EventBus.emit(EventName.TASK_UPDATED, {
                    task: liveTask,
                    categoryFilepath: targetPath,
                    isExternal: true,
                });
            }

            await this.removeStageIdsFromDisk(new Set([entry.stageId]));
            return { ok: true, status: "accepted" };
        } catch (err) {
            console.error("[StagingService] Failed to accept staged item:", err);
            return { ok: false, status: "error", message: String(err) };
        }
    }

    /** Reject (discard) a single staged entry without modifying any TodoData markdown file. */
    public async rejectItem(stageId: string): Promise<void> {
        await this.removeStageIdsFromDisk(new Set([stageId]));
    }

    /** Accept all conflict-free staged items; leaves drifted/missing items untouched for manual review. */
    public async acceptAllClean(zh: boolean): Promise<AcceptAllResult> {
        const snapshot = [...(await this.readQueueItemsFromDisk())];
        const summary: AcceptAllResult = {
            accepted: 0,
            skippedConflict: 0,
            skippedMissing: 0,
            failed: 0,
        };
        for (const item of snapshot) {
            const res = await this.acceptItem(item, { allowDrifted: false, zh });
            if (res.ok) {
                summary.accepted += 1;
            } else if (res.status === "drifted" || res.status === "target_conflict") {
                summary.skippedConflict += 1;
            } else if (res.status === "missing_task" || res.status === "missing_category") {
                summary.skippedMissing += 1;
            } else {
                summary.failed += 1;
            }
        }
        return summary;
    }

    /** Reject and clear all currently known staged items. */
    public async rejectAll(stageIds?: string[]): Promise<number> {
        const latest = await this.readQueueItemsFromDisk();
        const idsToDrop = stageIds && stageIds.length > 0
            ? new Set(stageIds)
            : new Set(latest.map((i) => i.stageId));
        const count = latest.filter((i) => idsToDrop.has(i.stageId)).length;
        await this.removeStageIdsFromDisk(idsToDrop);
        return count;
    }
}
