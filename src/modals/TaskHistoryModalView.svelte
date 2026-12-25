<script lang="ts">
    import { onMount, onDestroy } from "svelte";
    import { Notice, type App } from "obsidian";
    import type { DataService } from "../DataService";
    import type FluentTasksPlugin from "../main";
    import { EventBus } from "../EventBus";
    import { EventName, STARRED_CATEGORY_PATH, type TaskItem } from "../types";
    import { isChinese } from "../lang/helpers";
    import {
        buildRestoredTaskSnapshot,
        buildVisibleHistorySnapshots,
        scanTaskHistoryFromBackups,
        type TaskHistorySnapshot,
    } from "../utils/taskHistoryUtils";
    import TaskDiffWorkspace, {
        type TaskDiffRailItem,
        type TaskDiffWorkspaceLabels,
    } from "../components/TaskDiffWorkspace.svelte";

    export let app: App;
    export let plugin: FluentTasksPlugin;
    export let dataService: DataService;
    export let task: TaskItem;
    export let categoryFilepath: string;
    export let closeModal: () => void;
    export let onRestored: ((restoredTask: TaskItem) => void) | undefined = undefined;

    const zh = isChinese();
    let isCancelled = false;
    let isScanning = true;
    let isRestoring = false;
    let scannedCount = 0;
    let totalBackups = 0;

    let allSnapshots: TaskHistorySnapshot[] = [];
    let onlyChanged = true;
    let renderMarkdownMode = plugin?.settings?.enableMarkdownRendering ?? true;
    let selectedSnapshotId: string | null = null;

    $: visibleSnapshots = buildVisibleHistorySnapshots(allSnapshots, onlyChanged);
    $: selectedSnapshot =
        visibleSnapshots.find((s) => s.id === selectedSnapshotId) ??
        visibleSnapshots[0] ??
        null;

    $: if (visibleSnapshots.length > 0 && !visibleSnapshots.some((s) => s.id === selectedSnapshotId)) {
        selectedSnapshotId = visibleSnapshots[0].id;
    }

    $: canRestore = Boolean(selectedSnapshot && selectedSnapshot.differsFromCurrent && !isRestoring);

    $: railItems = visibleSnapshots.map((snap): TaskDiffRailItem => ({
        id: snap.id,
        primaryLabel: snap.relativeTimeLabel,
        dupCount: snap.collapsedCount,
        muted: !snap.differsFromCurrent,
        tooltip: `${snap.exactTimeLabel} · ${snap.backupFilename}`,
    }));

    $: headerCountText = isScanning && totalBackups > 0
        ? (zh ? `扫描中 ${scannedCount}/${totalBackups}` : `Scanning ${scannedCount}/${totalBackups}`)
        : isScanning
            ? (zh ? "扫描备份中..." : "Scanning backups...")
            : (zh
                ? `${visibleSnapshots.length} 个版本`
                : `${visibleSnapshots.length} version${visibleSnapshots.length === 1 ? "" : "s"}`);

    $: emptyDetailTitle = isScanning
        ? (zh ? "正在从 BackupManager 检索该任务的历史版本..." : "Searching BackupManager snapshots for this task...")
        : (onlyChanged && allSnapshots.length > 0
            ? (zh ? `在 ${allSnapshots.length} 份备份中找到了该任务，但内容与当前版本完全一致。` : `Found this task in ${allSnapshots.length} backup(s), all identical to the current version.`)
            : (zh ? "BackupManager 中暂未找到该任务的历史备份。" : "No backup history found for this task in BackupManager."));

    $: workspaceLabels = {
        headerTitle: zh ? "任务历史版本恢复" : "Task History Restore",
        headerCountText,
        leftBadge: zh ? "当前版本" : "Current",
        rightBadge: selectedSnapshot?.relativeTimeLabel || (zh ? "历史版本" : "Historical"),
        rightSubtitle: selectedSnapshot?.exactTimeLabel || "",
        diffButton: "Diff (D)",
        diffButtonTooltip: zh
            ? "悬停或按住 D 键对比 Diff（点击可固定，支持 Markdown 渲染态）"
            : "Hover or hold D to preview Diff (click to pin, supports rendered Markdown)",
        renderedLabel: zh ? "渲染" : "Rendered",
        rawLabel: zh ? "源码" : "Raw",
        railAriaLabel: zh ? "历史时间点" : "History timeline",
        emptyRailText: isScanning
            ? (zh ? "搜索中..." : "Loading...")
            : (onlyChanged && allSnapshots.length > 0
                ? (zh ? "无差异" : "No diff")
                : (zh ? "无备份" : "Empty")),
        emptyDetailTitle,
    } satisfies TaskDiffWorkspaceLabels;

    async function handleConfirmRestore() {
        if (!selectedSnapshot || !selectedSnapshot.differsFromCurrent || isRestoring) return;
        isRestoring = true;
        try {
            const effectiveFilepath =
                categoryFilepath === STARRED_CATEGORY_PATH
                    ? (task.sourceFilepath || (await dataService.findCategoryForTaskId(task.id)) || categoryFilepath)
                    : categoryFilepath;

            if (!effectiveFilepath || effectiveFilepath === STARRED_CATEGORY_PATH) {
                new Notice(zh ? "未找到该任务所属清单文件" : "Could not locate list file for this task");
                isRestoring = false;
                return;
            }

            const diskTasks = await dataService.getTasks(effectiveFilepath);
            const liveTask = diskTasks.find((t) => t.id === task.id) || task;
            const restoredTask = buildRestoredTaskSnapshot(liveTask, selectedSnapshot.task);

            await dataService.updateTask(effectiveFilepath, restoredTask, {
                historyFieldOverride: "restore",
            });

            EventBus.emit(EventName.TASK_UPDATED, {
                task: restoredTask,
                categoryFilepath: effectiveFilepath,
                isExternal: true,
            });
            onRestored?.(restoredTask);

            new Notice(
                zh
                    ? `已恢复到「${selectedSnapshot.relativeTimeLabel}」版本（Ctrl+Z 可撤销）`
                    : `Restored to version from ${selectedSnapshot.relativeTimeLabel} (Ctrl+Z to undo)`
            );
            closeModal();
        } catch (err) {
            console.error("[TaskHistoryModal] Restore failed:", err);
            new Notice(zh ? "恢复历史版本失败" : "Failed to restore task history");
            isRestoring = false;
        }
    }

    onMount(async () => {
        try {
            const found = await scanTaskHistoryFromBackups(app, task, categoryFilepath, {
                isCancelled: () => isCancelled,
                onPartialUpdate: (partial, scanned, total) => {
                    if (isCancelled) return;
                    allSnapshots = partial;
                    scannedCount = scanned;
                    totalBackups = total;
                },
            });
            if (!isCancelled) {
                allSnapshots = found;
            }
        } finally {
            if (!isCancelled) {
                isScanning = false;
            }
        }
    });

    onDestroy(() => {
        isCancelled = true;
    });
</script>

<TaskDiffWorkspace
    labels={workspaceLabels}
    {railItems}
    selectedId={selectedSnapshot?.id ?? null}
    railWidth="compact"
    leftTask={selectedSnapshot ? task : null}
    rightTask={selectedSnapshot?.task ?? null}
    changedFields={selectedSnapshot?.changedFields ?? []}
    bind:renderMarkdownMode
    defaultDiffPinned={false}
    canPrimaryAction={canRestore}
    onSelectId={(id) => { selectedSnapshotId = id; }}
    onPrimaryAction={handleConfirmRestore}
>
    <svelte:fragment slot="header-icon">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
            <path d="M3 3v5h5" />
            <path d="M12 7v5l4 2" />
        </svg>
    </svelte:fragment>

    <svelte:fragment slot="header-extra-controls">
        <button
            type="button"
            class="task-history-toggle-btn"
            class:is-active={onlyChanged}
            title={zh ? "切换只看有变化的快照或显示全部快照" : "Toggle changed snapshots only vs all snapshots"}
            on:click={() => { onlyChanged = !onlyChanged; }}
        >
            {onlyChanged ? (zh ? "仅变更" : "Changed") : (zh ? "全部快照" : "All")}
        </button>
    </svelte:fragment>

    <svelte:fragment slot="header-actions">
        <button
            type="button"
            class="task-history-confirm-btn"
            disabled={!canRestore}
            title={zh ? "确认恢复到右侧选中的历史版本 (Ctrl+Enter)" : "Restore this task to selected version (Ctrl+Enter)"}
            on:click={handleConfirmRestore}
        >
            {#if isRestoring}
                {zh ? "恢复中..." : "Restoring..."}
            {:else}
                {zh ? "确认恢复" : "Confirm Restore"}
            {/if}
        </button>
    </svelte:fragment>

    <svelte:fragment slot="empty-detail-actions">
        {#if !isScanning && onlyChanged && allSnapshots.length > 0}
            <button type="button" class="task-history-toggle-btn" on:click={() => { onlyChanged = false; }}>
                {zh ? "查看全部快照" : "Show all snapshots"}
            </button>
        {/if}
    </svelte:fragment>
</TaskDiffWorkspace>
