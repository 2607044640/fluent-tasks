import { Modal, App } from "obsidian";
import TaskStepsModalView from "./TaskStepsModalView.svelte";
import { ImagePreviewModal } from "./ImagePreviewModal";
import type { DataService } from "../DataService";
import type FluentTasksPlugin from "../main";
import type { TaskItem } from "../types";
import { resolveTaskReadingLayout } from "../settings";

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
        modalEl.addClass("task-steps-floating-modal");
        const readingLayout = resolveTaskReadingLayout(this.plugin?.settings, this.categoryFilepath);
        const isCenterAligned = readingLayout === "smart-center";
        const isReading = readingLayout === "reading";
        modalEl.toggleClass("is-center-aligned", isCenterAligned);
        this.containerEl.toggleClass("is-center-aligned", isCenterAligned);
        modalEl.toggleClass("is-reading-layout", isReading);
        this.containerEl.toggleClass("is-reading-layout", isReading);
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
