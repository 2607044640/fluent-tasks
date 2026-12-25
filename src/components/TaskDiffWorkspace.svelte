<script context="module" lang="ts">
    export interface TaskDiffRailItem {
        id: string;
        primaryLabel: string;
        secondaryLabel?: string;
        badgeText?: string;
        badgeTone?: "add" | "update" | "move" | "neutral" | "warn";
        dupCount?: number;
        muted?: boolean;
        hasConflict?: boolean;
        tooltip?: string;
    }

    export interface TaskDiffWorkspaceLabels {
        headerTitle: string;
        headerCountText: string;
        leftBadge: string;
        rightBadge: string;
        rightSubtitle?: string;
        diffButton: string;
        diffButtonTooltip: string;
        renderedLabel: string;
        rawLabel: string;
        railAriaLabel: string;
        emptyRailText: string;
        emptyDetailTitle: string;
        emptyDetailDesc?: string;
        leftEmptyNoticeTitle?: string;
        leftEmptyNoticeDesc?: string;
    }
</script>

<script lang="ts">
    import { onMount, onDestroy, tick } from "svelte";
    import type { TaskItem } from "../types";
    import { isChinese } from "../lang/helpers";
    import { cleanDisplayTitle, getTitleImages } from "../utils/imageAttachmentUtils";
    import { getTaskWeight } from "../utils/taskUtils";
    import { renderTaskMarkdown } from "../utils/markdownRenderUtils";
    import { computeAlignedMarkdownDiffRows } from "../utils/markdownDiffUtils";
    import TaskAlignedDiffSection from "./TaskAlignedDiffSection.svelte";

    export let labels: TaskDiffWorkspaceLabels;
    export let railItems: TaskDiffRailItem[] = [];
    export let selectedId: string | null = null;
    export let railWidth: "compact" | "wide" = "compact";
    export let leftTask: TaskItem | null = null;
    export let rightTask: TaskItem | null = null;
    export let changedFields: string[] = [];
    export let renderMarkdownMode: boolean = true;
    export let defaultDiffPinned: boolean = false;
    export let disableDiffToggle: boolean = false;
    export let bannerTone: "none" | "info" | "warn" | "move" = "none";
    export let bannerTitle: string = "";
    export let bannerText: string = "";
    export let canPrimaryAction: boolean = false;
    export let onSelectId: (id: string) => void;
    export let onPrimaryAction: (() => void) | undefined = undefined;
    export let onRejectShortcut: (() => void) | undefined = undefined;

    const zh = isChinese();
    let isHoveringDiff = false;
    let isHoldingDiffKey = false;
    let isDiffPinned = defaultDiffPinned;
    let lastDefaultDiffPinned = defaultDiffPinned;
    let railEl: HTMLElement | null = null;
    let compareScrollEl: HTMLElement | null = null;

    $: if (defaultDiffPinned !== lastDefaultDiffPinned) {
        isDiffPinned = defaultDiffPinned;
        lastDefaultDiffPinned = defaultDiffPinned;
    }

    $: canShowDiff = Boolean(leftTask && rightTask && !disableDiffToggle);
    $: showDiff = Boolean(canShowDiff && (isDiffPinned || isHoveringDiff || isHoldingDiffKey));
    $: isSingleRightPreview = Boolean(!leftTask && rightTask);

    function getWhys(tItem: TaskItem | null): string[] {
        if (!tItem) return [];
        if (tItem.whys && tItem.whys.length > 0) return tItem.whys;
        return tItem.why ? [tItem.why] : [];
    }

    function getExternalLinks(tItem: TaskItem | null): string[] {
        if (!tItem) return [];
        if (tItem.note_links && tItem.note_links.length > 0) return tItem.note_links;
        return tItem.note_link ? [tItem.note_link] : [];
    }

    function formatStepsForDiff(tItem: TaskItem | null): string {
        if (!tItem || !tItem.steps || tItem.steps.length === 0) return "";
        return tItem.steps
            .map((s) => `${s.done ? "✓" : "○"} ${cleanDisplayTitle(s.text || "")}`)
            .join("\n");
    }

    function formatChangedFieldLabel(field: string): string {
        if (!zh) {
            const enMap: Record<string, string> = {
                new: "New",
                move: "Move",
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
            new: "新增",
            move: "移动清单",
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

    $: leftTitleText = leftTask ? cleanDisplayTitle(leftTask.title || "") : "";
    $: rightTitleText = rightTask ? cleanDisplayTitle(rightTask.title || "") : "";
    $: leftStepsText = formatStepsForDiff(leftTask);
    $: rightStepsText = formatStepsForDiff(rightTask);
    $: leftNoteText = leftTask?.note || "";
    $: rightNoteText = rightTask?.note || "";
    $: leftWhyText = getWhys(leftTask).join("\n");
    $: rightWhyText = getWhys(rightTask).join("\n");

    $: hasStepsSection = Boolean((leftTask?.steps?.length || 0) > 0 || (rightTask?.steps?.length || 0) > 0);
    $: hasNoteSection = Boolean(leftNoteText.trim() || rightNoteText.trim());
    $: hasWhySection = Boolean(leftWhyText.trim() || rightWhyText.trim());
    $: leftLinksSummary = [
        ...(leftTask?.task_note ? [leftTask.task_note] : []),
        ...getExternalLinks(leftTask),
    ].join("\n");
    $: rightLinksSummary = [
        ...(rightTask?.task_note ? [rightTask.task_note] : []),
        ...getExternalLinks(rightTask),
    ].join("\n");
    $: hasLinksSection = Boolean(leftLinksSummary.trim() || rightLinksSummary.trim());

    $: titleDiffRows = showDiff
        ? computeAlignedMarkdownDiffRows(leftTitleText, rightTitleText)
        : [];
    $: stepsDiffRows = showDiff && hasStepsSection
        ? computeAlignedMarkdownDiffRows(leftStepsText, rightStepsText)
        : [];
    $: noteDiffRows = showDiff && hasNoteSection
        ? computeAlignedMarkdownDiffRows(leftNoteText, rightNoteText)
        : [];
    $: whyDiffRows = showDiff && hasWhySection
        ? computeAlignedMarkdownDiffRows(leftWhyText, rightWhyText)
        : [];
    $: linksDiffRows = showDiff && hasLinksSection
        ? computeAlignedMarkdownDiffRows(leftLinksSummary, rightLinksSummary)
        : [];

    $: weightChanged = Boolean(leftTask && rightTask && getTaskWeight(leftTask) !== getTaskWeight(rightTask));
    $: statusChanged = Boolean(leftTask && rightTask && Boolean(leftTask.completed) !== Boolean(rightTask.completed));
    $: starChanged = Boolean(leftTask && rightTask && Boolean(leftTask.starred) !== Boolean(rightTask.starred));
    $: stepsCountChanged = Boolean(leftTask && rightTask && (leftTask.steps?.length || 0) !== (rightTask.steps?.length || 0));

    async function scrollSelectedIntoView() {
        await tick();
        if (!railEl || !selectedId) return;
        const el = railEl.querySelector<HTMLElement>(`[data-rail-id="${CSS.escape(selectedId)}"]`);
        el?.scrollIntoView({ block: "nearest" });
    }

    $: if (selectedId && compareScrollEl) {
        compareScrollEl.scrollTop = 0;
    }

    function isEditableTarget(target: EventTarget | null): boolean {
        const el = target as HTMLElement | null;
        return Boolean(el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable));
    }

    function handleKeydown(e: KeyboardEvent) {
        if (e.isComposing || e.keyCode === 229) return;
        if (isEditableTarget(e.target)) return;

        if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "d") {
            if (canShowDiff) {
                e.preventDefault();
                e.stopPropagation();
                if (!isHoldingDiffKey) {
                    isHoldingDiffKey = true;
                }
            }
            return;
        }

        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            if (railItems.length === 0) return;
            e.preventDefault();
            e.stopPropagation();
            const curIdx = railItems.findIndex((item) => item.id === selectedId);
            const delta = e.key === "ArrowDown" ? 1 : -1;
            const nextIdx =
                curIdx === -1
                    ? 0
                    : Math.max(0, Math.min(railItems.length - 1, curIdx + delta));
            onSelectId(railItems[nextIdx].id);
            void scrollSelectedIntoView();
        } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            if (canPrimaryAction && onPrimaryAction) {
                e.preventDefault();
                e.stopPropagation();
                onPrimaryAction();
            }
        } else if (e.key === "Backspace" && (e.ctrlKey || e.metaKey)) {
            if (onRejectShortcut) {
                e.preventDefault();
                e.stopPropagation();
                onRejectShortcut();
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

    onMount(() => {
        window.addEventListener("keydown", handleKeydown, true);
        window.addEventListener("keyup", handleKeyup, true);
        window.addEventListener("blur", handleWindowBlur);
    });

    onDestroy(() => {
        window.removeEventListener("keydown", handleKeydown, true);
        window.removeEventListener("keyup", handleKeyup, true);
        window.removeEventListener("blur", handleWindowBlur);
    });
</script>

<div class="task-history-shell ft-compare-shell">
    <!-- Pinned Single-Row Header (No custom close X; 56px right clearance for native .modal-close-button) -->
    <div class="task-history-header">
        <div class="task-history-header-left">
            <span class="task-history-header-icon" aria-hidden="true">
                <slot name="header-icon" />
            </span>
            <span class="task-history-header-title">{labels.headerTitle}</span>
            <span class="task-history-header-count">{labels.headerCountText}</span>
        </div>

        <div class="task-history-header-actions">
            <slot name="header-extra-controls" />

            <button
                type="button"
                class="task-history-toggle-btn task-history-diff-btn"
                class:is-active={showDiff}
                disabled={!canShowDiff}
                title={labels.diffButtonTooltip}
                on:mouseenter={() => { if (canShowDiff) isHoveringDiff = true; }}
                on:mouseleave={() => { isHoveringDiff = false; }}
                on:click={() => { if (canShowDiff) isDiffPinned = !isDiffPinned; }}
            >
                {labels.diffButton}
            </button>

            <button
                type="button"
                class="task-history-toggle-btn"
                class:is-active={!renderMarkdownMode}
                title={zh ? "切换 Markdown 渲染或原始源码文本" : "Toggle rendered Markdown vs raw text"}
                on:click={() => { renderMarkdownMode = !renderMarkdownMode; }}
            >
                {renderMarkdownMode ? labels.renderedLabel : labels.rawLabel}
            </button>

            <slot name="header-actions" />
        </div>
    </div>

    <div class="task-history-header-divider"></div>

    <!-- Left Rail + Row-Aligned Split Comparison Workspace -->
    <div class="ft-compare-body" class:is-wide-rail={railWidth === "wide"}>
        <nav class="ft-compare-rail" bind:this={railEl} aria-label={labels.railAriaLabel}>
            {#if railItems.length === 0}
                <div class="task-history-timeline-empty">{labels.emptyRailText}</div>
            {:else}
                {#each railItems as item (item.id)}
                    <button
                        type="button"
                        data-rail-id={item.id}
                        class="ft-compare-rail-item"
                        class:is-selected={selectedId === item.id}
                        class:is-muted={item.muted}
                        class:has-conflict={item.hasConflict}
                        class:is-rich={railWidth === "wide"}
                        title={item.tooltip || item.primaryLabel}
                        on:click={() => onSelectId(item.id)}
                    >
                        {#if railWidth === "wide"}
                            <div class="ft-rail-rich-top">
                                {#if item.badgeText}
                                    <span class="ft-rail-op-badge tone-{item.badgeTone || 'neutral'}">{item.badgeText}</span>
                                {/if}
                                {#if item.secondaryLabel}
                                    <span class="ft-rail-cat-label">{item.secondaryLabel}</span>
                                {/if}
                                {#if item.hasConflict}
                                    <span class="ft-rail-conflict-dot" title={zh ? "任务已被手动修改" : "Modified on disk"}></span>
                                {/if}
                            </div>
                            <div class="ft-rail-rich-title">{item.primaryLabel}</div>
                        {:else}
                            <span class="task-history-timeline-label">{item.primaryLabel}</span>
                            {#if item.dupCount && item.dupCount > 1}
                                <span class="task-history-timeline-dup">×{item.dupCount}</span>
                            {/if}
                        {/if}
                    </button>
                {/each}
            {/if}
        </nav>

        <!-- Right Unified Split Comparison Stage -->
        <section class="ft-compare-stage">
            {#if !rightTask && !leftTask}
                <div class="task-history-empty-pane">
                    <div class="ft-compare-empty-box">
                        <p class="ft-compare-empty-title">{labels.emptyDetailTitle}</p>
                        {#if labels.emptyDetailDesc}
                            <p class="ft-compare-empty-desc">{labels.emptyDetailDesc}</p>
                        {/if}
                        <slot name="empty-detail-actions" />
                    </div>
                </div>
            {:else}
                {#if bannerTone !== "none" && (bannerTitle || bannerText)}
                    <div class="ft-compare-banner tone-{bannerTone}">
                        {#if bannerTitle}
                            <strong class="ft-compare-banner-title">{bannerTitle}</strong>
                        {/if}
                        {#if bannerText}
                            <span class="ft-compare-banner-text">{bannerText}</span>
                        {/if}
                    </div>
                {/if}

                <!-- Sticky Dual Column Header -->
                <div class="ft-compare-col-headers">
                    <div class="ft-compare-col-header is-left">
                        <div class="task-history-pane-title-group">
                            <span class="task-history-pane-badge is-current">{labels.leftBadge}</span>
                        </div>
                        {#if leftTask}
                            <div class="task-history-pane-meta">
                                <span class="task-history-meta-pill" class:is-changed={statusChanged}>
                                    {leftTask.completed ? (zh ? "已完成" : "Done") : (zh ? "未完成" : "Active")}
                                </span>
                                <span class="task-history-meta-pill" class:is-changed={weightChanged}>
                                    {zh ? `权重 ${getTaskWeight(leftTask)}` : `W${getTaskWeight(leftTask)}`}
                                </span>
                                {#if leftTask.starred}
                                    <span class="task-history-meta-pill" class:is-changed={starChanged}>★</span>
                                {/if}
                                {#if (leftTask.steps?.length || 0) > 0}
                                    <span class="task-history-meta-pill" class:is-changed={stepsCountChanged}>
                                        {zh ? `步骤 ${leftTask.steps.length}` : `${leftTask.steps.length} steps`}
                                    </span>
                                {/if}
                                {#if getTitleImages(leftTask).length > 0}
                                    <span class="task-history-meta-pill">
                                        {zh ? `图 ${getTitleImages(leftTask).length}` : `${getTitleImages(leftTask).length} img`}
                                    </span>
                                {/if}
                            </div>
                        {/if}
                    </div>

                    <div class="ft-compare-col-header is-right">
                        <div class="task-history-pane-title-group">
                            <span class="task-history-pane-badge is-historical">{labels.rightBadge}</span>
                            {#if labels.rightSubtitle}
                                <span class="task-history-exact-time">{labels.rightSubtitle}</span>
                            {/if}
                            {#each changedFields as cf}
                                <span class="task-history-diff-chip">{formatChangedFieldLabel(cf)}</span>
                            {/each}
                        </div>
                        {#if rightTask}
                            <div class="task-history-pane-meta">
                                <span class="task-history-meta-pill" class:is-changed={statusChanged}>
                                    {rightTask.completed ? (zh ? "已完成" : "Done") : (zh ? "未完成" : "Active")}
                                </span>
                                <span class="task-history-meta-pill" class:is-changed={weightChanged}>
                                    {zh ? `权重 ${getTaskWeight(rightTask)}` : `W${getTaskWeight(rightTask)}`}
                                </span>
                                {#if rightTask.starred}
                                    <span class="task-history-meta-pill" class:is-changed={starChanged}>★</span>
                                {/if}
                                {#if (rightTask.steps?.length || 0) > 0}
                                    <span class="task-history-meta-pill" class:is-changed={stepsCountChanged}>
                                        {zh ? `步骤 ${rightTask.steps.length}` : `${rightTask.steps.length} steps`}
                                    </span>
                                {/if}
                                {#if getTitleImages(rightTask).length > 0}
                                    <span class="task-history-meta-pill">
                                        {zh ? `图 ${getTitleImages(rightTask).length}` : `${getTitleImages(rightTask).length} img`}
                                    </span>
                                {/if}
                            </div>
                        {/if}
                    </div>
                </div>

                <!-- Unified Scroll Container (guarantees exact row alignment across left & right) -->
                <div class="ft-compare-scroll" bind:this={compareScrollEl}>
                    {#if isSingleRightPreview && rightTask}
                        <!-- Brand-new staged task: calm left notice + rich right preview -->
                        <div class="ft-compare-new-layout">
                            <div class="ft-compare-new-left-card">
                                <div class="ft-compare-new-badge">{zh ? "新增任务" : "New Task"}</div>
                                <div class="ft-compare-new-title">{labels.leftEmptyNoticeTitle || (zh ? "当前清单中尚无此任务" : "Not in list yet")}</div>
                                {#if labels.leftEmptyNoticeDesc}
                                    <div class="ft-compare-new-desc">{labels.leftEmptyNoticeDesc}</div>
                                {/if}
                            </div>

                            <div class="ft-compare-new-right-card">
                                {#if renderMarkdownMode}
                                    <div class="task-history-title-md fluent-md-content">
                                        {@html renderTaskMarkdown(rightTitleText || (zh ? "（空标题）" : "(Empty)"))}
                                    </div>
                                {:else}
                                    <pre class="task-history-raw-text">{rightTask.title || ""}</pre>
                                {/if}

                                {#if (rightTask.steps?.length || 0) > 0}
                                    <div class="task-history-section">
                                        <div class="task-history-section-label">{zh ? `子步骤 (${rightTask.steps.length})` : `Subtasks (${rightTask.steps.length})`}</div>
                                        <div class="task-history-steps">
                                            {#each rightTask.steps as step, idx (step.id || idx)}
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

                                {#if rightNoteText.trim()}
                                    <div class="task-history-section">
                                        <div class="task-history-section-label">{zh ? "备注" : "Note"}</div>
                                        {#if renderMarkdownMode}
                                            <div class="task-history-note-md fluent-md-content">
                                                {@html renderTaskMarkdown(rightNoteText)}
                                            </div>
                                        {:else}
                                            <pre class="task-history-raw-text">{rightNoteText}</pre>
                                        {/if}
                                    </div>
                                {/if}

                                {#if getWhys(rightTask).length > 0}
                                    <div class="task-history-section">
                                        <div class="task-history-section-label">Why</div>
                                        {#each getWhys(rightTask) as whyText}
                                            <div class="task-history-why-item">{whyText}</div>
                                        {/each}
                                    </div>
                                {/if}

                                {#if rightLinksSummary.trim()}
                                    <div class="task-history-section">
                                        <div class="task-history-section-label">{zh ? "关联笔记" : "Linked Notes"}</div>
                                        <div class="task-history-why-item">{rightLinksSummary}</div>
                                    </div>
                                {/if}
                            </div>
                        </div>
                    {:else}
                        <!-- Title / Main Content Section -->
                        <div class="ft-compare-section is-first">
                            <div class="ft-compare-section-label">{zh ? "任务正文" : "Task Title"}</div>
                            <TaskAlignedDiffSection
                                rows={titleDiffRows}
                                renderMarkdown={renderMarkdownMode}
                                {showDiff}
                                leftFallbackText={leftTitleText || (zh ? "（空）" : "(Empty)")}
                                rightFallbackText={rightTitleText || (zh ? "（空）" : "(Empty)")}
                                formatChangedLabel={zh ? "格式变更" : "Format"}
                            />
                        </div>

                        <!-- Subtasks Section -->
                        {#if hasStepsSection}
                            <div class="ft-compare-section">
                                <div class="ft-compare-section-label">
                                    {zh
                                        ? `子步骤 (${leftTask?.steps?.length || 0} → ${rightTask?.steps?.length || 0})`
                                        : `Subtasks (${leftTask?.steps?.length || 0} → ${rightTask?.steps?.length || 0})`}
                                </div>
                                <TaskAlignedDiffSection
                                    rows={stepsDiffRows}
                                    renderMarkdown={renderMarkdownMode}
                                    {showDiff}
                                    leftFallbackText={leftStepsText}
                                    rightFallbackText={rightStepsText}
                                    emptyLeftLabel={zh ? "（无子步骤）" : "(No subtasks)"}
                                    formatChangedLabel={zh ? "格式变更" : "Format"}
                                />
                            </div>
                        {/if}

                        <!-- Note Section -->
                        {#if hasNoteSection}
                            <div class="ft-compare-section">
                                <div class="ft-compare-section-label">{zh ? "备注" : "Note"}</div>
                                <TaskAlignedDiffSection
                                    rows={noteDiffRows}
                                    renderMarkdown={renderMarkdownMode}
                                    {showDiff}
                                    leftFallbackText={leftNoteText}
                                    rightFallbackText={rightNoteText}
                                    emptyLeftLabel={zh ? "（无备注）" : "(No note)"}
                                    formatChangedLabel={zh ? "格式变更" : "Format"}
                                />
                            </div>
                        {/if}

                        <!-- Why Section -->
                        {#if hasWhySection}
                            <div class="ft-compare-section">
                                <div class="ft-compare-section-label">Why</div>
                                <TaskAlignedDiffSection
                                    rows={whyDiffRows}
                                    renderMarkdown={renderMarkdownMode}
                                    {showDiff}
                                    leftFallbackText={leftWhyText}
                                    rightFallbackText={rightWhyText}
                                    emptyLeftLabel={zh ? "（无 Why）" : "(None)"}
                                    formatChangedLabel={zh ? "格式变更" : "Format"}
                                />
                            </div>
                        {/if}

                        <!-- Links Section -->
                        {#if hasLinksSection}
                            <div class="ft-compare-section">
                                <div class="ft-compare-section-label">{zh ? "关联笔记" : "Linked Notes"}</div>
                                <TaskAlignedDiffSection
                                    rows={linksDiffRows}
                                    renderMarkdown={renderMarkdownMode}
                                    {showDiff}
                                    leftFallbackText={leftLinksSummary}
                                    rightFallbackText={rightLinksSummary}
                                    emptyLeftLabel={zh ? "（无关联）" : "(None)"}
                                    formatChangedLabel={zh ? "格式变更" : "Format"}
                                />
                            </div>
                        {/if}
                    {/if}
                </div>
            {/if}
        </section>
    </div>
</div>
