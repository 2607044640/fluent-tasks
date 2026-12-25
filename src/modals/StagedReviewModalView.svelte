<script lang="ts">
    import { onMount, onDestroy } from "svelte";
    import { Notice } from "obsidian";
    import type FluentTasksPlugin from "../main";
    import { EventBus } from "../EventBus";
    import { EventName, type TaskItem } from "../types";
    import { isChinese } from "../lang/helpers";
    import { cleanDisplayTitle } from "../utils/imageAttachmentUtils";
    import { formatConciseRelativeTime } from "../utils/taskHistoryUtils";
    import type {
        StagedInspectionResult,
        StagedTaskEntry,
    } from "../services/StagingService";
    import TaskDiffWorkspace, {
        type TaskDiffRailItem,
        type TaskDiffWorkspaceLabels,
    } from "../components/TaskDiffWorkspace.svelte";

    export let plugin: FluentTasksPlugin;
    export let closeModal: () => void;

    const zh = isChinese();

    let items: StagedTaskEntry[] = [];
    let selectedStageId: string | null = null;
    let isLoading = true;
    let isBusy = false;
    let renderMarkdownMode = plugin?.settings?.enableMarkdownRendering ?? true;

    let inspectionMap: Record<string, StagedInspectionResult> = {};
    let inspectGeneration = 0;

    $: selectedEntry =
        items.find((it) => it.stageId === selectedStageId) ??
        items[0] ??
        null;

    $: if (items.length > 0 && !items.some((it) => it.stageId === selectedStageId)) {
        selectedStageId = items[0].stageId;
    }

    $: selectedInspection = selectedEntry ? inspectionMap[selectedEntry.stageId] ?? null : null;

    function getOpLabel(op: StagedTaskEntry["op"]): string {
        if (op === "add") return zh ? "新增" : "ADD";
        if (op === "move") return zh ? "移动" : "MOVE";
        return zh ? "修改" : "EDIT";
    }

    function getRailTitle(entry: StagedTaskEntry): string {
        const raw = cleanDisplayTitle(entry.proposedTask?.title || "").split(/\r?\n/)[0]?.trim();
        return raw || (zh ? "（空标题）" : "(Untitled)");
    }

    function getRailLocation(entry: StagedTaskEntry): string {
        if (entry.op === "move" && entry.toCategory) {
            return `${entry.category} → ${entry.toCategory}`;
        }
        return entry.category;
    }

    $: railItems = items.map((entry): TaskDiffRailItem => {
        const insp = inspectionMap[entry.stageId];
        const hasConflict = Boolean(insp && insp.status !== "clean");
        const timeMs = new Date(entry.updatedAt || entry.createdAt).getTime();
        const relTime = Number.isFinite(timeMs) ? formatConciseRelativeTime(timeMs, Date.now(), zh) : "";
        return {
            id: entry.stageId,
            primaryLabel: getRailTitle(entry),
            secondaryLabel: getRailLocation(entry),
            badgeText: getOpLabel(entry.op),
            badgeTone: entry.op,
            hasConflict,
            tooltip: [
                `[${getOpLabel(entry.op)}] ${getRailLocation(entry)}`,
                getRailTitle(entry),
                entry.reason ? `${zh ? "说明" : "Note"}: ${entry.reason}` : "",
                relTime,
            ]
                .filter(Boolean)
                .join("\n"),
        };
    });

    $: leftTask = ((): TaskItem | null => {
        if (!selectedEntry) return null;
        if (selectedEntry.op === "add") return null;
        return selectedInspection?.liveTask ?? selectedEntry.baseTask ?? null;
    })();

    $: rightTask = selectedEntry ? selectedEntry.proposedTask : null;

    $: effectiveChangedFields =
        selectedInspection?.effectiveChangedFields ??
        selectedEntry?.changedFields ??
        [];

    $: isMissingTarget = Boolean(
        selectedInspection &&
        (selectedInspection.status === "missing_task" ||
            selectedInspection.status === "missing_category" ||
            selectedInspection.status === "target_conflict")
    );
    $: isDrifted = selectedInspection?.status === "drifted";
    $: canAcceptSelected = Boolean(selectedEntry && !isBusy && !isMissingTarget);
    $: canRejectSelected = Boolean(selectedEntry && !isBusy);

    $: bannerState = ((): { tone: "none" | "info" | "warn" | "move"; title: string; text: string } => {
        if (!selectedEntry) return { tone: "none", title: "", text: "" };
        if (selectedInspection && selectedInspection.status !== "clean") {
            const notePart = selectedEntry.reason
                ? ` ｜ ${zh ? "AI 说明" : "AI note"}: ${selectedEntry.reason}`
                : "";
            return {
                tone: "warn",
                title: isDrifted
                    ? (zh ? "⚠ 期间被手动修改过" : "⚠ Modified on disk")
                    : (zh ? "⚠ 目标状态冲突" : "⚠ Target conflict"),
                text: `${selectedInspection.warningMessage || ""}${notePart}`,
            };
        }
        if (selectedEntry.op === "move") {
            const moveMsg = zh
                ? `将从「${selectedEntry.category}」移动至「${selectedEntry.toCategory || ""}」`
                : `Move from "${selectedEntry.category}" to "${selectedEntry.toCategory || ""}"`;
            const notePart = selectedEntry.reason ? ` — ${selectedEntry.reason}` : "";
            return {
                tone: "move",
                title: zh ? "跨清单移动" : "Move Task",
                text: `${moveMsg}${notePart}`,
            };
        }
        if (selectedEntry.reason) {
            return {
                tone: "info",
                title: zh ? "AI 改动说明" : "AI Note",
                text: selectedEntry.reason,
            };
        }
        return { tone: "none", title: "", text: "" };
    })();

    $: rightSubtitleText = ((): string => {
        if (!selectedEntry) return "";
        const timeMs = new Date(selectedEntry.updatedAt || selectedEntry.createdAt).getTime();
        const rel = Number.isFinite(timeMs) ? formatConciseRelativeTime(timeMs, Date.now(), zh) : "";
        return [getRailLocation(selectedEntry), rel].filter(Boolean).join(" · ");
    })();

    $: workspaceLabels = {
        headerTitle: zh ? "AI 预写入审阅" : "AI Staged Review",
        headerCountText: isLoading
            ? (zh ? "加载中..." : "Loading...")
            : (zh ? `待审 ${items.length} 条` : `${items.length} pending`),
        leftBadge: selectedEntry?.op === "add"
            ? (zh ? "当前清单" : "Current List")
            : (isDrifted
                ? (zh ? "当前最新（已手改）" : "Live Disk (Modified)")
                : (zh ? "当前版本" : "Current")),
        rightBadge: selectedEntry?.op === "add"
            ? (zh ? "AI 建议新增" : "AI New Task")
            : selectedEntry?.op === "move"
                ? (zh ? "移动后任务" : "After Move")
                : (zh ? "AI 建议修改" : "AI Proposed"),
        rightSubtitle: rightSubtitleText,
        diffButton: "Diff (D)",
        diffButtonTooltip: zh
            ? "点击固定/取消 Diff 高亮，或按住 D 键临时对比"
            : "Click to toggle Diff highlight, or hold D to peek",
        renderedLabel: zh ? "渲染" : "Rendered",
        rawLabel: zh ? "源码" : "Raw",
        railAriaLabel: zh ? "待审预写入队列" : "Pending staged changes",
        emptyRailText: isLoading ? (zh ? "加载中..." : "Loading...") : (zh ? "已全部清空" : "All clear"),
        emptyDetailTitle: zh ? "当前没有待审的 AI 预写入改动" : "No pending AI staged changes",
        emptyDetailDesc: zh
            ? "所有预写入任务都已处理完毕。"
            : "All staged task proposals have been reviewed.",
        leftEmptyNoticeTitle: selectedEntry
            ? (zh ? `将新增到「${selectedEntry.category}」` : `Will be added to "${selectedEntry.category}"`)
            : undefined,
        leftEmptyNoticeDesc: zh
            ? "点击右上角「采用」后正式写入该清单（支持 Ctrl+Z 撤销）；点击「拒绝」则直接丢弃。"
            : "Click Accept to commit to this list (supports Ctrl+Z undo), or Reject to discard.",
    } satisfies TaskDiffWorkspaceLabels;

    async function inspectAllItems(entries: StagedTaskEntry[]) {
        const gen = ++inspectGeneration;
        const nextMap: Record<string, StagedInspectionResult> = {};
        await Promise.all(
            entries.map(async (entry) => {
                try {
                    nextMap[entry.stageId] = await plugin.stagingService.inspectItem(entry, zh);
                } catch {
                    // Ignore transient inspection error for individual item
                }
            })
        );
        if (gen !== inspectGeneration) return;
        inspectionMap = nextMap;
    }

    async function loadQueue() {
        const fresh = await plugin.stagingService.refreshNow();
        items = fresh;
        isLoading = false;
        void inspectAllItems(fresh);
    }

    function handleQueueChanged(payload: unknown) {
        const p = payload as { items?: StagedTaskEntry[] } | null;
        if (!p || !Array.isArray(p.items)) return;
        const prevIdx = items.findIndex((i) => i.stageId === selectedStageId);
        items = p.items;
        if (items.length === 0) {
            selectedStageId = null;
        } else if (!items.some((i) => i.stageId === selectedStageId)) {
            const nextIdx = Math.min(Math.max(0, prevIdx), items.length - 1);
            selectedStageId = items[nextIdx].stageId;
        }
        void inspectAllItems(items);
    }

    async function handleAcceptSelected() {
        if (!selectedEntry || !canAcceptSelected) return;
        const target = selectedEntry;
        const prevIdx = items.findIndex((i) => i.stageId === target.stageId);
        isBusy = true;
        try {
            const res = await plugin.stagingService.acceptItem(target, {
                allowDrifted: isDrifted,
                zh,
            });
            if (!res.ok) {
                if (res.status === "drifted") {
                    await inspectAllItems(items);
                }
                new Notice(res.message || (zh ? "采用失败，请检查任务状态" : "Failed to accept staged change"));
                return;
            }

            const remaining = plugin.stagingService.getCachedItems();
            items = remaining;
            if (remaining.length === 0) {
                new Notice(zh ? "已采用改动，待审队列已全部清空（Ctrl+Z 可撤销）" : "Accepted. Staging queue is now empty (Ctrl+Z to undo).");
                closeModal();
                return;
            }
            const nextIdx = Math.min(Math.max(0, prevIdx), remaining.length - 1);
            selectedStageId = remaining[nextIdx].stageId;
            new Notice(zh ? `已采用（剩余 ${remaining.length} 条，Ctrl+Z 可撤销）` : `Accepted (${remaining.length} left, Ctrl+Z to undo)`);
            void inspectAllItems(remaining);
        } finally {
            isBusy = false;
        }
    }

    async function handleRejectSelected() {
        if (!selectedEntry || !canRejectSelected) return;
        const target = selectedEntry;
        const prevIdx = items.findIndex((i) => i.stageId === target.stageId);
        isBusy = true;
        try {
            await plugin.stagingService.rejectItem(target.stageId);
            const remaining = plugin.stagingService.getCachedItems();
            items = remaining;
            if (remaining.length === 0) {
                new Notice(zh ? "已拒绝并清空待审队列" : "Rejected. Staging queue is now empty.");
                closeModal();
                return;
            }
            const nextIdx = Math.min(Math.max(0, prevIdx), remaining.length - 1);
            selectedStageId = remaining[nextIdx].stageId;
            new Notice(zh ? `已拒绝（剩余 ${remaining.length} 条）` : `Rejected (${remaining.length} left)`);
            void inspectAllItems(remaining);
        } finally {
            isBusy = false;
        }
    }

    async function handleAcceptAll() {
        if (items.length === 0 || isBusy) return;
        isBusy = true;
        try {
            const summary = await plugin.stagingService.acceptAllClean(zh);
            const remaining = plugin.stagingService.getCachedItems();
            items = remaining;
            const skipped = summary.skippedConflict + summary.skippedMissing;
            if (remaining.length === 0) {
                new Notice(
                    zh
                        ? `已全部采用 ${summary.accepted} 条改动`
                        : `Accepted all ${summary.accepted} staged change(s)`
                );
                closeModal();
                return;
            }
            selectedStageId = remaining[0].stageId;
            new Notice(
                zh
                    ? `已采用 ${summary.accepted} 条，跳过 ${skipped} 条冲突/失效项，请逐条核对`
                    : `Accepted ${summary.accepted}, skipped ${skipped} conflicted/missing item(s)`
            );
            void inspectAllItems(remaining);
        } finally {
            isBusy = false;
        }
    }

    async function handleRejectAll() {
        if (items.length === 0 || isBusy) return;
        isBusy = true;
        try {
            const count = await plugin.stagingService.rejectAll(items.map((i) => i.stageId));
            new Notice(zh ? `已全部拒绝 ${count} 条待审改动` : `Rejected ${count} staged change(s)`);
            closeModal();
        } finally {
            isBusy = false;
        }
    }

    onMount(() => {
        EventBus.on(EventName.STAGED_QUEUE_CHANGED, handleQueueChanged);
        void loadQueue();
    });

    onDestroy(() => {
        EventBus.off(EventName.STAGED_QUEUE_CHANGED, handleQueueChanged);
    });
</script>

<TaskDiffWorkspace
    labels={workspaceLabels}
    {railItems}
    selectedId={selectedEntry?.stageId ?? null}
    railWidth="wide"
    {leftTask}
    {rightTask}
    changedFields={effectiveChangedFields}
    bind:renderMarkdownMode
    defaultDiffPinned={true}
    disableDiffToggle={selectedEntry?.op !== "update"}
    bannerTone={bannerState.tone}
    bannerTitle={bannerState.title}
    bannerText={bannerState.text}
    canPrimaryAction={canAcceptSelected}
    onSelectId={(id) => { selectedStageId = id; }}
    onPrimaryAction={handleAcceptSelected}
    onRejectShortcut={handleRejectSelected}
>
    <svelte:fragment slot="header-icon">
        <span class="ft-staged-header-dot" aria-hidden="true"></span>
    </svelte:fragment>

    <svelte:fragment slot="header-actions">
        {#if items.length > 1}
            <button
                type="button"
                class="task-history-toggle-btn ft-staged-btn-danger-ghost"
                disabled={isBusy}
                title={zh ? "丢弃队列中所有待审改动" : "Discard all pending staged changes"}
                on:click={handleRejectAll}
            >
                {zh ? "全部拒绝" : "Reject All"}
            </button>

            <button
                type="button"
                class="task-history-toggle-btn ft-staged-btn-accept-all"
                disabled={isBusy}
                title={zh ? "自动采用全部无冲突条目（有手动修改冲突的条目会自动跳过保留）" : "Accept all conflict-free items (drifted items are skipped safely)"}
                on:click={handleAcceptAll}
            >
                {zh ? "全部采用" : "Accept All"}
            </button>

            <span class="ft-staged-action-sep" aria-hidden="true"></span>
        {/if}

        <button
            type="button"
            class="task-history-toggle-btn ft-staged-btn-reject"
            disabled={!canRejectSelected}
            title={zh ? "拒绝并丢弃当前条目 (Ctrl+Backspace)" : "Reject current staged item (Ctrl+Backspace)"}
            on:click={handleRejectSelected}
        >
            {zh ? "拒绝" : "Reject"}
        </button>

        <button
            type="button"
            class="task-history-confirm-btn ft-staged-btn-accept"
            class:is-overwrite={isDrifted}
            disabled={!canAcceptSelected}
            title={isDrifted
                ? (zh ? "用 AI 建议版本覆盖当前最新磁盘版本 (Ctrl+Enter)" : "Overwrite live disk task with AI version (Ctrl+Enter)")
                : (zh ? "采用当前改动并写入清单 (Ctrl+Enter)" : "Accept and commit this change (Ctrl+Enter)")}
            on:click={handleAcceptSelected}
        >
            {#if isBusy}
                {zh ? "处理中..." : "Applying..."}
            {:else if isDrifted}
                {zh ? "覆盖采用" : "Overwrite & Accept"}
            {:else}
                {zh ? "采用" : "Accept"}
            {/if}
        </button>
    </svelte:fragment>
</TaskDiffWorkspace>
