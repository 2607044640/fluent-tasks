import { Modal, App } from "obsidian";
import ColorThemeModalView from "./ColorThemeModalView.svelte";
import type FluentTasksPlugin from "../main";
import { disableSpellcheck } from "../utils/domUtils";

export class ColorThemeModal extends Modal {
    private component: ColorThemeModalView | null = null;
    private plugin: FluentTasksPlugin;

    constructor(app: App, plugin: FluentTasksPlugin) {
        super(app);
        this.plugin = plugin;
    }

    onOpen() {
        const { contentEl, modalEl } = this;
        contentEl.empty();
        disableSpellcheck(modalEl);
        modalEl.addClass("task-color-floating-modal");
        contentEl.addClass("task-color-modal-content");

        this.component = new ColorThemeModalView({
            target: contentEl,
            props: {
                plugin: this.plugin,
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
