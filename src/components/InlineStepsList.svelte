<script lang="ts">
    import { onDestroy, onMount, tick } from "svelte";
    import type { App } from "obsidian";
    import type { TaskItem, TaskStep, TrashedImageBackup } from "../types";
    import { SAVE_DEBOUNCE_MS } from "../constants";
    import { autosize, findScrollableAncestor } from "../utils/domUtils";
    import { StepPointerDndController } from "../utils/stepPointerDnd";
    import { ensureStepIds, persistableSteps } from "../utils/stepIds";
    import { isStepCollapsed, getCollapsedStepPreview, isStepEmpty } from "../utils/taskUtils";
    import {
        getStepImages,
        getImagesFromClipboard,
        removeImageFromStepItem,
        reorderImagesInStepItem,
        copyImageToClipboard,
        isSameImageRef,
    } from "../utils/imageAttachmentUtils";
    import { renderTaskMarkdown } from "../utils/markdownRenderUtils";
    import {
        capturePreviewClickCaret,
        focusTextareaAtCaretContext,
        type PreviewClickCaretContext,
    } from "../utils/markdownCaretUtils";
    import { t } from "../lang/helpers";
    import TaskImageStrip from "./TaskImageStrip.svelte";
    import LiveMarkdownEditor from "./LiveMarkdownEditor.svelte";

    export let task: TaskItem;
    export let actualApp: App;
    export let categoryFilepath: string;
    export let enableMarkdownRendering: boolean;
    export let centerAlignTasks: boolean;
    export let collapseCompletedSteps: boolean = true;
    export let minimalPlaceholders: boolean = false;

    export let onCommitSteps: (
        task: TaskItem,
        nextSteps: TaskStep[],
        meta?: { deletedStep?: TaskStep; deletedIndex?: number }
    ) => Promise<TrashedImageBackup[]>;
    export let onSaveStepImage: (file: File, categoryPath: string) => Promise<string | null>;
    export let onCleanupOrphanImage: (imageRef: string) => Promise<void>;
    export let onHoverThumbnail: (
        task: TaskItem,
        imageRef: string,
        isHovered: boolean,
        onCut?: () => void | Promise<void>
    ) => void;

    let steps: TaskStep[] = ensureStepIds(task.id, task.steps || []);
    let expandedStepIds = new Set<string>();
    let newStepText = "";
    let newStepImages: string[] = [];
    let focusedStepId: string | null = null;
    let editingStepId: string | null = null;
    let stepsListEl: HTMLElement | null = null;
    let addStepInputEl: HTMLTextAreaElement | null = null;
    let stepLiveEditors: Record<string, LiveMarkdownEditor | null> = {};

    let saveTimeout: number | null = null;
    let isDraggingSteps = false;
    let draggedStepId: string | null = null;
    let stepDropIndicatorY: number | null = null;

    let lastTaskId = task.id;
    let lastExternalStepsJson = JSON.stringify(task.steps || []);
    let mouseDownPos: { x: number; y: number } | null = null;

    $: if (task.id !== lastTaskId) {
        lastTaskId = task.id;
        expandedStepIds = new Set();
        editingStepId = null;
        focusedStepId = null;
        newStepText = "";
        newStepImages = [];
        steps = ensureStepIds(task.id, task.steps || []);
        lastExternalStepsJson = JSON.stringify(task.steps || []);
    } else {
        const incomingJson = JSON.stringify(task.steps || []);
        if (incomingJson !== lastExternalStepsJson && !isDraggingSteps && !editingStepId && saveTimeout === null) {
            lastExternalStepsJson = incomingJson;
            steps = ensureStepIds(task.id, task.steps || []);
        }
    }

    const stepDnd = new StepPointerDndController({
        getSteps: () => steps,
        getListEl: () => stepsListEl,
        getScrollEl: () => findScrollableAncestor(stepsListEl),
        itemSelector: ".inline-step-item[data-step-id]",
        onDragStart: () => {
            if (saveTimeout !== null) {
                window.clearTimeout(saveTimeout);
                saveTimeout = null;
            }
            if (editingStepId) {
                editingStepId = null;
            }
        },
        onStateChange: (snapshot) => {
            isDraggingSteps = snapshot.isDragging;
            draggedStepId = snapshot.draggedStepId;
            stepDropIndicatorY = snapshot.indicatorY;
        },
        onReorder: (nextSteps) => {
            steps = nextSteps;
            void persistSteps();
        },
    });

    async function persistSteps(meta?: { deletedStep?: TaskStep; deletedIndex?: number }): Promise<TrashedImageBackup[]> {
        if (saveTimeout !== null) {
            window.clearTimeout(saveTimeout);
            saveTimeout = null;
        }
        if (isDraggingSteps) return [];
        const clean = persistableSteps(steps);
        lastExternalStepsJson = JSON.stringify(clean);
        return await onCommitSteps(task, clean, meta);
    }

    function scheduleSave() {
        if (isDraggingSteps) return;
        if (saveTimeout !== null) {
            window.clearTimeout(saveTimeout);
        }
        saveTimeout = window.setTimeout(() => {
            saveTimeout = null;
            void persistSteps();
        }, SAVE_DEBOUNCE_MS);
    }

    function flushSaveSync() {
        if (saveTimeout !== null) {
            window.clearTimeout(saveTimeout);
            saveTimeout = null;
        }
        if (isDraggingSteps) return;
        void persistSteps();
    }

    function toggleStepCollapse(stepId?: string) {
        if (!stepId) return;
        if (expandedStepIds.has(stepId)) {
            expandedStepIds.delete(stepId);
        } else {
            expandedStepIds.add(stepId);
        }
        expandedStepIds = new Set(expandedStepIds);
        steps = [...steps];
    }

    async function toggleStepDone(stepId?: string) {
        if (!stepId) return;
        const step = steps.find((s) => s.id === stepId);
        if (!step) return;
        step.done = !step.done;
        if (step.done && expandedStepIds.has(stepId)) {
            expandedStepIds.delete(stepId);
            expandedStepIds = new Set(expandedStepIds);
        }
        if (editingStepId === stepId && step.done && collapseCompletedSteps) {
            editingStepId = null;
        }
        steps = [...steps];
        await persistSteps();
    }

    function handleStepInput(stepId: string | undefined, newText: string) {
        if (!stepId) return;
        const step = steps.find((s) => s.id === stepId);
        if (!step) return;
        step.text = newText;
        scheduleSave();
    }

    async function deleteStep(stepId?: string) {
        if (!stepId) return;
        if (focusedStepId === stepId) focusedStepId = null;
        if (editingStepId === stepId) editingStepId = null;
        const index = steps.findIndex((s) => s.id === stepId);
        if (index === -1) return;
        const deletedStep = { ...steps[index] };
        steps = steps.filter((s) => s.id !== stepId);
        await persistSteps({ deletedStep, deletedIndex: index });
    }

    async function removeImageFromStep(stepId: string | undefined, imageRef: string) {
        if (!stepId) return;
        const step = steps.find((s) => s.id === stepId);
        if (!step) return;
        removeImageFromStepItem(step, imageRef);
        if (isStepEmpty(step)) {
            await deleteStep(stepId);
            return;
        }
        steps = [...steps];
        await persistSteps();
    }

    async function cutImageFromStep(stepId: string | undefined, imageRef: string) {
        if (actualApp) {
            await copyImageToClipboard(imageRef, actualApp, t("image_cut") || "Image cut to clipboard / 图片已剪切至剪贴板");
        }
        await removeImageFromStep(stepId, imageRef);
    }

    async function reorderImagesInStep(stepId: string | undefined, newImages: string[]) {
        if (!stepId) return;
        const step = steps.find((s) => s.id === stepId);
        if (!step) return;
        reorderImagesInStepItem(step, newImages);
        steps = [...steps];
        await persistSteps();
    }

    async function removeNewStepImage(imageRef: string) {
        newStepImages = newStepImages.filter((img) => !isSameImageRef(img, imageRef));
        await onCleanupOrphanImage(imageRef);
    }

    async function cutNewStepImage(imageRef: string) {
        if (actualApp) {
            await copyImageToClipboard(imageRef, actualApp, t("image_cut") || "Image cut to clipboard / 图片已剪切至剪贴板");
        }
        await removeNewStepImage(imageRef);
    }

    function commitDraftStep(): boolean {
        const trimmed = newStepText.trim();
        if ((!trimmed && newStepImages.length === 0) || !task) return false;
        const newStep: TaskStep = {
            id: `${task.id}-step-${Date.now()}-${steps.length}`,
            text: trimmed,
            done: false,
            ...(newStepImages.length > 0 ? { images: [...newStepImages] } : {}),
        };
        steps = [...steps, newStep];
        newStepText = "";
        newStepImages = [];
        return true;
    }

    async function addStep() {
        if (!commitDraftStep()) return;
        await persistSteps();
        await tick();
        addStepInputEl?.focus();
    }

    function handleStepBlur(stepId?: string) {
        if (stepId && editingStepId === stepId) {
            editingStepId = null;
        }
        if (stepId) {
            const step = steps.find((s) => s.id === stepId);
            if (step && isStepEmpty(step)) {
                void deleteStep(stepId);
                return;
            }
        }
        flushSaveSync();
    }

    function handleLiveStepEnter(stepId?: string) {
        if (!stepId) return;
        const step = steps.find((s) => s.id === stepId);
        if (step && isStepEmpty(step)) {
            void deleteStep(stepId);
            return;
        }
        stepLiveEditors[stepId]?.blur();
    }

    function handleStepTextareaKeydown(e: KeyboardEvent, stepId?: string) {
        if (!stepId) return;
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            const step = steps.find((s) => s.id === stepId);
            if (step && isStepEmpty(step)) {
                void deleteStep(stepId);
                return;
            }
            (e.currentTarget as HTMLElement).blur();
        } else if (e.key === "Escape") {
            e.stopPropagation();
            flushSaveSync();
            (e.currentTarget as HTMLElement).blur();
        }
    }

    function handleAddInputKeydown(e: KeyboardEvent) {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            void addStep();
        } else if (e.key === "Escape") {
            e.stopPropagation();
            if (newStepText.trim() || newStepImages.length > 0) {
                commitDraftStep();
                flushSaveSync();
            }
            (e.currentTarget as HTMLElement).blur();
        }
    }

    function handleAddInputBlur() {
        if (focusedStepId === "__new__") focusedStepId = null;
        if (newStepText.trim() || newStepImages.length > 0) {
            commitDraftStep();
            flushSaveSync();
        }
    }

    function shouldIgnoreClick(e: MouseEvent): boolean {
        if (mouseDownPos && Math.hypot(e.clientX - mouseDownPos.x, e.clientY - mouseDownPos.y) > 5) return true;
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return true;
        return false;
    }

    async function startEditingStep(stepId: string, caretCtx?: PreviewClickCaretContext | null) {
        editingStepId = stepId;
        await tick();
        const liveEditor = enableMarkdownRendering ? stepLiveEditors[stepId] : null;
        if (liveEditor) {
            liveEditor.focusAtCaretContext(caretCtx, true);
            return;
        }
        const stepEl = stepsListEl?.querySelector(`.inline-step-item[data-step-id="${stepId}"]`);
        const textarea = stepEl?.querySelector("textarea") as HTMLTextAreaElement | null;
        if (textarea) {
            focusTextareaAtCaretContext(textarea, caretCtx, true);
        }
    }

    function handleMarkdownPreviewClick(
        e: MouseEvent,
        rawText: string,
        stepId?: string
    ) {
        if (!stepId) return;
        const target = e.target as HTMLElement | null;
        if (target?.closest("a")) return;
        if (shouldIgnoreClick(e)) return;
        const previewEl = e.currentTarget as HTMLElement;
        const caretCtx = capturePreviewClickCaret(previewEl, rawText, e);
        void startEditingStep(stepId, caretCtx);
    }

    function handleStepItemClick(e: MouseEvent, stepId?: string) {
        if (!stepId) return;
        const step = steps.find((s) => s.id === stepId);
        if (!step) return;

        if (isStepCollapsed(step, expandedStepIds, collapseCompletedSteps, true)) {
            expandedStepIds.add(stepId);
            expandedStepIds = new Set(expandedStepIds);
            steps = [...steps];
            void startEditingStep(stepId);
            return;
        }

        const target = e.target as HTMLElement | null;
        if (!target) return;
        if (target.closest(".fluent-md-live-editor")) return;
        const containerEl = e.currentTarget as HTMLElement;
        const textarea = containerEl.querySelector("textarea") as HTMLTextAreaElement | null;
        if (target === textarea) return;
        if (shouldIgnoreClick(e)) return;
        if (target.closest('.step-left-controls, .step-right-controls, .delete-step, .step-collapse-btn, .task-image-thumbnail, .task-img-strip-actions, button, [role="button"], a')) {
            return;
        }

        const activeLive = stepLiveEditors[stepId];
        if (enableMarkdownRendering && editingStepId === stepId && activeLive) {
            const rect = activeLive.getHostRect();
            activeLive.focusAtEdge(!(rect && e.clientX < rect.left));
            return;
        }
        if (!textarea) {
            const previewEl = containerEl.querySelector(".detail-step-md-preview") as HTMLElement | null;
            const caretCtx = previewEl ? capturePreviewClickCaret(previewEl, step.text || "", e) : null;
            void startEditingStep(stepId, caretCtx);
            return;
        }
        textarea.focus();
        const rect = textarea.getBoundingClientRect();
        if (e.clientX < rect.left) {
            textarea.setSelectionRange(0, 0);
        } else {
            const len = textarea.value.length;
            textarea.setSelectionRange(len, len);
        }
    }

    function handleAddCardClick(e: MouseEvent) {
        const target = e.target as HTMLElement | null;
        if (!target || target === addStepInputEl) return;
        if (shouldIgnoreClick(e)) return;
        if (target.closest('.task-image-thumbnail, .task-img-strip-actions, button, [role="button"]')) return;
        addStepInputEl?.focus();
    }

    async function attachImageFilesToStepOrDraft(files: File[], targetStepId?: string | null) {
        for (const file of files) {
            const savedPath = await onSaveStepImage(file, categoryFilepath);
            if (!savedPath) continue;
            const resolvedId = targetStepId ?? focusedStepId;
            if (resolvedId && resolvedId !== "__new__") {
                const targetStep = steps.find((s) => s.id === resolvedId);
                if (targetStep) {
                    targetStep.images = [...(targetStep.images || []), savedPath];
                    steps = [...steps];
                    scheduleSave();
                    continue;
                }
            }
            newStepImages = [...newStepImages, savedPath];
        }
    }

    function handleInlinePaste(e: ClipboardEvent) {
        const files = getImagesFromClipboard(e);
        if (!files || files.length === 0) return;
        e.preventDefault();
        e.stopPropagation();
        void attachImageFilesToStepOrDraft(files, focusedStepId);
    }

    function handleInlineDrop(e: DragEvent) {
        const files = e.dataTransfer?.files;
        if (!files || files.length === 0) return;
        const imgFiles: File[] = [];
        for (let i = 0; i < files.length; i++) {
            if (files[i].type.startsWith("image/")) {
                imgFiles.push(files[i]);
            }
        }
        if (imgFiles.length === 0) return;
        e.preventDefault();
        e.stopPropagation();

        const targetEl = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>(".inline-step-item[data-step-id]") : null;
        const dropStepId = targetEl?.dataset.stepId ?? null;
        void attachImageFilesToStepOrDraft(imgFiles, dropStepId);
    }

    onMount(() => {
        const handleWheelDuringDnd = (e: WheelEvent) => {
            if (!isDraggingSteps) return;
            const scroller = findScrollableAncestor(stepsListEl);
            if (!scroller) return;
            const rect = scroller.getBoundingClientRect();
            if (
                e.clientX >= rect.left &&
                e.clientX <= rect.right &&
                e.clientY >= rect.top &&
                e.clientY <= rect.bottom
            ) {
                e.preventDefault();
                e.stopPropagation();
                const delta = e.deltaMode === 1 ? e.deltaY * 24 : (e.deltaMode === 2 ? e.deltaY * window.innerHeight : e.deltaY);
                scroller.scrollTop += delta;
            }
        };
        window.addEventListener("wheel", handleWheelDuringDnd, { capture: true, passive: false });
        return () => {
            window.removeEventListener("wheel", handleWheelDuringDnd, { capture: true });
        };
    });

    onDestroy(() => {
        stepDnd.destroy();
        if (saveTimeout !== null) {
            window.clearTimeout(saveTimeout);
            saveTimeout = null;
            void persistSteps();
        }
        if (newStepImages.length > 0) {
            const orphanDrafts = [...newStepImages];
            newStepImages = [];
            for (const img of orphanDrafts) {
                void onCleanupOrphanImage(img);
            }
        }
    });
</script>

<!-- svelte-ignore a11y-no-static-element-interactions -->
<!-- svelte-ignore a11y-click-events-have-key-events -->
<div
    class="task-inline-steps"
    class:is-center-aligned={centerAlignTasks}
    on:pointerdown|stopPropagation={(e) => {
        mouseDownPos = { x: e.clientX, y: e.clientY };
    }}
    on:mousedown|stopPropagation
    on:click|stopPropagation
    on:keydown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
            e.stopPropagation();
        }
    }}
    on:paste={handleInlinePaste}
    on:dragover={(e) => {
        if (e.dataTransfer?.types?.includes("Files")) {
            e.preventDefault();
            e.stopPropagation();
        }
    }}
    on:drop={handleInlineDrop}
>
    <div class="inline-steps-list" bind:this={stepsListEl}>
        {#if stepDropIndicatorY !== null}
            <div
                class="step-drop-indicator"
                style="transform: translate3d(0, {stepDropIndicatorY}px, 0);"
                aria-hidden="true"
            ></div>
        {/if}

        {#each steps as step (step.id)}
            {@const isCollapsed = isStepCollapsed(step, expandedStepIds, collapseCompletedSteps, true)}
            <!-- svelte-ignore a11y-click-events-have-key-events -->
            <!-- svelte-ignore a11y-no-static-element-interactions -->
            <div
                class="step-item inline-step-item"
                data-step-id={step.id}
                class:is-done={step.done}
                class:is-center-aligned={centerAlignTasks}
                class:is-step-drag-source={draggedStepId === step.id}
                class:is-step-collapsed={isCollapsed}
                on:click|stopPropagation={(e) => handleStepItemClick(e, step.id)}
            >
                <div class="step-left-controls">
                    <span
                        class="step-drag-handle"
                        title="Drag to reorder"
                        on:pointerdown|stopPropagation={(e) => stepDnd.startPointerDown(e, step)}
                    >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                            <circle cx="9" cy="5" r="1.8"/>
                            <circle cx="15" cy="5" r="1.8"/>
                            <circle cx="9" cy="12" r="1.8"/>
                            <circle cx="15" cy="12" r="1.8"/>
                            <circle cx="9" cy="19" r="1.8"/>
                            <circle cx="15" cy="19" r="1.8"/>
                        </svg>
                    </span>

                    <span
                        class="checkbox"
                        on:click|stopPropagation={() => void toggleStepDone(step.id)}
                        role="checkbox"
                        aria-checked={step.done}
                        tabindex="0"
                        on:keydown|stopPropagation={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                void toggleStepDone(step.id);
                            }
                        }}
                    >
                        {#if step.done}
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--todo-accent)" stroke-width="2">
                                <circle cx="12" cy="12" r="10"/>
                                <polyline points="8 12 11 15 16 9"/>
                            </svg>
                        {:else}
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <circle cx="12" cy="12" r="10"/>
                            </svg>
                        {/if}
                    </span>
                </div>

                <div class="step-content-col" class:is-center-aligned={centerAlignTasks} class:is-collapsed={isCollapsed}>
                    {#if isCollapsed}
                        <div class="step-collapsed-row" class:is-center-aligned={centerAlignTasks} title="Click to expand / 点击展开">
                            {#if getStepImages(step).length > 0}
                                <span class="step-collapsed-image-badge" title="{getStepImages(step).length} image(s)">
                                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                        <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
                                        <circle cx="8.5" cy="8.5" r="1.5"/>
                                        <polyline points="21 15 16 10 5 21"/>
                                    </svg>
                                    <span>{getStepImages(step).length}</span>
                                </span>
                            {/if}
                            <span class="step-collapsed-text" class:is-center-aligned={centerAlignTasks}>
                                {getCollapsedStepPreview(step.text) || "Step description..."}
                            </span>
                            <span
                                class="step-collapsed-expand-hint"
                                role="button"
                                tabindex="0"
                                title="Click to expand / 点击展开"
                                on:click|stopPropagation={() => toggleStepCollapse(step.id)}
                                on:keydown|stopPropagation={(e) => {
                                    if (e.key === "Enter" || e.key === " ") {
                                        e.preventDefault();
                                        toggleStepCollapse(step.id);
                                    }
                                }}
                            >
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                    <polyline points="6 9 12 15 18 9"/>
                                </svg>
                            </span>
                        </div>
                    {:else}
                        {#if getStepImages(step).length > 0}
                            <TaskImageStrip
                                images={getStepImages(step)}
                                app={actualApp}
                                size={38}
                                isCenterAligned={centerAlignTasks}
                                onDelete={(imgRef) => void removeImageFromStep(step.id, imgRef)}
                                onCut={(imgRef) => void cutImageFromStep(step.id, imgRef)}
                                onReorder={(newImages) => void reorderImagesInStep(step.id, newImages)}
                                onHover={(imgRef, isHovered) => {
                                    onHoverThumbnail(task, imgRef, isHovered, () => cutImageFromStep(step.id, imgRef));
                                }}
                            />
                        {/if}

                        {#if !enableMarkdownRendering}
                            <div class="detail-text-wrapper detail-step-text-wrapper">
                                <textarea
                                    use:autosize={step.text}
                                    rows="1"
                                    value={step.text}
                                    class:completed={step.done}
                                    class:is-center-aligned={centerAlignTasks}
                                    placeholder="Step text"
                                    on:focus={() => { if (step.id) focusedStepId = step.id; }}
                                    on:input={(e) => handleStepInput(step.id, e.currentTarget.value)}
                                    on:blur={() => handleStepBlur(step.id)}
                                    on:keydown={(e) => handleStepTextareaKeydown(e, step.id)}
                                />
                            </div>
                        {:else if editingStepId === step.id && step.id}
                            <LiveMarkdownEditor
                                bind:this={stepLiveEditors[step.id]}
                                value={step.text}
                                placeholderText="Step text"
                                isCenterAligned={centerAlignTasks}
                                completed={step.done}
                                submitOnEnter={true}
                                extraClass="detail-step-live-editor"
                                onFocus={() => { if (step.id) focusedStepId = step.id; }}
                                onInput={(val) => handleStepInput(step.id, val)}
                                onBlur={() => handleStepBlur(step.id)}
                                onSubmit={() => handleLiveStepEnter(step.id)}
                                onEscape={() => { flushSaveSync(); }}
                            />
                        {:else}
                            <!-- svelte-ignore a11y-click-events-have-key-events -->
                            <!-- svelte-ignore a11y-no-static-element-interactions -->
                            <div
                                class="detail-step-md-preview fluent-md-preview fluent-md-content"
                                class:completed={step.done}
                                class:is-center-aligned={centerAlignTasks}
                                on:click|stopPropagation={(e) => handleMarkdownPreviewClick(e, step.text || "", step.id)}
                            >
                                {#if (step.text || "").trim()}
                                    {@html renderTaskMarkdown(step.text)}
                                {:else}
                                    <span class="fluent-md-empty-placeholder">Step text</span>
                                {/if}
                            </div>
                        {/if}
                    {/if}
                </div>

                <div class="step-right-controls">
                    {#if collapseCompletedSteps && step.done && !isCollapsed}
                        <span
                            class="step-collapse-btn"
                            role="button"
                            tabindex="0"
                            title="Collapse / 折叠成单行"
                            on:click|stopPropagation={() => toggleStepCollapse(step.id)}
                            on:keydown|stopPropagation={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    toggleStepCollapse(step.id);
                                }
                            }}
                        >
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <polyline points="18 15 12 9 6 15"/>
                            </svg>
                        </span>
                    {/if}
                    <span
                        class="delete-step"
                        role="button"
                        tabindex="0"
                        title="Delete step"
                        aria-label="Delete step"
                        on:click|stopPropagation={() => void deleteStep(step.id)}
                        on:keydown|stopPropagation={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                void deleteStep(step.id);
                            }
                        }}
                    >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <line x1="18" y1="6" x2="6" y2="18"/>
                            <line x1="6" y1="6" x2="18" y2="18"/>
                        </svg>
                    </span>
                </div>
            </div>
        {/each}
    </div>

    <!-- Add Step Inline Row -->
    <div
        class="add-step-card inline-add-step-card"
        class:is-center-aligned={centerAlignTasks}
        class:has-draft-step={Boolean(newStepText.trim() || newStepImages.length > 0)}
        on:click|stopPropagation={handleAddCardClick}
    >
        {#if newStepImages.length > 0}
            <TaskImageStrip
                images={newStepImages}
                app={actualApp}
                size={38}
                isCenterAligned={centerAlignTasks}
                onDelete={(imgRef) => void removeNewStepImage(imgRef)}
                onCut={(imgRef) => void cutNewStepImage(imgRef)}
                onReorder={(newImages) => { newStepImages = newImages; }}
                onHover={(imgRef, isHovered) => {
                    onHoverThumbnail(task, imgRef, isHovered, () => cutNewStepImage(imgRef));
                }}
            />
        {/if}
        <div class="add-step-row" class:is-center-aligned={centerAlignTasks}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <line x1="12" y1="5" x2="12" y2="19"/>
                <line x1="5" y1="12" x2="19" y2="12"/>
            </svg>
            <textarea
                bind:this={addStepInputEl}
                use:autosize={newStepText}
                rows="1"
                class="add-step-input"
                class:is-center-aligned={centerAlignTasks}
                placeholder={minimalPlaceholders ? "Add step" : "Add step (Press Enter to add, Shift+Enter for newline, Ctrl+V to paste image)"}
                bind:value={newStepText}
                on:focus={() => { focusedStepId = "__new__"; }}
                on:blur={handleAddInputBlur}
                on:keydown={handleAddInputKeydown}
            />
        </div>
    </div>
</div>
