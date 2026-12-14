import { Modal, App } from "obsidian";
import TaskStepsModalView from "./TaskStepsModalView.svelte";
import { ImagePreviewModal } from "./ImagePreviewModal";
import type { DataService } from "../DataService";
import type FluentTasksPlugin from "../main";
import type { TaskItem } from "../types";
import { resolveTaskLayoutConfig, type LayoutPresetConfig } from "../utils/layoutPresetUtils";
import { disableSpellcheck } from "../utils/domUtils";

export class TaskStepsModal extends Modal {
    private component: TaskStepsModalView | null = null;
    private plugin: FluentTasksPlugin;
    private dataService: DataService;
    private task: TaskItem;
    private categoryFilepath: string;
    private beforeUnloadHandler: () => void;

    constructor(
        app: App,
        plugin: FluentTasksPlugin,
        dataService: DataService,
        task: TaskItem,
        categoryFilepath: string
    ) {
        super(app);
        this.plugin = plugin;
        this.dataService = dataService;
        this.task = task;
        this.categoryFilepath = categoryFilepath;
        this.beforeUnloadHandler = () => {
            if (this.component) {
                this.component.flushSaveSync();
            }
        };
    }

    onOpen() {
        const { contentEl, modalEl } = this;
        contentEl.empty();
        disableSpellcheck(modalEl);
        modalEl.addClass("task-steps-floating-modal");
        const layoutConfig = resolveTaskLayoutConfig(this.plugin?.settings, this.categoryFilepath).config;
        const apply = Boolean(layoutConfig.applyToDetailAndSteps);
        const isCenterAligned = apply && layoutConfig.textAlign === "center";
        const isConstrained = apply && layoutConfig.constrainColumnWidth;
        const isReading = isConstrained && !isCenterAligned;
        const noSmartBlocks = isCenterAligned && !layoutConfig.smartCenterBlocks;
        modalEl.toggleClass("is-center-aligned", isCenterAligned);
        this.containerEl.toggleClass("is-center-aligned", isCenterAligned);
        modalEl.toggleClass("is-reading-layout", isReading);
        this.containerEl.toggleClass("is-reading-layout", isReading);
        modalEl.toggleClass("ft-col-constrained", isConstrained);
        this.containerEl.toggleClass("ft-col-constrained", isConstrained);
        modalEl.toggleClass("ft-no-smart-blocks", noSmartBlocks);
        this.containerEl.toggleClass("ft-no-smart-blocks", noSmartBlocks);
        modalEl.setCssProps({ "--ft-col-max-width": `${layoutConfig.columnMaxWidth}px` });
        contentEl.addClass("task-steps-modal-content");

        window.addEventListener("beforeunload", this.beforeUnloadHandler);

        this.component = new TaskStepsModalView({
            target: contentEl,
            props: {
                app: this.app,
                plugin: this.plugin,
                dataService: this.dataService,
                task: this.task,
                categoryFilepath: this.categoryFilepath,
                closeModal: () => this.close(),
                centerAlignTasks: isCenterAligned,
                showStepsProgressPill: this.plugin?.settings?.showStepsProgressPill ?? false,
                collapseCompletedSteps: this.plugin?.settings?.collapseCompletedSteps ?? true,
                minimalPlaceholders: this.plugin?.settings?.minimalPlaceholders ?? false,
            },
        });
    }

    close() {
        if (ImagePreviewModal.isImagePreviewActive()) {
            return;
        }
        if (this.component) {
            this.component.flushSaveSync();
        }
        super.close();
    }

    onClose() {
        window.removeEventListener("beforeunload", this.beforeUnloadHandler);
        if (this.component) {
            this.component.flushSaveSync();
            this.component.$destroy();
            this.component = null;
        }
    }
}
