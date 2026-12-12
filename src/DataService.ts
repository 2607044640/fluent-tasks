import { App } from "obsidian";
import { TaskItem, CategoryInfo, SidebarItem, GroupInfo, STARRED_CATEGORY_PATH, TrashedImageBackup } from "./types";
import { AtomicIOPipeline } from "./services/AtomicIOPipeline";
import { CategoryService } from "./services/CategoryService";
import { TaskService } from "./services/TaskService";
import { LinkedNoteService } from "./services/LinkedNoteService";
import { getFlatCategories } from "./utils/sidebarTreeUtils";
import { getAllImagesInTask, cleanupOrphanImages, isSameImageRef } from "./utils/imageAttachmentUtils";
import type { HistoryService, TaskUpdateAction } from "./services/HistoryService";

/**
 * DataService.ts
 * Facade pattern bridging the old monolithic DataService to the new atomic microservices.
 */
export class DataService {
    public app: App;
    private io: AtomicIOPipeline;
    private categorySvc: CategoryService;
    private taskSvc: TaskService;
    private historySvc?: HistoryService;

    constructor(app: App) {
        this.app = app;
        this.io = new AtomicIOPipeline(app);
        this.categorySvc = new CategoryService(app, this.io);
        this.taskSvc = new TaskService(this.io);
    }

    public setHistoryService(historySvc: HistoryService): void {
        this.historySvc = historySvc;
    }

    public getApp(): App {
        return this.app;
    }

    async ensureDataFolder(): Promise<void> {
        return this.io.ensureDataFolder();
    }

    isInternalWrite(filepath: string): boolean {
        return this.io.isInternalWrite(filepath);
    }

    markInternalWrite(filepath: string, windowMs?: number): void {
        this.io.markInternalWrite(filepath, windowMs);
    }

    // Category Operations
    async getSidebarItems(): Promise<SidebarItem[]> {
        return this.categorySvc.getSidebarItems();
    }
    async saveSidebarState(items: SidebarItem[]): Promise<void> {
        return this.categorySvc.saveSidebarState(items);
    }
    async createGroup(name: string): Promise<GroupInfo> {
        return this.categorySvc.createGroup(name);
    }
    async renameGroup(groupId: string, newName: string): Promise<void> {
        const items = await this.categorySvc.getSidebarItems();
        const group = items.find(i => i.type === "group" && i.id === groupId);
        const oldName = group && group.type === "group" ? group.name : "";
        const memberPaths = group && group.type === "group"
            ? (group.items || []).map(c => c.filepath)
            : [];
        await this.categorySvc.renameGroup(groupId, newName);
        if (oldName && oldName !== newName) {
            for (const filepath of memberPaths) {
                await LinkedNoteService.handleGroupRename(this.app, this, filepath);
            }
        }
    }
    async findGroupNameForCategory(categoryFilepath: string): Promise<string> {
        return this.categorySvc.findGroupNameForCategory(categoryFilepath);
    }
    async deleteGroup(groupId: string): Promise<void> {
        return this.categorySvc.deleteGroup(groupId);
    }

    async getCategories(): Promise<CategoryInfo[]> {
        const items = await this.categorySvc.getSidebarItems();
        return getFlatCategories(items);
    }
    async createCategory(name: string): Promise<CategoryInfo> {
        return this.categorySvc.createCategory(name);
    }
    async deleteCategory(filepath: string): Promise<void> {
        return this.categorySvc.deleteCategory(filepath);
    }
    async restoreCategory(
        categoryName: string,
        categoryFilepath: string,
        fileContent: string,
        groupName?: string,
        index?: number
    ): Promise<CategoryInfo> {
        return this.categorySvc.restoreCategory(categoryName, categoryFilepath, fileContent, groupName, index);
    }
    async renameCategory(filepath: string, newName: string): Promise<CategoryInfo> {
        const oldFilepath = filepath;
        const newCat = await this.categorySvc.renameCategory(filepath, newName);
        await LinkedNoteService.handleCategoryRename(this.app, this, oldFilepath, newCat.filepath);
        return newCat;
    }

    // Task Operations
    async getTasks(categoryFilepath: string): Promise<TaskItem[]> {
        if (categoryFilepath === STARRED_CATEGORY_PATH) {
            const categories = await this.getCategories();
            const starredTasks: TaskItem[] = [];
            for (const cat of categories) {
                const tasks = await this.taskSvc.getTasks(cat.filepath);
                for (const t of tasks) {
                    if (t.starred) {
                        t.sourceFilepath = cat.filepath;
                        t.sourceCategoryName = cat.name;
                        starredTasks.push(t);
                    }
                }
            }
            return starredTasks;
        }
        return this.taskSvc.getTasks(categoryFilepath);
    }

    async getStarredCount(): Promise<number> {
        const categories = await this.getCategories();
        let count = 0;
        for (const cat of categories) {
            const tasks = await this.taskSvc.getTasks(cat.filepath);
            for (const t of tasks) {
                if (t.starred && !t.completed) {
                    count++;
                }
            }
        }
        return count;
    }

    async getTotalStarredCount(): Promise<number> {
        const categories = await this.getCategories();
        let count = 0;
        for (const cat of categories) {
            const tasks = await this.taskSvc.getTasks(cat.filepath);
            for (const t of tasks) {
                if (t.starred) {
                    count++;
                }
            }
        }
        return count;
    }

    async findCategoryForTaskId(taskId: string): Promise<string | null> {
        const categories = await this.getCategories();
        for (const cat of categories) {
            const tasks = await this.taskSvc.getTasks(cat.filepath);
            if (tasks.some(t => t.id === taskId)) {
                return cat.filepath;
            }
        }
        return null;
    }

    async saveTasks(categoryFilepath: string, tasks: TaskItem[]): Promise<TrashedImageBackup[]> {
        if (categoryFilepath === STARRED_CATEGORY_PATH) {
            const trashed: TrashedImageBackup[] = [];
            for (const task of tasks) {
                const targetFile = task.sourceFilepath || await this.findCategoryForTaskId(task.id);
                if (targetFile) {
                    const part = await this.updateTask(targetFile, task);
                    trashed.push(...part);
                }
            }
            return trashed;
        }

        // Detect any removed images across the file before saving
        const removedImages: string[] = [];
        try {
            const oldTasks = await this.taskSvc.getTasks(categoryFilepath);
            const newImgs: string[] = [];
            for (const t of tasks) {
                for (const img of getAllImagesInTask(t)) {
                    newImgs.push(img);
                }
            }
            for (const oldT of oldTasks) {
                for (const oldImg of getAllImagesInTask(oldT)) {
                    if (!newImgs.some(newImg => isSameImageRef(newImg, oldImg))) {
                        if (!removedImages.some(r => isSameImageRef(r, oldImg))) {
                            removedImages.push(oldImg);
                        }
                    }
                }
            }
        } catch (err) {
            console.warn("[FluentTasks] Error checking removed images in saveTasks:", err);
        }

        await this.taskSvc.saveTasks(categoryFilepath, tasks);

        let trashedImages: TrashedImageBackup[] = [];
        if (removedImages.length > 0) {
            try {
                trashedImages = await cleanupOrphanImages(removedImages, this.app, this);
            } catch (err) {
                console.warn("[FluentTasks] Error cleaning orphan images in saveTasks:", err);
            }
        }
        return trashedImages;
    }

    async addTask(categoryFilepath: string, title: string, options?: Partial<TaskItem>): Promise<TaskItem> {
        let createdTask: TaskItem;
        let targetPath = categoryFilepath;
        if (categoryFilepath === STARRED_CATEGORY_PATH) {
            const categories = await this.getCategories();
            if (categories.length === 0) {
                throw new Error("No category available to add task");
            }
            const targetCat = categories[0];
            targetPath = targetCat.filepath;
            const newTask = await this.taskSvc.addTask(targetCat.filepath, title, { ...options, starred: true });
            newTask.sourceFilepath = targetCat.filepath;
            newTask.sourceCategoryName = targetCat.name;
            await this.taskSvc.updateTask(targetCat.filepath, newTask);
            createdTask = newTask;
        } else {
            createdTask = await this.taskSvc.addTask(categoryFilepath, title, options);
        }

        if (this.historySvc && !this.historySvc.isUndoingOrRedoing) {
            this.historySvc.recordTaskCreated(targetPath, createdTask);
        }
        return createdTask;
    }

    async updateTask(
        categoryFilepath: string,
        updatedTask: TaskItem,
        options?: { historyFieldOverride?: TaskUpdateAction["field"] }
    ): Promise<TrashedImageBackup[]> {
        const effectiveFilepath = categoryFilepath === STARRED_CATEGORY_PATH
            ? (updatedTask.sourceFilepath || await this.findCategoryForTaskId(updatedTask.id) || categoryFilepath)
            : categoryFilepath;

        if (categoryFilepath === STARRED_CATEGORY_PATH && !effectiveFilepath) {
            throw new Error(`Failed to locate source category for task ${updatedTask.id}`);
        }

        // Detect any removed images from this specific task before update
        let oldTask: TaskItem | undefined = undefined;
        let removedImages: string[] = [];
        try {
            const existingTasks = await this.taskSvc.getTasks(effectiveFilepath);
            oldTask = existingTasks.find(t => t.id === updatedTask.id);
            if (oldTask) {
                const oldImgs = getAllImagesInTask(oldTask);
                const newImgs = getAllImagesInTask(updatedTask);
                removedImages = oldImgs.filter(oldImg => !newImgs.some(newImg => isSameImageRef(newImg, oldImg)));
            }
        } catch (err) {
            console.warn("[FluentTasks] Error checking existing task images before update:", err);
        }

        await this.taskSvc.updateTask(effectiveFilepath, updatedTask);

        let trashedImages: TrashedImageBackup[] = [];
        if (removedImages.length > 0) {
            try {
                trashedImages = await cleanupOrphanImages(removedImages, this.app, this, updatedTask.id);
            } catch (err) {
                console.warn("[FluentTasks] Error cleaning up removed images after task update:", err);
            }
        }

        if (oldTask && this.historySvc && !this.historySvc.isUndoingOrRedoing) {
            this.historySvc.recordTaskUpdate(
                effectiveFilepath,
                oldTask,
                updatedTask,
                trashedImages,
                options?.historyFieldOverride
            );
        }

        return trashedImages;
    }

    async deleteTask(categoryFilepath: string, task: TaskItem): Promise<TrashedImageBackup[]> {
        const targetFile = categoryFilepath === STARRED_CATEGORY_PATH
            ? (task.sourceFilepath || await this.findCategoryForTaskId(task.id) || categoryFilepath)
            : categoryFilepath;

        if (categoryFilepath === STARRED_CATEGORY_PATH && !targetFile) {
            throw new Error(`Failed to locate source category for task ${task.id}`);
        }

        let taskIndex: number | undefined = undefined;
        let existingTaskOnDisk: TaskItem | undefined = undefined;
        try {
            const existingTasks = await this.taskSvc.getTasks(targetFile);
            const foundIdx = existingTasks.findIndex(t => t.id === task.id);
            if (foundIdx !== -1) {
                taskIndex = foundIdx;
                existingTaskOnDisk = existingTasks[foundIdx];
            }
        } catch (err) {
            console.warn("[FluentTasks] Error checking task index before delete:", err);
        }

        // Union images from both caller's task and on-disk task so mutating before empty-task delete never misses images
        const imagesToInspect: string[] = [];
        for (const source of [existingTaskOnDisk, task]) {
            if (!source) continue;
            for (const img of getAllImagesInTask(source)) {
                if (!imagesToInspect.some(existing => isSameImageRef(existing, img))) {
                    imagesToInspect.push(img);
                }
            }
        }

        await this.taskSvc.deleteTask(targetFile, task);
        let trashedImages: TrashedImageBackup[] = [];
        if (imagesToInspect.length > 0) {
            trashedImages = await cleanupOrphanImages(imagesToInspect, this.app, this, task.id);
        }

        const taskForHistory = existingTaskOnDisk ?? task;
        if (this.historySvc && !this.historySvc.isUndoingOrRedoing) {
            this.historySvc.recordTaskDeleted(targetFile, taskForHistory, taskIndex, trashedImages);
        }

        return trashedImages;
    }

    async moveTask(task: TaskItem, sourceFilepath: string, targetFilepath: string): Promise<void> {
        const actualSource = sourceFilepath === STARRED_CATEGORY_PATH 
            ? (task.sourceFilepath || await this.findCategoryForTaskId(task.id) || sourceFilepath)
            : sourceFilepath;
        await LinkedNoteService.handleTaskMove(this.app, this, task, actualSource, targetFilepath);
        await this.taskSvc.moveTask(task, actualSource, targetFilepath);

        if (this.historySvc && !this.historySvc.isUndoingOrRedoing) {
            this.historySvc.recordTaskMoved(actualSource, targetFilepath, task);
        }
    }

    /** Deep search across tasks — matches title, steps text, and note content */
    async searchTasks(query: string, scopeFilepath?: string | null): Promise<Array<{ task: TaskItem; category: CategoryInfo; matchField: string }>> {
        const results: Array<{ task: TaskItem; category: CategoryInfo; matchField: string }> = [];
        const q = query.toLowerCase().trim();
        if (!q) return results;

        const categories = await this.getCategories();
        const targetCategories = scopeFilepath
            ? categories.filter(c => c.filepath === scopeFilepath)
            : categories;

        for (const cat of targetCategories) {
            const tasks = await this.getTasks(cat.filepath);
            for (const task of tasks) {
                if (task.title.toLowerCase().includes(q)) {
                    results.push({ task, category: cat, matchField: "Title" });
                } else if (task.steps && task.steps.some(s => s.text.toLowerCase().includes(q))) {
                    results.push({ task, category: cat, matchField: "Steps" });
                } else if (task.note && task.note.toLowerCase().includes(q)) {
                    results.push({ task, category: cat, matchField: "Note" });
                }
            }
        }
        return results;
    }

    /**
     * Rollover all recurring tasks across all categories.
     * Returns true if any files were updated.
     */
    async rolloverRecurringTasks(): Promise<boolean> {
        const categories = await this.getCategories();
        let anyChanged = false;
        for (const cat of categories) {
            const changed = await this.taskSvc.rolloverTasksInFile(cat.filepath);
            if (changed) anyChanged = true;
        }
        return anyChanged;
    }
}
