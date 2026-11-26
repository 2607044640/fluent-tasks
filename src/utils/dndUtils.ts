/**
 * dndUtils.ts
 * Pure DOM utility functions for drag-and-drop mechanics.
 * Separated to adhere to the Single Responsibility Principle (SRP).
 */

import { cubicOut } from "svelte/easing";
import type { AnimationConfig } from "svelte/animate";

export interface TranslateFlipParams {
    delay?: number;
    duration?: number;
    easing?: (t: number) => number;
    enabled?: boolean;
}

/**
 * Translate-only FLIP animation for drag-and-drop list reordering.
 * Never applies scale(sx, sy) (prevents vertical text/circle rubber-band distortion
 * when toggling preview/LiveMarkdownEditor or expanding/collapsing items), and
 * becomes a zero-CSS no-op when disabled or when only dimensions changed.
 */
export function translateFlip(
    node: Element,
    { from, to }: { from: DOMRect; to: DOMRect },
    params: TranslateFlipParams = {}
): AnimationConfig {
    if (params.enabled === false) {
        return { duration: 0 };
    }
    const dx = from.left - to.left;
    const dy = from.top - to.top;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) {
        return { duration: 0 };
    }
    const style = getComputedStyle(node);
    const transform = style.transform === "none" ? "" : style.transform;
    const { delay = 0, duration = 150, easing = cubicOut } = params;
    return {
        delay,
        duration,
        easing,
        css: (_t: number, u: number) =>
            `transform: ${transform} translate(${u * dx}px, ${u * dy}px);`,
    };
}

/**
 * Synchronously kills the svelte-dnd-action ghost element.
 * This is used to prevent the library's fly-back animation when we want to
 * consume a cross-pane drop visually without flicker.
 */
export function killDndGhostElement(): void {
    const ghost = document.getElementById('dnd-action-dragged-el');
    if (ghost) {
        ghost.setCssStyles({
            display: 'none',
            opacity: '0',
            transition: 'none',
            transform: 'none'
        });
    }
}

/**
 * Injects a global CSS shield to permanently hide the dragged ghost and 
 * stop all CSS transitions momentarily (anti-flicker).
 */
export function injectDndGhostShield(): void {
    document.body.classList.add('is-dragging-ghost');
}

/**
 * Removes the global CSS shield added by injectDndGhostShield().
 */
export function removeDndGhostShield(): void {
    document.body.classList.remove('is-dragging-ghost');
}

const AUTO_SCROLL_EDGE_ZONE = 60;
const AUTO_SCROLL_MAX_SPEED = 12;
const AUTO_SCROLL_MIN_SPEED = 2;

export function createVerticalAutoScroll(getContainer: () => HTMLElement | null) {
    let scrollAnimId: number | null = null;
    let scrollSpeed = 0;
    let isDndActive = false;

    function startAutoScroll() {
        if (scrollAnimId !== null) return;
        const step = () => {
            const container = getContainer();
            if (!container || scrollSpeed === 0) {
                scrollAnimId = null;
                return;
            }
            container.scrollTop += scrollSpeed;
            scrollAnimId = window.requestAnimationFrame(step);
        };
        scrollAnimId = window.requestAnimationFrame(step);
    }

    function stopAutoScroll() {
        if (scrollAnimId !== null) {
            cancelAnimationFrame(scrollAnimId);
            scrollAnimId = null;
        }
        scrollSpeed = 0;
    }

    function updateAutoScroll(clientY: number) {
        const container = getContainer();
        if (!container) return;
        const rect = container.getBoundingClientRect();
        if (clientY < rect.top + AUTO_SCROLL_EDGE_ZONE && container.scrollTop > 0) {
            const proximity = 1 - ((clientY - rect.top) / AUTO_SCROLL_EDGE_ZONE);
            scrollSpeed = -Math.max(AUTO_SCROLL_MIN_SPEED, Math.round(proximity * AUTO_SCROLL_MAX_SPEED));
            startAutoScroll();
        } else if (clientY > rect.bottom - AUTO_SCROLL_EDGE_ZONE) {
            const proximity = 1 - ((rect.bottom - clientY) / AUTO_SCROLL_EDGE_ZONE);
            scrollSpeed = Math.max(AUTO_SCROLL_MIN_SPEED, Math.round(proximity * AUTO_SCROLL_MAX_SPEED));
            startAutoScroll();
        } else {
            stopAutoScroll();
        }
    }

    return {
        setActive(active: boolean) {
            isDndActive = active;
            if (!active) stopAutoScroll();
        },
        onPointerMove(e: PointerEvent) {
            if (!isDndActive) return;
            updateAutoScroll(e.clientY);
        },
        stop() {
            isDndActive = false;
            stopAutoScroll();
        },
    };
}
