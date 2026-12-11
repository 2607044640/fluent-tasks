import type { TaskStep } from "../types";
import { createVerticalAutoScroll } from "./dndUtils";

export interface StepDndSnapshot {
    isDragging: boolean;
    draggedStepId: string | null;
    indicatorY: number | null;
}

export interface StepPointerDndOptions {
    getSteps: () => TaskStep[];
    getListEl: () => HTMLElement | null;
    getScrollEl: () => HTMLElement | null;
    itemSelector: string;
    onStateChange: (snapshot: StepDndSnapshot) => void;
    onReorder: (nextSteps: TaskStep[]) => void;
    onDragStart?: () => void;
}

const DRAG_THRESHOLD_PX = 4;

/**
 * Pointer-event Physics DnD controller for variable-height task steps.
 * Replaces layout-thrashing DOM swaps with a GPU-translated compact drag pill,
 * zero-dead-zone insertion line, and uniform rAF edge auto-scroll.
 */
export class StepPointerDndController {
    private opts: StepPointerDndOptions;
    private autoScroll: ReturnType<typeof createVerticalAutoScroll>;

    private isTracking = false;
    private isDragging = false;
    private draggedStepId: string | null = null;
    private fromIdx = -1;
    private targetIndex = -1;
    private indicatorY: number | null = null;

    private startX = 0;
    private startY = 0;
    private lastClientX = 0;
    private lastClientY = 0;

    private ghostEl: HTMLDivElement | null = null;
    private boundScrollEl: HTMLElement | null = null;
    private clickShieldTimer: number | null = null;
    private clickShieldHandler: ((e: MouseEvent) => void) | null = null;

    constructor(opts: StepPointerDndOptions) {
        this.opts = opts;
        this.autoScroll = createVerticalAutoScroll(opts.getScrollEl);
    }

    public startPointerDown(e: PointerEvent, step: TaskStep): void {
        if (e.button !== 0 || !step.id) return;
        const steps = this.opts.getSteps();
        const idx = steps.findIndex((s) => s.id === step.id);
        if (idx < 0) return;

        e.preventDefault();
        e.stopPropagation();

        this.cleanupListeners();
        this.isTracking = true;
        this.isDragging = false;
        this.draggedStepId = step.id;
        this.fromIdx = idx;
        this.targetIndex = idx;
        this.indicatorY = null;
        this.startX = e.clientX;
        this.startY = e.clientY;
        this.lastClientX = e.clientX;
        this.lastClientY = e.clientY;

        window.addEventListener("pointermove", this.handlePointerMove, true);
        window.addEventListener("pointerup", this.handlePointerUp, true);
        window.addEventListener("pointercancel", this.handleCancel, true);
        window.addEventListener("keydown", this.handleKeyDown, true);
        window.addEventListener("blur", this.handleCancel);
    }

    public destroy(): void {
        this.cleanupListeners();
        this.teardownDragVisuals();
        this.removeClickShield();
        this.autoScroll.stop();
        this.isTracking = false;
        this.isDragging = false;
        this.draggedStepId = null;
    }

    private emitState(): void {
        this.opts.onStateChange({
            isDragging: this.isDragging,
            draggedStepId: this.isDragging ? this.draggedStepId : null,
            indicatorY: this.isDragging ? this.indicatorY : null,
        });
    }

    private handlePointerMove = (e: PointerEvent): void => {
        if (!this.isTracking) return;
        this.lastClientX = e.clientX;
        this.lastClientY = e.clientY;

        if (!this.isDragging) {
            if (Math.hypot(e.clientX - this.startX, e.clientY - this.startY) < DRAG_THRESHOLD_PX) {
                return;
            }
            this.beginDrag();
        }

        e.preventDefault();
        this.positionGhost(e.clientX, e.clientY);
        this.autoScroll.onPointerMove(e);
        this.updateDropTarget(e.clientY);
    };

    private beginDrag(): void {
        const steps = this.opts.getSteps();
        const step = steps.find((s) => s.id === this.draggedStepId);
        if (!step) {
            this.handleCancel();
            return;
        }

        this.isDragging = true;
        window.getSelection()?.removeAllRanges();
        document.body.classList.add("fluent-step-dragging");
        this.opts.onDragStart?.();

        this.createGhost(step);
        this.positionGhost(this.lastClientX, this.lastClientY);

        this.boundScrollEl = this.opts.getScrollEl();
        if (this.boundScrollEl) {
            this.boundScrollEl.addEventListener("scroll", this.handleContainerScroll, { passive: true });
        }
        this.autoScroll.setActive(true);
        this.updateDropTarget(this.lastClientY);
    }

    private handleContainerScroll = (): void => {
        if (!this.isDragging) return;
        this.updateDropTarget(this.lastClientY);
    };

    private handleKeyDown = (e: KeyboardEvent): void => {
        if (e.key === "Escape" && this.isTracking) {
            e.preventDefault();
            e.stopPropagation();
            this.handleCancel();
        }
    };

    private handlePointerUp = (e: PointerEvent): void => {
        if (!this.isTracking) return;
        const wasDragging = this.isDragging;
        const from = this.fromIdx;
        const target = this.targetIndex;

        this.cleanupListeners();
        this.autoScroll.stop();
        this.teardownDragVisuals();

        this.isTracking = false;
        this.isDragging = false;
        this.draggedStepId = null;
        this.indicatorY = null;
        this.emitState();

        if (wasDragging) {
            e.preventDefault();
            e.stopPropagation();
            this.installClickShield();

            const steps = this.opts.getSteps();
            if (from >= 0 && from < steps.length && target >= 0 && target !== from && target !== from + 1) {
                const next = [...steps];
                const [moved] = next.splice(from, 1);
                const insertAt = target > from ? target - 1 : target;
                next.splice(insertAt, 0, moved);
                this.opts.onReorder(next);
            }
        }
    };

    private handleCancel = (): void => {
        if (!this.isTracking) return;
        const wasDragging = this.isDragging;
        this.cleanupListeners();
        this.autoScroll.stop();
        this.teardownDragVisuals();

        this.isTracking = false;
        this.isDragging = false;
        this.draggedStepId = null;
        this.indicatorY = null;
        if (wasDragging) {
            this.emitState();
        }
    };

    private updateDropTarget(clientY: number): void {
        const listEl = this.opts.getListEl();
        const steps = this.opts.getSteps();
        if (!listEl || steps.length === 0) {
            this.targetIndex = -1;
            this.indicatorY = null;
            this.emitState();
            return;
        }

        const itemEls = Array.from(listEl.querySelectorAll<HTMLElement>(this.opts.itemSelector));
        if (itemEls.length === 0) {
            this.targetIndex = -1;
            this.indicatorY = null;
            this.emitState();
            return;
        }

        const listRect = listEl.getBoundingClientRect();
        const rects = itemEls.map((el) => el.getBoundingClientRect());

        let nextTarget = rects.length;
        for (let i = 0; i < rects.length; i++) {
            const midY = rects[i].top + rects[i].height / 2;
            if (clientY < midY) {
                nextTarget = i;
                break;
            }
        }

        let nextIndicatorY: number | null = null;
        if (nextTarget !== this.fromIdx && nextTarget !== this.fromIdx + 1) {
            if (nextTarget === 0) {
                nextIndicatorY = rects[0].top - listRect.top - 1;
            } else if (nextTarget >= rects.length) {
                nextIndicatorY = rects[rects.length - 1].bottom - listRect.top + 1;
            } else {
                nextIndicatorY = (rects[nextTarget - 1].bottom + rects[nextTarget].top) / 2 - listRect.top;
            }
        }

        this.targetIndex = nextTarget;
        if (this.indicatorY !== nextIndicatorY) {
            this.indicatorY = nextIndicatorY;
        }
        this.emitState();
    }

    private createGhost(step: TaskStep): void {
        this.removeGhost();
        const ghost = document.body.createDiv({
            cls: step.done ? "fluent-step-drag-ghost is-done" : "fluent-step-drag-ghost",
        });

        ghost.createSpan({
            cls: "fluent-step-drag-ghost-grip",
            text: "⋮⋮",
        });

        const firstLine = (step.text || "").split(/\r?\n/).find((line) => line.trim().length > 0)?.trim() || "";
        const imgCount = step.images?.length ?? 0;
        ghost.createSpan({
            cls: "fluent-step-drag-ghost-text",
            text: firstLine || (imgCount > 0 ? `[${imgCount} image${imgCount > 1 ? "s" : ""}]` : "Step"),
        });

        this.ghostEl = ghost;
    }

    private positionGhost(clientX: number, clientY: number): void {
        if (!this.ghostEl) return;
        const maxLeft = Math.max(8, window.innerWidth - 280);
        const x = Math.min(clientX + 14, maxLeft);
        const y = Math.max(8, Math.min(clientY - 16, window.innerHeight - 44));
        this.ghostEl.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
    }

    private removeGhost(): void {
        if (this.ghostEl) {
            this.ghostEl.remove();
            this.ghostEl = null;
        }
    }

    private teardownDragVisuals(): void {
        document.body.classList.remove("fluent-step-dragging");
        this.removeGhost();
        if (this.boundScrollEl) {
            this.boundScrollEl.removeEventListener("scroll", this.handleContainerScroll);
            this.boundScrollEl = null;
        }
    }

    private cleanupListeners(): void {
        window.removeEventListener("pointermove", this.handlePointerMove, true);
        window.removeEventListener("pointerup", this.handlePointerUp, true);
        window.removeEventListener("pointercancel", this.handleCancel, true);
        window.removeEventListener("keydown", this.handleKeyDown, true);
        window.removeEventListener("blur", this.handleCancel);
    }

    private installClickShield(): void {
        this.removeClickShield();
        this.clickShieldHandler = (e: MouseEvent) => {
            e.preventDefault();
            e.stopPropagation();
        };
        window.addEventListener("click", this.clickShieldHandler, true);
        this.clickShieldTimer = window.setTimeout(() => {
            this.removeClickShield();
        }, 120);
    }

    private removeClickShield(): void {
        if (this.clickShieldTimer !== null) {
            window.clearTimeout(this.clickShieldTimer);
            this.clickShieldTimer = null;
        }
        if (this.clickShieldHandler) {
            window.removeEventListener("click", this.clickShieldHandler, true);
            this.clickShieldHandler = null;
        }
    }
}
