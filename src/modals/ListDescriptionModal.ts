import { App, Modal } from "obsidian";
import { disableSpellcheck } from "../utils/domUtils";

/**
 * Lightweight modal for adding, editing, or clearing an optional per-list description.
 */
export class ListDescriptionModal extends Modal {
    private listName: string;
    private initialDescription: string;
    private onSave: (nextDescription: string) => Promise<void> | void;
    private isSaving: boolean = false;

    constructor(
        app: App,
        listName: string,
        initialDescription: string,
        onSave: (nextDescription: string) => Promise<void> | void
    ) {
        super(app);
        this.listName = listName;
        this.initialDescription = initialDescription;
        this.onSave = onSave;
    }

    onOpen(): void {
        const { contentEl, modalEl } = this;
        contentEl.empty();
        disableSpellcheck(modalEl);
        modalEl.addClass("fluent-list-desc-modal");

        contentEl.createEl("h3", {
            cls: "fluent-list-desc-modal-title",
            text: `List description — ${this.listName}`,
        });

        const textarea = contentEl.createEl("textarea", {
            cls: "fluent-list-desc-textarea",
            attr: {
                rows: "7",
                placeholder: "Add an optional description or context for this list (Markdown supported)...",
            },
        });
        textarea.value = this.initialDescription;

        textarea.addEventListener("keydown", (e: KeyboardEvent) => {
            if (e.isComposing || e.keyCode === 229) return;
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                void this.commitSave(textarea.value);
            }
        });

        contentEl.createDiv({
            cls: "fluent-list-desc-modal-hint",
            text: "Markdown supported · Ctrl+Enter to save · Clear text to hide icon",
        });

        const actionsEl = contentEl.createDiv({ cls: "fluent-list-desc-modal-actions" });
        const leftActionsEl = actionsEl.createDiv({ cls: "fluent-list-desc-modal-actions-left" });
        const rightActionsEl = actionsEl.createDiv({ cls: "fluent-list-desc-modal-actions-right" });

        if (this.initialDescription.trim().length > 0) {
            const clearBtn = leftActionsEl.createEl("button", {
                cls: "mod-warning fluent-list-desc-clear-btn",
                text: "Clear",
                attr: { type: "button" },
            });
            clearBtn.addEventListener("click", () => {
                void this.commitSave("");
            });
        }

        const cancelBtn = rightActionsEl.createEl("button", {
            text: "Cancel",
            attr: { type: "button" },
        });
        cancelBtn.addEventListener("click", () => {
            this.close();
        });

        const saveBtn = rightActionsEl.createEl("button", {
            cls: "mod-cta",
            text: "Save",
            attr: { type: "button" },
        });
        saveBtn.addEventListener("click", () => {
            void this.commitSave(textarea.value);
        });

        requestAnimationFrame(() => {
            textarea.focus();
            const len = textarea.value.length;
            textarea.setSelectionRange(len, len);
        });
    }

    private async commitSave(val: string): Promise<void> {
        if (this.isSaving) return;
        this.isSaving = true;
        try {
            await this.onSave(val);
            this.close();
        } finally {
            this.isSaving = false;
        }
    }

    onClose(): void {
        this.contentEl.empty();
    }
}
