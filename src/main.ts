/**
 * main.ts
 * Plugin entry point — registers views, commands, and manages plugin lifecycle.
 *
 * Architecture:
 *   Plugin (main.ts)
 *     ├── TaskSidebarViewWrapper (LEFT)  → mounts TaskSidebarView.svelte
 *     ├── TaskMainViewWrapper   (CENTER) → mounts TaskMainView.svelte
 *     └── TaskDetailViewWrapper (RIGHT)  → mounts TaskDetailView.svelte
 *
 * All cross-view communication flows through EventBus.
 * All data I/O flows through DataService.
 */

import { Plugin, ItemView, WorkspaceLeaf, TFile, Scope, App, ViewStateResult, Notice, MarkdownView, type KeymapEventHandler, type ObsidianProtocolData } from "obsidian";
import { VIEW_TYPE_SIDEBAR, VIEW_TYPE_MAIN, VIEW_TYPE_DETAIL, DATA_FOLDER, EventName, type CategoryInfo, type TaskItem, STARRED_CATEGORY_PATH, STARRED_CATEGORY_NAME } from "./types";
import { EventBus } from "./EventBus";
import { Logger } from "./Logger";
import { DataService } from "./DataService";
import { MarkdownParser } from "./MarkdownParser";
import TaskSidebarView from "./TaskSidebarView.svelte";
import TaskMainView from "./TaskMainView.svelte";
import TaskDetailView from "./TaskDetailView.svelte";
import UndoToastContainer from "./UndoToastContainer.svelte";
import HistoryToastContainer from "./components/HistoryToastContainer.svelte";
import { HistoryService } from "./services/HistoryService";
import { FluentTasksSettings, DEFAULT_SETTINGS, FluentTasksSettingTab } from "./settings";
import { TaskSearchModal } from "./TaskSearchModal";
import { QuickTaskModal } from "./modals/QuickTaskModal";
import { QuickListModal } from "./modals/QuickListModal";
import { TaskDetailModal } from "./modals/TaskDetailModal";
import { BackupModal } from "./modals/BackupModal";
import { ColorThemeModal } from "./modals/ColorThemeModal";
import { LayoutModal } from "./modals/LayoutModal";
import { StagedReviewModal } from "./modals/StagedReviewModal";
import { BackupService } from "./services/BackupService";
import { StagingService } from "./services/StagingService";
import { MARKDOWN_COLOR_FIELDS, normalizeHexColor } from "./utils/markdownRenderUtils";
import { resolveActiveLayoutPresetId, resolveTaskLayoutConfig } from "./utils/layoutPresetUtils";
import { DEFAULT_FOLD_ALL_SHORTCUT, toObsidianScopeBinding, type ListFoldState } from "./utils/taskFoldUtils";
import {
    areListDescriptionsEqual,
    getListDescription,
    mergeDiskListDescriptions,
    mergeMigratedListDescriptionPatch,
    mergeSingleListDescriptionPatch,
    normalizeListDescriptionsMap,
    stableStringify,
} from "./utils/listDescriptionUtils";
import { getTodayLocalDateString } from "./utils/timeUtils";
import { t } from "./lang/helpers";
import { LinkedNoteService } from "./services/LinkedNoteService";
import { isQuickListHotkeyAssigned, openHotkeySettingsForQuickList } from "./utils/hotkeyUtils";
import { disableSpellcheck } from "./utils/domUtils";
import { SidebarCoordinator, type ISidebarPluginHost } from "./services/SidebarCoordinator";
import "./styles.css";

// =============================================
// Svelte View Wrappers (Obsidian ItemView → Svelte)
// =============================================

interface TaskSidebarViewComponent extends TaskSidebarView {
    triggerRenameHoveredOrActive: () => boolean;
    locateAndRevealCategory: (filepath: string) => Promise<boolean>;
}

class TaskSidebarViewWrapper extends ItemView {
    private component: TaskSidebarViewComponent | null = null;
    private dataService: DataService;
    private plugin: FluentTasksPlugin;

    constructor(leaf: WorkspaceLeaf, dataService: DataService, plugin: FluentTasksPlugin) {
        super(leaf);
        this.dataService = dataService;
        this.plugin = plugin;

        // Correctly instantiate Scope linked to app.scope
        this.scope = new Scope(this.app.scope);
        this.scope.register([], "F2", (evt) => {
            if (this.component?.triggerRenameHoveredOrActive()) {
                evt.preventDefault();
                return false;
            }
        });
    }

    getViewType(): string { return VIEW_TYPE_SIDEBAR; }
    getDisplayText(): string { return "Fluent Tasks"; }
    getIcon(): string { return "list"; }

    async onOpen(): Promise<void> {
        const container = this.containerEl.children[1] as HTMLElement;
        container.empty();
        disableSpellcheck(container);

        // Native capture-phase keydown listener on the sidebar view container element
        this.containerEl.addEventListener("keydown", (evt: KeyboardEvent) => {
            if (evt.key === "F2") {
                if (this.component?.triggerRenameHoveredOrActive()) {
                    evt.preventDefault();
                    evt.stopPropagation();
                }
            }
        }, true);

        this.component = new TaskSidebarView({
            target: container,
            props: { app: this.app, dataService: this.dataService, plugin: this.plugin },
        }) as unknown as TaskSidebarViewComponent;
    }

    async onClose(): Promise<void> {
        if (this.component) {
            this.component.$destroy();
            this.component = null;
        }
    }

    getComponent(): TaskSidebarViewComponent | null {
        return this.component;
    }
}

interface TaskMainViewComponent extends TaskMainView {
    openHintsModal: () => void;
    showGuidePopover: (e: MouseEvent) => void;
    scheduleHidePopover: () => void;
    getCurrentCategory: () => CategoryInfo | null;
    loadCategory: (cat: CategoryInfo) => Promise<void>;
    navigateBack: () => Promise<boolean>;
    navigateForward: () => Promise<boolean>;
    toggleMultiSelect: () => void;
    openBackupModal: () => void;
    openSearch?: () => void;
    closeSearch?: () => void;
    toggleSearch?: () => void;
    startRenameCategory: () => void;
    cancelRenameCategory: () => void;
    isHoveringOrFocusedCategoryTitle: () => boolean;
    toggleStarByTaskId: (taskId: string) => Promise<void>;
    applySettingsUpdate: (settings?: any) => void;
    foldAllTasks: () => void;
    expandAllTasks: () => void;
    toggleFoldAllTasks: () => void;
    restoreNormalLayout: () => void;
    showListDescriptionPopover: (anchorEl: HTMLElement) => void;
    openListDescriptionModal: () => Promise<void>;
    selectFocusedPillByIndex: (index: number) => boolean;
    focusAddTaskInput: () => boolean;
}

class TaskMainViewWrapper extends ItemView {
    private component: TaskMainViewComponent | null = null;
    private dataService: DataService;
    private plugin: FluentTasksPlugin;
    private headerDescIconEl: HTMLElement | null = null;
    public navigation = true; // Enables Obsidian Leaf Navigation & History tracking

    constructor(leaf: WorkspaceLeaf, dataService: DataService, plugin: FluentTasksPlugin) {
        super(leaf);
        this.navigation = true;
        this.dataService = dataService;
        this.plugin = plugin;

        this.scope = new Scope(this.app.scope);
        this.scope.register(["Mod"], "f", (evt) => {
            if (this.component?.openSearch) {
                this.component.openSearch();
                evt.preventDefault();
                return false;
            }
        });
        this.scope.register([], "F2", (evt) => {
            if (this.component?.isHoveringOrFocusedCategoryTitle?.()) {
                this.component.startRenameCategory?.();
                evt.preventDefault();
                return false;
            }
        });
        this.scope.register(["Alt"], "ArrowLeft", (evt) => {
            if (evt.repeat) return false;
            if (this.component?.navigateBack) {
                void this.component.navigateBack();
                evt.preventDefault();
                return false;
            }
        });
        this.scope.register(["Alt"], "ArrowRight", (evt) => {
            if (evt.repeat) return false;
            if (this.component?.navigateForward) {
                void this.component.navigateForward();
                evt.preventDefault();
                return false;
            }
        });
        for (let digit = 1; digit <= 9; digit++) {
            this.scope.register(["Mod"], String(digit), (evt) => {
                if (evt.repeat) return false;
                if (this.component?.selectFocusedPillByIndex?.(digit - 1)) {
                    evt.preventDefault();
                    return false;
                }
            });
        }
        this.scope.register([], "Tab", (evt) => {
            if (evt.repeat || evt.isComposing || evt.keyCode === 229) return;
            if (this.component?.focusAddTaskInput?.()) {
                evt.preventDefault();
                return false;
            }
        });
    }

    getViewType(): string { return VIEW_TYPE_MAIN; }
    
    getDisplayText(): string {
        const cat = this.component?.getCurrentCategory();
        if (this.plugin?.settings?.showListTitleInHeader && cat?.name) {
            return cat.filepath === STARRED_CATEGORY_PATH ? `★ ${cat.name}` : cat.name;
        }
        return "Tasks";
    }

    getHeaderTitleEl(): HTMLElement | null {
        const leafEl = (this.leaf as any).containerEl as HTMLElement | undefined;
        return ((this as any).titleEl as HTMLElement | null)
            || this.containerEl?.querySelector<HTMLElement>(".view-header-title")
            || ((this.leaf as any).viewHeaderEl?.querySelector(".view-header-title") as HTMLElement | null)
            || leafEl?.querySelector<HTMLElement>(".view-header-title")
            || (this.containerEl?.parentElement?.querySelector<HTMLElement>(".view-header-title") ?? null);
    }

    private removeHeaderDescIcon(): void {
        if (this.headerDescIconEl) {
            this.headerDescIconEl.remove();
            this.headerDescIconEl = null;
        }
    }

    private ensureHeaderDescIconEl(): HTMLElement {
        if (this.headerDescIconEl) return this.headerDescIconEl;
        const iconEl = createSpan({
            cls: "fluent-list-desc-icon is-in-leaf-header",
            attr: {
                role: "button",
                tabindex: "0",
                "aria-label": "List description",
            },
        });

        const svgNS = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(svgNS, "svg");
        svg.setAttribute("width", "13");
        svg.setAttribute("height", "13");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", "currentColor");
        svg.setAttribute("stroke-width", "2");
        svg.setAttribute("stroke-linecap", "round");
        svg.setAttribute("stroke-linejoin", "round");

        const p = document.createElementNS(svgNS, "path");
        p.setAttribute("d", "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z");
        const poly = document.createElementNS(svgNS, "polyline");
        poly.setAttribute("points", "14 2 14 8 20 8");
        const l1 = document.createElementNS(svgNS, "line");
        l1.setAttribute("x1", "16"); l1.setAttribute("y1", "13"); l1.setAttribute("x2", "8"); l1.setAttribute("y2", "13");
        const l2 = document.createElementNS(svgNS, "line");
        l2.setAttribute("x1", "16"); l2.setAttribute("y1", "17"); l2.setAttribute("x2", "8"); l2.setAttribute("y2", "17");
        svg.append(p, poly, l1, l2);
        iconEl.appendChild(svg);

        iconEl.addEventListener("mouseenter", () => {
            this.component?.showListDescriptionPopover?.(iconEl);
        });
        iconEl.addEventListener("mouseleave", () => {
            this.component?.scheduleHidePopover?.();
        });
        iconEl.addEventListener("click", (evt: MouseEvent) => {
            evt.preventDefault();
            evt.stopPropagation();
            this.component?.openListDescriptionModal?.();
        });
        iconEl.addEventListener("keydown", (evt: KeyboardEvent) => {
            if (evt.key === "Enter" || evt.key === " ") {
                evt.preventDefault();
                evt.stopPropagation();
                this.component?.openListDescriptionModal?.();
            }
        });

        this.headerDescIconEl = iconEl;
        return iconEl;
    }

    updateHeaderTitle(): void {
        const enabled = Boolean(this.plugin?.settings?.showListTitleInHeader);
        const leafEl = (this.leaf as any).containerEl as HTMLElement | undefined;
        leafEl?.toggleClass("has-fluent-tasks-header-title", enabled);

        const headerTitleEl = this.getHeaderTitleEl();
        const cat = this.component?.getCurrentCategory();
        if (headerTitleEl) {
            if (enabled && cat?.name) {
                const titleText = cat.filepath === STARRED_CATEGORY_PATH ? `★ ${cat.name}` : cat.name;
                headerTitleEl.textContent = titleText;
                headerTitleEl.setAttribute("title", t("rename_list_tooltip") || "Click to rename list");
                headerTitleEl.setCssStyles({ cursor: "pointer" });
            } else {
                headerTitleEl.textContent = "Tasks";
                headerTitleEl.removeAttribute("title");
                headerTitleEl.setCssStyles({ cursor: "" });
            }
        }

        const desc = getListDescription(this.plugin?.settings?.listDescriptions, cat?.filepath);
        const showHeaderDescIcon = enabled && Boolean(cat?.filepath) && desc.length > 0;
        if (showHeaderDescIcon && headerTitleEl?.parentElement) {
            const iconEl = this.ensureHeaderDescIconEl();
            if (headerTitleEl.nextElementSibling !== iconEl) {
                headerTitleEl.insertAdjacentElement("afterend", iconEl);
            }
        } else {
            this.removeHeaderDescIcon();
        }

        (this.leaf as any).updateHeader?.();
    }

    updateHeaderStyle(): void {
        this.updateHeaderTitle();
    }

    getIcon(): string { return "check-square"; }

    getState(): Record<string, any> {
        const cat = this.component?.getCurrentCategory();
        return {
            categoryFilepath: cat?.filepath || "",
            categoryName: cat?.name || "",
        };
    }

    async setState(state: any, result: ViewStateResult): Promise<void> {
        await super.setState(state, result);
        if (state && state.categoryFilepath) {
            if (state.categoryFilepath === STARRED_CATEGORY_PATH) {
                const cat: CategoryInfo = {
                    id: STARRED_CATEGORY_PATH,
                    type: "category",
                    name: state.categoryName || STARRED_CATEGORY_NAME,
                    filepath: STARRED_CATEGORY_PATH,
                    isSmartList: true,
                };
                if (this.component) {
                    await this.component.loadCategory(cat);
                }
                (this.leaf as any).updateHeader?.();
                EventBus.emit(EventName.CATEGORY_SELECTED, { category: cat, fromHistory: true });
                return;
            }
            const file = this.app.vault.getAbstractFileByPath(state.categoryFilepath);
            if (file && file instanceof TFile) {
                const cat: CategoryInfo = {
                    id: state.categoryFilepath,
                    type: "category",
                    name: state.categoryName || file.basename,
                    filepath: state.categoryFilepath
                };
                if (this.component) {
                    await this.component.loadCategory(cat);
                }
                (this.leaf as any).updateHeader?.();
                // Notify sidebar to highlight restored list without creating recursive history loops
                EventBus.emit(EventName.CATEGORY_SELECTED, { category: cat, fromHistory: true });
            }
        }
    }

    async onOpen(): Promise<void> {
        const container = this.containerEl.children[1] as HTMLElement;
        container.empty();
        disableSpellcheck(container);

        // Native capture-phase keydown listener on the main view container element
        this.containerEl.addEventListener("keydown", (evt: KeyboardEvent) => {
            if (evt.key === "F2") {
                if (this.component?.isHoveringOrFocusedCategoryTitle?.()) {
                    this.component.startRenameCategory?.();
                    evt.preventDefault();
                    evt.stopPropagation();
                }
            }
        }, true);

        this.component = new TaskMainView({
            target: container,
            props: { dataService: this.dataService, plugin: this.plugin },
        }) as unknown as TaskMainViewComponent;

        // Restore initial state if available
        const state = this.getState();
        if (state?.categoryFilepath) {
            if (state.categoryFilepath === STARRED_CATEGORY_PATH) {
                const cat: CategoryInfo = {
                    id: STARRED_CATEGORY_PATH,
                    type: "category",
                    name: state.categoryName || STARRED_CATEGORY_NAME,
                    filepath: STARRED_CATEGORY_PATH,
                    isSmartList: true,
                };
                await this.component.loadCategory(cat);
            } else {
                const file = this.app.vault.getAbstractFileByPath(state.categoryFilepath);
                if (file && file instanceof TFile) {
                    const cat: CategoryInfo = {
                        id: state.categoryFilepath,
                        type: "category",
                        name: state.categoryName || file.basename,
                        filepath: state.categoryFilepath
                    };
                    await this.component.loadCategory(cat);
                }
            }
        }

        this.updateHeaderTitle();
        setTimeout(() => {
            this.updateHeaderTitle();
            const headerTitleEl = this.getHeaderTitleEl();
            if (headerTitleEl && !(headerTitleEl as any).__fluent_click_registered) {
                (headerTitleEl as any).__fluent_click_registered = true;
                this.registerDomEvent(headerTitleEl, "click", () => {
                    if (this.plugin?.settings?.showListTitleInHeader) {
                        this.component?.startRenameCategory?.();
                    }
                });
            }
        }, 50);
    }

    async onClose(): Promise<void> {
        this.removeHeaderDescIcon();
        if (this.component) {
            this.component.$destroy();
            this.component = null;
        }
    }

    /** Expose the inner Svelte component for direct method calls from the plugin */
    getComponent(): TaskMainViewComponent | null {
        return this.component;
    }

    get file(): TFile | null {
        const cat = this.component?.getCurrentCategory();
        if (cat && cat.filepath) {
            const f = this.app.vault.getAbstractFileByPath(cat.filepath);
            if (f instanceof TFile) return f;
        }
        return null;
    }
}

class TaskDetailViewWrapper extends ItemView {
    private component: TaskDetailView | null = null;
    private dataService: DataService;
    private plugin: FluentTasksPlugin;

    constructor(leaf: WorkspaceLeaf, dataService: DataService, plugin: FluentTasksPlugin) {
        super(leaf);
        this.dataService = dataService;
        this.plugin = plugin;
    }

    getViewType(): string { return VIEW_TYPE_DETAIL; }
    getDisplayText(): string { return "Task Details"; }
    getIcon(): string { return "file-text"; }

    async onOpen(): Promise<void> {
        const container = this.containerEl.children[1] as HTMLElement;
        container.empty();
        disableSpellcheck(container);
        this.component = new TaskDetailView({
            target: container,
            props: { dataService: this.dataService, plugin: this.plugin },
        });
    }

    async onClose(): Promise<void> {
        if (this.component) {
            this.component.$destroy();
            this.component = null;
        }
    }

    getComponent(): TaskDetailView | null {
        return this.component;
    }
}

// =============================================
// Plugin
// =============================================

export default class FluentTasksPlugin extends Plugin implements ISidebarPluginHost {
    private dataService!: DataService;
    private ribbonIconEl: HTMLElement | null = null;
    settings: FluentTasksSettings = Object.assign({}, DEFAULT_SETTINGS);
    public activeDetailModal: TaskDetailModal | null = null;
    public lastSelectedTask?: TaskItem;
    public lastSelectedCategoryFilepath?: string;
    public sidebarCoordinator!: SidebarCoordinator;
    private undoContainerEl: HTMLElement | null = null;
    private undoToastComponent: UndoToastContainer | null = null;
    public historyService!: HistoryService;
    public stagingService!: StagingService;
    private activeStagedReviewModal: StagedReviewModal | null = null;
    private historyToastContainerEl: HTMLElement | null = null;
    private historyToastComponent: HistoryToastContainer | null = null;
    private settingsWriteChain: Promise<void> = Promise.resolve();
    private internalSaveInFlightCount: number = 0;
    private lastSavedSettingsSnapshot: string = "";
    private isHandlingExternalSettingsChange: boolean = false;
    private hasLoadedInitialSettings: boolean = false;
    private isPluginUnloaded: boolean = false;
    private markdownFoldScopeHandlers = new Map<Scope, { shortcut: string; handler: KeymapEventHandler }>();

    get isSidebarTemporarilyExpandedForDrag(): boolean {
        return this.sidebarCoordinator?.isSidebarTemporarilyExpandedForDrag ?? false;
    }

    openTaskDetailModal(task?: TaskItem, categoryFilepath?: string): void {
        if (task && categoryFilepath) {
            this.lastSelectedTask = task;
            this.lastSelectedCategoryFilepath = categoryFilepath;
        }

        if (this.activeDetailModal) {
            if (task && categoryFilepath) {
                this.activeDetailModal.loadTask(task, categoryFilepath);
            }
            return;
        }

        const targetTask = task || this.lastSelectedTask;
        const targetPath = categoryFilepath || this.lastSelectedCategoryFilepath;

        this.activeDetailModal = new TaskDetailModal(
            this.app,
            this,
            this.dataService,
            targetTask,
            targetPath
        );
        this.activeDetailModal.open();
    }

    toggleStarOnHoveredTask(): void {
        const hovered = (window as any).__fluent_tasks_hovered_task;
        if (hovered && typeof hovered.toggle === "function") {
            void hovered.toggle();
            return;
        }

        // Fallback: check DOM hover state
        const hoveredTaskEl = document.querySelector(".task-item:hover, .quick-modal-task-item:hover");
        if (hoveredTaskEl) {
            const taskIdAttr = hoveredTaskEl.id || "";
            const taskId = taskIdAttr.replace(/^task-/, "");
            if (taskId) {
                const mainLeaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_MAIN)[0];
                if (mainLeaf && mainLeaf.view instanceof TaskMainViewWrapper) {
                    const comp = mainLeaf.view.getComponent();
                    if (comp?.toggleStarByTaskId) {
                        void comp.toggleStarByTaskId(taskId);
                        return;
                    }
                }
            }
        }
    }

    handleDetailModalModeEnabled(): void {
        this.sidebarCoordinator.handleDetailModalModeEnabled();
    }

    async handleHideLeftSidebarChanged(value: boolean): Promise<void> {
        await this.sidebarCoordinator.handleHideLeftSidebarChanged(value);
    }

    async onload(): Promise<void> {
        // Synchronous initialization before any async awaits
        this.dataService = new DataService(this.app);
        this.stagingService = new StagingService(this.app, this.dataService);
        this.sidebarCoordinator = new SidebarCoordinator(this);
        this.addSettingTab(new FluentTasksSettingTab(this.app, this));

        Logger.init(this.app);
        void Logger.log("Fluent Tasks plugin loading...");

        await this.loadSettings();
        this.applySettings();

        // Register all three view types (must be synchronous, before layout ready)
        this.registerView(VIEW_TYPE_SIDEBAR, (leaf) => new TaskSidebarViewWrapper(leaf, this.dataService, this));
        this.registerView(VIEW_TYPE_MAIN, (leaf) => new TaskMainViewWrapper(leaf, this.dataService, this));
        this.registerView(VIEW_TYPE_DETAIL, (leaf) => new TaskDetailViewWrapper(leaf, this.dataService, this));

        // Register custom URI handler: obsidian://fluent-tasks?vault=...&list=Meta_D (or file=TodoData/Meta_D, task=<id>)
        this.registerObsidianProtocolHandler("fluent-tasks", (params) => {
            void this.handleProtocolOpen(params);
        });

        // Track recent in-app input & window focus/blur so TodoData/*.md opens from internal UI (e.g. Ctrl+Shift+F) stay in Markdown
        const markInAppInput = () => {
            this.lastInAppInputAt = Date.now();
        };
        this.registerDomEvent(window, "pointerdown", markInAppInput, true);
        this.registerDomEvent(window, "click", markInAppInput, true);
        this.registerDomEvent(window, "keydown", markInAppInput, true);
        this.registerDomEvent(window, "blur", () => {
            this.lastWindowBlurAt = Date.now();
        });

        // Mount global Undo Toast container to document.body
        this.undoContainerEl = document.body.createDiv({ cls: "fluent-tasks-undo-root" });
        this.undoToastComponent = new UndoToastContainer({
            target: this.undoContainerEl,
            props: {
                plugin: this,
                dataService: this.dataService,
            },
        });

        // Initialize Action History Service (Undo / Redo) and top-right Toast container
        this.historyService = new HistoryService(this.app, this.dataService, this);
        this.dataService.setHistoryService(this.historyService);

        this.historyToastContainerEl = document.body.createDiv({ cls: "fluent-tasks-history-root" });
        this.historyToastComponent = new HistoryToastContainer({
            target: this.historyToastContainerEl,
        });
        this.historyService.setToastComponent(this.historyToastComponent);

        // Global capture-phase shortcut listener for Ctrl+Z and Ctrl+Y when focused on fluent-tasks
        this.registerDomEvent(window, "keydown", (e: KeyboardEvent) => {
            const isCtrlOrMeta = e.ctrlKey || e.metaKey;
            if (!isCtrlOrMeta || e.altKey) return;

            const isUndo = (e.key === "z" || e.key === "Z") && !e.shiftKey;
            const isRedo = (e.key === "y" || e.key === "Y") || ((e.key === "z" || e.key === "Z") && e.shiftKey);

            if (!isUndo && !isRedo) return;

            if (this.isQuickListModalOpen()) {
                if (!this.isUserActivelyTyping()) {
                    e.preventDefault();
                    e.stopPropagation();
                }
                return;
            }

            if (!this.isFluentTasksFocused()) {
                return;
            }

            if (this.isUserActivelyTyping()) {
                return;
            }

            e.preventDefault();
            e.stopPropagation();

            if (isUndo) {
                void this.historyService.undo();
            } else {
                void this.historyService.redo();
            }
        }, true);

        // Ribbon icon (controlled by hideRibbonIcon setting)
        this.refreshRibbonIcon();

        // Register commands
        this.addCommand({
            id: "open-all-views",
            name: "Open all views",
            callback: () => { void this.activateAllViews(); },
        });

        this.addCommand({
            id: "open-sidebar",
            name: "Open sidebar",
            callback: () => { void this.activateView(VIEW_TYPE_SIDEBAR, "left"); },
        });

        this.addCommand({
            id: "open-main-view",
            name: "Open main view",
            callback: () => { void this.activateView(VIEW_TYPE_MAIN, "center"); },
        });

        this.addCommand({
            id: "open-detail-view",
            name: "Open detail view",
            callback: () => {
                if (this.settings.openDetailInModal) {
                    this.openTaskDetailModal();
                } else {
                    void this.activateView(VIEW_TYPE_DETAIL, "right");
                }
            },
        });

        this.addCommand({
            id: "search-all-tasks",
            name: "Search all tasks",
            callback: () => {
                new TaskSearchModal(this.app, this, this.dataService).open();
            },
        });

        this.addCommand({
            id: "search-current-list",
            name: "Search tasks in current list",
            callback: () => {
                const mainLeaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_MAIN)[0];
                if (mainLeaf && mainLeaf.view instanceof TaskMainViewWrapper) {
                    const comp = mainLeaf.view.getComponent();
                    if (comp?.openSearch) {
                        comp.openSearch();
                        return;
                    }
                }
                let scopePath: string | null = null;
                if (mainLeaf && mainLeaf.view instanceof TaskMainViewWrapper) {
                    const comp = mainLeaf.view.getComponent();
                    const cat = comp?.getCurrentCategory();
                    if (cat) scopePath = cat.filepath;
                }
                new TaskSearchModal(this.app, this, this.dataService, scopePath).open();
            },
        });

        this.addCommand({
            id: "rename-hovered-list-or-group",
            name: "Rename hovered or active list / group (F2)",
            callback: () => {
                const mainLeaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_MAIN);
                for (const leaf of mainLeaves) {
                    if (leaf.view instanceof TaskMainViewWrapper) {
                        const comp = leaf.view.getComponent();
                        if (comp?.isHoveringOrFocusedCategoryTitle?.()) {
                            comp.startRenameCategory?.();
                            return;
                        }
                    }
                }
                const sidebarLeaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_SIDEBAR)[0];
                if (sidebarLeaf && sidebarLeaf.view instanceof TaskSidebarViewWrapper) {
                    sidebarLeaf.view.getComponent()?.triggerRenameHoveredOrActive();
                } else {
                    EventBus.emit(EventName.TRIGGER_SIDEBAR_RENAME, {});
                }
            },
        });

        this.addCommand({
            id: "open-quick-list-modal",
            name: "Open Quick List Modal (List only) (Recommended)",
            callback: () => {
                new QuickListModal(this.app, this, this.dataService).open();
            },
        });

        this.addCommand({
            id: "open-quick-task-modal",
            name: "Open Quick Task Modal (Experimental)",
            callback: () => {
                new QuickTaskModal(this.app, this, this.dataService).open();
            },
        });

        this.addCommand({
            id: "open-backup-modal",
            name: t("cmd_backup_manager"),
            callback: () => {
                new BackupModal(this.app, this, this.dataService).open();
            },
        });

        this.addCommand({
            id: "open-color-theme-modal",
            name: "Open color theme studio",
            callback: () => {
                this.openColorThemeModal();
            },
        });

        this.addCommand({
            id: "open-layout-modal",
            name: "Open layout studio",
            callback: () => {
                this.openLayoutModal(this.lastSelectedCategoryFilepath);
            },
        });

        this.addCommand({
            id: "toggle-task-star-hover",
            name: "Toggle star on hovered task",
            callback: () => {
                this.toggleStarOnHoveredTask();
            },
        });

        this.addCommand({
            id: "navigate-list-back",
            name: "Navigate to previous list (Back)",
            checkCallback: (checking: boolean) => {
                const mainLeaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_MAIN);
                if (mainLeaves.length > 0) {
                    if (!checking) {
                        const comp = (mainLeaves[0].view as any).getComponent?.() as TaskMainViewComponent | undefined;
                        void comp?.navigateBack?.();
                    }
                    return true;
                }
                return false;
            }
        });

        this.addCommand({
            id: "navigate-list-forward",
            name: "Navigate to next list (Forward)",
            checkCallback: (checking: boolean) => {
                const mainLeaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_MAIN);
                if (mainLeaves.length > 0) {
                    if (!checking) {
                        const comp = (mainLeaves[0].view as any).getComponent?.() as TaskMainViewComponent | undefined;
                        void comp?.navigateForward?.();
                    }
                    return true;
                }
                return false;
            }
        });

        this.addCommand({
            id: "undo-action",
            name: "Undo last task action",
            checkCallback: (checking: boolean) => {
                if (checking) return this.isFluentTasksFocused();
                void this.historyService?.undo();
                return true;
            },
        });

        this.addCommand({
            id: "redo-action",
            name: "Redo last task action",
            checkCallback: (checking: boolean) => {
                if (checking) return this.isFluentTasksFocused();
                void this.historyService?.redo();
                return true;
            },
        });

        this.addCommand({
            id: "toggle-task-fold-mode",
            name: "Toggle task fold mode shortcuts",
            callback: async () => {
                this.settings.enableTaskFoldMode = !this.settings.enableTaskFoldMode;
                await this.saveSettings();
            },
        });

        this.addCommand({
            id: "fold-all-tasks",
            name: "Fold all tasks in current list",
            checkCallback: (checking: boolean) => {
                const comp = this.getPrimaryMainViewComponent();
                if (!comp) return false;
                if (!checking) this.runMainViewFoldCommand("fold");
                return true;
            },
        });

        this.addCommand({
            id: "expand-all-tasks",
            name: "Expand all tasks in current list",
            checkCallback: (checking: boolean) => {
                const comp = this.getPrimaryMainViewComponent();
                if (!comp) return false;
                if (!checking) this.runMainViewFoldCommand("expand");
                return true;
            },
        });

        this.addCommand({
            id: "restore-normal-task-layout",
            name: "Restore normal task layout in current list",
            checkCallback: (checking: boolean) => {
                const comp = this.getPrimaryMainViewComponent();
                if (!comp) return false;
                if (!checking) this.runMainViewFoldCommand("restore");
                return true;
            },
        });

        this.addCommand({
            id: "toggle-fold-all-tasks",
            name: "Toggle fold/expand all tasks in current list",
            checkCallback: (checking: boolean) => {
                const comp = this.getPrimaryMainViewComponent();
                if (!comp) return false;
                if (!checking) this.runMainViewFoldCommand("toggle");
                return true;
            },
        });

        this.addCommand({
            id: "toggle-fold-markdown-note",
            name: "Toggle fold/unfold all in current note",
            checkCallback: (checking: boolean) => {
                const mv = this.app.workspace.getActiveViewOfType(MarkdownView);
                if (!mv) return false;
                if (!checking) this.toggleMarkdownNoteFold(mv);
                return true;
            },
        });

        this.addCommand({
            id: "edit-list-description",
            name: "Edit current list description",
            checkCallback: (checking: boolean) => {
                const comp = this.getPrimaryMainViewComponent();
                if (!comp) return false;
                if (!checking) comp.openListDescriptionModal?.();
                return true;
            },
        });

        this.addCommand({
            id: "open-staged-review-modal",
            name: "Review staged AI task changes",
            callback: () => {
                this.openStagedReviewModal();
            },
        });

        // FIX: All workspace/vault operations MUST wait until layout is ready.
        // Running them before this causes silent startup crashes on Obsidian boot.
        this.app.workspace.onLayoutReady(() => {
            void (async () => {
                await this.dataService.ensureDataFolder();

                await this.loadSettings();
                this.applySettings();

                if (this.settings.hideLeftSidebar) {
                    const wasLeftActive = this.isPluginLeftSidebarActive();
                    this.app.workspace.detachLeavesOfType(VIEW_TYPE_SIDEBAR);
                    const leftSplit = this.app.workspace.leftSplit as { collapsed?: boolean; collapse: () => void } | null;
                    if (leftSplit && !leftSplit.collapsed && wasLeftActive) {
                        leftSplit.collapse();
                    }
                }

                // Check and run daily backup if enabled
                await BackupService.checkAndRunDailyBackup(this.app, this);

                // Auto-migrate legacy linked notes (replace taskId frontmatter with title and rename to <Category> <taskId>.md)
                void LinkedNoteService.migrateOldLinkedNotes(this.app, this.dataService).then((res) => {
                    if (res.migratedCount > 0) {
                        void Logger.log(`[LinkedNote] Auto-migrated ${res.migratedCount} legacy linked note(s):`, res.details);
                    }
                });

                // Redirect top-level TodoData list files from raw Markdown view to Fluent Tasks view
                this.registerEvent(
                    this.app.workspace.on("active-leaf-change", (leaf) => {
                        void this.redirectMarkdownCategoryLeaf(leaf);
                    })
                );
                this.registerEvent(
                    this.app.workspace.on("file-open", (file) => {
                        if (!file || !this.isCategoryFile(file.path) || !this.settings.openListFilesInPluginView) {
                            return;
                        }
                        for (const mdLeaf of this.app.workspace.getLeavesOfType("markdown")) {
                            if (mdLeaf.view instanceof MarkdownView && mdLeaf.view.file?.path === file.path) {
                                void this.redirectMarkdownCategoryLeaf(mdLeaf);
                            }
                        }
                    })
                );

                // Register coordinated sidebar events (active-leaf-change, Ctrl+B)
                this.sidebarCoordinator.registerEventListeners(this);

            // Listen for external file modifications (AI, sync, external editors)
            this.registerEvent(
                this.app.vault.on("modify", (file) => {
                    if (!file || !(file instanceof TFile)) return;
                    if (this.isCategoryFile(file.path)) {
                        if (this.dataService.isInternalWrite(file.path)) {
                            return; // Skip self-generated optimistic writes
                        }
                        EventBus.emit(EventName.TASK_UPDATED, {
                            categoryFilepath: file.path,
                            isExternal: true,
                        });
                    } else if (file.path.startsWith(DATA_FOLDER + "/") && file.extension === "md") {
                        if (!this.dataService.isInternalWrite(file.path)) {
                            void LinkedNoteService.syncNotePropertyToTask(this.app, this.dataService, file);
                        }
                    }
                })
            );

            this.registerEvent(
                this.app.metadataCache.on("changed", (file) => {
                    if (file instanceof TFile && file.path.startsWith(DATA_FOLDER + "/") && file.extension === "md" && !this.isCategoryFile(file.path)) {
                        if (!this.dataService.isInternalWrite(file.path)) {
                            void LinkedNoteService.syncNotePropertyToTask(this.app, this.dataService, file);
                        }
                    }
                })
            );

            // Listen for category creation, deletion, and renaming to update commands in real-time
            const handleCategoryVaultChange = (file: any) => {
                if (file && this.isCategoryFile(file.path)) {
                    void this.registerCategoryCommands();
                }
            };
            this.registerEvent(this.app.vault.on("create", handleCategoryVaultChange));
            this.registerEvent(this.app.vault.on("delete", handleCategoryVaultChange));
            this.registerEvent(
                this.app.vault.on("rename", (file, oldPath) => {
                    handleCategoryVaultChange(file);

                    // If a category list file was renamed externally
                    if (this.isCategoryFile(oldPath) && file && this.isCategoryFile(file.path) && !this.dataService.isInternalWrite(file.path)) {
                        void LinkedNoteService.handleCategoryRename(
                            this.app,
                            this.dataService,
                            oldPath,
                            file.path
                        );
                    }

                    // Hot-sync note rename to task if linked
                    if (file instanceof TFile && file.extension === "md") {
                        if (!LinkedNoteService.isInternalRename(oldPath, file.path)) {
                            void LinkedNoteService.syncNoteRenameToTasks(
                                this.app,
                                this.dataService,
                                oldPath,
                                file
                            );
                        }
                    }
                })
            );

            // Manage dynamic opening/closing of the detail view
            EventBus.on(EventName.DETAIL_CLOSE, () => {
                this.app.workspace.detachLeavesOfType(VIEW_TYPE_DETAIL);
            });

            EventBus.on(EventName.CATEGORY_SELECTED, (payload: unknown) => {
                const p = payload as { category?: CategoryInfo; fromHistory?: boolean } | null;
                const category = p?.category;
                if (category) {
                    void (async () => {
                        if (this.settings.openDetailInModal) {
                            if (this.activeDetailModal) {
                                this.activeDetailModal.close();
                            }
                            const wasRightActive = this.isPluginRightSidebarActive();
                            const rightSplit = this.app.workspace.rightSplit as { collapsed?: boolean; collapse: () => void } | null;
                            if (rightSplit && !rightSplit.collapsed && wasRightActive) {
                                rightSplit.collapse();
                            }
                        }

                        const mainLeaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_MAIN);
                        let mainLeaf: WorkspaceLeaf | null = mainLeaves[0] ?? null;

                        if (!mainLeaf) {
                            mainLeaf = await this.activateView(VIEW_TYPE_MAIN, "center");
                        }

                        if (mainLeaf) {
                    if (!p?.fromHistory) {
                        await mainLeaf.setViewState({
                            type: VIEW_TYPE_MAIN,
                            state: {
                                categoryFilepath: category.filepath,
                                categoryName: category.name,
                            },
                            active: true,
                        });
                    } else {
                        // Restore category UI state from history (prevents UI desync on back/forward)
                        const mainComponent = (mainLeaf.view as any).getComponent?.() as TaskMainViewComponent | undefined;
                        if (mainComponent) {
                            const cat: CategoryInfo = {
                                id: category.filepath,
                                type: "category",
                                name: category.name,
                                filepath: category.filepath
                            };
                            await mainComponent.loadCategory(cat);
                        }
                    }
                            void this.app.workspace.revealLeaf(mainLeaf);
                        }
                    })();
                }
            });

            EventBus.on(EventName.CATEGORY_RENAMED, (payload: unknown) => {
                const p = payload as { oldFilepath?: string; category?: CategoryInfo } | null;
                if (!p?.category || !p?.oldFilepath) return;

                void this.migrateCategorySettingsOnRename(p.oldFilepath, p.category.filepath);

                const mainLeaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_MAIN);
                for (const leaf of mainLeaves) {
                    if (leaf.view instanceof TaskMainViewWrapper) {
                        const comp = leaf.view.getComponent();
                        const cur = comp?.getCurrentCategory();
                        if (cur && (cur.filepath === p.oldFilepath || cur.id === p.oldFilepath)) {
                            void leaf.setViewState({
                                type: VIEW_TYPE_MAIN,
                                state: {
                                    categoryFilepath: p.category.filepath,
                                    categoryName: p.category.name,
                                },
                                active: true,
                            });
                            (leaf as any).updateHeader?.();
                        }
                    }
                }
            });

            EventBus.on(EventName.TASK_SELECTED, (payload: unknown) => {
                const p = payload as { task: TaskItem; categoryFilepath: string; skipModal?: boolean } | null;
                if (!p) return;
                this.lastSelectedTask = p.task;
                this.lastSelectedCategoryFilepath = p.categoryFilepath;

                void (async () => {
                    if (this.settings.openDetailInModal) {
                        if (p.skipModal) {
                            if (this.activeDetailModal) {
                                this.activeDetailModal.loadTask(p.task, p.categoryFilepath);
                            }
                            return;
                        }
                        const wasRightActive = this.isPluginRightSidebarActive();
                        const rightSplit = this.app.workspace.rightSplit as { collapsed?: boolean; collapse: () => void } | null;
                        if (rightSplit && !rightSplit.collapsed && wasRightActive) {
                            rightSplit.collapse();
                        }
                        this.openTaskDetailModal(p.task, p.categoryFilepath);
                        return;
                    }

                    // If user is currently editing an external file (e.g. Markdown note) and not on Fluent Tasks,
                    // update task in the background without popping open or expanding the right sidebar
                    if (!this.isPluginPageActive()) {
                        const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_DETAIL);
                        if (leaves.length > 0 && leaves[0].view instanceof TaskDetailViewWrapper) {
                            leaves[0].view.getComponent()?.loadTask(p.task, p.categoryFilepath);
                        }
                        return;
                    }

                    const leaf = await this.activateView(VIEW_TYPE_DETAIL, "right");
                    if (leaf && leaf.view instanceof TaskDetailViewWrapper) {
                        const comp = leaf.view.getComponent();
                        if (comp) {
                            comp.loadTask(p.task, p.categoryFilepath);
                        }
                    }
                })();
            });

            // Automatically open views on startup if not already open
            if (this.settings.openDetailInModal) {
                this.handleDetailModalModeEnabled();
            }

            const needsMain = this.app.workspace.getLeavesOfType(VIEW_TYPE_MAIN).length === 0;
            const needsSidebar = !this.settings.hideLeftSidebar && this.app.workspace.getLeavesOfType(VIEW_TYPE_SIDEBAR).length === 0;
            if (needsMain || needsSidebar) {
                await this.activateAllViews();
            }

            await this.registerCategoryCommands();

            EventBus.on(EventName.CATEGORY_LIST_CHANGED, () => {
                void this.registerCategoryCommands();
            });

            // 1. Immediate recurring tasks rollover check on startup (force=true)
            void this.checkRecurringTasksRollover(true);

            // 1b. Initial staged AI proposals scan + real-time watcher (raw fs event + lightweight stat fallback)
            void this.stagingService.refreshNow();
            this.registerEvent(
                (this.app.vault as unknown as { on: (name: string, cb: (path: string) => void) => any }).on("raw", (rawPath: string) => {
                    if (typeof rawPath === "string" && rawPath.replace(/\\/g, "/").endsWith("/.staging.json")) {
                        void this.stagingService.refreshIfChanged();
                    }
                })
            );
            this.registerInterval(
                window.setInterval(() => {
                    void this.stagingService.refreshIfChanged();
                }, 2500)
            );

            // 2. Schedule recurring tasks check every 10 seconds ("每大概10s检查一下到没到明天")
            this.registerInterval(
                window.setInterval(() => {
                    void this.checkRecurringTasksRollover();
                }, 10000)
            );

            // 3. Check on window focus (when switching back to Obsidian)
            this.registerDomEvent(window, "focus", () => {
                void this.checkRecurringTasksRollover();
                void this.stagingService.refreshIfChanged();
            });

            // 4. Re-evaluate dark-mode-only Markdown color overrides on Obsidian theme changes
            this.registerEvent(
                this.app.workspace.on("css-change", () => {
                    this.applySettings();
                })
            );

            // 5. Sync single-key fold toggle hooks on Markdown note scopes
            this.syncMarkdownFoldScopes();
            this.registerEvent(
                this.app.workspace.on("active-leaf-change", () => {
                    this.syncMarkdownFoldScopes();
                })
            );
            this.registerEvent(
                this.app.workspace.on("layout-change", () => {
                    this.syncMarkdownFoldScopes();
                })
            );

            void Logger.log("Fluent Tasks plugin loaded successfully.");
            })();
        });
    }

    private isRollingOver = false;
    private lastRolloverDate = "";

    /** Check and rollover any recurring tasks whose new day has arrived or due date has passed ("过了就要重置时间到当天！") */
    async checkRecurringTasksRollover(force = false): Promise<void> {
        if (this.isRollingOver) return;

        const todayStr = getTodayLocalDateString();
        // Zero-overhead guard: skip redundant vault disk I/O if calendar day has not rolled over
        if (!force && this.lastRolloverDate === todayStr) {
            return;
        }

        this.isRollingOver = true;
        try {
            const anyChanged = await this.dataService.rolloverRecurringTasks();
            this.lastRolloverDate = todayStr;
            if (anyChanged) {
                void Logger.log("[Recurrence] Background rollover applied. Notifying views.");
                EventBus.emit(EventName.TASK_UPDATED, { isExternal: true });
            }
        } catch (err) {
            void Logger.log("Error during recurring task rollover:", err);
        } finally {
            this.isRollingOver = false;
        }
    }

    onunload(): void {
        this.isPluginUnloaded = true;
        if (this.undoToastComponent) {
            this.undoToastComponent.$destroy();
            this.undoToastComponent = null;
        }
        if (this.undoContainerEl) {
            this.undoContainerEl.remove();
            this.undoContainerEl = null;
        }

        if (this.historyToastComponent) {
            this.historyToastComponent.$destroy();
            this.historyToastComponent = null;
        }
        if (this.historyToastContainerEl) {
            this.historyToastContainerEl.remove();
            this.historyToastContainerEl = null;
        }
        if (this.historyService) {
            this.historyService.destroy();
        }

        if (this.ribbonIconEl) {
            this.ribbonIconEl.remove();
            this.ribbonIconEl = null;
        }

        // Clean up Markdown fold scope handlers
        this.clearMarkdownFoldScopes();

        // Clean up sidebar coordinator
        this.sidebarCoordinator?.destroy();

        if (this.activeStagedReviewModal) {
            this.activeStagedReviewModal.close();
            this.activeStagedReviewModal = null;
        }

        // Clean up EventBus to prevent memory leaks
        EventBus.destroy();

        // Clean up global drag data
        (window as Window & { __mstodo_drag_data?: unknown }).__mstodo_drag_data = null;

        document.body.classList.remove("minimal-placeholders");
        document.body.classList.remove("fluent-md-enabled");
        document.body.classList.remove("fluent-md-color-override");
        document.body.classList.remove("fluent-zen-chrome");
        document.body.classList.remove("fluent-zen-main-list");
        document.body.removeAttribute("data-fluent-md-theme");
        document.body.setCssProps(this.buildMarkdownColorCssProps(false));

        void Logger.log("Fluent Tasks plugin unloaded.");
    }

    /** Open the floating full-screen AI Staged Review modal. */
    openStagedReviewModal(): void {
        if (this.activeStagedReviewModal) {
            this.activeStagedReviewModal.close();
            this.activeStagedReviewModal = null;
        }
        const modal = new StagedReviewModal(this.app, this);
        const origOnClose = modal.onClose.bind(modal);
        modal.onClose = () => {
            if (this.activeStagedReviewModal === modal) {
                this.activeStagedReviewModal = null;
            }
            origOnClose();
        };
        this.activeStagedReviewModal = modal;
        modal.open();
    }

    /** Open the floating full-screen Color Theme Studio modal. */
    openColorThemeModal(): void {
        new ColorThemeModal(this.app, this).open();
    }

    /** Open the floating full-screen Layout Studio modal. */
    openLayoutModal(categoryFilepath?: string | null, categoryName?: string | null): void {
        let targetPath = categoryFilepath ?? this.lastSelectedCategoryFilepath ?? null;
        let targetName = categoryName ?? null;
        if (!targetPath || !targetName) {
            const activeCat = this.getActiveCenterCategory();
            if (!targetPath && activeCat?.filepath) {
                targetPath = activeCat.filepath;
            }
            if (!targetName && activeCat?.name) {
                targetName = activeCat.name;
            }
        }
        new LayoutModal(this.app, this, targetPath, targetName).open();
    }

    private getPrimaryMainViewComponent(): TaskMainViewComponent | null {
        const mainLeaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_MAIN);
        if (mainLeaves.length === 0) return null;
        return ((mainLeaves[0].view as any).getComponent?.() as TaskMainViewComponent | undefined) ?? null;
    }

    private runMainViewFoldCommand(action: "fold" | "expand" | "restore" | "toggle"): void {
        const comp = this.getPrimaryMainViewComponent();
        if (!comp) return;
        const invoke = () => {
            if (action === "fold") comp.foldAllTasks?.();
            else if (action === "expand") comp.expandAllTasks?.();
            else if (action === "toggle") comp.toggleFoldAllTasks?.();
            else comp.restoreNormalLayout?.();
        };
        if (action !== "restore" && !this.settings.enableTaskFoldMode) {
            this.settings.enableTaskFoldMode = true;
            void this.saveSettings().then(invoke);
        } else {
            invoke();
        }
    }

    private isMarkdownNoteFolded(mv: MarkdownView): boolean {
        const mode = mv.getMode?.();
        if (mode === "preview") {
            const folds = (mv as unknown as { previewMode?: { getFoldInfo?: () => { folds?: unknown[] } } }).previewMode?.getFoldInfo?.()?.folds;
            return Array.isArray(folds) && folds.length > 0;
        }
        const editorAny = mv.editor as unknown as {
            getFoldOffsets?: () => Set<number> | number[];
            getAllFoldableLines?: () => number[];
        } | undefined;
        const offsets = editorAny?.getFoldOffsets?.();
        const offsetCount = offsets
            ? (typeof (offsets as Set<number>).size === "number"
                ? (offsets as Set<number>).size
                : (Array.isArray(offsets) ? offsets.length : 0))
            : 0;
        if (offsetCount > 0) return true;

        const foldableLines = editorAny?.getAllFoldableLines?.();
        const hasFoldableContent = Array.isArray(foldableLines) && foldableLines.length > 0;
        const metaCollapsed = Boolean((mv as unknown as { metadataEditor?: { collapsed?: boolean } }).metadataEditor?.collapsed);
        return !hasFoldableContent && metaCollapsed;
    }

    private toggleMarkdownNoteFold(mv: MarkdownView): void {
        const shouldUnfold = this.isMarkdownNoteFolded(mv);
        const cmdId = shouldUnfold ? "editor:unfold-all" : "editor:fold-all";
        const commandsApi = (this.app as unknown as { commands?: { executeCommandById?: (id: string) => boolean } }).commands;
        if (commandsApi?.executeCommandById?.(cmdId)) {
            return;
        }
        if (mv.getMode?.() === "preview") {
            const previewMode = (mv as unknown as { previewMode?: { foldAll?: () => void; unfoldAll?: () => void } }).previewMode;
            if (shouldUnfold) previewMode?.unfoldAll?.();
            else previewMode?.foldAll?.();
        } else {
            mv.editor?.exec?.(shouldUnfold ? "unfoldAll" : "foldAll");
        }
    }

    private purgeTaggedHandlersOnScope(scope: Scope, keepHandler?: KeymapEventHandler): void {
        const keys = (scope as unknown as { keys?: Array<KeymapEventHandler & { __fluentFoldToggleHandler?: boolean }> }).keys;
        if (!Array.isArray(keys)) return;
        const stale = keys.filter((k) => k?.__fluentFoldToggleHandler && k !== keepHandler);
        for (const k of stale) {
            try {
                scope.unregister(k);
            } catch { /* ignore */ }
        }
    }

    private clearMarkdownFoldScopes(): void {
        for (const [scope, entry] of this.markdownFoldScopeHandlers.entries()) {
            try {
                scope.unregister(entry.handler);
            } catch { /* ignore detached scope */ }
            this.purgeTaggedHandlersOnScope(scope);
        }
        this.markdownFoldScopeHandlers.clear();
        const mdLeaves = this.app.workspace.getLeavesOfType("markdown");
        for (const leaf of mdLeaves) {
            const scope = (leaf.view as unknown as { scope?: Scope }).scope;
            if (scope) {
                this.purgeTaggedHandlersOnScope(scope);
            }
        }
    }

    private syncMarkdownFoldScopes(): void {
        if (this.isPluginUnloaded) return;
        const enabled = Boolean(this.settings?.taskFoldToggleMode);
        const shortcutStr = (this.settings?.taskFoldCollapseAllShortcut ?? DEFAULT_FOLD_ALL_SHORTCUT).trim();
        const binding = enabled ? toObsidianScopeBinding(shortcutStr) : null;

        if (!enabled || !binding) {
            this.clearMarkdownFoldScopes();
            return;
        }

        const activeScopes = new Set<Scope>();
        const mdLeaves = this.app.workspace.getLeavesOfType("markdown");
        for (const leaf of mdLeaves) {
            const view = leaf.view;
            if (!(view instanceof MarkdownView)) continue;
            const scope = (view as unknown as { scope?: Scope }).scope;
            if (!scope) continue;
            activeScopes.add(scope);

            const existing = this.markdownFoldScopeHandlers.get(scope);
            if (existing && existing.shortcut === shortcutStr) {
                this.purgeTaggedHandlersOnScope(scope, existing.handler);
                continue;
            }
            if (existing) {
                try {
                    scope.unregister(existing.handler);
                } catch { /* ignore */ }
                this.markdownFoldScopeHandlers.delete(scope);
            }
            this.purgeTaggedHandlersOnScope(scope);

            const handler = scope.register(binding.modifiers, binding.key, (evt: KeyboardEvent) => {
                if (this.isPluginUnloaded || !this.settings?.taskFoldToggleMode) return;
                if (document.querySelector(".modal-container")) return;
                if (evt.repeat || evt.isComposing || evt.keyCode === 229) {
                    return false;
                }
                const targetMv = this.app.workspace.getActiveViewOfType(MarkdownView) ?? view;
                this.toggleMarkdownNoteFold(targetMv);
                return false;
            });
            (handler as KeymapEventHandler & { __fluentFoldToggleHandler?: boolean }).__fluentFoldToggleHandler = true;
            this.markdownFoldScopeHandlers.set(scope, { shortcut: shortcutStr, handler });
        }

        for (const [scope, entry] of this.markdownFoldScopeHandlers.entries()) {
            if (!activeScopes.has(scope)) {
                try {
                    scope.unregister(entry.handler);
                } catch { /* ignore */ }
                this.markdownFoldScopeHandlers.delete(scope);
            }
        }
    }

    private normalizeSettingsInPlace(target: FluentTasksSettings): FluentTasksSettings {
        if (target.taskSeparatorWidth === 60 || target.taskSeparatorWidth === undefined) {
            target.taskSeparatorWidth = 90;
        }
        if ((target as any).disableStars !== undefined && target.hiddenStarMode === undefined) {
            target.hiddenStarMode = (target as any).disableStars;
        }
        target.disableStars = target.hiddenStarMode;
        if (!target.markdownCustomColors || typeof target.markdownCustomColors !== "object") {
            target.markdownCustomColors = {};
        }
        if (target.markdownDarkModeOnly === undefined) {
            target.markdownDarkModeOnly = true;
        }
        if (!target.listReadingLayouts || typeof target.listReadingLayouts !== "object") {
            target.listReadingLayouts = {};
        }
        if (!target.layoutPresetOverrides || typeof target.layoutPresetOverrides !== "object") {
            target.layoutPresetOverrides = {};
        }
        if (!Array.isArray(target.customLayoutPresets)) {
            target.customLayoutPresets = [];
        }
        if (!target.listFoldStates || typeof target.listFoldStates !== "object") {
            target.listFoldStates = {};
        }
        target.listDescriptions = normalizeListDescriptionsMap(target.listDescriptions);
        target.taskReadingLayout = resolveActiveLayoutPresetId(target);
        if (target.zenHoverRevealChrome === undefined) {
            target.zenHoverRevealChrome = true;
        }
        if (target.zenMainListHoverReveal === undefined) {
            target.zenMainListHoverReveal = false;
        }
        target.centerAlignTasks =
            resolveTaskLayoutConfig(target).config.textAlign === "center";
        return target;
    }

    private ensureNormalizedCollectionSettings(): void {
        this.normalizeSettingsInPlace(this.settings);
    }

    private buildNormalizedSettingsObject(raw: object | null): FluentTasksSettings {
        const merged = Object.assign({}, DEFAULT_SETTINGS, raw || {});
        return this.normalizeSettingsInPlace(merged);
    }

    private enqueueSettingsWrite<T>(task: () => Promise<T>): Promise<T> {
        const run = this.settingsWriteChain.then(task, task);
        this.settingsWriteChain = run.then(
            () => undefined,
            () => undefined
        );
        return run;
    }

    private async readDiskDataWithRetry(
        maxAttempts: number = 4
    ): Promise<{ ok: boolean; data: object | null }> {
        const delaysMs = [0, 35, 75, 140];
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
            const delay = delaysMs[attempt] ?? 140;
            if (delay > 0) {
                await new Promise((resolve) => setTimeout(resolve, delay));
            }
            try {
                const raw: unknown = await this.loadData();
                if (raw && typeof raw === "object" && !Array.isArray(raw)) {
                    return { ok: true, data: raw };
                }
                if (raw === null && !this.hasLoadedInitialSettings) {
                    return { ok: true, data: null };
                }
            } catch (err) {
                if (attempt === maxAttempts - 1) {
                    Logger.log("[FluentTasks] Failed reading settings data.json after retries:", err);
                }
            }
        }
        return { ok: false, data: null };
    }

    private async writeCurrentSettingsToDisk(): Promise<void> {
        const snapshot = stableStringify(this.settings);
        this.internalSaveInFlightCount++;
        try {
            await this.saveData(this.settings);
            this.lastSavedSettingsSnapshot = snapshot;
        } finally {
            this.internalSaveInFlightCount = Math.max(0, this.internalSaveInFlightCount - 1);
        }
    }

    private syncListDescriptionsToMainViews(): void {
        const mainLeaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_MAIN);
        for (const leaf of mainLeaves) {
            if (leaf.view instanceof TaskMainViewWrapper) {
                leaf.view.updateHeaderStyle();
                leaf.view.getComponent()?.applySettingsUpdate?.(this.settings);
            }
        }
    }

    /** Push current in-memory settings to all active views/modals without blocking on disk save. */
    broadcastLayoutSettingsLive(): void {
        this.ensureNormalizedCollectionSettings();

        EventBus.emit(EventName.SETTINGS_CHANGED, { settings: this.settings });

        // Direct notification to all active main view leaves for instant reactivity
        const mainLeaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_MAIN);
        for (const leaf of mainLeaves) {
            (leaf as any).updateHeader?.();
            if (leaf.view instanceof TaskMainViewWrapper) {
                leaf.view.updateHeaderStyle();
                const comp = leaf.view.getComponent();
                comp?.applySettingsUpdate?.(this.settings);
            }
        }

        if (this.activeDetailModal) {
            this.activeDetailModal.setLayoutConfig(
                resolveTaskLayoutConfig(this.settings, this.lastSelectedCategoryFilepath).config
            );
            this.activeDetailModal.setMinimalPlaceholders(this.settings.minimalPlaceholders ?? false);
        }

        this.applySettings();
    }

    /** Dynamically add or remove ribbon icon based on settings */
    refreshRibbonIcon(): void {
        if (this.ribbonIconEl) {
            this.ribbonIconEl.remove();
            this.ribbonIconEl = null;
        }
        if (!this.settings?.hideRibbonIcon) {
            this.ribbonIconEl = this.addRibbonIcon("check-square", "Open Fluent Tasks", () => {
                void this.activateAllViews();
            });
        }
    }

    // =============================================
    // Settings Management
    // =============================================

    async loadSettings() {
        const diskRead = await this.readDiskDataWithRetry();
        if (diskRead.ok) {
            this.settings = this.buildNormalizedSettingsObject(diskRead.data);
            this.hasLoadedInitialSettings = true;
        } else if (!this.hasLoadedInitialSettings) {
            this.settings = this.buildNormalizedSettingsObject(null);
            this.hasLoadedInitialSettings = true;
        } else {
            this.ensureNormalizedCollectionSettings();
        }
        MarkdownParser.injectAiArchiveDirective = this.settings.injectAiArchiveDirective !== false;
        MarkdownParser.enableTaskWeightMode = Boolean(this.settings.enableTaskWeightMode);
        this.lastSavedSettingsSnapshot = stableStringify(this.settings);
    }

    async onExternalSettingsChange(): Promise<void> {
        if (this.isHandlingExternalSettingsChange) return;
        this.isHandlingExternalSettingsChange = true;
        try {
            await this.settingsWriteChain;
            if (this.internalSaveInFlightCount > 0) return;

            const diskRead = await this.readDiskDataWithRetry();
            if (!diskRead.ok || !diskRead.data) return;

            const nextSettings = this.buildNormalizedSettingsObject(diskRead.data);
            const nextSnapshot = stableStringify(nextSettings);
            const currentSnapshot = stableStringify(this.settings);
            if (nextSnapshot === currentSnapshot || nextSnapshot === this.lastSavedSettingsSnapshot) {
                this.lastSavedSettingsSnapshot = nextSnapshot;
                return;
            }

            this.settings = nextSettings;
            MarkdownParser.injectAiArchiveDirective = this.settings.injectAiArchiveDirective !== false;
            MarkdownParser.enableTaskWeightMode = Boolean(this.settings.enableTaskWeightMode);
            this.lastSavedSettingsSnapshot = nextSnapshot;
            this.broadcastLayoutSettingsLive();
        } finally {
            this.isHandlingExternalSettingsChange = false;
        }
    }

    async saveSettings(options?: { preserveDiskListDescriptions?: boolean }) {
        await this.enqueueSettingsWrite(async () => {
            if (options?.preserveDiskListDescriptions !== false) {
                const diskRead = await this.readDiskDataWithRetry();
                if (diskRead.ok && diskRead.data) {
                    this.settings.listDescriptions = mergeDiskListDescriptions(
                        diskRead.data,
                        this.settings.listDescriptions
                    );
                }
            }
            this.settings.disableStars = this.settings.hiddenStarMode;
            this.ensureNormalizedCollectionSettings();
            MarkdownParser.injectAiArchiveDirective = this.settings.injectAiArchiveDirective !== false;
            MarkdownParser.enableTaskWeightMode = Boolean(this.settings.enableTaskWeightMode);
            await this.writeCurrentSettingsToDisk();
            this.broadcastLayoutSettingsLive();
        });
    }

    /** Persist per-list fold toggles without broadcasting full settings/layout re-sync. */
    async saveFoldStatesQuietly(listFoldStates: Record<string, ListFoldState>): Promise<void> {
        this.settings.listFoldStates = { ...listFoldStates };
        await this.enqueueSettingsWrite(async () => {
            const diskRead = await this.readDiskDataWithRetry();
            let descChanged = false;
            if (diskRead.ok && diskRead.data) {
                const mergedDescs = mergeDiskListDescriptions(
                    diskRead.data,
                    this.settings.listDescriptions
                );
                descChanged = !areListDescriptionsEqual(this.settings.listDescriptions, mergedDescs);
                this.settings.listDescriptions = mergedDescs;
            }
            this.ensureNormalizedCollectionSettings();
            await this.writeCurrentSettingsToDisk();
            if (descChanged) {
                this.syncListDescriptionsToMainViews();
            }
        });
    }

    /** Save or clear an optional description for a list filepath after merging disk baseline. */
    async saveListDescription(filepath: string, rawDescription: string): Promise<void> {
        if (!filepath) return;
        await this.enqueueSettingsWrite(async () => {
            const diskRead = await this.readDiskDataWithRetry();
            this.settings.listDescriptions = mergeSingleListDescriptionPatch(
                diskRead.ok ? diskRead.data : undefined,
                this.settings.listDescriptions,
                filepath,
                rawDescription
            );
            this.ensureNormalizedCollectionSettings();
            await this.writeCurrentSettingsToDisk();
            this.broadcastLayoutSettingsLive();
        });
    }

    /** Read latest listDescriptions from disk so editor modal and UI stay fresh even if OS watcher lags. */
    async refreshListDescriptionsFromDisk(): Promise<Record<string, string>> {
        await this.settingsWriteChain;
        const diskRead = await this.readDiskDataWithRetry();
        if (diskRead.ok && diskRead.data) {
            const latest = mergeDiskListDescriptions(diskRead.data, this.settings.listDescriptions);
            if (!areListDescriptionsEqual(this.settings.listDescriptions, latest)) {
                this.settings.listDescriptions = latest;
                this.lastSavedSettingsSnapshot = stableStringify(this.settings);
                this.syncListDescriptionsToMainViews();
            }
        }
        return { ...(this.settings.listDescriptions || {}) };
    }

    private async migrateCategorySettingsOnRename(oldFilepath: string, newFilepath: string): Promise<void> {
        if (!oldFilepath || !newFilepath || oldFilepath === newFilepath) return;
        await this.enqueueSettingsWrite(async () => {
            const diskRead = await this.readDiskDataWithRetry();
            const diskData = diskRead.ok ? diskRead.data : null;

            let settingsChanged = false;
            if (this.settings.defaultQuickListFocusFilepath === oldFilepath) {
                this.settings.defaultQuickListFocusFilepath = newFilepath;
                settingsChanged = true;
            }

            const descMig = mergeMigratedListDescriptionPatch(
                diskData,
                this.settings.listDescriptions,
                oldFilepath,
                newFilepath
            );
            if (!areListDescriptionsEqual(this.settings.listDescriptions, descMig.next)) {
                this.settings.listDescriptions = descMig.next;
                settingsChanged = true;
            } else if (descMig.changed) {
                this.settings.listDescriptions = descMig.next;
                settingsChanged = true;
            }

            if (this.settings.listFoldStates && oldFilepath in this.settings.listFoldStates) {
                const oldFold = this.settings.listFoldStates[oldFilepath];
                const nextFolds = { ...this.settings.listFoldStates };
                delete nextFolds[oldFilepath];
                if (oldFold && !nextFolds[newFilepath]) {
                    nextFolds[newFilepath] = oldFold;
                }
                this.settings.listFoldStates = nextFolds;
                settingsChanged = true;
            }

            if (settingsChanged) {
                this.ensureNormalizedCollectionSettings();
                await this.writeCurrentSettingsToDisk();
                this.broadcastLayoutSettingsLive();
            }
        });
    }

    private buildMarkdownColorCssProps(colorsActive: boolean): Record<string, string> {
        const props: Record<string, string> = {
            "--fmd-h1": "",
            "--fmd-h2": "",
            "--fmd-h3": "",
            "--fmd-h4": "",
            "--fmd-h1-border": "",
            "--fmd-h2-border": "",
            "--fmd-mark-bg": "",
            "--fmd-quote-bg": "",
        };
        for (const field of MARKDOWN_COLOR_FIELDS) {
            props[field.cssVar] = "";
        }
        if (!colorsActive) return props;

        const custom = this.settings.markdownCustomColors || {};
        for (const field of MARKDOWN_COLOR_FIELDS) {
            const hex = normalizeHexColor(custom[field.key]);
            if (!hex) continue;
            props[field.cssVar] = hex;
            if (field.key === "headingColor") {
                props["--fmd-h2"] = hex;
                props["--fmd-h3"] = hex;
                props["--fmd-h4"] = hex;
                props["--fmd-h1-border"] = `${hex}38`;
                props["--fmd-h2-border"] = `${hex}29`;
            } else if (field.key === "markColor") {
                props["--fmd-mark-bg"] = `${hex}33`;
            } else if (field.key === "quoteBorderColor") {
                props["--fmd-quote-bg"] = `${hex}14`;
            }
        }
        return props;
    }

    applySettings() {
        const separatorWidth =
            resolveTaskLayoutConfig(this.settings, this.lastSelectedCategoryFilepath).config.separatorWidth ??
            (this.settings.taskSeparatorWidth !== undefined ? this.settings.taskSeparatorWidth : 90);
        const markdownEnabled = this.settings.enableMarkdownRendering !== false;
        const darkModeOnly = this.settings.markdownDarkModeOnly !== false;
        const isDarkMode = document.body.classList.contains("theme-dark");
        const colorsActive = markdownEnabled && (!darkModeOnly || isDarkMode);
        const effectiveTheme = colorsActive ? (this.settings.markdownTheme || "opencode-sky") : "minimal";

        document.body.setCssProps({
            "--todo-accent": this.settings.accentColor,
            "--todo-accent-glow": `${this.settings.accentColor}99`,
            "--todo-accent-light": `${this.settings.accentColor}26`,
            "--todo-star": this.settings.accentColor,
            "--todo-star-light": `${this.settings.accentColor}26`,
            "--todo-star-border": `${this.settings.accentColor}4d`,
            "--task-separator-width": `${separatorWidth}%`,
            "--task-separator-display": separatorWidth === 0 ? "none" : "block",
            ...this.buildMarkdownColorCssProps(colorsActive),
        });
        document.body.classList.toggle("minimal-placeholders", !!this.settings.minimalPlaceholders);
        document.body.classList.toggle("fluent-md-enabled", markdownEnabled);
        document.body.classList.toggle("fluent-md-color-override", colorsActive);
        document.body.classList.toggle("fluent-zen-chrome", this.settings.zenHoverRevealChrome !== false);
        document.body.classList.toggle("fluent-zen-main-list", Boolean(this.settings.zenMainListHoverReveal));
        document.body.setAttribute("data-fluent-md-theme", effectiveTheme);
        this.syncMarkdownFoldScopes();
    }

    // =============================================
    // Sidebar Delegation (Delegates to SidebarCoordinator)
    // =============================================

    suppressAutoSidebarExpansion(durationMs = 1200): void {
        this.sidebarCoordinator.suppressAutoSidebarExpansion(durationMs);
    }

    isSidebarLeafActive(viewType: string, position: "left" | "right"): boolean {
        return this.sidebarCoordinator.isSidebarLeafActive(viewType, position);
    }

    isPluginLeftSidebarActive(): boolean {
        return this.sidebarCoordinator.isPluginLeftSidebarActive();
    }

    isPluginRightSidebarActive(): boolean {
        return this.sidebarCoordinator.isPluginRightSidebarActive();
    }

    collapseSidebars(suppressAutoExpandDurationMs = 0, force = false, targetLeft = true, targetRight = true): void {
        this.sidebarCoordinator.collapseSidebars(suppressAutoExpandDurationMs, force, targetLeft, targetRight);
    }

    expandSidebarToList(): void {
        this.sidebarCoordinator.expandSidebarToList();
    }

    async handleTaskDragStart(targetCategoryPath?: string): Promise<void> {
        await this.sidebarCoordinator.handleTaskDragStart(targetCategoryPath);
    }

    handleTaskDragEnd(): void {
        this.sidebarCoordinator.handleTaskDragEnd();
    }

    isPluginPageActive(): boolean {
        return this.sidebarCoordinator.isPluginPageActive();
    }

    locateActiveCategoryInSidebar(): void {
        this.sidebarCoordinator.locateActiveCategoryInSidebar();
    }

    /**
     * Get the CategoryInfo currently displayed in the center main view.
     */
    getActiveCenterCategory(): CategoryInfo | null {
        const mainLeaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_MAIN);
        for (const leaf of mainLeaves) {
            if (leaf.view instanceof TaskMainViewWrapper) {
                const el = leaf.view.containerEl;
                const comp = leaf.view.getComponent();
                const cat = comp?.getCurrentCategory();
                if (cat && (!el || el.offsetParent !== null)) {
                    return cat;
                }
            }
        }
        for (const leaf of mainLeaves) {
            if (leaf.view instanceof TaskMainViewWrapper) {
                const cat = leaf.view.getComponent()?.getCurrentCategory();
                if (cat) return cat;
            }
        }
        return null;
    }

    private registeredCategoryCommandIds: Set<string> = new Set();

    private getCategoryCommandId(cat: CategoryInfo): string {
        let hash = 0;
        const str = cat.filepath;
        for (let i = 0; i < str.length; i++) {
            hash = ((hash << 5) - hash) + str.charCodeAt(i);
            hash |= 0;
        }
        return `z-jump-to-list-${Math.abs(hash).toString(36)}`;
    }

    /** Register or refresh a jump command for each category list */
    async registerCategoryCommands(): Promise<void> {
        const categories = await this.dataService.getCategories();
        const activeCommandIds = new Set<string>();
        interface AppWithCommands extends App {
            commands?: {
                commands?: Record<string, { name: string }>;
                removeCommand?: (id: string) => void;
            };
        }
        const appCommands = (this.app as unknown as AppWithCommands).commands;

        // 1. Clean up legacy commands (e.g. old "jump-to-list-*" without z- prefix)
        if (appCommands?.commands) {
            for (const key of Object.keys(appCommands.commands)) {
                if (key.startsWith(`${this.manifest.id}:jump-to-list-`)) {
                    if (appCommands.removeCommand) {
                        appCommands.removeCommand(key);
                    } else {
                        delete appCommands.commands[key];
                    }
                }
            }
        }

        // 2. Register/update commands for all active lists
        for (const cat of categories) {
            const commandId = this.getCategoryCommandId(cat);
            activeCommandIds.add(commandId);
            const fullCommandId = `${this.manifest.id}:${commandId}`;

            if (this.registeredCategoryCommandIds.has(commandId)) {
                // Keep the display name in sync if renamed via F2
                if (appCommands?.commands?.[fullCommandId]) {
                    appCommands.commands[fullCommandId].name = `Z-Jump to list: ${cat.name}`;
                }
                continue;
            }

            this.registeredCategoryCommandIds.add(commandId);
            this.addCommand({
                id: commandId,
                name: `Z-Jump to list: ${cat.name}`,
                callback: () => {
                    void (async () => {
                        this.collapseSidebars(1500);
                        await this.activateView(VIEW_TYPE_MAIN, "center");
                        EventBus.emit(EventName.CATEGORY_SELECTED, { category: cat, focusInput: true });
                    })();
                },
            });
        }

        // 3. Remove obsolete commands for deleted or renamed lists
        for (const oldId of Array.from(this.registeredCategoryCommandIds)) {
            if (!activeCommandIds.has(oldId)) {
                const fullId = `${this.manifest.id}:${oldId}`;
                if (appCommands?.removeCommand) {
                    appCommands.removeCommand(fullId);
                } else if (appCommands?.commands) {
                    delete appCommands.commands[fullId];
                }
                this.registeredCategoryCommandIds.delete(oldId);
            }
        }
    }

    // =============================================
    // View Activation
    // =============================================

    /**
     * Open all three panels at once for the full MS To-Do experience.
     */
    async activateAllViews(): Promise<void> {
        if (!this.settings.hideLeftSidebar) {
            await this.activateView(VIEW_TYPE_SIDEBAR, "left");
        } else {
            const wasLeftActive = this.isPluginLeftSidebarActive();
            this.app.workspace.detachLeavesOfType(VIEW_TYPE_SIDEBAR);
            const leftSplit = this.app.workspace.leftSplit as { collapsed?: boolean; collapse: () => void } | null;
            if (leftSplit && !leftSplit.collapsed && wasLeftActive) {
                leftSplit.collapse();
            }
        }
        await this.activateView(VIEW_TYPE_MAIN, "center");
        if (!this.settings.openDetailInModal) {
            await this.activateView(VIEW_TYPE_DETAIL, "right");
        }
    }

    /**
     * Activate a specific view in the designated position.
     * Handles: finding existing leaves, creating new ones, and revealing.
     */
    async activateView(
        viewType: string,
        position: "left" | "center" | "right"
    ): Promise<WorkspaceLeaf | null> {
        if (viewType === VIEW_TYPE_SIDEBAR && this.settings.hideLeftSidebar && !this.isSidebarTemporarilyExpandedForDrag) {
            return null;
        }
        if (viewType === VIEW_TYPE_DETAIL && this.settings.openDetailInModal) {
            return null;
        }

        const { workspace } = this.app;

        // Check if the view already exists
        let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(viewType)[0] ?? null;

        if (!leaf) {
            // Create in the appropriate position
            switch (position) {
                case "left":
                    leaf = workspace.getLeftLeaf(false);
                    break;
                case "right":
                    leaf = workspace.getRightLeaf(false);
                    break;
                case "center":
                default:
                    leaf = workspace.getLeaf(false);
                    break;
            }

            if (leaf) {
                await leaf.setViewState({ type: viewType, active: true });
            }
        }

        if (leaf) {
            void workspace.revealLeaf(leaf);
        }

        return leaf;
    }

    private redirectingCategoryLeaves = new Set<WorkspaceLeaf>();
    private lastInAppInputAt = 0;
    private lastWindowBlurAt = 0;

    private isCategoryFile(path?: string): boolean {
        if (!path || !path.startsWith(DATA_FOLDER + "/") || !path.endsWith(".md")) return false;
        const relPath = path.slice(DATA_FOLDER.length + 1);
        return !relPath.includes("/") && !relPath.includes("\\");
    }

    private isLikelyExternalOpen(leaf: WorkspaceLeaf): boolean {
        const root = leaf.getRoot?.();
        if (root === this.app.workspace.leftSplit || root === this.app.workspace.rightSplit) {
            return false;
        }
        if (leaf.view?.containerEl?.closest?.(".hover-popover")) {
            return false;
        }
        if (this.app.workspace.getActiveViewOfType(ItemView)?.getViewType() === "search") {
            return false;
        }

        const now = Date.now();
        const hasRecentInAppInput = this.lastInAppInputAt > 0 && (now - this.lastInAppInputAt) < 1500;
        const inputSinceLastBlur = this.lastInAppInputAt > this.lastWindowBlurAt;
        return !(hasRecentInAppInput && inputSinceLastBlur);
    }

    shouldRedirectCategoryLeaf(leaf: WorkspaceLeaf): boolean {
        if (!this.settings?.openListFilesInPluginView) return false;
        if (!(leaf?.view instanceof MarkdownView)) return false;
        if (!this.isCategoryFile(leaf.view.file?.path)) return false;
        return this.isLikelyExternalOpen(leaf);
    }

    private async buildCategoryInfoForFile(file: TFile): Promise<CategoryInfo> {
        const categories = await this.dataService.getCategories();
        return categories.find((c) => c.filepath === file.path) ?? {
            id: file.path,
            type: "category",
            name: file.basename,
            filepath: file.path,
        };
    }

    async openCategoryInMainView(
        category: CategoryInfo,
        options?: { replaceLeaf?: WorkspaceLeaf; taskId?: string }
    ): Promise<void> {
        const existingMainLeaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_MAIN)[0] ?? null;
        let targetLeaf: WorkspaceLeaf | null = existingMainLeaf;

        if (existingMainLeaf) {
            if (options?.replaceLeaf && options.replaceLeaf !== existingMainLeaf) {
                options.replaceLeaf.detach();
            }
        } else if (options?.replaceLeaf) {
            targetLeaf = options.replaceLeaf;
        } else {
            targetLeaf = await this.activateView(VIEW_TYPE_MAIN, "center");
        }

        if (!targetLeaf) return;

        await targetLeaf.setViewState({
            type: VIEW_TYPE_MAIN,
            state: {
                categoryFilepath: category.filepath,
                categoryName: category.name,
            },
            active: true,
        });
        void this.app.workspace.revealLeaf(targetLeaf);

        if (options?.taskId) {
            const tasks = await this.dataService.getTasks(category.filepath);
            const matched = tasks.find((task) => task.id === options.taskId);
            EventBus.emit(EventName.TASK_NAVIGATE, {
                taskId: options.taskId,
                isCompleted: Boolean(matched?.completed),
            });
        }
    }

    async redirectMarkdownCategoryLeaf(leaf: WorkspaceLeaf | null): Promise<void> {
        if (!leaf || this.redirectingCategoryLeaves.has(leaf) || !this.shouldRedirectCategoryLeaf(leaf)) {
            return;
        }
        const file = (leaf.view as MarkdownView).file;
        if (!file) return;

        this.redirectingCategoryLeaves.add(leaf);
        try {
            const category = await this.buildCategoryInfoForFile(file);
            await this.openCategoryInMainView(category, { replaceLeaf: leaf });
        } finally {
            this.redirectingCategoryLeaves.delete(leaf);
        }
    }

    private async resolveCategoryFromProtocolParams(params: ObsidianProtocolData): Promise<CategoryInfo | null> {
        const rawList = (params.list || params.category || "").trim();
        const rawFile = (params.file || "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
        const isStarred =
            params.starred === "1" ||
            params.starred === "true" ||
            rawList === STARRED_CATEGORY_PATH ||
            rawFile === STARRED_CATEGORY_PATH;

        if (isStarred) {
            return {
                id: STARRED_CATEGORY_PATH,
                type: "category",
                name: STARRED_CATEGORY_NAME,
                filepath: STARRED_CATEGORY_PATH,
                isSmartList: true,
            };
        }

        if (rawFile) {
            const withExt = rawFile.endsWith(".md") ? rawFile : `${rawFile}.md`;
            const candidates = withExt.includes("/") ? [withExt] : [`${DATA_FOLDER}/${withExt}`, withExt];
            for (const candidate of candidates) {
                const file = this.app.vault.getAbstractFileByPath(candidate);
                if (file instanceof TFile && this.isCategoryFile(file.path)) {
                    return this.buildCategoryInfoForFile(file);
                }
            }
        }

        if (rawList) {
            const categories = await this.dataService.getCategories();
            const lower = rawList.toLowerCase();
            return (
                categories.find((c) => c.name === rawList) ??
                categories.find((c) => c.name.toLowerCase() === lower) ??
                null
            );
        }

        return null;
    }

    async handleProtocolOpen(params: ObsidianProtocolData): Promise<void> {
        if (!this.app.workspace.layoutReady) {
            await new Promise<void>((resolve) => this.app.workspace.onLayoutReady(resolve));
        }

        const category = await this.resolveCategoryFromProtocolParams(params);
        if (!category) {
            const target = params.list || params.category || params.file || "";
            new Notice(target ? `Fluent Tasks: list not found (${target})` : "Fluent Tasks: missing list or file parameter");
            return;
        }

        const taskId = (params.task || params.id || "").trim() || undefined;
        await this.openCategoryInMainView(category, { taskId });
    }

    private isQuickListModalOpen(): boolean {
        return Boolean(document.querySelector(".task-quick-list-modal, .quick-modal-container"));
    }

    isFluentTasksFocused(): boolean {
        if (this.isQuickListModalOpen()) {
            return false;
        }

        const activeEl = document.activeElement;

        // 1. If Obsidian core prompt, command palette, or settings is open and has focus, NOT fluent-tasks
        if (activeEl?.closest(".prompt, .mod-settings")) {
            return false;
        }

        // 2. Check if a fluent-tasks modal is currently active
        const fluentModal = activeEl?.closest(
            ".task-detail-floating-modal, .task-steps-floating-modal, .quick-list-modal, .quick-task-modal, .task-focused-lists-modal, .task-backup-modal, .fluent-tasks-lightbox"
        );
        if (fluentModal) {
            return true;
        }

        // 3. If any standard modal is open, NOT fluent-tasks
        if (activeEl?.closest(".modal")) {
            return false;
        }

        // 4. Check if activeElement is explicitly in a Markdown editor or other note leaf
        if (activeEl?.closest(".cm-editor, .markdown-source-view, .markdown-rendered")) {
            return false;
        }

        // 5. Check if activeElement is explicitly inside a fluent-tasks view DOM container
        if (activeEl?.closest(".sidebar-container, .main-container, .detail-container, .fluent-tasks-view, .has-fluent-tasks-header-title")) {
            return true;
        }

        // 6. Check active leaf view type
        const activeLeaf = this.app.workspace.activeLeaf;
        if (!activeLeaf || !activeLeaf.view) {
            return false;
        }

        const viewType = activeLeaf.view.getViewType();
        const isOurLeaf = viewType === VIEW_TYPE_MAIN || viewType === VIEW_TYPE_SIDEBAR || viewType === VIEW_TYPE_DETAIL;
        if (!isOurLeaf) {
            return false;
        }

        // If activeLeaf is our leaf, make sure activeElement is not inside another leaf (e.g. split pane note)
        if (activeEl && activeEl !== document.body) {
            const otherLeaf = activeEl.closest(".workspace-leaf");
            const ourLeafEl = (activeLeaf as any).containerEl as HTMLElement | undefined;
            if (otherLeaf && ourLeafEl && otherLeaf !== ourLeafEl) {
                return false;
            }
        }

        return true;
    }

    isUserActivelyTyping(): boolean {
        const el = document.activeElement;
        if (!el) return false;
        if (el.closest(".fluent-md-live-editor") || (el as HTMLElement).isContentEditable) {
            return true;
        }
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
            if (el.type === "checkbox" || el.type === "radio" || el.type === "button" || el.type === "submit") {
                return false;
            }
            // Allow native undo inside the input if there is text being edited
            if (el.value.length > 0) {
                return true;
            }
            return false;
        }
        if ((el as HTMLElement).isContentEditable) {
            return true;
        }
        return false;
    }
}
