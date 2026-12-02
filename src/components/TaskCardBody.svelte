<script lang="ts">
    import type { App } from "obsidian";
    import { STARRED_CATEGORY_PATH, type CategoryInfo, type TaskItem } from "../types";
    import { cleanDisplayTitle, getStepImages, getTitleImages } from "../utils/imageAttachmentUtils";
    import { renderTaskMarkdown } from "../utils/markdownRenderUtils";
    import type { PopoverContentType } from "../utils/popoverUtils";
    import { getTaskMetaVisibility, type TaskFoldRenderMeta } from "../utils/taskFoldUtils";
    import TaskImageStrip from "./TaskImageStrip.svelte";

    export let task: TaskItem;
    export let foldMeta: TaskFoldRenderMeta;
    export let currentCategory: CategoryInfo | null;
    export let actualApp: App;
    export let enableMarkdownRendering: boolean;
    export let wrapTaskTitles: boolean;
    export let centerAlignTasks: boolean;
    export let hideDetailBadge: boolean;

    export let onToggleFold: (taskId: string) => void;
    export let onToggleInlineStep: (task: TaskItem, stepIndex: number) => void;
    export let onOpenStepsModal: (task: TaskItem) => void;
    export let onSelectTask: (task: TaskItem) => void;
    export let onJumpToSourceCategory: (filepath?: string) => void;
    export let onShowPopover: (e: MouseEvent | { currentTarget: HTMLElement }, task: TaskItem, type: PopoverContentType) => void;
    export let onScheduleHidePopover: () => void;
    export let onDismissPopover: () => void;
    export let onTitleHover: (e: MouseEvent, task: TaskItem) => void;
    export let onTitleMouseMove: (e: MouseEvent, task: TaskItem) => void;
    export let onTitleMouseLeave: () => void;
    export let onRemoveTitleImage: (task: TaskItem, imgRef: string) => void;
    export let onCutTitleImage: (task: TaskItem, imgRef: string) => void;
    export let onHoverThumbnail: (task: TaskItem, imgRef: string, isHovered: boolean) => void;
    export let onReorderTitleImages: (task: TaskItem, newImages: string[]) => void;

    $: isStarredList = currentCategory?.filepath === STARRED_CATEGORY_PATH;
    $: foldedMeta = getTaskMetaVisibility(task, {
        isStarredList,
        hideDetailBadge,
        hideStepsBadge: false,
    });
    $: expandedMeta = getTaskMetaVisibility(task, {
        isStarredList,
        hideDetailBadge,
        hideStepsBadge: foldMeta.showInlineSteps,
    });
</script>

<div class="task-content">
    {#if foldMeta.isFolded}
        <div class="task-title-folded-row">
            <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
            {#if enableMarkdownRendering && wrapTaskTitles}
                <div class="task-title is-folded-title fluent-md-content"
                     on:click={(e) => {
                         if (e.target instanceof HTMLElement && e.target.closest("a")) {
                             e.stopPropagation();
                         }
                     }}
                     on:mouseenter={(e) => onTitleHover(e, task)}
                     on:mousemove={(e) => onTitleMouseMove(e, task)}
                     on:mouseleave={onTitleMouseLeave}>
                    {@html renderTaskMarkdown(foldMeta.firstLine)}
                </div>
            {:else}
                <span class="task-title is-folded-title"
                      on:mouseenter={(e) => onTitleHover(e, task)}
                      on:mousemove={(e) => onTitleMouseMove(e, task)}
                      on:mouseleave={onTitleMouseLeave}>
                    {foldMeta.firstLine}
                </span>
            {/if}

            <!-- svelte-ignore a11y-click-events-have-key-events -->
            <span
                class="task-fold-ellipsis"
                role="button"
                tabindex="0"
                title="Click to expand"
                on:pointerdown|stopPropagation
                on:click|stopPropagation={() => onToggleFold(task.id)}
                on:keydown|stopPropagation={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onToggleFold(task.id);
                    }
                }}
            >···</span>

            {#if foldedMeta.showMetaRow || foldMeta.titleImageCount > 0}
                <div class="task-folded-inline-meta">
                    {#if foldedMeta.showSourceCategory && task.sourceCategoryName}
                        <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
                        <span
                            class="task-meta source-category-badge"
                            title={`From list: ${task.sourceCategoryName} (Click to jump)`}
                            on:click|stopPropagation={() => onJumpToSourceCategory(task.sourceFilepath)}
                        >
                            <svg class="source-category-icon" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
                            </svg>
                            <span>{task.sourceCategoryName}</span>
                        </span>
                    {/if}
                    {#if foldedMeta.showStepsBadge}
                        <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
                        <span class="task-meta steps-badge"
                              on:click|stopPropagation={() => onOpenStepsModal(task)}
                              on:mouseenter|stopPropagation={(e) => onShowPopover(e, task, 'steps')}
                              on:mouseleave={onScheduleHidePopover}
                              role="button"
                              tabindex="0"
                              title="Subtasks ({task.steps.filter(s => s.done).length}/{task.steps.length})">
                            {task.steps.filter(s => s.done).length}/{task.steps.length}
                        </span>
                    {/if}
                    {#if foldedMeta.showDetailBadge}
                        <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
                        <span class="task-meta detail-badge"
                              on:click|stopPropagation={() => { onDismissPopover(); onSelectTask(task); }}
                              on:mouseenter|stopPropagation={(e) => onShowPopover(e, task, 'note')}
                              on:mouseleave={onScheduleHidePopover}
                              role="button"
                              tabindex="0"
                              title="Detail note">
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                                <polyline points="14 2 14 8 20 8"/>
                                <line x1="16" y1="13" x2="8" y2="13"/>
                                <line x1="16" y1="17" x2="8" y2="17"/>
                            </svg>
                        </span>
                    {/if}
                    {#if foldMeta.titleImageCount > 0}
                        <span class="task-meta task-folded-img-badge" title={`${foldMeta.titleImageCount} image(s)`}>
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
                                <circle cx="8.5" cy="8.5" r="1.5"/>
                                <polyline points="21 15 16 10 5 21"/>
                            </svg>
                            {#if foldMeta.titleImageCount > 1}<span>{foldMeta.titleImageCount}</span>{/if}
                        </span>
                    {/if}
                    {#if foldedMeta.showDueDate}
                        <span class="task-meta due-date">{task.dueDate}</span>
                    {/if}
                    {#if foldedMeta.showRecurrence}
                        <span class="task-meta recurrence" title="Recurring task">
                            <svg class="recurrence-icon" width="12" height="12" viewBox="0 0 24 24" fill="none"
                                 stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <polyline points="17 1 21 5 17 9"/>
                                <path d="M3 11V9a4 4 0 0 1 4-4h14"/>
                                <polyline points="7 23 3 19 7 15"/>
                                <path d="M21 13v2a4 4 0 0 1-4 4H3"/>
                            </svg>
                        </span>
                    {/if}
                </div>
            {/if}
        </div>
    {:else}
        {#if getTitleImages(task).length > 0}
            <TaskImageStrip
                images={getTitleImages(task)}
                app={actualApp}
                size={38}
                isCenterAligned={centerAlignTasks}
                onDelete={(imgRef) => onRemoveTitleImage(task, imgRef)}
                onCut={(imgRef) => onCutTitleImage(task, imgRef)}
                onHover={(imgRef, isHovered) => onHoverThumbnail(task, imgRef, isHovered)}
                onReorder={(newImages) => onReorderTitleImages(task, newImages)}
            />
        {/if}
        <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
        {#if enableMarkdownRendering && wrapTaskTitles}
            <div class="task-title fluent-md-content"
                 on:click={(e) => {
                     if (e.target instanceof HTMLElement && e.target.closest("a")) {
                         e.stopPropagation();
                     }
                 }}
                 on:mouseenter={(e) => onTitleHover(e, task)}
                 on:mousemove={(e) => onTitleMouseMove(e, task)}
                 on:mouseleave={onTitleMouseLeave}>
                {@html renderTaskMarkdown(foldMeta.displayTitle)}
            </div>
        {:else}
            <span class="task-title"
                  on:mouseenter={(e) => onTitleHover(e, task)}
                  on:mousemove={(e) => onTitleMouseMove(e, task)}
                  on:mouseleave={onTitleMouseLeave}>
                {foldMeta.displayTitle}
            </span>
        {/if}
        {#if foldMeta.showInlineSteps}
            <div class="task-inline-steps" on:pointerdown|stopPropagation>
                {#each task.steps as step, sIdx (step.id || sIdx)}
                    {@const stepDisplayText = (cleanDisplayTitle(step.text) || step.text || "").trim()}
                    {@const stepImageCount = getStepImages(step).length}
                    <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
                    <div class="task-inline-step" class:is-done={step.done}
                         on:click|stopPropagation={(e) => {
                             if (e.target instanceof HTMLElement && e.target.closest("a")) return;
                             onOpenStepsModal(task);
                         }}>
                        <span class="task-inline-step-checkbox"
                              role="checkbox"
                              aria-checked={step.done}
                              tabindex="0"
                              title={step.done ? "Mark step incomplete" : "Complete step"}
                              on:pointerdown|stopPropagation
                              on:click|stopPropagation={() => onToggleInlineStep(task, sIdx)}
                              on:keydown|stopPropagation={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                      e.preventDefault();
                                      onToggleInlineStep(task, sIdx);
                                  }
                              }}>
                            {#if step.done}
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--todo-accent)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                                    <circle cx="12" cy="12" r="9.5"/>
                                    <polyline points="8.5 12.2 11 14.8 16 9.5"/>
                                </svg>
                            {:else}
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                    <circle cx="12" cy="12" r="9.5"/>
                                </svg>
                            {/if}
                        </span>
                        {#if enableMarkdownRendering}
                            <div class="task-inline-step-text fluent-md-content">
                                {@html renderTaskMarkdown(stepDisplayText || "(Empty step)")}
                            </div>
                        {:else}
                            <span class="task-inline-step-text">{stepDisplayText || "(Empty step)"}</span>
                        {/if}
                        {#if stepImageCount > 0}
                            <span class="task-inline-step-img-badge" title={`${stepImageCount} image(s)`}>
                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                    <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
                                    <circle cx="8.5" cy="8.5" r="1.5"/>
                                    <polyline points="21 15 16 10 5 21"/>
                                </svg>
                                {#if stepImageCount > 1}<span>{stepImageCount}</span>{/if}
                            </span>
                        {/if}
                    </div>
                {/each}
            </div>
        {/if}
        {#if expandedMeta.showMetaRow}
            <div class="task-meta-row">
                {#if expandedMeta.showSourceCategory && task.sourceCategoryName}
                    <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
                    <span
                        class="task-meta source-category-badge"
                        title={`From list: ${task.sourceCategoryName} (Click to jump)`}
                        on:click|stopPropagation={() => onJumpToSourceCategory(task.sourceFilepath)}
                    >
                        <svg class="source-category-icon" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
                        </svg>
                        <span>{task.sourceCategoryName}</span>
                    </span>
                {/if}
                {#if expandedMeta.showStepsBadge || expandedMeta.showDetailBadge}
                    <div class="task-steps-detail-col">
                        {#if expandedMeta.showStepsBadge}
                            <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
                            <span class="task-meta steps-badge"
                                  on:click|stopPropagation={() => onOpenStepsModal(task)}
                                  on:mouseenter|stopPropagation={(e) => onShowPopover(e, task, 'steps')}
                                  on:mouseleave={onScheduleHidePopover}
                                  role="button"
                                  tabindex="0"
                                  title="Subtasks ({task.steps.filter(s => s.done).length}/{task.steps.length})">
                                {task.steps.filter(s => s.done).length}/{task.steps.length}
                            </span>
                        {/if}
                        {#if expandedMeta.showDetailBadge}
                            <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
                            <span class="task-meta detail-badge"
                                  on:click|stopPropagation={() => { onDismissPopover(); onSelectTask(task); }}
                                  on:mouseenter|stopPropagation={(e) => onShowPopover(e, task, 'note')}
                                  on:mouseleave={onScheduleHidePopover}
                                  role="button"
                                  tabindex="0"
                                  title="Detail note">
                                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                                    <polyline points="14 2 14 8 20 8"/>
                                    <line x1="16" y1="13" x2="8" y2="13"/>
                                    <line x1="16" y1="17" x2="8" y2="17"/>
                                </svg>
                            </span>
                        {/if}
                    </div>
                {/if}
                {#if expandedMeta.showDueDate}
                    <span class="task-meta due-date">
                        {task.dueDate}
                    </span>
                {/if}
                {#if expandedMeta.showRecurrence}
                    <span class="task-meta recurrence" title="Recurring task">
                        <svg class="recurrence-icon" width="12" height="12" viewBox="0 0 24 24" fill="none"
                             stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <polyline points="17 1 21 5 17 9"/>
                            <path d="M3 11V9a4 4 0 0 1 4-4h14"/>
                            <polyline points="7 23 3 19 7 15"/>
                            <path d="M21 13v2a4 4 0 0 1-4 4H3"/>
                        </svg>
                    </span>
                {/if}
            </div>
        {/if}
    {/if}
</div>
