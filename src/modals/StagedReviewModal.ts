import { App, Modal } from "obsidian";
import StagedReviewModalView from "./StagedReviewModalView.svelte";
import type FluentTasksPlugin from "../main";
import { disableSpellcheck } from "../utils/domUtils";

export class StagedReviewModal extends Modal {
    private component: StagedReviewModalView | null = null;
    private plugin: FluentTasksPlugin;

    constructor(app: App, plugin: FluentTasksPlugin) {
        super(app);
        this.plugin = plugin;
    }

    onOpen() {
        const { contentEl, modalEl } = this;
        contentEl.empty();
        disableSpellcheck(modalEl);
        modalEl.addClass("task-history-floating-modal");
        contentEl.addClass("task-history-modal-content");

        this.component = new StagedReviewModalView({
            target: contentEl,
            props: {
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
        this.contentEl.empty();
    }
}
