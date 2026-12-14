import { Modal, App } from "obsidian";
import LayoutModalView from "./LayoutModalView.svelte";
import type FluentTasksPlugin from "../main";
import { disableSpellcheck } from "../utils/domUtils";

export class LayoutModal extends Modal {
    private component: LayoutModalView | null = null;
    private plugin: FluentTasksPlugin;
    private categoryFilepath: string | null;
    private categoryName: string | null;

    constructor(
        app: App,
        plugin: FluentTasksPlugin,
        categoryFilepath?: string | null,
        categoryName?: string | null
    ) {
        super(app);
        this.plugin = plugin;
        this.categoryFilepath = categoryFilepath || null;
        this.categoryName = categoryName || null;
    }

    onOpen() {
        const { contentEl, modalEl } = this;
        contentEl.empty();
        disableSpellcheck(modalEl);
        modalEl.addClass("task-layout-floating-modal");
        contentEl.addClass("task-layout-modal-content");

        this.component = new LayoutModalView({
            target: contentEl,
            props: {
                plugin: this.plugin,
                categoryFilepath: this.categoryFilepath,
                categoryName: this.categoryName,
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
