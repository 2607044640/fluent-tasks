<script lang="ts">
    import { onDestroy, onMount } from "svelte";
    import { EditorSelection, EditorState, Prec, type Extension } from "@codemirror/state";
    import { EditorView, keymap, placeholder as cmPlaceholder } from "@codemirror/view";
    import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
    import { createLiveMarkdownExtension } from "../utils/liveMarkdownExtension";
    import type { PreviewClickCaretContext } from "../utils/markdownCaretUtils";

    export let value = "";
    export let placeholderText = "";
    export let isCenterAligned = false;
    export let completed = false;
    export let stripImageEmbeds = false;
    export let submitOnEnter = false;
    export let extraClass = "";

    export let onInput: (val: string) => void = () => {};
    export let onFocus: () => void = () => {};
    export let onBlur: () => void = () => {};
    export let onSubmit: () => void = () => {};
    export let onEscape: () => void = () => {};

    let hostEl: HTMLDivElement | null = null;
    let view: EditorView | null = null;
    let lastEmittedValue: string = (value || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    let isSyncingExternal = false;
    let isComposing = false;

    function normalizeDocText(text: string): string {
        return (text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    }

    function emitCurrentDoc(targetView: EditorView) {
        const next = targetView.state.doc.toString();
        if (next !== lastEmittedValue) {
            lastEmittedValue = next;
            onInput(next);
        }
    }

    function buildKeymapExtension(): Extension {
        return Prec.highest(
            keymap.of([
                {
                    key: "Enter",
                    run: (v) => {
                        if (!submitOnEnter || isComposing || v.composing) {
                            return false;
                        }
                        onSubmit();
                        return true;
                    },
                },
                {
                    key: "Shift-Enter",
                    run: (v) => {
                        if (!submitOnEnter || isComposing || v.composing) {
                            return false;
                        }
                        v.dispatch(v.state.replaceSelection("\n"));
                        return true;
                    },
                },
                {
                    key: "Escape",
                    run: () => {
                        onEscape();
                        return false;
                    },
                },
            ])
        );
    }

    onMount(() => {
        if (!hostEl) return;
        const initialDoc = normalizeDocText(value);
        lastEmittedValue = initialDoc;

        const state = EditorState.create({
            doc: initialDoc,
            extensions: [
                history(),
                EditorView.lineWrapping,
                cmPlaceholder(placeholderText || ""),
                createLiveMarkdownExtension({ stripImageEmbeds }),
                buildKeymapExtension(),
                keymap.of([...historyKeymap, ...defaultKeymap]),
                EditorView.updateListener.of((update) => {
                    if (update.docChanged && !isSyncingExternal && !isComposing && !update.view.composing) {
                        emitCurrentDoc(update.view);
                    }
                }),
                EditorView.domEventHandlers({
                    focus: () => {
                        onFocus();
                    },
                    blur: () => {
                        if (isComposing && view) {
                            isComposing = false;
                            emitCurrentDoc(view);
                        }
                        onBlur();
                    },
                    mousedown: (e) => {
                        e.stopPropagation();
                    },
                    compositionstart: () => {
                        isComposing = true;
                    },
                    compositionend: (_e, v) => {
                        isComposing = false;
                        emitCurrentDoc(v);
                    },
                }),
            ],
        });

        view = new EditorView({
            state,
            parent: hostEl,
        });
    });

    onDestroy(() => {
        if (view) {
            view.destroy();
            view = null;
        }
    });

    $: if (view && !isComposing && !view.composing) {
        const normalizedProp = normalizeDocText(value);
        if (normalizedProp !== lastEmittedValue && normalizedProp !== view.state.doc.toString()) {
            isSyncingExternal = true;
            try {
                const curHead = Math.min(view.state.selection.main.head, normalizedProp.length);
                view.dispatch({
                    changes: { from: 0, to: view.state.doc.length, insert: normalizedProp },
                    selection: EditorSelection.cursor(curHead),
                });
                lastEmittedValue = normalizedProp;
            } finally {
                isSyncingExternal = false;
            }
        }
    }

    /** Focuses the CM6 Live Preview editor at a mapped click caret and preserves clicked line Y. */
    export function focusAtCaretContext(
        ctx?: PreviewClickCaretContext | null,
        fallbackAtEnd = true
    ): void {
        if (!view) return;
        const docLen = view.state.doc.length;
        const targetOffset = ctx
            ? Math.max(0, Math.min(ctx.rawOffset, docLen))
            : (fallbackAtEnd ? docLen : 0);

        view.dispatch({
            selection: EditorSelection.cursor(targetOffset),
        });

        try {
            view.contentDOM.focus({ preventScroll: true });
        } catch {
            view.focus();
        }

        if (!ctx?.scrollContainer || !ctx.scrollContainer.isConnected) {
            return;
        }

        const scroller = ctx.scrollContainer;
        if (scroller.scrollTop !== ctx.savedScrollTop) {
            scroller.scrollTop = ctx.savedScrollTop;
        }

        const alignScroll = () => {
            if (!view || !scroller.isConnected) return;
            const coords = view.coordsAtPos(targetOffset);
            if (!coords) return;
            const caretMidY = (coords.top + coords.bottom) / 2;
            const delta = caretMidY - ctx.clickClientY;
            if (Math.abs(delta) > 1) {
                const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
                scroller.scrollTop = Math.max(0, Math.min(maxScroll, scroller.scrollTop + delta));
            }
        };

        alignScroll();
        window.requestAnimationFrame(() => {
            if (view?.hasFocus) {
                alignScroll();
            }
        });
    }

    /** Focuses the start or end edge of the editor when clicking container margins. */
    export function focusAtEdge(atEnd: boolean): void {
        if (!view) return;
        const pos = atEnd ? view.state.doc.length : 0;
        view.dispatch({ selection: EditorSelection.cursor(pos) });
        try {
            view.contentDOM.focus({ preventScroll: true });
        } catch {
            view.focus();
        }
    }

    /** Exits editing focus gracefully back to static preview. */
    export function blur(): void {
        view?.contentDOM.blur();
    }

    export function getHostRect(): DOMRect | null {
        return hostEl ? hostEl.getBoundingClientRect() : null;
    }
</script>

<div
    bind:this={hostEl}
    class="fluent-md-live-editor fluent-md-content {extraClass}"
    class:is-center-aligned={isCenterAligned}
    class:completed={completed}
></div>
