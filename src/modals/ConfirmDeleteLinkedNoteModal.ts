import { App, Modal, TFile } from "obsidian";
import type { TaskItem } from "../types";
import { EventName, STARRED_CATEGORY_PATH } from "../types";
import { EventBus } from "../EventBus";
import type { DataService } from "../DataService";
import { LinkedNoteService } from "../services/LinkedNoteService";
import { t } from "../lang/helpers";
import { disableSpellcheck } from "../utils/domUtils";

export class ConfirmDeleteLinkedNoteModal extends Modal {
    private noteFile: TFile;
    private task: TaskItem;
    private onDecision: (deleteNote: boolean | null) => void;
    private hasDecided = false;

    constructor(
        app: App,
        task: TaskItem,
        noteFile: TFile,
        onDecision: (deleteNote: boolean | null) => void
    ) {
        super(app);
        this.task = task;
        this.noteFile = noteFile;
        this.onDecision = onDecision;
    }

    private decide(choice: boolean | null) {
        if (this.hasDecided) return;
        this.hasDecided = true;
        this.onDecision(choice);
    }

    onOpen() {
        const { contentEl, modalEl } = this;
        contentEl.empty();
        disableSpellcheck(modalEl);
        contentEl.addClass("fluent-tasks-delete-modal");

        contentEl.createEl("h3", {
            text: t("confirm_delete_task_note_title", this.task.title),
            cls: "fluent-tasks-delete-modal-heading",
        });

        const fmTitle = this.app.metadataCache?.getFileCache(this.noteFile)?.frontmatter?.title;
        const displayNoteName = (typeof fmTitle === "string" && fmTitle.trim())
            ? fmTitle.trim()
            : (this.task.title?.trim() || this.noteFile.basename);

        const p1 = contentEl.createEl("p", { cls: "fluent-tasks-delete-modal-p1" });
        p1.createSpan({ text: t("confirm_delete_task_note_p1") });
        p1.createEl("strong", {
            text: ` ${displayNoteName} `,
            cls: "fluent-tasks-delete-modal-badge",
        });

        contentEl.createEl("p", {
            text: t("confirm_delete_task_note_p2"),
            cls: "fluent-tasks-delete-modal-p2",
        });

        const btnContainer = contentEl.createDiv({ cls: "fluent-tasks-delete-modal-buttons" });

        // Cancel
        const cancelBtn = btnContainer.createEl("button", { text: t("cancel") });
        cancelBtn.addEventListener("click", () => {
            this.decide(null);
            this.close();
        });

        // Task only
        const taskOnlyBtn = btnContainer.createEl("button", { text: t("delete_task_only_keep_note") });
        taskOnlyBtn.addEventListener("click", () => {
            this.decide(false);
            this.close();
        });

        // Both task and note
        const bothBtn = btnContainer.createEl("button", {
            text: t("delete_task_and_note"),
            cls: "mod-warning",
        });
        bothBtn.addEventListener("click", () => {
            this.decide(true);
            this.close();
        });
    }

    onClose() {
        this.contentEl.empty();
        // Fallback: If closed via Esc or clicking modal backdrop, resolve cancellation cleanly
        this.decide(null);
    }
}

/**
 * Prompt user before deleting a task IF it has a dedicated task note.
 * If no dedicated task note exists on disk (or if only external note links exist),
 * deletes task immediately without modal prompt.
 */
export async function promptDeleteTaskWithLinkedNote(
    app: App,
    task: TaskItem,
    categoryFilepath: string,
    dataService: DataService,
    onDeleted?: () => void | Promise<void>
): Promise<boolean> {
    const effectiveCategoryPath = (categoryFilepath === STARRED_CATEGORY_PATH && task.sourceFilepath)
        ? task.sourceFilepath
        : categoryFilepath;
    const taskNoteFile = LinkedNoteService.resolveTaskNoteFile(app, task, effectiveCategoryPath);

    if (!taskNoteFile || LinkedNoteService.isCategoryListFile(taskNoteFile)) {
        // No dedicated physical task note file exists on disk (or safety check), delete task directly without prompt
        const trashedImages = await dataService.deleteTask(categoryFilepath, task);
        EventBus.emit(EventName.TASK_DELETED, { task, categoryFilepath, trashedImages });
        if (onDeleted) await onDeleted();
        return true;
    }

    return new Promise<boolean>((resolve) => {
        const modal = new ConfirmDeleteLinkedNoteModal(app, task, taskNoteFile, async (deleteNote) => {
            if (deleteNote === null) {
                // User cancelled deletion
                resolve(false);
                return;
            }

            let trashedTaskNote: { path: string; name: string; content?: string } | undefined = undefined;

            if (deleteNote) {
                try {
                    if (!LinkedNoteService.isCategoryListFile(taskNoteFile)) {
                        const originalPath = taskNoteFile.path;
                        const originalName = taskNoteFile.name;
                        let content: string | undefined = undefined;
                        try {
                            content = await app.vault.read(taskNoteFile);
                        } catch { /* ignore */ }
                        trashedTaskNote = { path: originalPath, name: originalName, content };
                        await app.fileManager.trashFile(taskNoteFile);
                    }
                } catch (err) {
                    console.error("Failed to trash task note:", err);
                }
            }

            const trashedImages = await dataService.deleteTask(categoryFilepath, task);
            EventBus.emit(EventName.TASK_DELETED, { 
                task, 
                categoryFilepath,
                trashedTaskNote,
                trashedImages
            });
            if (onDeleted) await onDeleted();
            resolve(true);
        });
        modal.open();
    });
}
