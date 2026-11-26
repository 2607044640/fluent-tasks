import { App, TFile, TFolder } from "obsidian";
import { Logger } from "../Logger";
import { CategoryInfo, DATA_FOLDER, SidebarItem, SidebarItemState, GroupInfo, EventName } from "../types";
import { EventBus } from "../EventBus";
import { AtomicIOPipeline } from "./AtomicIOPipeline";
import { resolveUniqueName } from "../utils/sidebarTreeUtils";
import { MarkdownParser } from "../MarkdownParser";
import { getAllImagesInTask, cleanupOrphanImages, isSameImageRef } from "../utils/imageAttachmentUtils";

export class CategoryService {
    private app: App;
    private io: AtomicIOPipeline;

    constructor(app: App, io: AtomicIOPipeline) {
        this.app = app;
        this.io = io;
    }

    private getMetadataPath(): string {
        return `${DATA_FOLDER}/.metadata.json`;
    }

    /**
     * Resolves an available physical file path on disk within DATA_FOLDER.
     * If TodoData/<baseName>.md exists, tries <baseName>(1).md, <baseName>(2).md, etc.
     */
    getAvailableDiskFilepath(baseName: string, currentFilepath?: string): { filepath: string; basename: string } {
        const cleanPath = (p?: string) => (p || "").replace(/\\/g, "/").replace(/^\/+/, "");
        const normCurrent = currentFilepath ? cleanPath(currentFilepath) : undefined;
        let candidateBasename = baseName;
        let candidatePath = `${DATA_FOLDER}/${candidateBasename}.md`;

        if (normCurrent && cleanPath(candidatePath) === normCurrent) {
            return { filepath: candidatePath, basename: candidateBasename };
        }

        let file = this.app.vault.getAbstractFileByPath(candidatePath);
        if (!file || (normCurrent && cleanPath(file.path) === normCurrent)) {
            return { filepath: candidatePath, basename: candidateBasename };
        }

        const match = baseName.match(/^(.*?)(?:\s*\(([0-9]+)\))?$/);
        const rawBase = (match && match[1]) ? match[1].trim() : baseName;
        let index = (match && match[2]) ? parseInt(match[2], 10) + 1 : 1;

        while (true) {
            candidateBasename = `${rawBase}(${index})`;
            candidatePath = `${DATA_FOLDER}/${candidateBasename}.md`;
            file = this.app.vault.getAbstractFileByPath(candidatePath);
            if (!file || (normCurrent && cleanPath(file.path) === normCurrent)) {
                return { filepath: candidatePath, basename: candidateBasename };
            }
            index++;
        }
    }

    async getSidebarItems(): Promise<SidebarItem[]> {
        await this.io.ensureDataFolder();
        const folder = this.app.vault.getAbstractFileByPath(DATA_FOLDER);
        if (!folder || !(folder instanceof TFolder)) return [];

        // 1. Gather all physical markdown files
        const fileMap = new Map<string, TFile>();
        for (const child of folder.children) {
            if (child instanceof TFile && child.extension === "md" && !child.name.startsWith(".")) {
                fileMap.set(child.basename, child);
            }
        }

        // 2. Load sidebar state from metadata
        const state = await this.loadSidebarState();
        const sidebarItems: SidebarItem[] = [];
        const usedFiles = new Set<string>();
        const seenGroupIds = new Set<string>();
        let hasDuplicateMetadata = false;

        // 3. Reconstruct tree with strict deduplication guards
        for (const itemState of state) {
            if (itemState.type === "group") {
                const groupId = itemState.id || Date.now().toString() + Math.random().toString(36).substring(2, 7);
                if (seenGroupIds.has(groupId)) {
                    hasDuplicateMetadata = true;
                    continue;
                }
                seenGroupIds.add(groupId);

                const groupItems: CategoryInfo[] = [];
                for (const rawChild of itemState.children || []) {
                    const childName = typeof rawChild === "string" ? rawChild : rawChild.name;
                    const childFile = typeof rawChild === "string" ? rawChild : (rawChild.file || rawChild.name);
                    if (!childName && !childFile) continue;

                    let file = childFile ? fileMap.get(childFile) : undefined;
                    if (!file && childName && childName !== childFile) {
                        file = fileMap.get(childName);
                    }

                    if (file) {
                        if (usedFiles.has(file.basename)) {
                            hasDuplicateMetadata = true;
                            continue;
                        }
                        if (typeof rawChild !== "string" || rawChild !== file.basename) {
                            hasDuplicateMetadata = true;
                        }
                        groupItems.push({
                            id: file.path,
                            type: "category",
                            name: file.basename,
                            filepath: file.path
                        });
                        usedFiles.add(file.basename);
                    }
                }
                sidebarItems.push({
                    id: groupId,
                    type: "group",
                    name: itemState.name,
                    items: groupItems,
                    isExpanded: itemState.isExpanded ?? true
                });
            } else if (itemState.type === "category") {
                const childName = itemState.name;
                const childFile = itemState.file || itemState.name;

                let file = childFile ? fileMap.get(childFile) : undefined;
                if (!file && childName && childName !== childFile) {
                    file = fileMap.get(childName);
                }

                if (file) {
                    if (usedFiles.has(file.basename)) {
                        hasDuplicateMetadata = true;
                        continue;
                    }
                    if (itemState.file || itemState.name !== file.basename) {
                        hasDuplicateMetadata = true;
                    }
                    sidebarItems.push({
                        id: file.path,
                        type: "category",
                        name: file.basename,
                        filepath: file.path
                    });
                    usedFiles.add(file.basename);
                }
            }
        }

        // 4. Append orphaned files that weren't in metadata
        for (const [basename, file] of fileMap.entries()) {
            if (!usedFiles.has(basename)) {
                sidebarItems.push({
                    id: file.path,
                    type: "category",
                    name: basename,
                    filepath: file.path
                });
                usedFiles.add(basename);
            }
        }

        // Auto-heal: if corrupt duplicate entries existed in .metadata.json, clean them up
        if (hasDuplicateMetadata) {
            void this.saveSidebarState(sidebarItems);
        }

        return sidebarItems;
    }

    /** Sidebar group display name for a list file. Root lists are "ungrouped". */
    async findGroupNameForCategory(categoryFilepath: string): Promise<string> {
        const cleanPath = (p?: string) => (p || "").replace(/\\/g, "/").replace(/^\/+/, "");
        const target = cleanPath(categoryFilepath);
        const items = await this.getSidebarItems();
        for (const item of items) {
            if (item.type !== "group") continue;
            for (const child of item.items || []) {
                if (cleanPath(child.filepath) === target || cleanPath(child.id) === target) return item.name;
            }
        }

        // Self-healing fallback: inspect raw metadata directly if not present in reconstructed tree
        try {
            const fileBasename = target.split("/").pop()?.replace(/\.md$/, "") || "";
            const state = await this.loadSidebarState();
            for (const item of state) {
                if (item.type !== "group") continue;
                for (const rawChild of item.children || []) {
                    const childFile = typeof rawChild === "string" ? rawChild : (rawChild.file || rawChild.name);
                    if (childFile === fileBasename || cleanPath(`${DATA_FOLDER}/${childFile}.md`) === target) {
                        return item.name;
                    }
                }
            }
        } catch {
            // Ignore fallback inspection errors
        }

        return "ungrouped";
    }

    async loadSidebarState(): Promise<SidebarItemState[]> {
        try {
            const path = this.getMetadataPath();
            // CRITICAL: Use adapter (raw FS) because Obsidian's Vault API ignores dotfiles (.metadata.json)
            const exists = await this.app.vault.adapter.exists(path);
            if (!exists) return [];
            const content = await this.app.vault.adapter.read(path);
            if (!content) return [];
            const parsed = JSON.parse(content) as { sidebar?: SidebarItemState[]; categoryOrder?: string[] } | null;
            if (parsed?.sidebar) {
                return parsed.sidebar;
            } else if (parsed?.categoryOrder) {
                // Migrate from legacy format
                return parsed.categoryOrder.map((name: string) => ({ type: "category", name }));
            }
            return [];
        } catch (e) {
            void Logger.log("ERROR reading sidebar state:", e);
            return [];
        }
    }

    async saveSidebarState(items: SidebarItem[]): Promise<void> {
        await this.io.ensureDataFolder();
        const path = this.getMetadataPath();
        
        const seenFilepaths = new Set<string>();
        const seenGroupIds = new Set<string>();
        const state: SidebarItemState[] = [];

        // Convert UI model back to persistent model with strict deduplication
        for (const item of items) {
            if (item.type === "group") {
                if (seenGroupIds.has(item.id)) continue;
                seenGroupIds.add(item.id);

                const children: string[] = [];
                for (const child of item.items || []) {
                    const normChildFp = (child.filepath || child.id || "").replace(/\\/g, "/");
                    if (seenFilepaths.has(normChildFp)) continue;
                    seenFilepaths.add(normChildFp);

                    const fileBasename = normChildFp.split("/").pop()?.replace(/\.md$/, "") || child.name;
                    children.push(fileBasename);
                }
                state.push({
                    type: "group",
                    id: item.id,
                    name: item.name,
                    isExpanded: item.isExpanded,
                    children: children
                });
            } else if (item.type === "category") {
                const normItemFp = (item.filepath || item.id || "").replace(/\\/g, "/");
                if (seenFilepaths.has(normItemFp)) continue;
                seenFilepaths.add(normItemFp);

                const fileBasename = normItemFp.split("/").pop()?.replace(/\.md$/, "") || item.name;
                state.push({
                    type: "category",
                    name: fileBasename
                });
            }
        }

        const content = JSON.stringify({ sidebar: state }, null, 2);
        
        // CRITICAL: Use adapter.write (raw FS) because Obsidian's Vault API ignores dotfiles
        this.io.markInternalWrite(path);
        await this.app.vault.adapter.write(path, content);
    }

    /**
     * Gathers all category display names across the entire sidebar tree (groups + root).
     * If excludeFilepath is specified, excludes that category from the list.
     */
    getAllCategoryNames(items: SidebarItem[], excludeFilepath?: string): string[] {
        const clean = (p?: string) => (p || "").replace(/\\/g, "/").replace(/^\/+/, "");
        const targetExclude = excludeFilepath ? clean(excludeFilepath) : null;
        const names: string[] = [];
        for (const item of items) {
            if (item.type === "category") {
                if (targetExclude && (clean(item.filepath) === targetExclude || clean(item.id) === targetExclude)) {
                    continue;
                }
                names.push(item.name);
            } else if (item.type === "group" && item.items) {
                for (const child of item.items) {
                    if (targetExclude && (clean(child.filepath) === targetExclude || clean(child.id) === targetExclude)) {
                        continue;
                    }
                    names.push(child.name);
                }
            }
        }
        return names;
    }

    async createCategory(name: string): Promise<CategoryInfo> {
        await this.io.ensureDataFolder();
        const trimmed = name.trim();
        if (!trimmed) {
            throw new Error("Category name cannot be empty");
        }

        const items = await this.getSidebarItems();
        // Invariant: Global list name uniqueness across ALL groups and root
        const allCategoryNames = this.getAllCategoryNames(items);
        const resolvedDisplayName = resolveUniqueName(allCategoryNames, trimmed);

        const { filepath, basename } = this.getAvailableDiskFilepath(resolvedDisplayName);
        const finalName = basename || resolvedDisplayName;

        // Invariant: name is ALWAYS equal to disk file basename
        const newCat: CategoryInfo = { id: filepath, type: "category", name: finalName, filepath };
        items.unshift(newCat);
        await this.saveSidebarState(items);

        // Create the file on disk
        this.io.markInternalWrite(filepath);
        await this.app.vault.create(filepath, "");
        void Logger.log("Created category:", filepath);

        EventBus.emit(EventName.CATEGORY_LIST_CHANGED, { sidebarItems: items });
        return newCat;
    }

    async createGroup(name: string): Promise<GroupInfo> {
        const newGroup: GroupInfo = {
            id: Date.now().toString() + Math.random().toString(36).substring(2, 7),
            type: "group",
            name,
            items: [],
            isExpanded: true
        };
        const items = await this.getSidebarItems();
        items.unshift(newGroup);
        await this.saveSidebarState(items);
        void Logger.log("Created group:", name);
        EventBus.emit(EventName.CATEGORY_LIST_CHANGED, { sidebarItems: items });
        return newGroup;
    }

    async renameGroup(groupId: string, newName: string): Promise<void> {
        const items = await this.getSidebarItems();
        for (const item of items) {
            if (item.type === "group" && item.id === groupId) {
                item.name = newName;
                break;
            }
        }
        await this.saveSidebarState(items);
        void Logger.log("Renamed group:", groupId, "->", newName);
        EventBus.emit(EventName.CATEGORY_LIST_CHANGED, { sidebarItems: items });
    }

    async deleteGroup(groupId: string): Promise<void> {
        const items = await this.getSidebarItems();
        const groupIdx = items.findIndex(i => i.id === groupId && i.type === "group");
        if (groupIdx === -1) return;

        const group = items[groupIdx] as GroupInfo;
        const children = group.items || [];
        items.splice(groupIdx, 1);

        const rootNames = items.filter((i): i is CategoryInfo => i.type === "category").map(c => c.name);
        const resolvedChildren: CategoryInfo[] = [];
        for (const child of children) {
            const uniqueName = resolveUniqueName(rootNames, child.name);
            rootNames.push(uniqueName);
            resolvedChildren.push({
                ...child,
                name: uniqueName
            });
        }
        items.splice(groupIdx, 0, ...resolvedChildren);

        await this.saveSidebarState(items);
        void Logger.log("Deleted group:", groupId);
        EventBus.emit(EventName.CATEGORY_LIST_CHANGED, { sidebarItems: items });
    }

    async deleteCategory(filepath: string): Promise<void> {
        const file = this.app.vault.getAbstractFileByPath(filepath);
        const basename = filepath.split("/").pop()?.replace(/\.md$/, "") || "";

        let fileContent = "";
        const removedImages: string[] = [];
        if (file && file instanceof TFile) {
            try {
                fileContent = await this.app.vault.read(file);
                const tasks = MarkdownParser.parseTasksFromMarkdown(fileContent);
                for (const t of tasks) {
                    for (const img of getAllImagesInTask(t)) {
                        if (!removedImages.some(r => isSameImageRef(r, img))) {
                            removedImages.push(img);
                        }
                    }
                }
            } catch (e) {
                console.error("Failed to read category file before deletion:", e);
            }
        }

        let groupName: string | undefined;
        let index: number = -1;
        let categoryDisplayName = basename;
        const cleanPath = (p?: string) => (p || "").replace(/\\/g, "/").replace(/^\/+/, "");
        const targetNorm = cleanPath(filepath);
        try {
            const currentItems = await this.getSidebarItems();
            for (let i = 0; i < currentItems.length; i++) {
                const item = currentItems[i];
                if (item.type === "category" && (cleanPath(item.filepath) === targetNorm || cleanPath(item.id) === targetNorm)) {
                    categoryDisplayName = item.name;
                    index = i;
                    break;
                } else if (item.type === "group" && item.items) {
                    const subIdx = item.items.findIndex(c => cleanPath(c.filepath) === targetNorm || cleanPath(c.id) === targetNorm);
                    if (subIdx !== -1) {
                        categoryDisplayName = item.items[subIdx].name;
                        groupName = item.name;
                        index = subIdx;
                        break;
                    }
                }
            }
        } catch (e) {
            console.error("Failed to locate category in sidebar before deletion:", e);
        }

        let trashedImages: import("../types").TrashedImageBackup[] = [];
        if (file && file instanceof TFile) {
            this.io.markInternalWrite(filepath);
            await this.app.fileManager.trashFile(file);
            Logger.log("Moved category to trash:", filepath);

            if (removedImages.length > 0) {
                try {
                    trashedImages = await cleanupOrphanImages(removedImages, this.app, (this as any).dataService || null);
                } catch (err) {
                    console.warn("[FluentTasks] Error cleaning orphan images after category deletion:", err);
                }
            }
        }

        // Always clean up from sidebar state, even if file on disk was already missing/trashed
        const items = await this.getSidebarItems();
        const cleanup = (list: SidebarItem[]) => {
            for (let i = list.length - 1; i >= 0; i--) {
                const item = list[i];
                if (item.type === "category" && (cleanPath(item.filepath) === targetNorm || cleanPath(item.id) === targetNorm)) {
                    list.splice(i, 1);
                } else if (item.type === "group" && item.items) {
                    item.items = item.items.filter(c => cleanPath(c.filepath) !== targetNorm && cleanPath(c.id) !== targetNorm);
                }
            }
        };
        cleanup(items);
        await this.saveSidebarState(items);
        EventBus.emit(EventName.CATEGORY_LIST_CHANGED, { sidebarItems: items });

        EventBus.emit(EventName.CATEGORY_DELETED, {
            categoryName: categoryDisplayName,
            categoryFilepath: filepath,
            fileContent,
            groupName,
            index,
            trashedImages,
        });
    }

    async restoreCategory(
        categoryName: string,
        categoryFilepath: string,
        fileContent: string,
        groupName?: string,
        index?: number
    ): Promise<CategoryInfo> {
        await this.io.ensureDataFolder();
        let file = this.app.vault.getAbstractFileByPath(categoryFilepath);
        if (!file) {
            this.io.markInternalWrite(categoryFilepath);
            file = await this.app.vault.create(categoryFilepath, fileContent);
            Logger.log("Restored category file from undo:", categoryFilepath);
        } else if (file instanceof TFile) {
            this.io.markInternalWrite(categoryFilepath);
            await this.app.vault.modify(file, fileContent);
            Logger.log("Overwrote category file from undo:", categoryFilepath);
        }

        const restoredCat: CategoryInfo = {
            id: categoryFilepath,
            type: "category",
            name: categoryName,
            filepath: categoryFilepath,
        };

        const items = await this.getSidebarItems();

        const cleanPath = (p?: string) => (p || "").replace(/\\/g, "/").replace(/^\/+/, "");
        const targetNorm = cleanPath(categoryFilepath);

        // Extract the category if it was appended as an orphan by getSidebarItems()
        let existingItem: CategoryInfo | null = null;
        for (let i = items.length - 1; i >= 0; i--) {
            const item = items[i];
            if (item.type === "category" && (cleanPath(item.filepath) === targetNorm || cleanPath(item.id) === targetNorm)) {
                existingItem = item;
                items.splice(i, 1);
                break;
            } else if (item.type === "group" && item.items) {
                const subIdx = item.items.findIndex(c => cleanPath(c.filepath) === targetNorm || cleanPath(c.id) === targetNorm);
                if (subIdx !== -1) {
                    existingItem = item.items[subIdx];
                    item.items.splice(subIdx, 1);
                    break;
                }
            }
        }

        const catToInsert = existingItem || restoredCat;

        const allOtherNames = this.getAllCategoryNames(items, categoryFilepath);
        catToInsert.name = resolveUniqueName(allOtherNames, catToInsert.name);

        if (groupName) {
            const targetGroup = items.find(item => item.type === "group" && item.name === groupName);
            if (targetGroup && targetGroup.type === "group") {
                if (!targetGroup.items) targetGroup.items = [];
                const insertIdx = typeof index === "number" && index >= 0 && index <= targetGroup.items.length
                    ? index
                    : targetGroup.items.length;
                targetGroup.items.splice(insertIdx, 0, catToInsert);
            } else {
                const insertIdx = typeof index === "number" && index >= 0 && index <= items.length
                    ? index
                    : items.length;
                items.splice(insertIdx, 0, catToInsert);
            }
        } else {
            const insertIdx = typeof index === "number" && index >= 0 && index <= items.length
                ? index
                : items.length;
            items.splice(insertIdx, 0, catToInsert);
        }

        await this.saveSidebarState(items);
        EventBus.emit(EventName.CATEGORY_LIST_CHANGED, { sidebarItems: items });
        EventBus.emit(EventName.CATEGORY_SELECTED, { category: catToInsert });

        return catToInsert;
    }

    async renameCategory(filepath: string, newName: string): Promise<CategoryInfo> {
        const file = this.app.vault.getAbstractFileByPath(filepath);
        if (!file || !(file instanceof TFile)) {
            throw new Error(`Category file not found: ${filepath}`);
        }

        const trimmedName = newName.trim();
        if (!trimmedName) {
            throw new Error("Category name cannot be empty");
        }

        const items = await this.getSidebarItems();

        // 1. Locate the category in the current tree structure using normalized paths
        let targetCat: CategoryInfo | null = null;
        let siblingNames: string[] = [];
        let containingGroup: GroupInfo | null = null;

        const cleanPath = (p?: string) => (p || "").replace(/\\/g, "/").replace(/^\/+/, "");
        const targetNorm = cleanPath(filepath);
        const fileBasename = file.basename;

        const isMatch = (c: CategoryInfo) => {
            const cPath = cleanPath(c.filepath);
            const cId = cleanPath(c.id);
            return cPath === targetNorm || cId === targetNorm;
        };

        for (const item of items) {
            if (item.type === "category") {
                if (isMatch(item)) {
                    targetCat = item;
                    break;
                }
            } else if (item.type === "group" && item.items) {
                const found = item.items.find(isMatch);
                if (found) {
                    targetCat = found;
                    containingGroup = item;
                    break;
                }
            }
        }

        if (!targetCat) {
            // Self-healing fallback: preserve group association if recorded in metadata
            const groupName = await this.findGroupNameForCategory(filepath);
            targetCat = {
                id: file.path,
                type: "category",
                name: fileBasename,
                filepath: file.path
            };
            if (groupName !== "ungrouped") {
                const grp = items.find(i => i.type === "group" && i.name === groupName) as GroupInfo | undefined;
                if (grp) {
                    grp.items = grp.items || [];
                    grp.items.push(targetCat);
                    containingGroup = grp;
                } else {
                    items.push(targetCat);
                }
            } else {
                items.push(targetCat);
            }
        }

        // 2. Determine existing names across the ENTIRE vault (excluding this category)
        const allOtherNames = this.getAllCategoryNames(items, filepath);

        // 3. Resolve unique display name globally (never allow duplicate name in ANY group!)
        const resolvedDisplayName = resolveUniqueName(allOtherNames, trimmedName);

        // 4. Resolve an available disk filename under TodoData/
        const { filepath: newPath, basename: newBasename } = this.getAvailableDiskFilepath(resolvedDisplayName, filepath);

        // Invariant: name is ALWAYS equal to disk file basename
        const finalName = newBasename || resolvedDisplayName;
        targetCat.name = finalName;
        targetCat.id = newPath;
        targetCat.filepath = newPath;

        // 5. Save sidebar state FIRST (ensures metadata is synchronized before disk event fires)
        await this.saveSidebarState(items);

        // 6. If disk path changed, rename the physical file
        if (newPath !== filepath) {
            this.io.markInternalWrite(filepath, 5000);
            this.io.markInternalWrite(newPath, 5000);
            await this.app.vault.rename(file, newPath);
            void Logger.log("Renamed category file:", filepath, "->", newPath);
        }

        const newCat: CategoryInfo = {
            id: newPath,
            type: "category",
            name: finalName,
            filepath: newPath
        };

        EventBus.emit(EventName.CATEGORY_RENAMED, { oldFilepath: filepath, category: newCat });
        EventBus.emit(EventName.CATEGORY_LIST_CHANGED, { sidebarItems: items });
        return newCat;
    }
}
