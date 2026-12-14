import { App, Modal } from "obsidian";
import TaskHistoryModalView from "./TaskHistoryModalView.svelte";
import type { DataService } from "../DataService";
import type FluentTasksPlugin from "../main";
import type { TaskItem } from "../types";
import { disableSpellcheck } from "../utils/domUtils";

export class TaskHistoryModal extends Modal {
    private component: TaskHistoryModalView | null = null;
    private plugin: FluentTasksPlugin;
    private dataService: DataService;
    private task: TaskItem;
    private categoryFilepath: string;
    private onRestored?: (restoredTask: TaskItem) => void;

    constructor(
        app: App,
        plugin: FluentTasksPlugin,
        dataService: DataService,
        task: TaskItem,
        categoryFilepath: string,
        onRestored?: (restoredTask: TaskItem) => void
    ) {
        super(app);
        this.plugin = plugin;
        this.dataService = dataService;
        this.task = task;
        this.categoryFilepath = categoryFilepath;
        this.onRestored = onRestored;
    }

    onOpen() {
        const { contentEl, modalEl } = this;
        contentEl.empty();
        disableSpellcheck(modalEl);
        modalEl.addClass("task-history-floating-modal");
        contentEl.addClass("task-history-modal-content");

        this.component = new TaskHistoryModalView({
            target: contentEl,
            props: {
                app: this.app,
                plugin: this.plugin,
                dataService: this.dataService,
                task: this.task,
                categoryFilepath: this.categoryFilepath,
                closeModal: () => this.close(),
                onRestored: this.onRestored,
            },
        });
    }

    onClose() {
        if (this.component) {
            this.component.$destroy();
            this.component = null;
        }
        this.contentEl.empty();
    }
}
