<script lang="ts">
    import { onMount, onDestroy, tick } from "svelte";
    import { dndzone } from "svelte-dnd-action";
    import { translateFlip } from "../utils/dndUtils";
    import type { TaskItem, TaskStep } from "../types";
    import { EventName } from "../types";
    import { SAVE_DEBOUNCE_MS } from "../constants";
    import { EventBus } from "../EventBus";
    import { autosize } from "../utils/domUtils";
    import {
        capturePreviewClickCaret,
        focusTextareaAtCaretContext,
        type PreviewClickCaretContext,
    } from "../utils/markdownCaretUtils";
    import type { DataService } from "../DataService";
    import { ensureStepIds, persistableSteps, reconcileDndSteps } from "../utils/stepIds";
    import { Logger } from "../Logger";
    import TaskImageThumbnail from "../components/TaskImageThumbnail.svelte";
    import TaskImageStrip from "../components/TaskImageStrip.svelte";
    import LiveMarkdownEditor from "../components/LiveMarkdownEditor.svelte";
    import {
        saveImageAttachment,
        copyImageToClipboard,
        extractImageRefs,
        removeImageRefFromText,
        getImagesFromClipboard,
        isSameImageRef,
        getStepImages,
        removeImageFromStepItem,
        reorderImagesInStepItem,
        cleanupOrphanImageAttachment,
        cleanupOrphanImages,
    } from "../utils/imageAttachmentUtils";
    import type { TrashedImageBackup } from "../types";
    import { t } from "../lang/helpers";
    import { Notice } from "obsidian";
    import { ImagePreviewModal } from "./ImagePreviewModal";
    import { isStepCollapsed, getCollapsedStepPreview, isStepEmpty } from "../utils/taskUtils";
    import { formatTaskAsAiXml } from "../utils/aiExportUtils";
    import { copyTextToClipboard } from "../utils/clipboardUtils";
    import { renderTaskMarkdown } from "../utils/markdownRenderUtils";
    import { resolveTaskLayoutConfig } from "../utils/layoutPresetUtils";

    // =============================================
    // Props
    // =============================================
    export let app: any = undefined;
    export let plugin: any = undefined;
    export let task: TaskItem;
    export let categoryFilepath: string;
    export let dataService: DataService;
    export let closeModal: () => void = () => {};
    export let centerAlignTasks: boolean = false;
    let settingsSnapshot = plugin?.settings;
    $: activeLayoutConfig = resolveTaskLayoutConfig(settingsSnapshot, categoryFilepath).config;
    $: activeApplyLayout = Boolean(activeLayoutConfig.applyToDetailAndSteps);
    $: stepsConstrained = activeApplyLayout && activeLayoutConfig.constrainColumnWidth;
    $: stepsReadingLayout = stepsConstrained && activeLayoutConfig.textAlign === "left";
    $: stepsNoSmartBlocks = activeApplyLayout && activeLayoutConfig.textAlign === "center" && !activeLayoutConfig.smartCenterBlocks;
    $: if (settingsSnapshot !== undefined || categoryFilepath) {
        centerAlignTasks = activeApplyLayout && activeLayoutConfig.textAlign === "center";
    }
    export let showStepsProgressPill: boolean = false;
    export let collapseCompletedSteps: boolean = plugin?.settings?.collapseCompletedSteps ?? true;
    export let minimalPlaceholders: boolean = plugin?.settings?.minimalPlaceholders ?? false;

    // =============================================
    // Local State
    // =============================================
    $: actualApp = app || dataService?.app || plugin?.app || (window as any).app;
    let steps: TaskStep[] = task.steps ? ensureStepIds(task.id, task.steps) : [];
    let expandedStepIds: Set<string> = new Set();
    let newStepText: string = "";
    let newStepImages: string[] = [];
    let focusedStepId: string | null = null;
    let editingStepId: string | null = null;
    let enableMarkdownRendering: boolean = plugin?.settings?.enableMarkdownRendering ?? true;
    let hoveredImageRef: { imageRef: string; stepId?: string; isNewDraft?: boolean } | null = null;
    let addInputEl: HTMLTextAreaElement;
    let modalBodyEl: HTMLElement;
    let saveTimeout: any = null;
    let isDraggingSteps: boolean = false;
    let preDndSteps: TaskStep[] = [];
    const DND_FLIP_DURATION = 150;

    // In-Modal Search (Ctrl+F) State
    interface SearchMatch {
        id: string;
        globalIndex: number;
        stepId: string;
        stepIndex: number;
        start: number;
        end: number;
        text: string;
    }
    let showSearchBar: boolean = false;
    let searchQuery: string = "";
    let searchInputEl: HTMLInputElement;
    let allMatches: SearchMatch[] = [];
    let activeMatchIndex: number = -1;

    // =============================================
    // In-Modal Search (Ctrl+F) Methods
    // =============================================
    function escapeHtml(str: string): string {
        return str
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    function updateSearchMatches() {
        allMatches = [];
        const query = searchQuery.trim().toLowerCase();
        if (!query) {
            activeMatchIndex = -1;
            return;
        }

        let globalCounter = 0;
        for (let sIdx = 0; sIdx < steps.length; sIdx++) {
            const step = steps[sIdx];
            const text = step.text || "";
            const lowerText = text.toLowerCase();
            let matchIndexInStep = 0;
            let startIndex = 0;

            while (startIndex < lowerText.length) {
                const foundIdx = lowerText.indexOf(query, startIndex);
                if (foundIdx === -1) break;

                allMatches.push({
                    id: `${step.id}-m-${matchIndexInStep}`,
                    globalIndex: globalCounter++,
                    stepId: step.id || `step-${sIdx}`,
                    stepIndex: sIdx,
                    start: foundIdx,
                    end: foundIdx + query.length,
                    text: text.substring(foundIdx, foundIdx + query.length),
                });

                matchIndexInStep++;
                startIndex = foundIdx + Math.max(1, query.length);
            }
        }

        if (allMatches.length > 0) {
            if (activeMatchIndex >= allMatches.length || activeMatchIndex < 0) {
                activeMatchIndex = 0;
            }
        } else {
            activeMatchIndex = -1;
        }
    }

    async function scrollToActiveMatch() {
        await tick();
        if (activeMatchIndex < 0 || activeMatchIndex >= allMatches.length) return;
        const currentMatch = allMatches[activeMatchIndex];
        if (!currentMatch) return;

        if (currentMatch.stepId && !expandedStepIds.has(currentMatch.stepId)) {
            expandedStepIds.add(currentMatch.stepId);
            expandedStepIds = new Set(expandedStepIds);
            steps = [...steps];
            await tick();
        }

        const markEl = modalBodyEl?.querySelector(`#step-search-mark-${currentMatch.globalIndex}`) as HTMLElement;
        if (markEl && modalBodyEl) {
            const containerRect = modalBodyEl.getBoundingClientRect();
            const markRect = markEl.getBoundingClientRect();
            const markCenterFromContainerTop = (markRect.top - containerRect.top) + (markRect.height / 2);
            const targetScrollTop = modalBodyEl.scrollTop + markCenterFromContainerTop - (containerRect.height / 2);
            modalBodyEl.scrollTo({ top: Math.max(0, targetScrollTop), behavior: "smooth" });
        }
    }

    function focusSearchInput() {
        if (searchInputEl) {
            searchInputEl.focus();
            searchInputEl.select();
        }
        requestAnimationFrame(() => {
            if (searchInputEl) {
                searchInputEl.focus();
                searchInputEl.select();
            }
        });
        setTimeout(() => {
            if (searchInputEl) {
                searchInputEl.focus();
                searchInputEl.select();
            }
        }, 30);
        setTimeout(() => {
            if (searchInputEl) {
                searchInputEl.focus();
                searchInputEl.select();
            }
        }, 100);
    }

    async function openSearch() {
        showSearchBar = true;
        await tick();
        focusSearchInput();
        updateSearchMatches();
        if (allMatches.length > 0) {
            void scrollToActiveMatch();
        }
        focusSearchInput();
    }

    function closeSearch() {
        showSearchBar = false;
        searchQuery = "";
        allMatches = [];
        activeMatchIndex = -1;
    }

    function nextMatch() {
        if (allMatches.length === 0) return;
        activeMatchIndex = (activeMatchIndex + 1) % allMatches.length;
        void scrollToActiveMatch();
    }

    function prevMatch() {
        if (allMatches.length === 0) return;
        activeMatchIndex = (activeMatchIndex - 1 + allMatches.length) % allMatches.length;
        void scrollToActiveMatch();
    }

    function handleSearchInput() {
        updateSearchMatches();
        if (allMatches.length > 0) {
            void scrollToActiveMatch();
        }
    }

    function handleSearchKeydown(e: KeyboardEvent) {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter") {
            e.preventDefault();
            if (e.shiftKey) {
                prevMatch();
            } else {
                nextMatch();
            }
        } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            closeSearch();
        }
    }

    function renderHighlightedText(text: string, stepId: string | undefined, query: string, currentActiveIdx: number): string {
        if (!text) return "";
        const trimmedQuery = query.trim();
        if (!trimmedQuery) return escapeHtml(text);

        const stepMatches = allMatches.filter(m => m.stepId === stepId);
        if (stepMatches.length === 0) {
            return escapeHtml(text);
        }

        let html = "";
        let lastIdx = 0;

        for (const match of stepMatches) {
            if (match.start > lastIdx) {
                html += escapeHtml(text.substring(lastIdx, match.start));
            }
            const isActive = match.globalIndex === currentActiveIdx;
            const matchedChunk = text.substring(match.start, match.end);
            html += `<mark class="task-steps-search-mark ${isActive ? 'is-active' : ''}" id="step-search-mark-${match.globalIndex}">${escapeHtml(matchedChunk)}</mark>`;
            lastIdx = match.end;
        }

        if (lastIdx < text.length) {
            html += escapeHtml(text.substring(lastIdx));
        }

        if (text.endsWith("\n")) {
            html += "\n&nbsp;";
        }

        return html;
    }

    $: completedCount = steps.filter(s => s.done).length;
    $: totalCount = steps.length;
    $: progressPercent = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

    // =============================================
    // Persistence
    // =============================================
    async function persistTask(): Promise<TrashedImageBackup[]> {
        if (saveTimeout) {
            window.clearTimeout(saveTimeout);
            saveTimeout = null;
        }
        if (!task || !categoryFilepath || isDraggingSteps) return [];
        task.steps = persistableSteps(steps);
        const trashedImages = await dataService.updateTask(categoryFilepath, task);
        EventBus.emit(EventName.TASK_UPDATED, { task, categoryFilepath, source: "steps-modal" });
        return trashedImages;
    }

    function scheduleSave() {
        if (isDraggingSteps) {
            void Logger.log(`[DND Modal] scheduleSave suppressed during active drag`);
            return;
        }
        if (saveTimeout) window.clearTimeout(saveTimeout);
        saveTimeout = window.setTimeout(async () => {
            await persistTask();
        }, SAVE_DEBOUNCE_MS);
    }

    function commitDraftStep(): boolean {
        const trimmed = newStepText.trim();
        if (!trimmed && newStepImages.length === 0 || !task) return false;
        const newStep: TaskStep = {
            id: `${task.id}-step-${Date.now()}-${steps.length}`,
            text: trimmed,
            done: false,
            ...(newStepImages.length > 0 ? { images: [...newStepImages] } : {})
        };
        steps = [...steps, newStep];
        newStepText = "";
        newStepImages = [];
        return true;
    }

    export function flushSaveSync() {
        commitDraftStep();
        if (saveTimeout) {
            window.clearTimeout(saveTimeout);
            saveTimeout = null;
        }
        if (!task || !categoryFilepath || isDraggingSteps) return;
        task.steps = persistableSteps(steps);
        void dataService.updateTask(categoryFilepath, task);
        EventBus.emit(EventName.TASK_UPDATED, { task, categoryFilepath, source: "steps-modal" });
    }

    // =============================================
    // Step Actions & Drag-and-Drop
    // =============================================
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

    async function toggleStep(stepId?: string) {
        if (!stepId) return;
        const step = steps.find(s => s.id === stepId);
        if (!step) return;
        step.done = !step.done;
        if (expandedStepIds.has(stepId)) {
            expandedStepIds.delete(stepId);
            expandedStepIds = new Set(expandedStepIds);
        }
        steps = [...steps];
        await persistTask();
    }

    function handleStepInput(stepId: string | undefined, newText: string) {
        if (!stepId) return;
        const step = steps.find(s => s.id === stepId);
        if (!step) return;
        step.text = newText;
        if (showSearchBar && searchQuery.trim()) {
            updateSearchMatches();
        }
        scheduleSave();
    }

    async function deleteStep(stepId?: string) {
        if (!stepId || !task) return;
        if (focusedStepId === stepId) {
            focusedStepId = null;
        }
        const index = steps.findIndex(s => s.id === stepId);
        if (index === -1) return;
        const deletedStep = { ...steps[index] };
        steps = steps.filter(s => s.id !== stepId);
        if (showSearchBar && searchQuery.trim()) {
            updateSearchMatches();
        }
        void Logger.log(`[DND Modal] Deleted step: taskId=${task.id}, stepId=${stepId}, text="${deletedStep.text}", remaining=${steps.length}`);
        console.log(`[FluentTasks Modal] Deleted step: taskId=${task.id}, stepId=${stepId}, remaining=${steps.length}`);
        const trashedImages = await persistTask();
        EventBus.emit(EventName.STEP_DELETED, {
            taskId: task.id,
            categoryFilepath,
            step: deletedStep,
            index,
            trashedImages,
        });
    }

    function handleDndConsider(e: CustomEvent<{ items: TaskStep[]; info: any }>) {
        if (!task) return;
        const trigger = e.detail.info?.trigger || "unknown";
        const incoming = e.detail.items || [];

        if (!isDraggingSteps) {
            isDraggingSteps = true;
            preDndSteps = steps ? steps.map(s => ({ ...s })) : [];
            if (saveTimeout) {
                window.clearTimeout(saveTimeout);
                saveTimeout = null;
            }
            void Logger.log(`[DND Modal] Drag started: taskId="${task.id}", preCount=${preDndSteps.length}, trigger=${trigger}`, {
                stepIds: preDndSteps.map(s => s.id)
            });
            console.log(`[FluentTasks DND Modal] Drag started: taskId=${task.id}, count=${preDndSteps.length}, trigger=${trigger}`);
        }

        void Logger.log(`[DND Modal] Consider: trigger=${trigger}, incomingCount=${incoming.length}`);
        steps = incoming;
    }

    async function handleDndFinalize(e: CustomEvent<{ items: TaskStep[]; info: any }>) {
        if (!task) return;
        const trigger = e.detail.info?.trigger || "unknown";
        const incoming = e.detail.items || [];

        void Logger.log(`[DND Modal] Finalize initiated: trigger=${trigger}, incomingCount=${incoming.length}, preCount=${preDndSteps.length}`);
        console.log(`[FluentTasks DND Modal] Finalize: trigger=${trigger}, incoming=${incoming.length}, preCount=${preDndSteps.length}`);

        const safeSteps = reconcileDndSteps(preDndSteps, incoming, trigger);
        steps = safeSteps;
        isDraggingSteps = false;
        preDndSteps = [];

        void Logger.log(`[DND Modal] Finalize completed: finalCount=${safeSteps.length}, stepIds=${safeSteps.map(s => s.id).join(",")}`);
        await persistTask();
    }

    function hasActiveTextSelection(): boolean {
        const active = document.activeElement;
        if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
            if (typeof active.selectionStart === "number" && typeof active.selectionEnd === "number") {
                if (active.selectionStart !== active.selectionEnd) return true;
            }
        }
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
            return true;
        }
        return false;
    }

    function getStepImages(step: TaskStep): string[] {
        const fromArray = step.images || [];
        const fromText = extractImageRefs(step.text);
        const combined = [...fromArray];
        for (const ref of fromText) {
            if (!combined.some(existing => isSameImageRef(existing, ref))) {
                combined.push(ref);
            }
        }
        return combined;
    }

    function isStepEmpty(step: TaskStep): boolean {
        const hasText = !!step.text && step.text.trim().length > 0;
        const hasImages = getStepImages(step).length > 0;
        return !hasText && !hasImages;
    }

    async function removeImageFromStep(stepId: string | undefined, imageRef: string) {
        if (!stepId) return;
        const step = steps.find(s => s.id === stepId);
        if (!step) return;
        removeImageFromStepItem(step, imageRef);
        if (isStepEmpty(step)) {
            await deleteStep(stepId);
            return;
        }
        steps = [...steps];
        await persistTask();
    }

    async function removeNewStepImage(imageRef: string) {
        newStepImages = newStepImages.filter(img => !isSameImageRef(img, imageRef));
        if (actualApp && dataService) {
            await cleanupOrphanImageAttachment(imageRef, actualApp, dataService);
        }
    }

    async function reorderImagesInStep(stepId: string | undefined, newImages: string[]) {
        if (!stepId) return;
        const step = steps.find(s => s.id === stepId);
        if (!step) return;
        reorderImagesInStepItem(step, newImages);
        steps = [...steps];
        await persistTask();
    }

    async function handleCutHoveredImage() {
        if (!hoveredImageRef || !actualApp) return;
        const { imageRef, stepId, isNewDraft } = hoveredImageRef;
        await copyImageToClipboard(imageRef, actualApp, t("image_cut") || "Image cut to clipboard / 图片已剪切至剪贴板");
        if (isNewDraft) {
            await removeNewStepImage(imageRef);
        } else if (stepId) {
            await removeImageFromStep(stepId, imageRef);
        }
        hoveredImageRef = null;
    }

    async function handleCopyHoveredImage() {
        if (!hoveredImageRef || !actualApp) return;
        await copyImageToClipboard(hoveredImageRef.imageRef, actualApp, t("image_copied") || "Image copied to clipboard / 图片已复制到剪贴板");
    }

    function handlePaste(e: ClipboardEvent) {
        if (!actualApp) return;
        const files = getImagesFromClipboard(e);
        if (!files || files.length === 0) return;

        e.preventDefault();
        e.stopPropagation();

        void (async () => {
            for (const file of files) {
                const savedPath = await saveImageAttachment(file, actualApp, categoryFilepath);
                if (!savedPath) continue;

                if (focusedStepId && focusedStepId !== "__new__") {
                    const targetStep = steps.find(s => s.id === focusedStepId);
                    if (targetStep) {
                        targetStep.images = [...(targetStep.images || []), savedPath];
                        steps = [...steps];
                        scheduleSave();
                        continue;
                    }
                }
                newStepImages = [...newStepImages, savedPath];
            }
        })();
    }

    function handleDragOver(e: DragEvent) {
        if (e.dataTransfer?.types?.includes("Files")) {
            e.preventDefault();
        }
    }

    async function handleDrop(e: DragEvent) {
        if (!actualApp) return;
        const dataTransfer = e.dataTransfer;
        if (!dataTransfer || !dataTransfer.files || dataTransfer.files.length === 0) return;
        const imgFiles: File[] = [];
        for (let i = 0; i < dataTransfer.files.length; i++) {
            if (dataTransfer.files[i].type.startsWith("image/")) {
                imgFiles.push(dataTransfer.files[i]);
            }
        }
        if (imgFiles.length === 0) return;

        e.preventDefault();
        e.stopPropagation();

        for (const file of imgFiles) {
            const savedPath = await saveImageAttachment(file, actualApp, categoryFilepath);
            if (!savedPath) continue;
            if (focusedStepId && focusedStepId !== "__new__") {
                const targetStep = steps.find(s => s.id === focusedStepId);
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

    async function addStep() {
        if (!commitDraftStep()) return;
        if (showSearchBar && searchQuery.trim()) {
            updateSearchMatches();
        }
        void Logger.log(`[DND Modal] Added step: taskId=${task.id}, stepsCount=${steps.length}`);
        console.log(`[FluentTasks Modal] Added step: taskId=${task.id}, total=${steps.length}`);
        await persistTask();
        await tick();
        addInputEl?.focus();
        modalBodyEl?.scrollTo({ top: modalBodyEl.scrollHeight, behavior: 'smooth' });
    }

    let stepLiveEditors: Record<string, LiveMarkdownEditor | null> = {};

    function handleStepBlur(stepId?: string) {
        if (stepId && editingStepId === stepId) {
            editingStepId = null;
        }
        if (stepId) {
            const step = steps.find(s => s.id === stepId);
            if (step && isStepEmpty(step)) {
                void deleteStep(stepId);
                return;
            }
        }
        flushSaveSync();
    }

    function handleLiveStepEnter(stepId?: string) {
        if (!stepId) return;
        const step = steps.find(s => s.id === stepId);
        if (step && isStepEmpty(step)) {
            void deleteStep(stepId);
            return;
        }
        stepLiveEditors[stepId]?.blur();
    }

    function handleStepKeydown(e: KeyboardEvent, stepId?: string) {
        if (!stepId || e.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter" && !e.shiftKey) {
            const step = steps.find(s => s.id === stepId);
            if (step && isStepEmpty(step)) {
                e.preventDefault();
                e.stopPropagation();
                void deleteStep(stepId);
                return;
            }

            e.preventDefault();
            (e.currentTarget as HTMLElement).blur();
        } else if (e.key === "Escape") {
            flushSaveSync();
        }
    }

    function handleStepInputBlur() {
        if (newStepText.trim() || newStepImages.length > 0) {
            commitDraftStep();
            flushSaveSync();
        }
    }

    function handleAddInputKeydown(e: KeyboardEvent) {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            void addStep();
        } else if (e.key === "Escape") {
            if (newStepText.trim() || newStepImages.length > 0) {
                commitDraftStep();
                flushSaveSync();
            }
        }
    }

    function handleClose() {
        if (!commitDraftStep() && newStepImages.length > 0 && actualApp && dataService) {
            const draftImages = [...newStepImages];
            newStepImages = [];
            void cleanupOrphanImages(draftImages, actualApp, dataService);
        }
        steps = steps.filter(s => !isStepEmpty(s));
        flushSaveSync();
        closeModal();
    }

    let isMouseDownOnInput = false;
    let mouseDownPos: { x: number; y: number } | null = null;
    let globalMouseUpTimeout: any = null;

    function handleGlobalMouseDown(e: MouseEvent) {
        const target = e.target as HTMLElement | null;
        isMouseDownOnInput = !!(target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT"));
        mouseDownPos = { x: e.clientX, y: e.clientY };
    }

    function handleGlobalMouseUp() {
        if (globalMouseUpTimeout) clearTimeout(globalMouseUpTimeout);
        globalMouseUpTimeout = setTimeout(() => {
            isMouseDownOnInput = false;
            mouseDownPos = null;
        }, 0);
    }

    function handleWindowBlur() {
        isMouseDownOnInput = false;
        mouseDownPos = null;
        if (newStepText.trim() || newStepImages.length > 0) {
            commitDraftStep();
        }
        flushSaveSync();
    }

    function shouldIgnoreContainerClick(e: MouseEvent): boolean {
        if (mouseDownPos && Math.hypot(e.clientX - mouseDownPos.x, e.clientY - mouseDownPos.y) > 5) return true;
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return true;
        return false;
    }

    async function startEditingStep(stepId: string, caretCtx?: PreviewClickCaretContext | null) {
        editingStepId = stepId;
        await tick();
        const useLiveEditor = enableMarkdownRendering && !(showSearchBar && searchQuery.trim());
        const liveEditor = useLiveEditor ? stepLiveEditors[stepId] : null;
        if (liveEditor) {
            liveEditor.focusAtCaretContext(caretCtx, true);
            return;
        }
        const stepEl = modalBodyEl?.querySelector(`.steps-modal-item[data-step-id="${stepId}"]`) || document.querySelector(`.steps-modal-item[data-step-id="${stepId}"]`);
        const textarea = stepEl?.querySelector("textarea") as HTMLTextAreaElement | null;
        if (textarea) {
            focusTextareaAtCaretContext(textarea, caretCtx, true);
        }
    }

    function handleMarkdownPreviewClick(
        e: MouseEvent,
        rawText: string,
        startFn: (ctx: PreviewClickCaretContext) => Promise<void> | void
    ) {
        const target = e.target as HTMLElement | null;
        if (target?.closest("a")) return;
        if (shouldIgnoreContainerClick(e)) return;
        const previewEl = e.currentTarget as HTMLElement;
        const caretCtx = capturePreviewClickCaret(previewEl, rawText, e);
        void startFn(caretCtx);
    }

    function handleStepItemClick(e: MouseEvent, stepId?: string) {
        if (!stepId) return;
        const step = steps.find(s => s.id === stepId);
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
        const containerEl = e.currentTarget as HTMLElement;
        if (target.closest(".fluent-md-live-editor")) return;
        const textarea = containerEl.querySelector('textarea') as HTMLTextAreaElement | null;
        if (target === textarea) return;
        if (shouldIgnoreContainerClick(e)) return;
        if (target.closest('.steps-modal-left-controls, .steps-modal-right-controls, .steps-modal-delete-btn, .step-collapse-btn, .task-image-thumbnail, .task-img-strip-actions, button, [role="button"], a')) {
            return;
        }
        const activeLive = stepLiveEditors[stepId];
        if (enableMarkdownRendering && !(showSearchBar && searchQuery.trim()) && editingStepId === stepId && activeLive) {
            const rect = activeLive.getHostRect();
            activeLive.focusAtEdge(!(rect && e.clientX < rect.left));
            return;
        }
        if (!textarea) {
            const previewEl = containerEl.querySelector(".steps-modal-md-preview") as HTMLElement | null;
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

    function handleAddStepCardClick(e: MouseEvent) {
        const target = e.target as HTMLElement | null;
        if (!target || target === addInputEl) return;
        if (shouldIgnoreContainerClick(e)) return;
        if (target.closest('.task-image-thumbnail, .task-img-strip-actions, button, [role="button"]')) {
            return;
        }
        addInputEl?.focus();
    }

    // External disk/AI sync listener
    async function handleExternalTaskUpdate(payload: any) {
        if (!task || !categoryFilepath || isDraggingSteps) return;
        if (payload?.source === "steps-modal") return;
        const isActivelyEditing = () => {
            const active = document.activeElement;
            return Boolean(
                active &&
                (active.tagName === "TEXTAREA" || active.tagName === "INPUT" || active.closest(".fluent-md-live-editor")) &&
                active.closest(".task-steps-modal-container, .task-steps-floating-modal")
            );
        };
        if (!payload.categoryFilepath || payload.categoryFilepath === categoryFilepath) {
            if (payload.task && payload.task.id === task.id) {
                if (isActivelyEditing()) return;
                task = payload.task;
                steps = ensureStepIds(task.id, task.steps || []);
            } else if (payload.isExternal) {
                const tasks = await dataService.getTasks(categoryFilepath);
                const fresh = tasks.find(t => t.id === task.id);
                if (fresh) {
                    if (isActivelyEditing()) return;
                    task = fresh;
                    steps = ensureStepIds(task.id, task.steps || []);
                }
            }
        }
    }

    onMount(() => {
        // Automatically prune any stray empty steps
        if (steps.some(s => isStepEmpty(s))) {
            steps = steps.filter(s => !isStepEmpty(s));
            scheduleSave();
        }

        // Esc guard in capture phase to prevent conflicts with parent modal listeners
        const handleCaptureKeydown = (e: KeyboardEvent) => {
            if (ImagePreviewModal.isImagePreviewActive()) {
                return;
            }

            if (e.key === "Escape") {
                if (showSearchBar) {
                    e.stopPropagation();
                    e.preventDefault();
                    closeSearch();
                    return;
                }
                e.stopPropagation();
                e.preventDefault();
                handleClose();
                return;
            }

            if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
                if (e.key === "f" || e.key === "F") {
                    e.preventDefault();
                    e.stopPropagation();
                    let initialQuery = "";
                    const active = document.activeElement;
                    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
                        if (typeof active.selectionStart === "number" && typeof active.selectionEnd === "number" && active.selectionStart !== active.selectionEnd) {
                            initialQuery = active.value.substring(active.selectionStart, active.selectionEnd).trim();
                        }
                    } else {
                        const sel = window.getSelection();
                        if (sel && !sel.isCollapsed) {
                            initialQuery = sel.toString().trim();
                        }
                    }
                    if (initialQuery) {
                        searchQuery = initialQuery;
                    }
                    void openSearch();
                    return;
                }

                if (hasActiveTextSelection()) return;

                if ((e.key === "c" || e.key === "C") && hoveredImageRef) {
                    e.preventDefault();
                    e.stopPropagation();
                    void handleCopyHoveredImage();
                    return;
                }
                if ((e.key === "x" || e.key === "X") && hoveredImageRef) {
                    e.preventDefault();
                    e.stopPropagation();
                    void handleCutHoveredImage();
                    return;
                }
            }
        };

        const handleWheelDuringDnd = (e: WheelEvent) => {
            if (!isDraggingSteps || !modalBodyEl) return;
            const rect = modalBodyEl.getBoundingClientRect();
            if (
                e.clientX >= rect.left &&
                e.clientX <= rect.right &&
                e.clientY >= rect.top &&
                e.clientY <= rect.bottom
            ) {
                e.preventDefault();
                e.stopPropagation();
                const delta = e.deltaMode === 1 ? e.deltaY * 24 : (e.deltaMode === 2 ? e.deltaY * window.innerHeight : e.deltaY);
                modalBodyEl.scrollTop += delta;
            }
        };
        window.addEventListener("wheel", handleWheelDuringDnd, { capture: true, passive: false });
        window.addEventListener("keydown", handleCaptureKeydown, { capture: true });
        window.addEventListener("paste", handlePaste);
        window.addEventListener("dragover", handleDragOver);
        window.addEventListener("drop", handleDrop);
        window.addEventListener("mousedown", handleGlobalMouseDown, true);
        window.addEventListener("mouseup", handleGlobalMouseUp, true);
        window.addEventListener("blur", handleWindowBlur);
        window.addEventListener("beforeunload", handleBeforeUnload);
        const handleSettingsChanged = (payload?: any) => {
            const nextSettings = payload?.settings || plugin?.settings;
            settingsSnapshot = nextSettings ? { ...nextSettings } : undefined;
            enableMarkdownRendering = payload?.settings?.enableMarkdownRendering ?? plugin?.settings?.enableMarkdownRendering ?? true;
            collapseCompletedSteps = payload?.settings?.collapseCompletedSteps ?? plugin?.settings?.collapseCompletedSteps ?? true;
            minimalPlaceholders = payload?.settings?.minimalPlaceholders ?? plugin?.settings?.minimalPlaceholders ?? false;
            const cfg = resolveTaskLayoutConfig(settingsSnapshot, categoryFilepath).config;
            centerAlignTasks = Boolean(cfg.applyToDetailAndSteps) && cfg.textAlign === "center";
        };

        EventBus.on(EventName.TASK_UPDATED, handleExternalTaskUpdate);
        EventBus.on(EventName.SETTINGS_CHANGED, handleSettingsChanged);

        return () => {
            window.removeEventListener("wheel", handleWheelDuringDnd, { capture: true });
            window.removeEventListener("keydown", handleCaptureKeydown, { capture: true });
            window.removeEventListener("paste", handlePaste);
            window.removeEventListener("dragover", handleDragOver);
            window.removeEventListener("drop", handleDrop);
            window.removeEventListener("mousedown", handleGlobalMouseDown, true);
            window.removeEventListener("mouseup", handleGlobalMouseUp, true);
            window.removeEventListener("blur", handleWindowBlur);
            window.removeEventListener("beforeunload", handleBeforeUnload);
            if (globalMouseUpTimeout) {
                clearTimeout(globalMouseUpTimeout);
                globalMouseUpTimeout = null;
            }
            EventBus.off(EventName.TASK_UPDATED, handleExternalTaskUpdate);
            EventBus.off(EventName.SETTINGS_CHANGED, handleSettingsChanged);
            flushSaveSync();
        };
    });

    let copiedInfoRecently: boolean = false;
    let copiedInfoTimer: ReturnType<typeof setTimeout> | null = null;

    async function copyAllTaskInfo() {
        if (!task) return;

        const formatted = formatTaskAsAiXml(task, { steps });
        if (!formatted) return;

        try {
            const success = await copyTextToClipboard(formatted);
            if (!success) {
                throw new Error("Clipboard copy failed");
            }
            new Notice(t("copy_task_info_success") || "Copied all task info to clipboard / 已复制全部信息至剪贴板");
            copiedInfoRecently = true;
            if (copiedInfoTimer) clearTimeout(copiedInfoTimer);
            copiedInfoTimer = setTimeout(() => {
                copiedInfoRecently = false;
            }, 1500);
        } catch (err) {
            Logger.error("Failed to copy task info to clipboard", err);
            new Notice("Failed to copy / 复制失败");
        }
    }

    function handleBeforeUnload() {
        commitDraftStep();
        flushSaveSync();
    }

    onDestroy(() => {
        commitDraftStep();
        flushSaveSync();
        if (copiedInfoTimer) {
            clearTimeout(copiedInfoTimer);
            copiedInfoTimer = null;
        }
        if (newStepImages.length > 0 && actualApp && dataService) {
            const draftImages = [...newStepImages];
            newStepImages = [];
            void cleanupOrphanImages(draftImages, actualApp, dataService);
        }
        window.removeEventListener("mousedown", handleGlobalMouseDown, true);
        window.removeEventListener("mouseup", handleGlobalMouseUp, true);
        window.removeEventListener("blur", handleWindowBlur);
        window.removeEventListener("beforeunload", handleBeforeUnload);
        if (globalMouseUpTimeout) {
            clearTimeout(globalMouseUpTimeout);
            globalMouseUpTimeout = null;
        }
    });
</script>

<div
    class="task-steps-modal-container"
    class:ft-col-constrained={stepsConstrained}
    class:is-reading-layout={stepsReadingLayout}
    class:is-center-aligned={centerAlignTasks}
    class:ft-no-smart-blocks={stepsNoSmartBlocks}
    style="--ft-col-max-width: {activeLayoutConfig.columnMaxWidth}px;"
>
    <!-- Modal Header -->
    <div class="task-steps-modal-header">
        <div class="task-steps-modal-title-box">
            <svg class="task-steps-header-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--todo-accent)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="9 11 12 14 22 4"/>
                <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>
            </svg>
            <div class="task-steps-modal-title" title={task.title}>{task.title}</div>
        </div>
        <div class="task-steps-modal-header-actions">
            <button
                type="button"
                class="task-steps-header-copy-btn"
                class:copied={copiedInfoRecently}
                title={copiedInfoRecently ? (t("copy_task_info_success") || "Copied all task info to clipboard / 已复制全部信息至剪贴板") : (t("copy_task_info_xml") || "Copy all info for AI (XML format) / 复制全部信息(用于 AI 提示词)")}
                aria-label="Copy all task info"
                on:click={copyAllTaskInfo}
            >
                {#if copiedInfoRecently}
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--todo-accent)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                        <polyline points="20 6 9 17 4 12" />
                    </svg>
                {:else}
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                    </svg>
                {/if}
            </button>
            <button
                type="button"
                class="task-steps-header-search-btn"
                class:is-active={showSearchBar}
                title={showSearchBar ? "Close search (Ctrl+F / Esc)" : "Search steps (Ctrl+F)"}
                aria-label="Search steps"
                on:click={() => {
                    if (showSearchBar) {
                        closeSearch();
                    } else {
                        void openSearch();
                    }
                }}
            >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <circle cx="11" cy="11" r="8"/>
                    <line x1="21" y1="21" x2="16.65" y2="16.65"/>
                </svg>
            </button>
        </div>
    </div>

    <!-- Floating In-Modal Search Bar (Ctrl+F) -->
    {#if showSearchBar}
        <div class="task-steps-search-bar" role="search" aria-label="Search within steps">
            <div class="task-steps-search-input-wrapper">
                <svg class="task-steps-search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <circle cx="11" cy="11" r="8"/>
                    <line x1="21" y1="21" x2="16.65" y2="16.65"/>
                </svg>
                <input
                    type="text"
                    class="task-steps-search-input"
                    placeholder="Search in steps..."
                    bind:this={searchInputEl}
                    bind:value={searchQuery}
                    on:input={handleSearchInput}
                    on:keydown={handleSearchKeydown}
                    aria-label="Search steps"
                />
                {#if searchQuery.trim()}
                    <span class="task-steps-search-count" class:no-match={allMatches.length === 0}>
                        {allMatches.length === 0 ? "0/0" : `${activeMatchIndex + 1}/${allMatches.length}`}
                    </span>
                {/if}
            </div>

            <div class="task-steps-search-actions">
                <button
                    type="button"
                    class="task-steps-search-btn"
                    title="Previous match (Shift+Enter)"
                    aria-label="Previous match"
                    disabled={allMatches.length === 0}
                    on:click={prevMatch}
                >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                        <polyline points="18 15 12 9 6 15"/>
                    </svg>
                </button>
                <button
                    type="button"
                    class="task-steps-search-btn"
                    title="Next match (Enter)"
                    aria-label="Next match"
                    disabled={allMatches.length === 0}
                    on:click={nextMatch}
                >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                        <polyline points="6 9 12 15 18 9"/>
                    </svg>
                </button>
                <button
                    type="button"
                    class="task-steps-search-btn task-steps-search-close-btn"
                    title="Close search (Esc)"
                    aria-label="Close search"
                    on:click={closeSearch}
                >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                        <line x1="18" y1="6" x2="6" y2="18"/>
                        <line x1="6" y1="6" x2="18" y2="18"/>
                    </svg>
                </button>
            </div>
        </div>
    {/if}

    <!-- Progress Track -->
    {#if totalCount > 0}
        <div class="task-steps-progress-track">
            <div class="task-steps-progress-fill" style="width: {progressPercent}%;"></div>
        </div>
    {/if}

    <!-- Modal Scrollable Body -->
    <div class="task-steps-modal-body" bind:this={modalBodyEl}>
        {#if steps.length === 0}
            <div class="task-steps-empty-state">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="var(--todo-text-muted)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="9 11 12 14 22 4"/>
                    <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>
                </svg>
                <p>No subtasks yet. Add one below to break down this task.</p>
            </div>
        {:else}
            <div
                class="task-steps-list"
                use:dndzone={{
                    items: steps,
                    flipDurationMs: DND_FLIP_DURATION,
                    dropAnimationDisabled: true,
                    dropTargetStyle: {},
                    type: 'task-step-' + task.id
                }}
                on:consider={handleDndConsider}
                on:finalize={handleDndFinalize}
            >
                {#each steps as step (step.id)}
                    <!-- svelte-ignore a11y-click-events-have-key-events -->
                    <!-- svelte-ignore a11y-no-static-element-interactions -->
                    <div
                        class="steps-modal-item"
                        data-step-id={step.id}
                        class:is-done={step.done}
                        class:is-center-aligned={centerAlignTasks}
                        class:is-step-collapsed={isStepCollapsed(step, expandedStepIds, collapseCompletedSteps, true)}
                        animate:translateFlip={{ duration: DND_FLIP_DURATION, enabled: isDraggingSteps }}
                        on:click={(e) => handleStepItemClick(e, step.id)}
                    >
                        <div class="steps-modal-left-controls">
                            <!-- Drag handle -->
                            <span class="steps-modal-drag-handle" title="Drag to reorder">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                                    <circle cx="9" cy="5" r="1.8" />
                                    <circle cx="15" cy="5" r="1.8" />
                                    <circle cx="9" cy="12" r="1.8" />
                                    <circle cx="15" cy="12" r="1.8" />
                                    <circle cx="9" cy="19" r="1.8" />
                                    <circle cx="15" cy="19" r="1.8" />
                                </svg>
                            </span>

                            <!-- Checkbox -->
                            <!-- svelte-ignore a11y-click-events-have-key-events -->
                            <span
                                class="steps-modal-checkbox"
                                class:checked={step.done}
                                role="checkbox"
                                aria-checked={step.done}
                                tabindex="0"
                                on:click|stopPropagation={() => toggleStep(step.id)}
                                on:keydown|stopPropagation={(e) => (e.key === "Enter" || e.key === " ") && toggleStep(step.id)}
                                aria-label={step.done ? "Mark step incomplete" : "Mark step complete"}
                            >
                                {#if step.done}
                                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--todo-accent)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                                        <circle cx="12" cy="12" r="10" />
                                        <polyline points="8 12 11 15 16 9" />
                                    </svg>
                                {:else}
                                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                                        <circle cx="12" cy="12" r="10" />
                                    </svg>
                                {/if}
                            </span>
                        </div>

                        {#if isStepCollapsed(step, expandedStepIds, collapseCompletedSteps, true)}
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
                                <span class="step-collapsed-expand-hint"
                                      role="button" tabindex="0"
                                      title="Click to expand / 点击展开"
                                      on:click|stopPropagation={() => toggleStepCollapse(step.id)}
                                      on:keydown|stopPropagation={(e) => e.key === "Enter" && toggleStepCollapse(step.id)}>
                                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                        <polyline points="6 9 12 15 18 9"/>
                                    </svg>
                                </span>
                            </div>
                        {:else}
                            <!-- Multi-line auto-resizing textarea with thumbnail row placed ABOVE the text -->
                            <div class="steps-modal-text-col" class:is-center-aligned={centerAlignTasks}>
                                {#if getStepImages(step).length > 0}
                                    <TaskImageStrip
                                        images={getStepImages(step)}
                                        app={actualApp}
                                        size={44}
                                        isCenterAligned={centerAlignTasks}
                                        onDelete={(imgRef) => removeImageFromStep(step.id, imgRef)}
                                        onCut={(imgRef) => removeImageFromStep(step.id, imgRef)}
                                        onReorder={(newImages) => reorderImagesInStep(step.id, newImages)}
                                        onHover={(imgRef, isHovered) => {
                                            if (isHovered && step.id) {
                                                hoveredImageRef = { imageRef: imgRef, stepId: step.id };
                                            } else if (hoveredImageRef?.imageRef === imgRef) {
                                                hoveredImageRef = null;
                                            }
                                        }}
                                    />
                                {/if}
                                <div class="steps-modal-text-wrapper">
                                    {#if !enableMarkdownRendering || (showSearchBar && searchQuery.trim())}
                                        {#if showSearchBar && searchQuery.trim()}
                                            <div class="steps-modal-text-backdrop" aria-hidden="true">
                                                {@html renderHighlightedText(step.text, step.id, searchQuery, activeMatchIndex)}
                                            </div>
                                        {/if}
                                        <textarea
                                            use:autosize={step.text}
                                            rows="1"
                                            class="steps-modal-textarea"
                                            class:completed={step.done}
                                            value={step.text}
                                            placeholder="Step description..."
                                            on:focus={() => { focusedStepId = step.id || null; }}
                                            on:input={(e) => handleStepInput(step.id, e.currentTarget.value)}
                                            on:blur={() => handleStepBlur(step.id)}
                                            on:keydown={(e) => handleStepKeydown(e, step.id)}
                                        />
                                    {:else if editingStepId === step.id && step.id}
                                        <LiveMarkdownEditor
                                            bind:this={stepLiveEditors[step.id]}
                                            value={step.text}
                                            placeholderText="Step description..."
                                            isCenterAligned={centerAlignTasks}
                                            completed={step.done}
                                            submitOnEnter={true}
                                            extraClass="steps-modal-live-editor"
                                            onFocus={() => { focusedStepId = step.id || null; }}
                                            onInput={(val) => handleStepInput(step.id, val)}
                                            onBlur={() => handleStepBlur(step.id)}
                                            onSubmit={() => handleLiveStepEnter(step.id)}
                                            onEscape={() => { flushSaveSync(); }}
                                        />
                                    {:else}
                                        <!-- svelte-ignore a11y-click-events-have-key-events -->
                                        <!-- svelte-ignore a11y-no-static-element-interactions -->
                                        <div
                                            class="steps-modal-md-preview fluent-md-preview fluent-md-content"
                                            class:completed={step.done}
                                            class:is-center-aligned={centerAlignTasks}
                                            on:click|stopPropagation={(e) => handleMarkdownPreviewClick(e, step.text || "", (ctx) => { if (step.id) void startEditingStep(step.id, ctx); })}
                                        >
                                            {#if (step.text || "").trim()}
                                                {@html renderTaskMarkdown(step.text)}
                                            {:else}
                                                <span class="fluent-md-empty-placeholder">Step description...</span>
                                            {/if}
                                        </div>
                                    {/if}
                                </div>
                            </div>
                        {/if}

                        <!-- Right controls -->
                        <div class="steps-modal-right-controls">
                            {#if collapseCompletedSteps && step.done && !isStepCollapsed(step, expandedStepIds, collapseCompletedSteps, true)}
                                <span class="step-collapse-btn" on:click|stopPropagation={() => toggleStepCollapse(step.id)}
                                      role="button" tabindex="0" title="Collapse / 折叠成单行"
                                      on:keydown|stopPropagation={(e) => e.key === "Enter" && toggleStepCollapse(step.id)}>
                                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                        <polyline points="18 15 12 9 6 15"/>
                                    </svg>
                                </span>
                            {/if}
                            <!-- Delete step button -->
                            <!-- svelte-ignore a11y-click-events-have-key-events -->
                            <span
                                class="steps-modal-delete-btn"
                                role="button"
                                tabindex="0"
                                on:click|stopPropagation={() => deleteStep(step.id)}
                                on:keydown|stopPropagation={(e) => e.key === "Enter" && deleteStep(step.id)}
                                title="Delete step"
                                aria-label="Delete step"
                            >
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                    <line x1="18" y1="6" x2="6" y2="18"/>
                                    <line x1="6" y1="6" x2="18" y2="18"/>
                                </svg>
                            </span>
                        </div>
                    </div>
                {/each}
            </div>
        {/if}

        <!-- Add Step Container -->
        <!-- svelte-ignore a11y-click-events-have-key-events -->
        <!-- svelte-ignore a11y-no-static-element-interactions -->
        <div
            class="steps-modal-add-card"
            class:is-center-aligned={centerAlignTasks}
            class:has-draft-step={Boolean(newStepText.trim() || newStepImages.length > 0)}
            on:click={handleAddStepCardClick}
        >
            {#if newStepImages.length > 0}
                <TaskImageStrip
                    images={newStepImages}
                    app={actualApp}
                    size={44}
                    isCenterAligned={centerAlignTasks}
                    onDelete={(imgRef) => removeNewStepImage(imgRef)}
                    onCut={(imgRef) => removeNewStepImage(imgRef)}
                    onReorder={(newImages) => { newStepImages = newImages; }}
                    onHover={(imgRef, isHovered) => {
                        if (isHovered) {
                            hoveredImageRef = { imageRef: imgRef, isNewDraft: true };
                        } else if (hoveredImageRef?.imageRef === imgRef) {
                            hoveredImageRef = null;
                        }
                    }}
                />
            {/if}
            <div class="steps-modal-add-row" class:is-center-aligned={centerAlignTasks}>
                <span class="steps-modal-add-icon">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                        <line x1="12" y1="5" x2="12" y2="19"/>
                        <line x1="5" y1="12" x2="19" y2="12"/>
                    </svg>
                </span>
                <textarea
                    use:autosize={newStepText}
                    rows="1"
                    class="steps-modal-add-input"
                    placeholder={minimalPlaceholders ? "Add a step..." : "Add a step... (Press Enter to add, Shift+Enter for newline, Ctrl+V to paste image)"}
                    bind:value={newStepText}
                    bind:this={addInputEl}
                    on:focus={() => { focusedStepId = "__new__"; }}
                    on:keydown={handleAddInputKeydown}
                    on:blur={handleStepInputBlur}
                />
                <button
                    type="button"
                    class="steps-modal-add-btn"
                    disabled={!newStepText.trim() && newStepImages.length === 0}
                    on:click={addStep}
                >
                    Add
                </button>
            </div>
        </div>
    </div>

    {#if showStepsProgressPill && totalCount > 0}
        <div class="task-steps-modal-footer">
            <span class="task-steps-progress-pill">
                {completedCount}/{totalCount} {totalCount === 1 ? 'step' : 'steps'} completed
            </span>
        </div>
    {/if}
</div>

<style>
    .steps-modal-left-controls {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
    }

    .steps-modal-text-col {
        flex: 1;
        display: flex;
        flex-direction: column;
        min-width: 0;
        gap: 6px;
    }

    .steps-modal-add-card {
        display: flex;
        flex-direction: column;
        gap: 6px;
        flex-shrink: 0;
    }
</style>
