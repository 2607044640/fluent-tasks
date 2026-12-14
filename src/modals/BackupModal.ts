import { Modal, App } from "obsidian";
import BackupModalView from "./BackupModalView.svelte";
import type { DataService } from "../DataService";
import type FluentTasksPlugin from "../main";
import { disableSpellcheck } from "../utils/domUtils";

export class BackupModal extends Modal {
    private component: BackupModalView | null = null;
    private plugin: FluentTasksPlugin;
    private dataService: DataService;

    constructor(
        app: App,
        plugin: FluentTasksPlugin,
        dataService: DataService
    ) {
        super(app);
        this.plugin = plugin;
        this.dataService = dataService;
    }

    onOpen() {
        const { contentEl, modalEl } = this;
        contentEl.empty();
        disableSpellcheck(modalEl);
        modalEl.addClass("task-backup-floating-modal");
        contentEl.addClass("task-backup-modal-content");

        this.component = new BackupModalView({
            target: contentEl,
            props: {
                app: this.app,
                plugin: this.plugin,
                closeModal: () => this.close(),
            },
        });
    }

    onClose() {
        if (this.component) {
            this.component.$destroy();
            this.component = null;
        }
    }
}
