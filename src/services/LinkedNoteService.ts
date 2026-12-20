import { App, TFile, TFolder } from "obsidian";
import { DATA_FOLDER, type TaskItem, EventName, STARRED_CATEGORY_PATH } from "../types";
import { EventBus } from "../EventBus";
import { Logger } from "../Logger";
import type { DataService } from "../DataService";

export class LinkedNoteService {
    private static internalRenames: Map<string, number> = new Map();
    private static activeTaskTitleSyncIds: Set<string> = new Set();

    /** Mark a file rename as internal to prevent echo update loops */
    static markInternalRename(oldPath: string, newPath: string, windowMs = 2000): void {
        const expiry = Date.now() + windowMs;
        this.internalRenames.set(`${oldPath}->${newPath}`, expiry);
        this.internalRenames.set(oldPath, expiry);
        this.internalRenames.set(newPath, expiry);
    }

    /** Check if a rename was triggered internally */
    static isInternalRename(oldPath: string, newPath: string): boolean {
        const key = `${oldPath}->${newPath}`;
        const now = Date.now();
        const expKey = this.internalRenames.get(key);
        if (expKey && now <= expKey) return true;
        const expOld = this.internalRenames.get(oldPath);
        if (expOld && now <= expOld) return true;
        const expNew = this.internalRenames.get(newPath);
        if (expNew && now <= expNew) return true;
        return false;
    }

    private static readonly META_TAG_REGEX = /^#?[^_\s]+_[^_\s]+_[^_\s]+_([A-Za-z0-9]+)$/;
    private static readonly LEGACY_FOUR_PART_FILENAME_REGEX = /^[^_]+_[^_]+_[^_]+_([A-Za-z0-9]+)$/;

    /**
     * Sanitize task title into a safe Windows / Obsidian filename segment (no newlines, no illegal wikilink/OS chars).
     */
    static sanitizeNoteTitle(title: string): string {
        if (!title) return "Untitled";
        const cleaned = title
            .replace(/<br\s*\/?>/gi, " ")
            .replace(/<[^>]+>/g, " ")
            .replace(/[\r\n\t]+/g, " ")
            .replace(/[\\/:*?"<>|#^[\]]/g, " ")
            .replace(/\s+/g, " ")
            .replace(/^[\s._-]+|[\s._-]+$/g, "")
            .trim();
        const sliced = cleaned.slice(0, 80).replace(/[\s._-]+$/g, "").trim();
        return sliced || "Untitled";
    }

    /**
     * First 5 filename-safe characters of a task title.
     * Newlines and <br> are skipped (the next line continues the count);
     * * " \ / < > : | ? and other non-letters/digits are dropped, not replaced.
     */
    static noteTitlePrefix(title: string): string {
        const chars: string[] = [];
        const source = (title || "").replace(/<br\s*\/?>/gi, "\n");
        for (const ch of source) {
            if (chars.length >= 5) break;
            if (/[\p{L}\p{N}]/u.test(ch)) chars.push(ch);
        }
        return chars.join("") || "note";
    }

    /** One filename segment: illegal characters removed, no spaces. */
    static sanitizeFilenameSegment(name: string): string {
        const cleaned = (name || "")
            .replace(/[\\/:*?"<>|#^[\]\r\n]/g, "")
            .replace(/\s+/g, "")
            .replace(/^\.+/, "")
            .trim();
        return cleaned || "x";
    }

    /**
     * Extract category name from category filepath
     * e.g. TodoData/编程.md -> 编程
     */
    static getCategoryName(categoryFilepath: string): string {
        return categoryFilepath
            .replace(/\\/g, "/")
            .split("/")
            .pop()
            ?.replace(/\.md$/, "") || "General";
    }

    /**
     * Determine dedicated note directory for a category list
     * e.g. TodoData/安全中转待办.md -> TodoData/安全中转待办
     */
    static getTaskNotesFolder(categoryFilepath: string): string {
        const listName = this.getCategoryName(categoryFilepath);
        return `${DATA_FOLDER}/${listName}`;
    }

    /**
     * Build frontmatter tag identifier: <first 5 title chars>_<List>_<Group>_<taskId>
     * e.g. googl_编程_ABS_l0qztr
     */
    static buildNoteMetaTag(title: string, listName: string, groupName: string, taskId: string): string {
        const prefix = this.noteTitlePrefix(title);
        const list = this.sanitizeFilenameSegment(listName);
        const group = this.sanitizeFilenameSegment(groupName || "ungrouped");
        const id = this.sanitizeFilenameSegment(taskId);
        return `${prefix}_${list}_${group}_${id}`;
    }

    /**
     * Note basename: <List>_<SanitizedTitle>
     * e.g. 编程_googlexxxx
     */
    static buildNoteBasename(title: string, listName: string, _groupName = "ungrouped", _taskId = ""): string {
        const list = this.sanitizeFilenameSegment(listName);
        const cleanTitle = this.sanitizeNoteTitle(title);
        return `${list}_${cleanTitle}`;
    }

    /**
     * Determine standard note path for a task:
     * TodoData/<List>/<List>_<SanitizedTitle>.md (disambiguated with __<taskId> if another task owns that exact filename)
     */
    static getStandardNotePath(
        categoryFilepath: string,
        taskId: string,
        title = "",
        groupName = "ungrouped",
        app?: App,
        currentFilePath?: string
    ): string {
        const categoryName = this.getCategoryName(categoryFilepath);
        const targetFolder = `${DATA_FOLDER}/${categoryName}`;
        const basename = this.buildNoteBasename(title, categoryName, groupName, taskId);
        const candidatePath = `${targetFolder}/${basename}.md`;

        if (app && taskId) {
            const existing = app.vault.getAbstractFileByPath(candidatePath);
            if (existing instanceof TFile && existing.path !== currentFilePath) {
                const ownerId = this.extractTaskIdFromFile(app, existing);
                if (ownerId && ownerId !== taskId) {
                    const idSeg = this.sanitizeFilenameSegment(taskId);
                    return `${targetFolder}/${basename}__${idSeg}.md`;
                }
            }
        }
        return candidatePath;
    }

    /** Extract taskId from a <title5>_<List>_<Group>_<taskId> tag token. */
    static extractTaskIdFromTag(rawTag: unknown): string | null {
        if (typeof rawTag !== "string") return null;
        const clean = rawTag.trim();
        const m = clean.match(this.META_TAG_REGEX);
        return m ? m[1] : null;
    }

    /** Extract taskId from frontmatter object (checking `tags`, `tag`, and legacy `taskId`). */
    static extractTaskIdFromFrontmatterObj(fm?: Record<string, any> | null): string | null {
        if (!fm || typeof fm !== "object") return null;
        if (typeof fm.taskId === "string" && fm.taskId.trim()) {
            return fm.taskId.trim();
        }
        const rawTags = fm.tags ?? fm.tag;
        if (Array.isArray(rawTags)) {
            for (const item of rawTags) {
                const id = this.extractTaskIdFromTag(item);
                if (id) return id;
            }
        } else if (typeof rawTags === "string") {
            const parts = rawTags.split(/[\s,]+/);
            for (const part of parts) {
                const id = this.extractTaskIdFromTag(part);
                if (id) return id;
            }
        }
        return null;
    }

    /** Extract taskId from raw markdown frontmatter block when metadataCache is not yet populated. */
    static extractTaskIdFromRawFrontmatter(content: string): string | null {
        if (!content) return null;
        const fmMatch = content.slice(0, 1200).match(/^---\r?\n([\s\S]*?)\r?\n---/);
        if (!fmMatch) return null;
        const block = fmMatch[1];
        const legacyMatch = block.match(/^\s*taskId:\s*["']?([^"'\r\n]+)["']?/m);
        if (legacyMatch && legacyMatch[1].trim()) {
            return legacyMatch[1].trim();
        }
        const tokens = block.split(/[\s,\-[\]"']+/);
        for (const tok of tokens) {
            const id = this.extractTaskIdFromTag(tok);
            if (id) return id;
        }
        return null;
    }

    /**
     * Extract task ID from a note filename when it uses collision suffix `__<taskId>`,
     * legacy 4-part `<title5>_<List>_<Group>_<taskId>`, or legacy `<List> <taskId>`.
     */
    static extractTaskIdFromFilename(basename: string): string | null {
        const clean = basename.replace(/\.md$/, "").trim();
        const doubleUnderscore = clean.lastIndexOf("__");
        if (doubleUnderscore !== -1 && doubleUnderscore < clean.length - 2) {
            const candidate = clean.slice(doubleUnderscore + 2).trim();
            if (/^[A-Za-z0-9]+$/.test(candidate)) return candidate;
        }
        const fourPart = clean.match(this.LEGACY_FOUR_PART_FILENAME_REGEX);
        if (fourPart) return fourPart[1];

        if (!clean.includes("_")) {
            const lastSpace = clean.lastIndexOf(" ");
            if (lastSpace !== -1) {
                const legacy = clean.slice(lastSpace + 1).trim();
                if (/^[A-Za-z0-9]+$/.test(legacy)) return legacy;
            }
        }
        return null;
    }

    /** True when a basename explicitly encodes the given taskId (legacy `_id`, collision `__id`, or legacy ` id`). */
    static filenameHasTaskId(basename: string, taskId: string): boolean {
        if (!basename || !taskId) return false;
        const clean = basename.replace(/\.md$/, "").trim();
        if (clean.endsWith(`__${taskId}`)) return true;
        if (this.LEGACY_FOUR_PART_FILENAME_REGEX.test(clean) && clean.endsWith(`_${taskId}`)) return true;
        if (!clean.includes("_") && clean.endsWith(` ${taskId}`)) return true;
        return false;
    }

    /** Extract taskId from a TFile via metadataCache frontmatter tags/taskId or legacy filename. */
    static extractTaskIdFromFile(app: App, file: TFile): string | null {
        const cache = app.metadataCache?.getFileCache(file);
        const fromFm = this.extractTaskIdFromFrontmatterObj(cache?.frontmatter);
        if (fromFm) return fromFm;
        return this.extractTaskIdFromFilename(file.basename);
    }

    /** Async taskId extraction falling back to raw frontmatter read when metadataCache is stale. */
    static async extractTaskIdFromFileAsync(app: App, file: TFile): Promise<string | null> {
        const syncId = this.extractTaskIdFromFile(app, file);
        if (syncId) return syncId;
        try {
            const raw = await app.vault.read(file);
            return this.extractTaskIdFromRawFrontmatter(raw);
        } catch {
            return null;
        }
    }

    /** True if file is bound to taskId via frontmatter tag, frontmatter taskId, or legacy filename. */
    static fileMatchesTaskId(app: App, file: TFile, taskId: string): boolean {
        if (!file || !taskId) return false;
        return this.extractTaskIdFromFile(app, file) === taskId || this.filenameHasTaskId(file.basename, taskId);
    }

    /**
     * Ensure a vault folder exists, creating parents if missing
     */
    static async ensureFolderExists(app: App, folderPath: string): Promise<void> {
        const cleanPath = folderPath.replace(/\\/g, "/").replace(/\/+$/, "");
        const existing = app.vault.getAbstractFileByPath(cleanPath);
        if (existing && existing instanceof TFolder) return;

        const parts = cleanPath.split("/");
        let current = "";
        for (const part of parts) {
            current = current ? `${current}/${part}` : part;
            const item = app.vault.getAbstractFileByPath(current);
            if (!item) {
                try {
                    await app.vault.createFolder(current);
                } catch {
                    // Folder may have been created concurrently
                }
            }
        }
    }

    /**
     * Search for a note file by taskId (checking frontmatter tag `<title5>_<List>_<Group>_<taskId>`,
     * legacy frontmatter `taskId`, or legacy filename ending).
     */
    static findFileByTaskId(app: App, taskId: string, categoryFilepath?: string): TFile | null {
        if (!app || !taskId) return null;

        // 1. Search in category's dedicated notes folder first (fastest & most targeted)
        if (categoryFilepath) {
            const folderPath = this.getTaskNotesFolder(categoryFilepath).replace(/\\/g, "/");
            const folder = app.vault.getAbstractFileByPath(folderPath);
            if (folder && folder instanceof TFolder) {
                for (const child of folder.children) {
                    if (child instanceof TFile && child.extension === "md") {
                        if (this.fileMatchesTaskId(app, child, taskId)) {
                            return child;
                        }
                    }
                }
            }
        }

        // 2. Fallback: Search all markdown files in DATA_FOLDER
        const dataFolder = app.vault.getAbstractFileByPath(DATA_FOLDER);
        if (dataFolder && dataFolder instanceof TFolder) {
            const stack: TFolder[] = [dataFolder];
            while (stack.length > 0) {
                const cur = stack.pop()!;
                for (const child of cur.children) {
                    if (child instanceof TFolder) {
                        stack.push(child);
                    } else if (child instanceof TFile && child.extension === "md") {
                        if (this.isCategoryListFile(child)) continue; // Never match category list files
                        if (this.fileMatchesTaskId(app, child, taskId)) {
                            return child;
                        }
                    }
                }
            }
        }

        return null;
    }

    /**
     * Async fallback for findFileByTaskId checking file contents directly if metadataCache is stale
     */
    static async findFileByTaskIdAsync(app: App, taskId: string, categoryFilepath?: string): Promise<TFile | null> {
        const syncMatch = this.findFileByTaskId(app, taskId, categoryFilepath);
        if (syncMatch) return syncMatch;

        if (!app || !taskId) return null;

        if (categoryFilepath) {
            const folderPath = this.getTaskNotesFolder(categoryFilepath).replace(/\\/g, "/");
            const folder = app.vault.getAbstractFileByPath(folderPath);
            if (folder && folder instanceof TFolder) {
                for (const child of folder.children) {
                    if (child instanceof TFile && child.extension === "md") {
                        if (this.isCategoryListFile(child)) continue;
                        const extracted = await this.extractTaskIdFromFileAsync(app, child);
                        if (extracted === taskId) {
                            return child;
                        }
                    }
                }
            }
        }
        return null;
    }

    /**
     * Sanitize a linkpath string to ensure it contains no illegal characters like drive letters (C:)
     * or backslashes before being passed to Obsidian workspace APIs.
     */
    static sanitizeLinkpath(raw?: string): string {
        if (!raw) return "";
        let clean = raw.trim()
            .replace(/^\[\[/, "")
            .replace(/\]\]$/, "")
            .split("|")[0]
            .trim()
            .replace(/\\/g, "/")
            .replace(/\/+/g, "/")
            .replace(/^["']|["']$/g, "")
            .replace(/^[\s\-—–_•*#~]+\s*/, "")
            .trim();

        // If it starts with Windows drive letter like C:/, strip it
        clean = clean.replace(/^[a-zA-Z]:\//, "");
        return clean;
    }

    /**
     * Normalize a note link input for saving in task metadata:
     * Returns a clean wikilink `[[path]]`.
     */
    static normalizeNoteLinkInput(raw?: string): string {
        if (!raw) return "";
        const clean = this.sanitizeLinkpath(raw);
        if (!clean) return "";
        const noExt = clean.replace(/\.md$/, "");
        return `[[${noExt}]]`;
    }

    /**
     * Internal multi-stage resolution from raw note link string or filename query
     */
    static resolveNoteLinkInternal(app: App, raw: string, sourcePath?: string): TFile | null {
        if (!app || !raw) return null;

        // 1. Clean brackets, aliases, anchors, and normalize slashes
        let cleaned = raw.trim();
        // Extract from markdown link [title](path) if present
        const mdLinkMatch = cleaned.match(/^\[(.*?)\]\((.*?)\)$/);
        if (mdLinkMatch) {
            cleaned = mdLinkMatch[2].trim() || mdLinkMatch[1].trim();
        }
        // Strip wikilink brackets
        cleaned = cleaned.replace(/^\[\[/, "").replace(/\]\]$/, "").trim();
        // Strip alias
        cleaned = cleaned.split("|")[0].trim();
        // Strip heading anchor or block anchor
        cleaned = cleaned.split("#")[0].split("^")[0].trim();
        // Replace Windows backslashes with forward slashes
        cleaned = cleaned.replace(/\\/g, "/");
        // Collapse multiple slashes
        cleaned = cleaned.replace(/\/+/g, "/");
        // Strip outer quotes
        cleaned = cleaned.replace(/^["']|["']$/g, "").trim();

        if (!cleaned) return null;

        // 2. Strip Absolute Filesystem Root (Vault Base Path or Drive Letters)
        let relativeCandidate = cleaned;
        try {
            const adapter = app.vault.adapter as any;
            const basePath = (adapter?.basePath || adapter?.path || "").replace(/\\/g, "/").replace(/\/+$/, "");
            if (basePath && relativeCandidate.toLowerCase().startsWith(basePath.toLowerCase())) {
                relativeCandidate = relativeCandidate.slice(basePath.length).replace(/^\/+/, "");
            } else {
                // Check for Windows drive letter e.g. C:/...
                const driveMatch = relativeCandidate.match(/^[a-zA-Z]:\/(.*)$/);
                if (driveMatch) {
                    const afterDrive = driveMatch[1];
                    const vaultName = app.vault.getName();
                    if (vaultName && afterDrive.toLowerCase().startsWith(`${vaultName.toLowerCase()}/`)) {
                        relativeCandidate = afterDrive.slice(vaultName.length + 1).replace(/^\/+/, "");
                    } else {
                        relativeCandidate = afterDrive;
                    }
                }
            }
        } catch {
            // fallback if adapter throws
        }
        relativeCandidate = relativeCandidate.replace(/^\/+/, "");

        // 3. Stage 1: Direct vault path lookup (O(1))
        if (relativeCandidate) {
            let file = app.vault.getAbstractFileByPath(relativeCandidate);
            if (file instanceof TFile && !this.isCategoryListFile(file)) return file;

            if (!relativeCandidate.endsWith(".md")) {
                file = app.vault.getAbstractFileByPath(`${relativeCandidate}.md`);
                if (file instanceof TFile && !this.isCategoryListFile(file)) return file;
            } else {
                file = app.vault.getAbstractFileByPath(relativeCandidate.replace(/\.md$/, ""));
                if (file instanceof TFile && !this.isCategoryListFile(file)) return file;
            }
        }

        // 4. Stage 2: Obsidian metadataCache linkpath lookup
        if (app.metadataCache && relativeCandidate) {
            let cached = app.metadataCache.getFirstLinkpathDest(relativeCandidate, sourcePath || "");
            if (cached instanceof TFile && !this.isCategoryListFile(cached)) return cached;

            const noExt = relativeCandidate.replace(/\.md$/, "");
            if (noExt !== relativeCandidate) {
                cached = app.metadataCache.getFirstLinkpathDest(noExt, sourcePath || "");
                if (cached instanceof TFile && !this.isCategoryListFile(cached)) return cached;
            }
        }

        // 5. Stage 3: Handle stripped prefix candidates (leading -, ——, —, •, *, #, ~)
        const strippedPrefix = relativeCandidate.replace(/^[\s\-—–_•*#~]+\s*/, "").trim();
        if (strippedPrefix && strippedPrefix !== relativeCandidate) {
            let file = app.vault.getAbstractFileByPath(strippedPrefix);
            if (file instanceof TFile && !this.isCategoryListFile(file)) return file;
            if (!strippedPrefix.endsWith(".md")) {
                file = app.vault.getAbstractFileByPath(`${strippedPrefix}.md`);
                if (file instanceof TFile && !this.isCategoryListFile(file)) return file;
            }
            if (app.metadataCache) {
                const cached = app.metadataCache.getFirstLinkpathDest(strippedPrefix, sourcePath || "");
                if (cached instanceof TFile && !this.isCategoryListFile(cached)) return cached;
            }
        }

        // 6. Stage 4: Vault-wide scan across all markdown files ("自动寻找第一个找到的笔记")
        // Strictly exclude category list files (e.g. TodoData/*.md) from note discovery!
        const allMdFiles = app.vault.getMarkdownFiles().filter(f => !this.isCategoryListFile(f));
        if (!allMdFiles || allMdFiles.length === 0) return null;

        // Extract segments for comparison
        const lastSegment = relativeCandidate.split("/").pop() || relativeCandidate;
        const candidateBasename = lastSegment.replace(/\.md$/i, "").trim();
        const cleanCandidateBasename = candidateBasename.replace(/^[\s\-—–_•*#~]+\s*/, "").trim();
        const lowerCleanBasename = cleanCandidateBasename.toLowerCase();
        const lowerRelative = relativeCandidate.toLowerCase().replace(/\.md$/i, "");

        // 6a. Priority A: Path ending match (e.g. Vault/OneNote/... ends with file.path)
        if (relativeCandidate.includes("/")) {
            for (const file of allMdFiles) {
                const filePathLower = file.path.toLowerCase();
                const filePathNoExt = filePathLower.replace(/\.md$/, "");
                if (filePathLower === lowerRelative || filePathNoExt === lowerRelative) {
                    return file;
                }
                if (cleaned.toLowerCase().endsWith(filePathLower) || cleaned.toLowerCase().endsWith(filePathNoExt)) {
                    return file;
                }
                if (filePathLower.endsWith(lowerRelative) || filePathNoExt.endsWith(lowerRelative)) {
                    return file;
                }
            }
        }

        // 6b. Priority B: Exact basename match
        if (cleanCandidateBasename) {
            for (const file of allMdFiles) {
                if (file.basename === cleanCandidateBasename || file.basename === candidateBasename) {
                    return file;
                }
            }
        }

        // 6c. Priority C: Case-insensitive basename match
        if (lowerCleanBasename) {
            for (const file of allMdFiles) {
                if (file.basename.toLowerCase() === lowerCleanBasename || file.basename.toLowerCase() === candidateBasename.toLowerCase()) {
                    return file;
                }
            }
        }

        // 6d. Priority D: Normalized CJK / Punctuation match (ignoring colons, dashes, spaces, full-width vs half-width)
        // e.g. "休闲采集与猫咪料理循环设计：轻量星露谷时钟" vs "休闲采集与猫咪料理循环设计:轻量星露谷时钟"
        const normTarget = cleanCandidateBasename.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
        if (normTarget && normTarget.length >= 2) {
            for (const file of allMdFiles) {
                const normFile = file.basename.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
                if (normFile === normTarget) {
                    return file;
                }
            }
        }

        // 6e. Priority E: Substring match (either file.basename contains target or target contains file.basename)
        if (lowerCleanBasename && lowerCleanBasename.length >= 3) {
            for (const file of allMdFiles) {
                const fileBaseLower = file.basename.toLowerCase();
                if (fileBaseLower.includes(lowerCleanBasename)) {
                    return file;
                }
            }
            for (const file of allMdFiles) {
                const fileBaseLower = file.basename.toLowerCase();
                if (fileBaseLower.length >= 4 && lowerCleanBasename.includes(fileBaseLower)) {
                    return file;
                }
            }
        }

        if (normTarget && normTarget.length >= 4) {
            for (const file of allMdFiles) {
                const normFile = file.basename.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
                if (normFile.length >= 4 && (normFile.includes(normTarget) || normTarget.includes(normFile))) {
                    return file;
                }
            }
        }

        return null;
    }

    /**
     * Resolve the dedicated physical task note file (under TodoData/<Category>/)
     * strictly dedicated to this task.
     * NEVER resolves external referenced notes (e.g. OneNote/..., General/...).
     */
    static resolveTaskNoteFile(app: App, task: TaskItem, categoryFilepath?: string): TFile | null {
        if (!app || !task) return null;

        const effectiveCategoryPath = (categoryFilepath === STARRED_CATEGORY_PATH && task.sourceFilepath)
            ? task.sourceFilepath
            : (categoryFilepath || task.sourceFilepath || "");

        // 1. If task.task_note is explicitly set, resolve it and verify it's under DATA_FOLDER (and not owned by another task)
        if (task.task_note) {
            const resolved = this.resolveNoteLinkInternal(app, task.task_note, effectiveCategoryPath);
            if (resolved instanceof TFile && this.isHardBoundNote(resolved.path) && !this.isCategoryListFile(resolved)) {
                const ownerId = this.extractTaskIdFromFile(app, resolved);
                if (!ownerId || !task.id || ownerId === task.id) {
                    return resolved;
                }
            }
        }

        // 2. Backward compatibility: if task.note_link was a hard-bound note under DATA_FOLDER
        if (task.note_link && this.isHardBoundNote(task.note_link)) {
            const resolved = this.resolveNoteLinkInternal(app, task.note_link, effectiveCategoryPath);
            if (resolved instanceof TFile && this.isHardBoundNote(resolved.path) && !this.isCategoryListFile(resolved)) {
                const ownerId = this.extractTaskIdFromFile(app, resolved);
                if (!ownerId || !task.id || ownerId === task.id) {
                    return resolved;
                }
            }
        }

        // 3. Search by taskId within the category's dedicated notes folder (matches frontmatter tag or legacy filename)
        if (task.id) {
            const fileByTaskId = this.findFileByTaskId(app, task.id, effectiveCategoryPath);
            if (fileByTaskId instanceof TFile && this.isHardBoundNote(fileByTaskId.path) && !this.isCategoryListFile(fileByTaskId)) {
                return fileByTaskId;
            }
        }

        // 4. Direct standard path lookup only if the file on disk actually matches this task's id
        if (effectiveCategoryPath && task.id) {
            const stdPath = this.getStandardNotePath(effectiveCategoryPath, task.id, task.title || "", "ungrouped", app);
            const stdFile = app.vault.getAbstractFileByPath(stdPath);
            if (stdFile instanceof TFile && !this.isCategoryListFile(stdFile) && this.fileMatchesTaskId(app, stdFile, task.id)) {
                return stdFile;
            }
        }

        return null;
    }

    /**
     * Resolve a note link string (e.g. [[Path/Note|Alias]] or Path/Note or bare note title) to a physical TFile,
     * with automatic fallback to taskId matching if link is stale or broken.
     * Strictly rejects category list files!
     */
    static resolveLinkedNoteFile(app: App, noteLink?: string, sourcePath?: string, taskId?: string): TFile | null {
        if (!app) return null;

        // 1. If noteLink is provided, attempt multi-stage resolution first (highest priority)
        if (noteLink && typeof noteLink === "string") {
            const raw = noteLink.trim();
            if (raw) {
                const resolved = this.resolveNoteLinkInternal(app, raw, sourcePath);
                if (resolved && !this.isCategoryListFile(resolved)) return resolved;
            }
        }

        // 2. Fallback: a hard-bound note whose filename ends with this task id
        if (taskId) {
            const fileByTaskId = this.findFileByTaskId(app, taskId, sourcePath);
            if (fileByTaskId && !this.isCategoryListFile(fileByTaskId)) return fileByTaskId;
        }

        return null;
    }

    /**
     * Strip collision disambiguation suffix like ' (1)', ' (2)'
     */
    static stripCollisionSuffix(title: string): string {
        return title.replace(/\s+\(\d+\)$/, "").trim();
    }

    /**
     * Determine if a path or TFile is a root category list file directly under DATA_FOLDER (e.g. TodoData/Meta.md)
     * Category list files are task storage containers and must NEVER be resolved as notes or tasked notes.
     */
    static isCategoryListFile(pathOrFile?: string | TFile | null): boolean {
        if (!pathOrFile) return false;
        const path = typeof pathOrFile === "string" 
            ? pathOrFile.replace(/^\[\[/, "").replace(/\]\]$/, "").split("|")[0].trim().replace(/\\/g, "/")
            : pathOrFile.path.replace(/\\/g, "/");
        if (!path.startsWith(`${DATA_FOLDER}/`)) return false;
        const withExt = path.endsWith(".md") ? path : `${path}.md`;
        const relPath = withExt.slice(DATA_FOLDER.length + 1);
        return !relPath.includes("/");
    }

    /**
     * Check if a note link is a dedicated hard-bound task note under TodoData/ (strictly in a subfolder, e.g. TodoData/Category/Note.md)
     */
    static isHardBoundNote(noteLink?: string): boolean {
        if (!noteLink) return false;
        const clean = noteLink.replace(/^\[\[/, "").replace(/\]\]$/, "").split("|")[0].trim().replace(/\\/g, "/");
        if (!clean.startsWith(`${DATA_FOLDER}/`)) return false;
        const rel = clean.slice(DATA_FOLDER.length + 1);
        return rel.includes("/") && !this.isCategoryListFile(clean.endsWith(".md") ? clean : `${clean}.md`);
    }

    /** Returns true if the Obsidian Trash Explorer plugin is installed/enabled (uses `.trash/`). */
    static hasTrashExplorerPlugin(app: App): boolean {
        const pluginsApi = (app as unknown as {
            plugins?: { plugins?: Record<string, unknown>; enabledPlugins?: Set<string> };
        }).plugins;
        return Boolean(
            pluginsApi?.plugins?.["obsidian-trash-explorer"] ||
            pluginsApi?.enabledPlugins?.has?.("obsidian-trash-explorer")
        );
    }

    /**
     * Move a dedicated task note file to Obsidian's local `.trash/` folder when
     * `obsidian-trash-explorer` is active, otherwise use Obsidian's configured trashFile.
     */
    static async trashTaskNoteFile(app: App, file: TFile): Promise<"local-trash" | "file-manager"> {
        if (this.hasTrashExplorerPlugin(app)) {
            await app.vault.trash(file, false);
            return "local-trash";
        }
        await app.fileManager.trashFile(file);
        return "file-manager";
    }

    /**
     * Open or focus a linked note file in a tab without displacing active view
     */
    static async openLinkedNoteFile(app: App, file: TFile): Promise<void> {
        const leaves = app.workspace.getLeavesOfType("markdown");
        const existingLeaf = leaves.find((l: any) => l.view?.file?.path === file?.path);
        if (existingLeaf) {
            app.workspace.setActiveLeaf(existingLeaf, { focus: true });
        } else {
            const leaf = app.workspace.getLeaf("tab");
            await leaf.openFile(file);
            app.workspace.setActiveLeaf(leaf, { focus: true });
        }
    }

    /**
     * Generate an available non-colliding file path in the target folder
     * Appends (1), (2), etc. if title collisions occur. Ignores currentFilePath if specified.
     */
    static getAvailableNotePath(app: App, targetFolder: string, baseTitle: string, currentFilePath?: string): string {
        const candidate = `${targetFolder}/${baseTitle}.md`;
        const existingFirst = app.vault.getAbstractFileByPath(candidate);
        if (!existingFirst || (currentFilePath && existingFirst.path === currentFilePath)) {
            return candidate;
        }
        let counter = 1;
        while (true) {
            const numberedCandidate = `${targetFolder}/${baseTitle} (${counter}).md`;
            const existingNumbered = app.vault.getAbstractFileByPath(numberedCandidate);
            if (!existingNumbered || (currentFilePath && existingNumbered.path === currentFilePath)) {
                return numberedCandidate;
            }
            counter++;
        }
    }

    /** True when cached frontmatter already holds the exact title and metaTag. */
    static fileHasExpectedFrontmatter(app: App, file: TFile, expectedTitle: string, expectedMetaTag: string): boolean {
        const fm = app.metadataCache?.getFileCache(file)?.frontmatter;
        if (!fm || fm.title !== expectedTitle) return false;
        const rawTags = fm.tags ?? fm.tag;
        if (Array.isArray(rawTags)) {
            return rawTags.some(t => typeof t === "string" && t.replace(/^#/, "").trim() === expectedMetaTag);
        }
        if (typeof rawTags === "string") {
            return rawTags.split(/[\s,]+/).some(t => t.replace(/^#/, "").trim() === expectedMetaTag);
        }
        return false;
    }

    /**
     * Update frontmatter `title` and `tags` (`<title5>_<List>_<Group>_<taskId>`) in note file,
     * preserving any user-added tags while replacing older generated task tags and legacy `taskId`.
     */
    static async updateNoteFrontmatterTitle(
        app: App,
        file: TFile,
        title: string,
        metaTag?: string,
        taskId?: string
    ): Promise<void> {
        const cleanMetaTag = metaTag?.replace(/^#/, "").trim() || "";
        try {
            await app.fileManager.processFrontMatter(file, (fm) => {
                fm.title = title;
                if ("taskId" in fm) {
                    delete fm.taskId;
                }
                if (cleanMetaTag) {
                    const existingTags: string[] = [];
                    const raw = fm.tags ?? fm.tag;
                    if (Array.isArray(raw)) {
                        for (const item of raw) {
                            if (typeof item === "string" && item.trim()) existingTags.push(item.replace(/^#/, "").trim());
                        }
                    } else if (typeof raw === "string" && raw.trim()) {
                        for (const part of raw.split(/[\s,]+/)) {
                            if (part.trim()) existingTags.push(part.replace(/^#/, "").trim());
                        }
                    }
                    const userTags = existingTags.filter(t => {
                        if (t === cleanMetaTag) return false;
                        const extracted = this.extractTaskIdFromTag(t);
                        if (!extracted) return true;
                        return Boolean(taskId && extracted !== taskId);
                    });
                    fm.tags = [cleanMetaTag, ...userTags];
                    if ("tag" in fm) delete fm.tag;
                }
            });
        } catch {
            // Fallback via vault.process if processFrontMatter throws
            await app.vault.process(file, (content) => {
                const fmRegex = /^---\r?\n([\s\S]*?)\r?\n---/;
                const match = content.match(fmRegex);
                const escapedTitle = JSON.stringify(title);
                const tagBlock = cleanMetaTag ? `tags:\n  - ${cleanMetaTag}` : "";
                if (match) {
                    const lines = match[1].split(/\r?\n/).filter(l => !l.trim().startsWith("taskId:"));
                    const titleIdx = lines.findIndex(l => l.trim().startsWith("title:"));
                    if (titleIdx >= 0) {
                        lines[titleIdx] = `title: ${escapedTitle}`;
                    } else {
                        lines.unshift(`title: ${escapedTitle}`);
                    }
                    if (cleanMetaTag && !match[1].includes(cleanMetaTag)) {
                        lines.push(tagBlock);
                    }
                    return content.replace(fmRegex, `---\n${lines.join("\n")}\n---`);
                } else {
                    const header = cleanMetaTag
                        ? `---\ntitle: ${escapedTitle}\n${tagBlock}\n---`
                        : `---\ntitle: ${escapedTitle}\n---`;
                    return `${header}\n\n${content}`;
                }
            });
        }
    }

    /**
     * Create or retrieve the dedicated task note for a task.
     * Note file: TodoData/<List>/<List>_<SanitizedTitle>.md
     * Frontmatter `title` is the full task title; frontmatter `tags` holds `<title5>_<List>_<Group>_<taskId>`.
     */
    static async createOrGetTaskNote(
        app: App,
        task: TaskItem,
        categoryFilepath: string,
        dataService?: DataService
    ): Promise<{ file: TFile; noteLink: string; cleanPath: string }> {
        const effectiveCategoryPath = (categoryFilepath === STARRED_CATEGORY_PATH && task.sourceFilepath)
            ? task.sourceFilepath
            : categoryFilepath;
        const categoryName = this.getCategoryName(effectiveCategoryPath);
        const groupName = dataService
            ? await dataService.findGroupNameForCategory(effectiveCategoryPath)
            : "ungrouped";
        const metaTag = this.buildNoteMetaTag(task.title || "", categoryName, groupName, task.id);

        // 1. Check if an existing dedicated task note exists (strictly under DATA_FOLDER)
        const existingFile = this.resolveTaskNoteFile(app, task, effectiveCategoryPath)
            || (task.id ? await this.findFileByTaskIdAsync(app, task.id, effectiveCategoryPath) : null);

        const standardPath = this.getStandardNotePath(
            effectiveCategoryPath,
            task.id,
            task.title || "",
            groupName,
            app,
            existingFile?.path
        );

        if (existingFile && existingFile.path.startsWith(`${DATA_FOLDER}/`)) {
            let targetFile = existingFile;
            if (existingFile.path !== standardPath) {
                await this.ensureFolderExists(app, this.getTaskNotesFolder(effectiveCategoryPath));
                this.markInternalRename(existingFile.path, standardPath);
                if (dataService) {
                    dataService.markInternalWrite(existingFile.path, 3000);
                    dataService.markInternalWrite(standardPath, 3000);
                }
                try {
                    await app.fileManager.renameFile(existingFile, standardPath);
                    const renamedFile = app.vault.getAbstractFileByPath(standardPath);
                    if (renamedFile instanceof TFile) {
                        targetFile = renamedFile;
                    }
                } catch (err) {
                    void Logger.log(`[TaskNote] Failed to rename old note to standard path:`, err);
                }
            }
            if (dataService) {
                dataService.markInternalWrite(targetFile.path, 3000);
            }
            await this.updateNoteFrontmatterTitle(app, targetFile, task.title, metaTag, task.id);
            const cleanPath = targetFile.path.replace(/\.md$/, "");
            const noteLink = `[[${cleanPath}]]`;
            return { file: targetFile, noteLink, cleanPath };
        }

        // 2. Ensure target folder exists
        const targetFolder = this.getTaskNotesFolder(effectiveCategoryPath);
        await this.ensureFolderExists(app, targetFolder);

        // 3. Initial note content with frontmatter title + metaTag in tags (blank body, never copies task.note)
        const escapedTitle = JSON.stringify(task.title || "");
        const content = `---\ntitle: ${escapedTitle}\ntags:\n  - ${metaTag}\n---\n\n`;

        // 4. Create note file in vault at standardPath
        if (dataService) {
            dataService.markInternalWrite(standardPath, 3000);
        }
        const file = await app.vault.create(standardPath, content);
        const cleanPath = standardPath.replace(/\.md$/, "");
        const noteLink = `[[${cleanPath}]]`;

        void Logger.log(`[TaskNote] Created task note at ${standardPath} for task ${task.id}`);
        return { file, noteLink, cleanPath };
    }

    /**
     * Backward-compatible alias for createOrGetTaskNote
     */
    static async createOrGetLinkedNote(
        app: App,
        task: TaskItem,
        categoryFilepath: string,
        dataService?: DataService
    ): Promise<{ file: TFile; noteLink: string; cleanPath: string }> {
        return this.createOrGetTaskNote(app, task, categoryFilepath, dataService);
    }

    /**
     * Synchronize Task Title -> Note
     * When the task title changes:
     * - Renames the file to <title5>_<List>_<Group>_<taskId>.md
     * - Writes the full task title into the YAML `title` property.
     */
    static async syncTaskTitleToNote(
        app: App,
        task: TaskItem,
        categoryFilepath: string,
        dataService?: DataService
    ): Promise<{ newNoteLink?: string; newTaskNote?: string; noteRenamed: boolean }> {
        if (!task.task_note && !task.note_link && !task.id) return { noteRenamed: false };

        const effectiveCategoryPath = (categoryFilepath === STARRED_CATEGORY_PATH && task.sourceFilepath)
            ? task.sourceFilepath
            : categoryFilepath;

        const categoryName = this.getCategoryName(effectiveCategoryPath);
        const groupName = dataService
            ? await dataService.findGroupNameForCategory(effectiveCategoryPath)
            : "ungrouped";
        const metaTag = this.buildNoteMetaTag(task.title || "", categoryName, groupName, task.id);
        let file = this.resolveTaskNoteFile(app, task, effectiveCategoryPath);
        if (!file && task.id) {
            file = await this.findFileByTaskIdAsync(app, task.id, effectiveCategoryPath);
        }
        if (!file || !file.path.startsWith(`${DATA_FOLDER}/`)) return { noteRenamed: false };

        const standardPath = this.getStandardNotePath(
            effectiveCategoryPath,
            task.id,
            task.title || "",
            groupName,
            app,
            file.path
        );

        let noteRenamed = false;
        const needsRename = file.path.startsWith(`${DATA_FOLDER}/`) && file.path !== standardPath;
        if (task.id) {
            this.activeTaskTitleSyncIds.add(task.id);
        }

        try {
            if (dataService) {
                dataService.markInternalWrite(file.path, 5000);
                if (needsRename) {
                    dataService.markInternalWrite(standardPath, 5000);
                }
                if (effectiveCategoryPath) {
                    dataService.markInternalWrite(effectiveCategoryPath, 5000);
                }
            }

            // Update YAML frontmatter title & tags BEFORE renaming so metadataCache/modify listeners
            // never observe the renamed file with stale frontmatter and revert the task title.
            await this.updateNoteFrontmatterTitle(app, file, task.title, metaTag, task.id);

            // If file is an internal note under DATA_FOLDER at a non-standard path, rename to standardPath
            if (needsRename) {
                const targetFolder = this.getTaskNotesFolder(effectiveCategoryPath);
                await this.ensureFolderExists(app, targetFolder);
                this.markInternalRename(file.path, standardPath, 5000);
                if (dataService) {
                    dataService.markInternalWrite(file.path, 5000);
                    dataService.markInternalWrite(standardPath, 5000);
                    if (effectiveCategoryPath) dataService.markInternalWrite(effectiveCategoryPath, 5000);
                }
                try {
                    await app.fileManager.renameFile(file, standardPath);
                    const renamed = app.vault.getAbstractFileByPath(standardPath);
                    if (renamed instanceof TFile) file = renamed;
                    noteRenamed = true;
                } catch (err) {
                    void Logger.log("[TaskNote] Failed to rename old note to standard path:", err);
                }
            }
        } finally {
            if (task.id) {
                this.activeTaskTitleSyncIds.delete(task.id);
            }
        }

        // Auto-heal task.task_note to standard link ONLY for internal notes
        let linkHealed = false;
        if (file.path.startsWith(`${DATA_FOLDER}/`)) {
            if (dataService) {
                dataService.markInternalWrite(file.path, 5000);
            }
            const cleanPath = file.path.replace(/\.md$/, "");
            const expectedNoteLink = `[[${cleanPath}]]`;
            if (task.task_note !== expectedNoteLink) {
                task.task_note = expectedNoteLink;
                linkHealed = true;
            }
        }

        return {
            newNoteLink: (noteRenamed || linkHealed) ? task.task_note : undefined,
            newTaskNote: (noteRenamed || linkHealed) ? task.task_note : undefined,
            noteRenamed,
        };
    }

    /**
     * Synchronize Note Rename -> Task Title
     * When note is renamed in Obsidian, updates task title & note_link in real-time
     */
    static async syncNoteRenameToTasks(
        app: App,
        dataService: DataService,
        oldPath: string,
        newFile: TFile
    ): Promise<boolean> {
        if (!newFile || newFile.extension !== "md") return false;

        const oldClean = oldPath.replace(/\.md$/, "");
        const newClean = newFile.path.replace(/\.md$/, "");
        const newTitle = newFile.basename;
        const normalizedOldClean = oldClean.replace(/\\/g, "/");
        const normalizedOldPath = oldPath.replace(/\\/g, "/");

        // Check frontmatter tag / legacy taskId / legacy filename
        const frontmatterTaskId = await this.extractTaskIdFromFileAsync(app, newFile);

        // Get all categories in TodoData
        const categories = await dataService.getCategories();
        let anyUpdated = false;

        for (const cat of categories) {
            let tasks: TaskItem[];
            try {
                tasks = await dataService.getTasks(cat.filepath);
            } catch {
                continue;
            }

            const categoryNotesFolder = this.getTaskNotesFolder(cat.filepath).replace(/\\/g, "/");

            for (const task of tasks) {
                let isTaskNoteMatch = false;
                let isExternalLinkMatch = false;

                if (frontmatterTaskId && task.id === frontmatterTaskId) {
                    isTaskNoteMatch = true;
                } else if (task.task_note) {
                    const taskClean = task.task_note.replace(/^\[\[/, "").replace(/\]\]$/, "").split("|")[0].trim().replace(/\\/g, "/");
                    if (taskClean === normalizedOldClean || taskClean === normalizedOldPath || `${taskClean}.md` === normalizedOldPath) {
                        isTaskNoteMatch = true;
                    }
                }

                // Check external note_links
                if (task.note_links && task.note_links.length > 0) {
                    for (let li = 0; li < task.note_links.length; li++) {
                        const lClean = task.note_links[li].replace(/^\[\[/, "").replace(/\]\]$/, "").split("|")[0].trim().replace(/\\/g, "/");
                        if (lClean === normalizedOldClean || lClean === normalizedOldPath || `${lClean}.md` === normalizedOldPath) {
                            task.note_links[li] = `[[${newClean}]]`;
                            isExternalLinkMatch = true;
                        }
                    }
                }
                if (task.note_link) {
                    const taskClean = task.note_link.replace(/^\[\[/, "").replace(/\]\]$/, "").split("|")[0].trim().replace(/\\/g, "/");
                    if (taskClean === normalizedOldClean || taskClean === normalizedOldPath || `${taskClean}.md` === normalizedOldPath) {
                        if (this.isHardBoundNote(task.note_link)) {
                            isTaskNoteMatch = true;
                        } else {
                            task.note_link = `[[${newClean}]]`;
                            isExternalLinkMatch = true;
                        }
                    } else if (!taskClean.includes("/") && normalizedOldPath.startsWith(categoryNotesFolder + "/")) {
                        const oldBase = normalizedOldClean.split("/").pop();
                        if (taskClean === oldBase) {
                            isTaskNoteMatch = true;
                        }
                    }
                }

                if (isTaskNoteMatch) {
                    task.task_note = `[[${newClean}]]`;
                    const fmTitle = app.metadataCache?.getFileCache(newFile)?.frontmatter?.title;
                    const isStandardIdFilename = this.filenameHasTaskId(newTitle, task.id);
                    const listSeg = this.sanitizeFilenameSegment(cat.name);
                    let rawRenamedTitle = this.stripCollisionSuffix(newTitle.replace(new RegExp(`__${task.id}$`), ""));
                    if (rawRenamedTitle.startsWith(`${listSeg}_`)) {
                        rawRenamedTitle = rawRenamedTitle.slice(listSeg.length + 1).trim();
                    } else if (rawRenamedTitle.startsWith(`${cat.name}_`)) {
                        rawRenamedTitle = rawRenamedTitle.slice(cat.name.length + 1).trim();
                    }
                    const currentSanitized = this.sanitizeNoteTitle(task.title);

                    if (!isStandardIdFilename && rawRenamedTitle && rawRenamedTitle !== currentSanitized) {
                        const hasLineBreaks = task.title && (task.title.includes("\n") || /<br\s*\/?>/i.test(task.title));
                        if (hasLineBreaks) {
                            const lines = task.title.split(/\r?\n|<br\s*\/?>/i);
                            lines[0] = rawRenamedTitle;
                            task.title = lines.join("\n");
                        } else {
                            task.title = rawRenamedTitle;
                        }
                        const groupName = await dataService.findGroupNameForCategory(cat.filepath);
                        const metaTag = this.buildNoteMetaTag(task.title, cat.name, groupName, task.id);
                        dataService.markInternalWrite(newFile.path, 3000);
                        await this.updateNoteFrontmatterTitle(app, newFile, task.title, metaTag, task.id);
                    } else if (fmTitle && typeof fmTitle === "string" && fmTitle.trim() && task.title !== fmTitle.trim()) {
                        task.title = fmTitle.trim();
                    }
                }

                if (isTaskNoteMatch || isExternalLinkMatch) {
                    if (task.note_links && task.note_links.length > 0) {
                        task.note_link = task.note_links[0];
                    } else if (isTaskNoteMatch && task.note_link && this.isHardBoundNote(task.note_link)) {
                        delete task.note_link;
                    }
                    anyUpdated = true;

                    // Update task atomically
                    await dataService.updateTask(cat.filepath, task);
                    EventBus.emit(EventName.TASK_UPDATED, {
                        task,
                        categoryFilepath: cat.filepath,
                    });
                }
            }
        }

        return anyUpdated;
    }

    /**
     * Synchronize Note Frontmatter Property -> Task Title
     * When note frontmatter is modified in Obsidian, updates task.title in real-time
     */
    static async syncNotePropertyToTask(
        app: App,
        dataService: DataService,
        file: TFile
    ): Promise<boolean> {
        if (!file || file.extension !== "md") return false;
        const normalizedPath = file.path.replace(/\\/g, "/");
        if (!normalizedPath.startsWith(DATA_FOLDER + "/")) return false;
        const parts = normalizedPath.slice(DATA_FOLDER.length + 1).split("/");
        if (parts.length < 2) return false; // Directly in TodoData root (category list file) -> skip

        const categoryName = parts[0];
        const categoryFilepath = `${DATA_FOLDER}/${categoryName}.md`;

        // 1. Get note frontmatter title property
        let noteTitle: string | undefined = app.metadataCache?.getFileCache(file)?.frontmatter?.title;
        let oldTaskId: string | undefined = app.metadataCache?.getFileCache(file)?.frontmatter?.taskId;

        if (noteTitle === undefined && oldTaskId === undefined) {
            try {
                const raw = await app.vault.read(file);
                const matchTitle = raw.match(/^---\r?\n[\s\S]*?title:\s*["']?([^"'\r\n]+)["']?[\s\S]*?\r?\n---/);
                if (matchTitle) noteTitle = matchTitle[1].trim();
                const matchTask = raw.match(/^---\r?\n[\s\S]*?taskId:\s*["']?([^"'\r\n]+)["']?[\s\S]*?\r?\n---/);
                if (matchTask) oldTaskId = matchTask[1].trim();
            } catch {
                return false;
            }
        }

        if (noteTitle === undefined) return false;

        // 2. Identify task ID: from frontmatter tag, legacy frontmatter taskId, or legacy filename ending
        const taskId = oldTaskId || await this.extractTaskIdFromFileAsync(app, file);
        if (!taskId) return false;
        if (this.activeTaskTitleSyncIds.has(taskId) || dataService.isInternalWrite(file.path)) {
            return false;
        }

        // 3. Find the task in category
        let tasks: TaskItem[];
        try {
            tasks = await dataService.getTasks(categoryFilepath);
        } catch {
            return false;
        }

        let targetTask = tasks.find(t => t.id === taskId);
        let targetCatPath = categoryFilepath;

        if (!targetTask) {
            const categories = await dataService.getCategories();
            for (const cat of categories) {
                if (cat.filepath === categoryFilepath) continue;
                try {
                    const catTasks = await dataService.getTasks(cat.filepath);
                    const found = catTasks.find(t => t.id === taskId);
                    if (found) {
                        targetTask = found;
                        targetCatPath = cat.filepath;
                        break;
                    }
                } catch { /* ignore */ }
            }
        }

        if (!targetTask) return false;

        // 4. If title differs, update task title and realign note filename & tag
        if (targetTask.title !== noteTitle) {
            targetTask.title = noteTitle;
            const syncRes = await this.syncTaskTitleToNote(app, targetTask, targetCatPath, dataService);
            if (syncRes.newTaskNote) {
                targetTask.task_note = syncRes.newTaskNote;
            }
            dataService.markInternalWrite(targetCatPath, 3000);
            await dataService.updateTask(targetCatPath, targetTask);
            EventBus.emit(EventName.TASK_UPDATED, {
                task: targetTask,
                categoryFilepath: targetCatPath,
            });
            void Logger.log(`[LinkedNote] Synced note frontmatter title "${noteTitle}" to task ${targetTask.id}`);
            return true;
        }

        return false;
    }

    /**
     * Handle category list rename:
     * When a list name changes, move TodoData/<OldList> to TodoData/<NewList>
     * and rebuild each note basename with the new list segment.
     */
    static async handleCategoryRename(
        app: App,
        dataService: DataService,
        oldCategoryFilepath: string,
        newCategoryFilepath: string
    ): Promise<{ renamedNotesCount: number; updatedTasksCount: number }> {
        const oldName = this.getCategoryName(oldCategoryFilepath);
        const newName = this.getCategoryName(newCategoryFilepath);
        if (oldName === newName) return { renamedNotesCount: 0, updatedTasksCount: 0 };

        const oldNotesFolderPath = `${DATA_FOLDER}/${oldName}`.replace(/\\/g, "/");
        const newNotesFolderPath = `${DATA_FOLDER}/${newName}`.replace(/\\/g, "/");

        let renamedNotesCount = 0;
        let updatedTasksCount = 0;

        // 1. Rename folder if it exists
        const oldFolder = app.vault.getAbstractFileByPath(oldNotesFolderPath);
        const newFolder = app.vault.getAbstractFileByPath(newNotesFolderPath);

        if (oldFolder && oldFolder instanceof TFolder) {
            if (!newFolder) {
                this.markInternalRename(oldNotesFolderPath, newNotesFolderPath);
                dataService.markInternalWrite(oldNotesFolderPath, 4000);
                dataService.markInternalWrite(newNotesFolderPath, 4000);
                try {
                    await app.fileManager.renameFile(oldFolder, newNotesFolderPath);
                    void Logger.log(`[LinkedNote] Renamed category folder: ${oldNotesFolderPath} -> ${newNotesFolderPath}`);
                } catch (e) {
                    void Logger.log(`[LinkedNote] Error renaming folder ${oldNotesFolderPath} to ${newNotesFolderPath}:`, e);
                }
            } else if (newFolder instanceof TFolder) {
                // Target folder already exists: move children
                const children = [...oldFolder.children];
                for (const child of children) {
                    if (child instanceof TFile && child.extension === "md") {
                        const targetPath = `${newNotesFolderPath}/${child.name}`;
                        this.markInternalRename(child.path, targetPath);
                        dataService.markInternalWrite(child.path, 4000);
                        dataService.markInternalWrite(targetPath, 4000);
                        try {
                            await app.fileManager.renameFile(child, targetPath);
                        } catch (e) {
                            void Logger.log(`[LinkedNote] Error moving child file ${child.path}:`, e);
                        }
                    }
                }
                if (oldFolder.children.length === 0) {
                    try {
                        await app.fileManager.trashFile(oldFolder);
                    } catch {}
                }
            }
        }

        // 2. Auto-sync all tasks & notes in the new category
        const syncRes = await this.autoSyncCategoryLinkedNotes(app, dataService, newCategoryFilepath);
        renamedNotesCount += syncRes.healedNotesCount;
        updatedTasksCount += syncRes.updatedTasksCount;

        return { renamedNotesCount, updatedTasksCount };
    }

    /**
     * Heal every dedicated note in a list to <title5>_<List>_<Group>_<taskId>.md
     * and point task_note at that path.
     */
    static async autoSyncCategoryLinkedNotes(
        app: App,
        dataService: DataService,
        categoryFilepath: string
    ): Promise<{ healedNotesCount: number; updatedTasksCount: number }> {
        const targetFolderPath = this.getTaskNotesFolder(categoryFilepath).replace(/\\/g, "/");

        let healedNotesCount = 0;
        let updatedTasksCount = 0;

        let tasks: TaskItem[];
        try {
            tasks = await dataService.getTasks(categoryFilepath);
        } catch {
            return { healedNotesCount: 0, updatedTasksCount: 0 };
        }

        const categoryName = this.getCategoryName(categoryFilepath);
        const groupName = await dataService.findGroupNameForCategory(categoryFilepath);
        let tasksChanged = false;

        // 1. Check each task in category
        for (const task of tasks) {
            let noteFile = this.resolveTaskNoteFile(app, task, categoryFilepath)
                || (task.id ? await this.findFileByTaskIdAsync(app, task.id, categoryFilepath) : null);

            const standardPath = this.getStandardNotePath(
                categoryFilepath,
                task.id,
                task.title || "",
                groupName,
                app,
                noteFile?.path
            );
            const standardClean = standardPath.replace(/\.md$/, "");
            const standardNoteLink = `[[${standardClean}]]`;
            const metaTag = this.buildNoteMetaTag(task.title || "", categoryName, groupName, task.id);

            if (!(noteFile instanceof TFile)) {
                const candidate = app.vault.getAbstractFileByPath(standardPath);
                if (candidate instanceof TFile && this.fileMatchesTaskId(app, candidate, task.id)) {
                    noteFile = candidate;
                }
            }

            if (noteFile instanceof TFile && noteFile.path.startsWith(`${DATA_FOLDER}/`)) {
                if (noteFile.path !== standardPath) {
                    await this.ensureFolderExists(app, targetFolderPath);
                    this.markInternalRename(noteFile.path, standardPath);
                    dataService.markInternalWrite(noteFile.path, 4000);
                    dataService.markInternalWrite(standardPath, 4000);
                    dataService.markInternalWrite(categoryFilepath, 4000);
                    try {
                        await app.fileManager.renameFile(noteFile, standardPath);
                        healedNotesCount++;
                        void Logger.log(`[TaskNote AutoSync] Renamed note: ${noteFile.path} -> ${standardPath}`);
                    } catch (e) {
                        void Logger.log(`[TaskNote AutoSync] Failed to rename ${noteFile.path} to ${standardPath}:`, e);
                    }
                }

                const freshFile = app.vault.getAbstractFileByPath(standardPath);
                const activeFile = freshFile instanceof TFile ? freshFile : noteFile;
                const activeClean = activeFile.path.replace(/\.md$/, "");
                const activeNoteLink = `[[${activeClean}]]`;

                if (task.task_note !== activeNoteLink) {
                    task.task_note = activeNoteLink;
                    tasksChanged = true;
                    updatedTasksCount++;
                }
                if (task.note_link === activeNoteLink || task.note_link === standardNoteLink) {
                    delete task.note_link;
                    tasksChanged = true;
                }

                if (!this.fileHasExpectedFrontmatter(app, activeFile, task.title || "", metaTag)) {
                    dataService.markInternalWrite(activeFile.path, 4000);
                    await this.updateNoteFrontmatterTitle(app, activeFile, task.title || "", metaTag, task.id);
                }
            }
        }

        // 2. Scan notes folder directly for any notes that still need realignment
        const targetFolder = app.vault.getAbstractFileByPath(targetFolderPath);
        if (targetFolder && targetFolder instanceof TFolder) {
            const children = [...targetFolder.children];
            for (const child of children) {
                if (!(child instanceof TFile) || child.extension !== "md") continue;

                const taskId = await this.extractTaskIdFromFileAsync(app, child);
                if (taskId) {
                    const matchingTask = tasks.find(t => t.id === taskId);
                    const expectedPath = matchingTask
                        ? this.getStandardNotePath(categoryFilepath, taskId, matchingTask.title || "", groupName, app, child.path)
                        : `${targetFolderPath}/${child.basename}.md`;
                    let activeChild: TFile = child;
                    if (child.path !== expectedPath) {
                        this.markInternalRename(child.path, expectedPath);
                        dataService.markInternalWrite(child.path, 4000);
                        dataService.markInternalWrite(expectedPath, 4000);
                        try {
                            await app.fileManager.renameFile(child, expectedPath);
                            const renamed = app.vault.getAbstractFileByPath(expectedPath);
                            if (renamed instanceof TFile) activeChild = renamed;
                            healedNotesCount++;
                            void Logger.log(`[LinkedNote AutoSync] Re-aligned folder note: ${child.path} -> ${expectedPath}`);
                        } catch (e) {
                            void Logger.log(`[LinkedNote AutoSync] Error re-aligning ${child.path}:`, e);
                        }
                    }

                    if (matchingTask) {
                        const metaTag = this.buildNoteMetaTag(matchingTask.title || "", categoryName, groupName, matchingTask.id);
                        if (!this.fileHasExpectedFrontmatter(app, activeChild, matchingTask.title || "", metaTag)) {
                            dataService.markInternalWrite(activeChild.path, 4000);
                            await this.updateNoteFrontmatterTitle(app, activeChild, matchingTask.title || "", metaTag, matchingTask.id);
                        }
                        const cleanPath = activeChild.path.replace(/\.md$/, "");
                        const expectedLink = `[[${cleanPath}]]`;
                        if (matchingTask.task_note !== expectedLink) {
                            matchingTask.task_note = expectedLink;
                            tasksChanged = true;
                            updatedTasksCount++;
                        }
                        if (matchingTask.note_link === expectedLink) {
                            delete matchingTask.note_link;
                            tasksChanged = true;
                        }
                    }
                }
            }
        }

        if (tasksChanged) {
            dataService.markInternalWrite(categoryFilepath, 4000);
            await dataService.saveTasks(categoryFilepath, tasks);
            EventBus.emit(EventName.TASK_UPDATED, { categoryFilepath });
        }

        return { healedNotesCount, updatedTasksCount };
    }

    /**
     * Move a task's dedicated note into the target list folder and rebuild its basename.
     */
    /** Rebuild note basenames after the sidebar group that owns this list is renamed. */
    static async handleGroupRename(
        app: App,
        dataService: DataService,
        categoryFilepath: string
    ): Promise<void> {
        await this.autoSyncCategoryLinkedNotes(app, dataService, categoryFilepath);
    }

    static async handleTaskMove(
        app: App,
        dataService: DataService,
        task: TaskItem,
        sourceCategoryFilepath: string,
        targetCategoryFilepath: string
    ): Promise<boolean> {
        if (sourceCategoryFilepath === targetCategoryFilepath) return false;
        const sourceCatName = this.getCategoryName(sourceCategoryFilepath);
        const targetCatName = this.getCategoryName(targetCategoryFilepath);
        if (sourceCatName === targetCatName) return false;

        // ONLY move dedicated task note under TodoData/ (never touch external note_links)
        const noteFile = this.resolveTaskNoteFile(app, task, sourceCategoryFilepath)
            || (task.id ? await this.findFileByTaskIdAsync(app, task.id, sourceCategoryFilepath) : null);

        if (!noteFile || !(noteFile instanceof TFile) || !noteFile.path.startsWith(`${DATA_FOLDER}/`)) return false;

        const targetFolder = this.getTaskNotesFolder(targetCategoryFilepath);
        await this.ensureFolderExists(app, targetFolder);

        const groupName = await dataService.findGroupNameForCategory(targetCategoryFilepath);
        const newStandardPath = this.getStandardNotePath(
            targetCategoryFilepath,
            task.id,
            task.title || "",
            groupName,
            app,
            noteFile.path
        );
        const metaTag = this.buildNoteMetaTag(task.title || "", targetCatName, groupName, task.id);
        if (noteFile.path === newStandardPath) return false;

        this.markInternalRename(noteFile.path, newStandardPath);
        dataService.markInternalWrite(noteFile.path, 4000);
        dataService.markInternalWrite(newStandardPath, 4000);
        try {
            await app.fileManager.renameFile(noteFile, newStandardPath);
            const movedFile = app.vault.getAbstractFileByPath(newStandardPath);
            if (movedFile instanceof TFile) {
                dataService.markInternalWrite(movedFile.path, 4000);
                await this.updateNoteFrontmatterTitle(app, movedFile, task.title || "", metaTag, task.id);
            }
            const cleanPath = newStandardPath.replace(/\.md$/, "");
            task.task_note = `[[${cleanPath}]]`;
            if (task.note_link && this.isHardBoundNote(task.note_link)) {
                task.note_link = `[[${cleanPath}]]`;
            }
            void Logger.log(`[TaskNote] Moved task note: ${noteFile.path} -> ${newStandardPath}`);
            return true;
        } catch (e) {
            void Logger.log(`[TaskNote] Failed to move note on task move:`, e);
            return false;
        }
    }

    /**
     * Migrate notes that still store `taskId` in frontmatter onto the current basename,
     * then realign every list.
     */
    static async migrateOldLinkedNotes(
        app: App,
        dataService: DataService
    ): Promise<{ migratedCount: number; details: string[] }> {
        const details: string[] = [];
        let migratedCount = 0;

        const dataFolder = app.vault.getAbstractFileByPath(DATA_FOLDER);
        if (!dataFolder || !(dataFolder instanceof TFolder)) {
            return { migratedCount: 0, details: [] };
        }

        for (const child of dataFolder.children) {
            if (!(child instanceof TFolder)) continue; // skip root category files
            const categoryName = child.name;
            const categoryFilepath = `${DATA_FOLDER}/${categoryName}.md`;

            for (const noteFile of child.children) {
                if (!(noteFile instanceof TFile) || noteFile.extension !== "md") continue;

                // Check if file has taskId in frontmatter
                let oldTaskId: string | null = app.metadataCache?.getFileCache(noteFile)?.frontmatter?.taskId ?? null;
                if (!oldTaskId) {
                    try {
                        const raw = await app.vault.read(noteFile);
                        const m = raw.slice(0, 500).match(/^---\r?\n[\s\S]*?taskId:\s*["']?([^"'\r\n]+)["']?[\s\S]*?\r?\n---/);
                        if (m) oldTaskId = m[1].trim();
                    } catch { /* ignore */ }
                }

                if (!oldTaskId) continue; // Not a legacy document with taskId

                // 1. Locate corresponding task
                let targetTask: TaskItem | null = null;
                let targetCatPath = categoryFilepath;
                try {
                    const tasks = await dataService.getTasks(categoryFilepath);
                    targetTask = tasks.find(t => t.id === oldTaskId) ?? null;
                } catch { /* ignore */ }

                if (!targetTask) {
                    const allCats = await dataService.getCategories();
                    for (const cat of allCats) {
                        if (cat.filepath === categoryFilepath) continue;
                        try {
                            const tasks = await dataService.getTasks(cat.filepath);
                            const found = tasks.find(t => t.id === oldTaskId);
                            if (found) {
                                targetTask = found;
                                targetCatPath = cat.filepath;
                                break;
                            }
                        } catch { /* ignore */ }
                    }
                }

                const taskTitle = targetTask ? targetTask.title : noteFile.basename;
                const targetCatName = this.getCategoryName(targetCatPath);
                const groupName = await dataService.findGroupNameForCategory(targetCatPath);
                const standardPath = this.getStandardNotePath(
                    targetCatPath, oldTaskId, taskTitle, groupName, app, noteFile.path
                );
                const metaTag = this.buildNoteMetaTag(taskTitle, targetCatName, groupName, oldTaskId);

                // 2. Update frontmatter: replace taskId with title and tag
                await this.updateNoteFrontmatterTitle(app, noteFile, taskTitle, metaTag, oldTaskId);

                // 3. Rename file if path differs
                let finalFile = noteFile;
                if (noteFile.path !== standardPath) {
                    this.markInternalRename(noteFile.path, standardPath);
                    dataService.markInternalWrite(noteFile.path, 4000);
                    dataService.markInternalWrite(standardPath, 4000);
                    try {
                        await app.fileManager.renameFile(noteFile, standardPath);
                        const renamed = app.vault.getAbstractFileByPath(standardPath);
                        if (renamed instanceof TFile) finalFile = renamed;
                    } catch (err) {
                        void Logger.log(`[LinkedNote Migration] Failed to rename ${noteFile.path} to ${standardPath}:`, err);
                    }
                }

                // 4. Update task task_note
                if (targetTask) {
                    const cleanPath = finalFile.path.replace(/\.md$/, "");
                    const newNoteLink = `[[${cleanPath}]]`;
                    if (targetTask.task_note !== newNoteLink) {
                        targetTask.task_note = newNoteLink;
                        if (targetTask.note_link && this.isHardBoundNote(targetTask.note_link)) {
                            delete targetTask.note_link;
                        }
                        dataService.markInternalWrite(targetCatPath, 4000);
                        await dataService.updateTask(targetCatPath, targetTask);
                        EventBus.emit(EventName.TASK_UPDATED, {
                            task: targetTask,
                            categoryFilepath: targetCatPath,
                        });
                    }
                }

                migratedCount++;
                details.push(`${noteFile.path} -> ${finalFile.path} (title: "${taskTitle}")`);
                void Logger.log(`[LinkedNote Migration] Migrated old note: ${noteFile.path} -> ${finalFile.path}`);
            }
        }

        // 5. Also auto-sync all categories in vault
        try {
            const categories = await dataService.getCategories();
            for (const cat of categories) {
                const res = await this.autoSyncCategoryLinkedNotes(app, dataService, cat.filepath);
                if (res.healedNotesCount > 0) {
                    migratedCount += res.healedNotesCount;
                    details.push(`Auto-synced ${res.healedNotesCount} note(s) in category "${cat.name}"`);
                }
            }
        } catch (e) {
            void Logger.log("[LinkedNote Migration] Error running autoSyncCategoryLinkedNotes across categories:", e);
        }

        return { migratedCount, details };
    }
}
