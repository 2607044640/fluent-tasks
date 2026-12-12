<script lang="ts">
    import { onMount, onDestroy, tick } from "svelte";
    import { Notice, type App } from "obsidian";
    import type { DataService } from "../DataService";
    import type FluentTasksPlugin from "../main";
    import { EventBus } from "../EventBus";
    import { EventName, STARRED_CATEGORY_PATH, type TaskItem } from "../types";
    import { isChinese } from "../lang/helpers";
    import { renderTaskMarkdown } from "../utils/markdownRenderUtils";
    import { cleanDisplayTitle, getTitleImages } from "../utils/imageAttachmentUtils";
    import { getTaskWeight } from "../utils/taskUtils";
    import {
        buildRestoredTaskSnapshot,
        buildVisibleHistorySnapshots,
        scanTaskHistoryFromBackups,
        type TaskHistorySnapshot,
    } from "../utils/taskHistoryUtils";
    import { computeSplitDiffRows } from "../utils/textDiffUtils";
    import TaskHistoryDiffBlock from "../components/TaskHistoryDiffBlock.svelte";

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
    let isHoveringDiff = false;
    let isHoldingDiffKey = false;
    let isDiffPinned = false;
    let selectedSnapshotId: string | null = null;
    let timelineEl: HTMLElement | null = null;

    $: visibleSnapshots = buildVisibleHistorySnapshots(allSnapshots, onlyChanged);
    $: selectedSnapshot =
        visibleSnapshots.find((s) => s.id === selectedSnapshotId) ??
        visibleSnapshots[0] ??
        null;

    $: if (visibleSnapshots.length > 0 && !visibleSnapshots.some((s) => s.id === selectedSnapshotId)) {
        selectedSnapshotId = visibleSnapshots[0].id;
    }

    $: canRestore = Boolean(selectedSnapshot && selectedSnapshot.differsFromCurrent && !isRestoring);
    $: showDiff = Boolean(selectedSnapshot && (isDiffPinned || isHoveringDiff || isHoldingDiffKey));

    function formatStepsForDiff(tItem: TaskItem): string {
        return (tItem.steps || [])
            .map((s) => `${s.done ? "[x]" : "[ ]"} ${s.text || ""}`)
            .join("\n");
    }

    $: titleDiffRows = showDiff && selectedSnapshot
        ? computeSplitDiffRows(task.title || "", selectedSnapshot.task.title || "")
        : [];
    $: stepsDiffRows = showDiff && selectedSnapshot && ((task.steps?.length || 0) > 0 || (selectedSnapshot.task.steps?.length || 0) > 0)
        ? computeSplitDiffRows(formatStepsForDiff(task), formatStepsForDiff(selectedSnapshot.task))
        : [];
    $: noteDiffRows = showDiff && selectedSnapshot && ((task.note || "").trim() || (selectedSnapshot.task.note || "").trim())
        ? computeSplitDiffRows(task.note || "", selectedSnapshot.task.note || "")
        : [];
    $: whyDiffRows = showDiff && selectedSnapshot && (getWhys(task).length > 0 || getWhys(selectedSnapshot.task).length > 0)
        ? computeSplitDiffRows(getWhys(task).join("\n"), getWhys(selectedSnapshot.task).join("\n"))
        : [];

    function formatChangedFieldLabel(field: string): string {
        if (!zh) {
            const enMap: Record<string, string> = {
                title: "Text",
                steps: "Steps",
                note: "Note",
                why: "Why",
                weight: "Weight",
                completed: "Status",
                starred: "Star",
                schedule: "Schedule",
                images: "Images",
                links: "Links",
                custom: "Meta",
            };
            return enMap[field] || field;
        }
        const zhMap: Record<string, string> = {
            title: "正文",
            steps: "步骤",
            note: "备注",
            why: "Why",
            weight: "权重",
            completed: "状态",
            starred: "星标",
            schedule: "日程",
            images: "图片",
            links: "关联",
            custom: "属性",
        };
        return zhMap[field] || field;
    }

    function getWhys(tItem: TaskItem): string[] {
        if (tItem.whys && tItem.whys.length > 0) return tItem.whys;
        return tItem.why ? [tItem.why] : [];
    }

    async function scrollSelectedIntoView() {
        await tick();
        if (!timelineEl || !selectedSnapshot) return;
        const el = timelineEl.querySelector<HTMLElement>(`[data-snap-id="${CSS.escape(selectedSnapshot.id)}"]`);
        el?.scrollIntoView({ block: "nearest" });
    }

    function handleKeydown(e: KeyboardEvent) {
        if (e.isComposing || e.keyCode === 229) return;
        if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "d") {
            const target = e.target as HTMLElement | null;
            if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            if (!isHoldingDiffKey) {
                isHoldingDiffKey = true;
            }
            return;
        }
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            if (visibleSnapshots.length === 0) return;
            e.preventDefault();
            e.stopPropagation();
            const curIdx = visibleSnapshots.findIndex((s) => s.id === selectedSnapshot?.id);
            const delta = e.key === "ArrowDown" ? 1 : -1;
            const nextIdx =
                curIdx === -1
                    ? 0
                    : Math.max(0, Math.min(visibleSnapshots.length - 1, curIdx + delta));
            selectedSnapshotId = visibleSnapshots[nextIdx].id;
            void scrollSelectedIntoView();
        } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            if (canRestore) {
                e.preventDefault();
                e.stopPropagation();
                void handleConfirmRestore();
            }
        }
    }

    function handleKeyup(e: KeyboardEvent) {
        if (e.key.toLowerCase() === "d" && isHoldingDiffKey) {
            e.preventDefault();
            e.stopPropagation();
            isHoldingDiffKey = false;
        }
    }

    function handleWindowBlur() {
        isHoldingDiffKey = false;
        isHoveringDiff = false;
    }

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
        window.addEventListener("keydown", handleKeydown, true);
        window.addEventListener("keyup", handleKeyup, true);
        window.addEventListener("blur", handleWindowBlur);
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
        window.removeEventListener("keydown", handleKeydown, true);
        window.removeEventListener("keyup", handleKeyup, true);
        window.removeEventListener("blur", handleWindowBlur);
    });
</script>

<div class="task-history-shell">
    <!-- Pinned Single-Row Header (No custom close X; 56px right clearance for native .modal-close-button) -->
    <div class="task-history-header">
        <div class="task-history-header-left">
            <span class="task-history-header-icon" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                    <path d="M3 3v5h5" />
                    <path d="M12 7v5l4 2" />
                </svg>
            </span>
            <span class="task-history-header-title">
                {zh ? "任务历史版本恢复" : "Task History Restore"}
            </span>
            <span class="task-history-header-count">
                {#if isScanning && totalBackups > 0}
                    {zh ? `扫描中 ${scannedCount}/${totalBackups}` : `Scanning ${scannedCount}/${totalBackups}`}
                {:else if isScanning}
                    {zh ? "扫描备份中..." : "Scanning backups..."}
                {:else}
                    {zh ? `${visibleSnapshots.length} 个版本` : `${visibleSnapshots.length} version${visibleSnapshots.length === 1 ? "" : "s"}`}
                {/if}
            </span>
        </div>

        <div class="task-history-header-actions">
            <button
                type="button"
                class="task-history-toggle-btn"
                class:is-active={onlyChanged}
                title={zh ? "切换只看有变化的快照或显示全部快照" : "Toggle changed snapshots only vs all snapshots"}
                on:click={() => { onlyChanged = !onlyChanged; }}
            >
                {onlyChanged ? (zh ? "仅变更" : "Changed") : (zh ? "全部快照" : "All")}
            </button>

            <button
                type="button"
                class="task-history-toggle-btn task-history-diff-btn"
                class:is-active={showDiff}
                disabled={!selectedSnapshot}
                title={zh ? "悬停或按住 D 键对比 GitHub 风格 Diff（点击可固定）" : "Hover or hold D to preview Diff (click to pin)"}
                on:mouseenter={() => { isHoveringDiff = true; }}
                on:mouseleave={() => { isHoveringDiff = false; }}
                on:click={() => { isDiffPinned = !isDiffPinned; }}
            >
                Diff (D)
            </button>

            <button
                type="button"
                class="task-history-toggle-btn"
                class:is-active={!renderMarkdownMode}
                title={zh ? "切换 Markdown 渲染或原始文本" : "Toggle rendered Markdown vs raw text"}
                on:click={() => { renderMarkdownMode = !renderMarkdownMode; }}
            >
                {renderMarkdownMode ? (zh ? "渲染" : "Rendered") : (zh ? "源码" : "Raw")}
            </button>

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
        </div>
    </div>

    <div class="task-history-header-divider"></div>

    <!-- 3-Column Comparison Workspace -->
    <div class="task-history-body">
        <!-- Left Pane: Current Version -->
        <section class="task-history-pane is-current" aria-label={zh ? "当前版本" : "Current version"}>
            <div class="task-history-pane-header">
                <span class="task-history-pane-badge is-current">{zh ? "当前版本" : "Current"}</span>
                <div class="task-history-pane-meta">
                    <span class="task-history-meta-pill">{task.completed ? (zh ? "已完成" : "Done") : (zh ? "未完成" : "Active")}</span>
                    <span class="task-history-meta-pill">{zh ? `权重 ${getTaskWeight(task)}` : `W${getTaskWeight(task)}`}</span>
                    {#if task.starred}<span class="task-history-meta-pill">★</span>{/if}
                    {#if (task.steps?.length || 0) > 0}
                        <span class="task-history-meta-pill">{zh ? `步骤 ${task.steps.length}` : `${task.steps.length} steps`}</span>
                    {/if}
                </div>
            </div>

            <div class="task-history-pane-scroll">
                {#if showDiff}
                    <TaskHistoryDiffBlock cells={titleDiffRows.map((r) => r.left)} side="left" />

                    {#if stepsDiffRows.length > 0}
                        <div class="task-history-section">
                            <div class="task-history-section-label">{zh ? `子步骤 (${task.steps?.length || 0})` : `Subtasks (${task.steps?.length || 0})`}</div>
                            <TaskHistoryDiffBlock cells={stepsDiffRows.map((r) => r.left)} side="left" />
                        </div>
                    {/if}

                    {#if noteDiffRows.length > 0}
                        <div class="task-history-section">
                            <div class="task-history-section-label">{zh ? "备注" : "Note"}</div>
                            <TaskHistoryDiffBlock cells={noteDiffRows.map((r) => r.left)} side="left" />
                        </div>
                    {/if}

                    {#if whyDiffRows.length > 0}
                        <div class="task-history-section">
                            <div class="task-history-section-label">Why</div>
                            <TaskHistoryDiffBlock cells={whyDiffRows.map((r) => r.left)} side="left" />
                        </div>
                    {/if}
                {:else}
                    {#if renderMarkdownMode}
                        <div class="task-history-title-md fluent-md-content">
                            {@html renderTaskMarkdown(cleanDisplayTitle(task.title || "") || (zh ? "（空标题）" : "(Empty)"))}
                        </div>
                    {:else}
                        <pre class="task-history-raw-text">{task.title || ""}</pre>
                    {/if}

                    {#if (task.steps?.length || 0) > 0}
                        <div class="task-history-section">
                            <div class="task-history-section-label">{zh ? `子步骤 (${task.steps.length})` : `Subtasks (${task.steps.length})`}</div>
                            <div class="task-history-steps">
                                {#each task.steps as step, idx (step.id || idx)}
                                    <div class="task-history-step-row" class:is-done={step.done}>
                                        <span class="task-history-step-check">{step.done ? "✓" : "○"}</span>
                                        {#if renderMarkdownMode}
                                            <div class="task-history-step-text fluent-md-content">
                                                {@html renderTaskMarkdown(cleanDisplayTitle(step.text || "") || "(Empty)")}
                                            </div>
                                        {:else}
                                            <pre class="task-history-raw-step">{step.text || ""}</pre>
                                        {/if}
                                    </div>
                                {/each}
                            </div>
                        </div>
                    {/if}

                    {#if (task.note || "").trim()}
                        <div class="task-history-section">
                            <div class="task-history-section-label">{zh ? "备注" : "Note"}</div>
                            {#if renderMarkdownMode}
                                <div class="task-history-note-md fluent-md-content">
                                    {@html renderTaskMarkdown(task.note || "")}
                                </div>
                            {:else}
                                <pre class="task-history-raw-text">{task.note}</pre>
                            {/if}
                        </div>
                    {/if}

                    {#if getWhys(task).length > 0}
                        <div class="task-history-section">
                            <div class="task-history-section-label">Why</div>
                            {#each getWhys(task) as whyText}
                                <div class="task-history-why-item">{whyText}</div>
                            {/each}
                        </div>
                    {/if}
                {/if}

                {#if getTitleImages(task).length > 0}
                    <div class="task-history-section">
                        <div class="task-history-section-label">{zh ? `图片附件 (${getTitleImages(task).length})` : `Images (${getTitleImages(task).length})`}</div>
                    </div>
                {/if}
            </div>
        </section>

        <!-- Middle Narrow Timeline Rail -->
        <nav class="task-history-timeline" bind:this={timelineEl} aria-label={zh ? "历史时间点" : "History timeline"}>
            {#if isScanning && visibleSnapshots.length === 0}
                <div class="task-history-timeline-empty">{zh ? "搜索中..." : "Loading..."}</div>
            {:else if visibleSnapshots.length === 0}
                <div class="task-history-timeline-empty">
                    {onlyChanged && allSnapshots.length > 0
                        ? (zh ? "无差异" : "No diff")
                        : (zh ? "无备份" : "Empty")}
                </div>
            {:else}
                {#each visibleSnapshots as snap (snap.id)}
                    <button
                        type="button"
                        data-snap-id={snap.id}
                        class="task-history-timeline-item"
                        class:is-selected={selectedSnapshot?.id === snap.id}
                        class:is-identical={!snap.differsFromCurrent}
                        title={`${snap.exactTimeLabel} · ${snap.backupFilename}`}
                        on:click={() => { selectedSnapshotId = snap.id; }}
                    >
                        <span class="task-history-timeline-label">{snap.relativeTimeLabel}</span>
                        {#if snap.collapsedCount > 1}
                            <span class="task-history-timeline-dup">×{snap.collapsedCount}</span>
                        {/if}
                    </button>
                {/each}
            {/if}
        </nav>

        <!-- Right Pane: Selected Historical Snapshot -->
        <section class="task-history-pane is-historical" aria-label={zh ? "历史版本" : "Historical version"}>
            {#if !selectedSnapshot}
                <div class="task-history-empty-pane">
                    {#if isScanning}
                        {zh ? "正在从 BackupManager 检索该任务的历史版本..." : "Searching BackupManager snapshots for this task..."}
                    {:else if onlyChanged && allSnapshots.length > 0}
                        <div>
                            <p>{zh ? `在 ${allSnapshots.length} 份备份中找到了该任务，但内容与当前版本完全一致。` : `Found this task in ${allSnapshots.length} backup(s), all identical to the current version.`}</p>
                            <button type="button" class="task-history-toggle-btn" on:click={() => { onlyChanged = false; }}>
                                {zh ? "查看全部快照" : "Show all snapshots"}
                            </button>
                        </div>
                    {:else}
                        {zh ? "BackupManager 中暂未找到该任务的历史备份。" : "No backup history found for this task in BackupManager."}
                    {/if}
                </div>
            {:else}
                {@const hTask = selectedSnapshot.task}
                <div class="task-history-pane-header">
                    <div class="task-history-pane-title-group">
                        <span class="task-history-pane-badge is-historical">{selectedSnapshot.relativeTimeLabel}</span>
                        <span class="task-history-exact-time">{selectedSnapshot.exactTimeLabel}</span>
                        {#each selectedSnapshot.changedFields as cf}
                            <span class="task-history-diff-chip">{formatChangedFieldLabel(cf)}</span>
                        {/each}
                    </div>
                    <div class="task-history-pane-meta">
                        <span class="task-history-meta-pill">{hTask.completed ? (zh ? "已完成" : "Done") : (zh ? "未完成" : "Active")}</span>
                        <span class="task-history-meta-pill">{zh ? `权重 ${getTaskWeight(hTask)}` : `W${getTaskWeight(hTask)}`}</span>
                        {#if hTask.starred}<span class="task-history-meta-pill">★</span>{/if}
                        {#if (hTask.steps?.length || 0) > 0}
                            <span class="task-history-meta-pill">{zh ? `步骤 ${hTask.steps.length}` : `${hTask.steps.length} steps`}</span>
                        {/if}
                    </div>
                </div>

                <div class="task-history-pane-scroll">
                    {#if showDiff}
                        <TaskHistoryDiffBlock cells={titleDiffRows.map((r) => r.right)} side="right" />

                        {#if stepsDiffRows.length > 0}
                            <div class="task-history-section">
                                <div class="task-history-section-label">{zh ? `子步骤 (${hTask.steps?.length || 0})` : `Subtasks (${hTask.steps?.length || 0})`}</div>
                                <TaskHistoryDiffBlock cells={stepsDiffRows.map((r) => r.right)} side="right" />
                            </div>
                        {/if}

                        {#if noteDiffRows.length > 0}
                            <div class="task-history-section">
                                <div class="task-history-section-label">{zh ? "备注" : "Note"}</div>
                                <TaskHistoryDiffBlock cells={noteDiffRows.map((r) => r.right)} side="right" />
                            </div>
                        {/if}

                        {#if whyDiffRows.length > 0}
                            <div class="task-history-section">
                                <div class="task-history-section-label">Why</div>
                                <TaskHistoryDiffBlock cells={whyDiffRows.map((r) => r.right)} side="right" />
                            </div>
                        {/if}
                    {:else}
                        {#if renderMarkdownMode}
                            <div class="task-history-title-md fluent-md-content">
                                {@html renderTaskMarkdown(cleanDisplayTitle(hTask.title || "") || (zh ? "（空标题）" : "(Empty)"))}
                            </div>
                        {:else}
                            <pre class="task-history-raw-text">{hTask.title || ""}</pre>
                        {/if}

                        {#if (hTask.steps?.length || 0) > 0}
                            <div class="task-history-section">
                                <div class="task-history-section-label">{zh ? `子步骤 (${hTask.steps.length})` : `Subtasks (${hTask.steps.length})`}</div>
                                <div class="task-history-steps">
                                    {#each hTask.steps as step, idx (step.id || idx)}
                                        <div class="task-history-step-row" class:is-done={step.done}>
                                            <span class="task-history-step-check">{step.done ? "✓" : "○"}</span>
                                            {#if renderMarkdownMode}
                                                <div class="task-history-step-text fluent-md-content">
                                                    {@html renderTaskMarkdown(cleanDisplayTitle(step.text || "") || "(Empty)")}
                                                </div>
                                            {:else}
                                                <pre class="task-history-raw-step">{step.text || ""}</pre>
                                            {/if}
                                        </div>
                                    {/each}
                                </div>
                            </div>
                        {/if}

                        {#if (hTask.note || "").trim()}
                            <div class="task-history-section">
                                <div class="task-history-section-label">{zh ? "备注" : "Note"}</div>
                                {#if renderMarkdownMode}
                                    <div class="task-history-note-md fluent-md-content">
                                        {@html renderTaskMarkdown(hTask.note || "")}
                                    </div>
                                {:else}
                                    <pre class="task-history-raw-text">{hTask.note}</pre>
                                {/if}
                            </div>
                        {/if}

                        {#if getWhys(hTask).length > 0}
                            <div class="task-history-section">
                                <div class="task-history-section-label">Why</div>
                                {#each getWhys(hTask) as whyText}
                                    <div class="task-history-why-item">{whyText}</div>
                                {/each}
                            </div>
                        {/if}
                    {/if}

                    {#if getTitleImages(hTask).length > 0}
                        <div class="task-history-section">
                            <div class="task-history-section-label">{zh ? `图片附件 (${getTitleImages(hTask).length})` : `Images (${getTitleImages(hTask).length})`}</div>
                        </div>
                    {/if}
                </div>
            {/if}
        </section>
    </div>
</div>
