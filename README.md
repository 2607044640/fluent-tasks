# Fluent Tasks

A local-first, three-pane task manager for Obsidian backed by plain Markdown checklists. Built for fast keyboard and drag-and-drop workflows, structured subtasks, visual diff review, and safe script or AI integration.

Version **1.0.66** (`manifest.json`). Desktop and mobile (`isDesktopOnly: false`). Requires Obsidian **1.8.7** or later. Architecture notes: [ARCHITECTURE.md](./ARCHITECTURE.md).

## Why Fluent Tasks

Most task plugins force a trade-off between usability and plain text: either you get a rigid Kanban/query block tied to custom syntax, or you lose subtasks, priority sorting, history, and drag-and-drop. Fluent Tasks keeps every list as a readable `.md` file inside `TodoData/` while providing:

- Full desktop-grade task management (three panes, inline subtasks, image strips, undo/redo, floating modals, blueprint list boards)
- Rendered Markdown inside task titles, subtasks, and notes with customizable themes and reading layouts
- A built-in staging queue (`TodoData/.staging.json`) so external Python scripts or AI assistants can propose task changes for side-by-side rendered diff review before anything touches your real lists
- Per-task backup history restore using the same aligned Markdown diff viewer

No cloud sync, no proprietary database, no telemetry.

## Storage Format

All data stays inside your vault under `TodoData/` (defined as `DATA_FOLDER` in `src/types.ts`):

- One list equals one file: `TodoData/<ListName>.md`
- One task occupies one physical checklist line with trailing JSON metadata inside an Obsidian comment block:

```markdown
- [ ] Draft release notes %%{"weight":7,"id":"a1b2c3","starred":false,"steps":[{"id":"s1","text":"List new commands","done":false}],"note":"Keep it concise.","createdAt":"2026-12-26T00:00:00Z"}%%
```

- Sidebar groups and order: `TodoData/.metadata.json`
- Dedicated task notes: `TodoData/<ListName>/<Title5>_<ListName>_<GroupName>_<taskId>.md` with frontmatter `title` holding the full task title
- Pending staged proposals for visual review: `TodoData/.staging.json` (hidden from the file explorer and excluded from backups)
- Automated and manual snapshots: `TodoData/Backups/`
- Plugin settings and layout overrides: standard Obsidian plugin storage (`data.json`)

## Features

### 1. Staged Review & Task History Diff

#### Pre-Write Staging Queue
- External Queue Monitoring: Watches `TodoData/.staging.json` for pending `add`, `update`, and `move` proposals from scripts or AI assistants without modifying live lists until approved.
- Top-Right Status Beacon: Displays a pulsing emerald indicator with pending count beside the main view overflow menu (visible even in zen mode and empty states).
- Conflict & Drift Detection: Compares each staged `baseTask` against live disk state before review and acceptance; manually edited tasks trigger a conflict banner and are skipped automatically during bulk accept.
- Reversible Commits: Accepted changes write through the standard `DataService` pipeline, integrating with Undo/Redo and emitting live refreshes across open views.

#### Unified Row-Aligned Markdown Diff
- Shared Comparison Workspace: Both Staged Review and Task History Restore share the same full-screen left-rail + dual-column comparison component (`TaskDiffWorkspace`).
- Styled Markdown Diff: Renders headings, bold text, inline code pills, and lists first, then overlays word-level and CJK-aware deletion/addition highlights directly onto visible text without breaking Markdown tags.
- Format-Only Detection: Highlights formatting changes (for example adding bold markers or inline code) with a badge when visible text is unchanged.
- Raw Mode Toggle & Alignment: Switches between rendered Markdown and raw line-numbered monospace source; fenced code blocks stay grouped as atomic units so rows remain horizontally aligned.

#### Task History Restore
- Snapshot Timeline Scanning: Scans `TodoData/Backups/` archives for previous versions of any task and collapses consecutive identical snapshots.
- One-Step Restore: Restores a selected historical snapshot while preserving the task's stable ID and current list path, with Undo support.

### 2. Task Lifecycle & Scheduling

#### Task State & Priority Scoring
- Standard Checklist & Auto-Archive: Completed tasks sink below active items to keep active lists focused.
- Numeric Priority Weights: Optional 1–9 priority weights drive deterministic descending sorting.
- Viewport Highlight & Auto-Commit: Newly created or search-matched tasks scroll smoothly into view with an accent highlight; quick-add drafts auto-commit to prevent accidental loss.

#### Due Dates & Recurrence Engine
- Multi-Pattern Rules: Supports daily, weekday, weekly-on-selected-days, and custom day-interval recurrence.
- Local Calendar Evaluation: Computes due dates using local `YYYY-MM-DD` calendar dates rather than UTC timestamps to prevent timezone shifts.
- In-Place Rollover: Overdue recurring tasks snap forward to the current date and reset subtasks on the same line without creating duplicate task rows.

#### Smart Starred Aggregation
- Virtual Starred Board: Collects starred tasks across all lists into one unified view with bidirectional writes back to each source file.

### 3. Lists, Groups & Linked Notes

#### Hierarchical Organization
- Collapsible Groups: Organizes lists into foldable sidebar groups with globally unique list names across groups and root (`name(1)` collision disambiguation).
- In-Place Renaming: Renaming a list or group updates the disk filename, sidebar metadata, and linked note references together.
- Optional List Descriptions: Stores concise per-list descriptions (`listDescriptions` in `data.json`) with external edit synchronization and a hover preview icon in the header.
- Pinned Header Pills: Pins frequent lists and groups to the main view header bar; group pills open a dropdown of member lists.

#### Dedicated Linked Notes
- Clean Frontmatter-Only Creation: Creating a task note generates a clean frontmatter-only Markdown note without duplicating the task's note body.
- Two-Way Title & Slug Sync: Filenames track the first five alphanumeric characters of the task title while frontmatter preserves the full title.
- Metadata Chip Context Menus & Safe Deletion: Right-clicking task metadata chips (`WHY`, `NOTE`, `SVG`, custom tags) opens context actions, including unlinking and trashing the note file (compatible with Trash Explorer local `.trash/` handling).

### 4. Inline Subtasks, Attachments & Fold Mode

#### Inline Subtask Editing
- Full Inline Parity: Expands subtasks directly inside the main task list with pointer-based drag-and-drop reordering, auto-collapsing completed steps, inline Markdown editing, image strips, and undoable deletion.
- Blank Step Pruning: Removes empty step drafts automatically when editing ends or attachments are cleared.

#### Image Attachments & Lightbox
- Paste, Drop & Reorder: Supports clipboard paste and drag-and-drop image attachments on tasks, subtasks, and notes, with horizontal thumbnail reordering.
- Full-Screen Lightbox: Supports zoom, pan, and opening the underlying vault file.
- Orphan Cleanup: Automatically removes image files no longer referenced by any task or step.

#### Outliner Fold Mode & Markdown Editing
- Per-List Fold Mode: Switches any list between standard layout and collapsible outliner mode with clickable ellipsis indicators.
- Single-Key Toggle Mode: Optional toggle behavior allows one shortcut to alternate fold-all and expand-all inside task lists and Markdown notes.
- Live Preview Editor & Spellcheck Suppression: Uses CodeMirror 6 live preview when editing Markdown fields, with native spellcheck disabled across plugin inputs and modals so technical terms stay clean.
- Structured XML Export: Copies a task (title, active steps, completed steps, notes, rationale, due date) as clean XML tags for downstream documentation or analysis.

### 5. Drag-and-Drop & Blueprint Boards

#### Reordering & Inertial Scrolling
- Vertical & Cross-Pane DnD: Reorders tasks, subtasks, and lists with `requestAnimationFrame` edge auto-scroll and in-flight wheel panning.
- Edge-Only Sidebar Expansion: Optional boundary threshold prevents the collapsed sidebar from opening unintentionally during normal vertical reordering.

#### Quick List Blueprint Board
- Three Layout Modes: Switches between height-packed Grid, freeform multi-column Table Blueprint, and Classic List view.
- Named Columns & Freeform Coordinates: Supports persistent column renaming, automatic empty-column pruning, and inter-column drop zones.
- RTS Edge Auto-Panning: Dragging near board edges activates 8-directional cursors and variable-speed viewport panning.

### 6. Search, History, Backup & Visual Customization

#### Search & Global Undo/Redo
- Global & List-Scoped Search: Matches titles, subtasks, and notes with optional active-only filtering and smooth scroll-to-match highlighting.
- Action History: Tracks creations, edits, priority tweaks, moves, and deletions; merges rapid consecutive edits to the same field and yields to native editor undo while typing.
- Multi-Tier Undo Toasts: Floating corner toasts restore deleted tasks, subtasks, or entire lists.

#### Backup & Sync Safety
- Daily Snapshots & Export: Creates automatic daily JSON archives under `TodoData/Backups/`, plus manual snapshot management and single-file import/export.
- Atomic File I/O: Routes mutations through an atomic pipeline with internal-write windows to avoid echo reloads or partial writes.

#### Visual Customization
- Color Theme Studio: Full-screen live-preview studio for Markdown rendering palettes, dark-mode-only guard, and per-token color overrides.
- Layout Studio: Built-in presets (`reading`, `smart-center`, `wide-left`, `wide-center`), custom presets, and per-list overrides.
- Zen Hover-Reveal Chrome: Optional dimming of peripheral controls until hovered or focused.
- Bilingual UI: Complete English and Simplified Chinese interfaces adapting to Obsidian's language setting.

## Python & AI Integration

Because every list and staging entry uses plain UTF-8 files inside `TodoData/`, external Python scripts, CLI tools, or AI assistants can read and propose edits cleanly without touching Obsidian's internal API.

### Safe Workflow: Stage Instead of Direct Overwrite

Write proposals to `TodoData/.staging.json` using atomic write-and-replace (`.tmp` -> `os.replace`). Fluent Tasks picks up the file immediately, displays the glowing emerald beacon beside the overflow menu, and lets you inspect every change in the aligned rendered Markdown diff modal before committing.

Supported `op` values: `"add"`, `"update"`, `"move"`.

```json
{
  "version": 1,
  "updatedAt": "2026-12-26T02:00:00Z",
  "items": [
    {
      "stageId": "stg_example01",
      "op": "update",
      "createdAt": "2026-12-26T02:00:00Z",
      "updatedAt": "2026-12-26T02:00:00Z",
      "category": "Roadmap",
      "categoryFilepath": "TodoData/Roadmap.md",
      "taskId": "a1b2c3",
      "reason": "Clarify acceptance criteria and bump priority",
      "baseTask": {
        "id": "a1b2c3",
        "title": "Draft release notes",
        "completed": false,
        "starred": false,
        "weight": 5,
        "steps": [],
        "note": "Keep it concise.",
        "createdAt": "2026-12-26T00:00:00Z"
      },
      "proposedTask": {
        "id": "a1b2c3",
        "title": "Draft **1.0.66** release notes",
        "completed": false,
        "starred": false,
        "weight": 7,
        "steps": [
          { "id": "s1", "text": "Cover staging queue schema", "done": false }
        ],
        "note": "Keep it concise.\nInclude Python example.",
        "createdAt": "2026-12-26T00:00:00Z"
      },
      "changedFields": ["title", "weight", "steps", "note"]
    }
  ]
}
```

### Minimal Python Example (Atomic Staging Write)

```python
import json
import os
import uuid
from datetime import datetime, timezone
from pathlib import Path

def stage_new_task(tododata_dir: str, list_name: str, title: str, note: str = "", weight: int = 5, reason: str = "") -> str:
    staging_path = Path(tododata_dir) / ".staging.json"
    if staging_path.exists():
        queue = json.loads(staging_path.read_text(encoding="utf-8-sig"))
    else:
        queue = {"version": 1, "updatedAt": "", "items": []}

    now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    stage_id = f"stg_{uuid.uuid4().hex[:10]}"
    task_id = uuid.uuid4().hex[:8]
    task = {
        "id": task_id,
        "title": title,
        "completed": False,
        "starred": False,
        "weight": weight,
        "steps": [],
        "note": note,
        "createdAt": now,
    }

    queue["items"].append({
        "stageId": stage_id,
        "op": "add",
        "createdAt": now,
        "updatedAt": now,
        "category": list_name,
        "categoryFilepath": f"TodoData/{list_name}.md",
        "taskId": task_id,
        "baseLockHash": None,
        "reason": reason or None,
        "baseTask": None,
        "proposedTask": task,
        "changedFields": ["new"],
    })
    queue["updatedAt"] = now

    tmp_path = staging_path.with_suffix(".json.tmp")
    tmp_path.write_text(json.dumps(queue, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp_path, staging_path)
    return stage_id
```

### Practical Guidelines for External Tools & Assistants

- Keep each task line in `TodoData/<ListName>.md` on a single physical line (encode title line breaks as `<br>`).
- For `update` and `move` entries in `.staging.json`, always include the current `baseTask` snapshot so Fluent Tasks can detect manual edits made after staging.
- Avoid hand-editing `.staging.json` while Obsidian is open; write to a `.tmp` file and replace atomically.
- Leave `TodoData/.staging.json` out of version control or backup sync if you want staged drafts to stay ephemeral.

### Deep-Link URI Handler

Open a specific list or task from scripts, launchers, or notes:

```text
obsidian://fluent-tasks?list=Roadmap
obsidian://fluent-tasks?file=TodoData/Roadmap.md&task=a1b2c3
obsidian://fluent-tasks?starred=1
```

## Installation

### Community Plugins Directory
Search for **Fluent Tasks** in Obsidian Settings -> Community Plugins, then install and enable.

### Via BRAT
In BRAT settings, choose **Add Beta plugin** and enter: `https://github.com/2607044640/fluent-tasks`.

### Manual Build
Requires Node.js. From the plugin directory:

```bash
npm install
npm run build
```

Copy `main.js`, `manifest.json`, and `styles.css` into `<vault>/.obsidian/plugins/fluent-tasks/`, then reload Obsidian and enable **Fluent Tasks**.

## Commands

Static commands (`fluent-tasks:` — no default hotkeys are hardcoded; bind any command in Obsidian Settings -> Hotkeys):

- `open-all-views`: Open all three panels
- `open-sidebar`: Open the task list sidebar
- `open-main-view`: Open the main task list view
- `open-detail-view`: Open the task detail view
- `search-all-tasks`: Global task search modal
- `search-current-list`: Search tasks within current list
- `rename-hovered-list-or-group`: Rename hovered or active list or group
- `open-quick-list-modal`: Open Quick List modal board
- `open-quick-task-modal`: Open Quick Task modal popup
- `open-backup-modal`: Open Backup Manager modal
- `open-color-theme-modal`: Open Color Theme Studio modal
- `open-layout-modal`: Open Layout Studio modal
- `open-staged-review-modal`: Review staged AI task changes
- `toggle-task-star-hover`: Toggle star on hovered task
- `toggle-task-fold-mode`: Toggle task fold mode shortcuts
- `fold-all-tasks`: Fold all tasks in current list
- `expand-all-tasks`: Expand all tasks in current list
- `restore-normal-task-layout`: Restore normal task layout in current list
- `toggle-fold-all-tasks`: Toggle fold/expand all tasks in current list
- `toggle-fold-markdown-note`: Toggle fold/expand all sections in active Markdown note
- `edit-list-description`: Edit current list description
- `undo-action`: Undo last task action
- `redo-action`: Redo last task action
- `navigate-list-back`: Navigate to previous list
- `navigate-list-forward`: Navigate to next list

Dynamic commands:
- `z-jump-to-list-<hash>`: Dedicated jump command per list file path

## Development

```bash
npm run dev       # Watch build
npm run build     # ESLint (--quiet) + production bundle + styles.css sync
npm run lint      # Full ESLint report
```

When changing Svelte components, run `npx svelte-check --fail-on-warnings false` alongside `npx tsc --noEmit --skipLibCheck`.

## License

MIT License. See [LICENSE](./LICENSE) for details.
