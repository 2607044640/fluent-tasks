/**
 * liveMarkdownExtension.ts
 * Obsidian-style Live Preview extension for CodeMirror 6:
 * hides Markdown syntax markers globally except on the token or heading line
 * currently touched by the user's cursor or selection.
 */

import type { Extension, Range as CmRange, SelectionRange } from "@codemirror/state";
import {
    Decoration,
    type DecorationSet,
    EditorView,
    ViewPlugin,
    type ViewUpdate,
    WidgetType,
} from "@codemirror/view";

export interface LiveTokenRange {
    from: number;
    to: number;
}

export interface LiveMarkRange extends LiveTokenRange {
    className: string;
}

export interface LiveMarkdownTokenSpec {
    spanFrom: number;
    spanTo: number;
    hideRanges: LiveTokenRange[];
    syntaxRanges: LiveTokenRange[];
    markRanges: LiveMarkRange[];
    replaceWidget?: {
        from: number;
        to: number;
        kind: "bullet" | "hr";
    };
}

export interface LiveMarkdownLineAnalysis {
    lineClass?: string;
    tokens: LiveMarkdownTokenSpec[];
}

const SAFE_LINK_PROTOCOL_RE = /^(https?:\/\/|obsidian:\/\/)/i;
const HR_RE = /^(-{3,}|\*{3,}|_{3,})$/;
const HEADING_RE = /^(#{1,6})(\s+)(.+)$/;
const QUOTE_RE = /^(\s*> ?)(.*)$/;
const UL_RE = /^(\s*)([-*+])(\s+)(.+)$/;
const OL_RE = /^(\s*)(\d+\.)(\s+)(.+)$/;

const IMG_WIKI_RE = /^!\[\[([^\]\n]+)\]\]/;
const IMG_MD_RE = /^!\[[^\]]*\]\(([^)\n]+)\)/;
const INLINE_CODE_RE = /^`([^`\n]+)`/;
const LINK_RE = /^\[([^\]]+)\]\(([^)\s]+)\)/;
const WIKILINK_RE = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/;
const BOLD_ITALIC_RE = /^\*\*\*([^*\n]+)\*\*\*/;
const BOLD_RE = /^\*\*([^*\n]+)\*\*/;
const MARK_RE = /^==([^=\n]+)==/;
const STRIKE_RE = /^~~([^~\n]+)~~/;
const ITALIC_RE = /^\*(\S(?:[^*\n]*?\S)?)\*/;

class BulletMarkerWidget extends WidgetType {
    toDOM(): HTMLElement {
        return createSpan({
            cls: "fluent-cm-bullet-widget",
            text: "•",
        });
    }

    ignoreEvent(): boolean {
        return false;
    }
}

class HrDividerWidget extends WidgetType {
    toDOM(): HTMLElement {
        return createSpan({
            cls: "fluent-cm-hr-widget",
        });
    }

    ignoreEvent(): boolean {
        return false;
    }
}

const bulletWidgetInstance = new BulletMarkerWidget();
const hrWidgetInstance = new HrDividerWidget();

function scanInlineTokens(
    segment: string,
    baseOffset: number,
    stripImageEmbeds: boolean,
    tokens: LiveMarkdownTokenSpec[]
): void {
    let i = 0;
    while (i < segment.length) {
        const ch = segment.charCodeAt(i);
        if (ch !== 33 && ch !== 96 && ch !== 91 && ch !== 42 && ch !== 61 && ch !== 126) {
            i += 1;
            continue;
        }
        const rest = segment.slice(i);
        const abs = baseOffset + i;

        if (stripImageEmbeds) {
            const imgWiki = IMG_WIKI_RE.exec(rest);
            if (imgWiki) {
                const spanTo = abs + imgWiki[0].length;
                tokens.push({
                    spanFrom: abs,
                    spanTo,
                    hideRanges: [{ from: abs, to: spanTo }],
                    syntaxRanges: [{ from: abs, to: spanTo }],
                    markRanges: [],
                });
                i += imgWiki[0].length;
                continue;
            }
            const imgMd = IMG_MD_RE.exec(rest);
            if (imgMd) {
                const spanTo = abs + imgMd[0].length;
                tokens.push({
                    spanFrom: abs,
                    spanTo,
                    hideRanges: [{ from: abs, to: spanTo }],
                    syntaxRanges: [{ from: abs, to: spanTo }],
                    markRanges: [],
                });
                i += imgMd[0].length;
                continue;
            }
        }

        const codeMatch = INLINE_CODE_RE.exec(rest);
        if (codeMatch) {
            const spanTo = abs + codeMatch[0].length;
            const innerFrom = abs + 1;
            const innerTo = spanTo - 1;
            tokens.push({
                spanFrom: abs,
                spanTo,
                hideRanges: [
                    { from: abs, to: innerFrom },
                    { from: innerTo, to: spanTo },
                ],
                syntaxRanges: [
                    { from: abs, to: innerFrom },
                    { from: innerTo, to: spanTo },
                ],
                markRanges: [
                    { from: innerFrom, to: innerTo, className: "fluent-md-inline-code" },
                ],
            });
            i += codeMatch[0].length;
            continue;
        }

        const linkMatch = LINK_RE.exec(rest);
        if (linkMatch) {
            const spanTo = abs + linkMatch[0].length;
            const labelFrom = abs + 1;
            const labelTo = labelFrom + linkMatch[1].length;
            const linkClass = SAFE_LINK_PROTOCOL_RE.test(linkMatch[2].trim())
                ? "fluent-md-link"
                : "fluent-md-cmd-link";
            tokens.push({
                spanFrom: abs,
                spanTo,
                hideRanges: [
                    { from: abs, to: labelFrom },
                    { from: labelTo, to: spanTo },
                ],
                syntaxRanges: [
                    { from: abs, to: labelFrom },
                    { from: labelTo, to: spanTo },
                ],
                markRanges: [{ from: labelFrom, to: labelTo, className: linkClass }],
            });
            scanInlineTokens(linkMatch[1], labelFrom, stripImageEmbeds, tokens);
            i += linkMatch[0].length;
            continue;
        }

        const wikiMatch = WIKILINK_RE.exec(rest);
        if (wikiMatch) {
            const spanTo = abs + wikiMatch[0].length;
            const rawInner = wikiMatch[2] ?? wikiMatch[1];
            const innerRelStart = wikiMatch[2] !== undefined
                ? wikiMatch[0].indexOf("|") + 1
                : 2;
            const leadSpaces = rawInner.length - rawInner.trimStart().length;
            const trimmed = rawInner.trim();
            const displayFrom = abs + innerRelStart + leadSpaces;
            const displayTo = displayFrom + trimmed.length;
            const hideRanges: LiveTokenRange[] = [];
            if (displayFrom > abs) {
                hideRanges.push({ from: abs, to: displayFrom });
            }
            if (spanTo > displayTo) {
                hideRanges.push({ from: displayTo, to: spanTo });
            }
            tokens.push({
                spanFrom: abs,
                spanTo,
                hideRanges,
                syntaxRanges: hideRanges,
                markRanges: displayTo > displayFrom
                    ? [{ from: displayFrom, to: displayTo, className: "fluent-md-wikilink" }]
                    : [],
            });
            i += wikiMatch[0].length;
            continue;
        }

        const emphRules: Array<{
            re: RegExp;
            delimLen: number;
            className: string;
        }> = [
            { re: BOLD_ITALIC_RE, delimLen: 3, className: "fluent-cm-strong fluent-cm-em" },
            { re: BOLD_RE, delimLen: 2, className: "fluent-cm-strong" },
            { re: MARK_RE, delimLen: 2, className: "fluent-md-mark" },
            { re: STRIKE_RE, delimLen: 2, className: "fluent-cm-del" },
            { re: ITALIC_RE, delimLen: 1, className: "fluent-cm-em" },
        ];

        let matchedEmph = false;
        for (const rule of emphRules) {
            const m = rule.re.exec(rest);
            if (!m) continue;
            const spanTo = abs + m[0].length;
            const innerFrom = abs + rule.delimLen;
            const innerTo = spanTo - rule.delimLen;
            tokens.push({
                spanFrom: abs,
                spanTo,
                hideRanges: [
                    { from: abs, to: innerFrom },
                    { from: innerTo, to: spanTo },
                ],
                syntaxRanges: [
                    { from: abs, to: innerFrom },
                    { from: innerTo, to: spanTo },
                ],
                markRanges: [
                    { from: innerFrom, to: innerTo, className: rule.className },
                ],
            });
            scanInlineTokens(m[1], innerFrom, stripImageEmbeds, tokens);
            i += m[0].length;
            matchedEmph = true;
            break;
        }
        if (matchedEmph) {
            continue;
        }

        i += 1;
    }
}

/**
 * Pure line-level Markdown analyzer producing decoration descriptors for Live Preview.
 */
export function analyzeLiveMarkdownLine(
    lineText: string,
    lineFrom: number,
    options?: { stripImageEmbeds?: boolean; inFencedCode?: boolean }
): LiveMarkdownLineAnalysis {
    const tokens: LiveMarkdownTokenSpec[] = [];
    const stripImageEmbeds = Boolean(options?.stripImageEmbeds);

    if (options?.inFencedCode) {
        return { lineClass: "fluent-cm-code-line", tokens };
    }

    const lineTo = lineFrom + lineText.length;
    const trimmed = lineText.trim();
    if (!trimmed) {
        return { tokens };
    }

    if (HR_RE.test(trimmed)) {
        tokens.push({
            spanFrom: lineFrom,
            spanTo: lineTo,
            hideRanges: [],
            syntaxRanges: [{ from: lineFrom, to: lineTo }],
            markRanges: [],
            replaceWidget: { from: lineFrom, to: lineTo, kind: "hr" },
        });
        return { tokens };
    }

    const leadingWs = lineText.length - lineText.trimStart().length;
    const headingMatch = HEADING_RE.exec(trimmed);
    if (headingMatch) {
        const level = headingMatch[1].length;
        const prefixFrom = lineFrom + leadingWs;
        const bodyStart = prefixFrom + headingMatch[1].length + headingMatch[2].length;
        tokens.push({
            spanFrom: lineFrom,
            spanTo: lineTo,
            hideRanges: [{ from: prefixFrom, to: bodyStart }],
            syntaxRanges: [{ from: prefixFrom, to: bodyStart }],
            markRanges: [],
        });
        scanInlineTokens(headingMatch[3], bodyStart, stripImageEmbeds, tokens);
        return { lineClass: `fluent-cm-h${level}`, tokens };
    }

    const quoteMatch = QUOTE_RE.exec(lineText);
    if (quoteMatch) {
        const bodyStart = lineFrom + quoteMatch[1].length;
        tokens.push({
            spanFrom: lineFrom,
            spanTo: lineTo,
            hideRanges: [{ from: lineFrom, to: bodyStart }],
            syntaxRanges: [{ from: lineFrom, to: bodyStart }],
            markRanges: [],
        });
        scanInlineTokens(quoteMatch[2], bodyStart, stripImageEmbeds, tokens);
        return { lineClass: "fluent-cm-quote-line", tokens };
    }

    const ulMatch = UL_RE.exec(lineText);
    if (ulMatch) {
        const markerFrom = lineFrom + ulMatch[1].length;
        const markerTo = markerFrom + ulMatch[2].length;
        const bodyStart = markerTo + ulMatch[3].length;
        tokens.push({
            spanFrom: lineFrom,
            spanTo: lineTo,
            hideRanges: [],
            syntaxRanges: [],
            markRanges: [{ from: markerFrom, to: markerTo, className: "fluent-cm-marker" }],
            replaceWidget: { from: markerFrom, to: markerTo, kind: "bullet" },
        });
        scanInlineTokens(ulMatch[4], bodyStart, stripImageEmbeds, tokens);
        return { tokens };
    }

    const olMatch = OL_RE.exec(lineText);
    if (olMatch) {
        const markerFrom = lineFrom + olMatch[1].length;
        const markerTo = markerFrom + olMatch[2].length;
        const bodyStart = markerTo + olMatch[3].length;
        tokens.push({
            spanFrom: markerFrom,
            spanTo: markerTo,
            hideRanges: [],
            syntaxRanges: [],
            markRanges: [{ from: markerFrom, to: markerTo, className: "fluent-cm-marker" }],
        });
        scanInlineTokens(olMatch[4], bodyStart, stripImageEmbeds, tokens);
        return { tokens };
    }

    scanInlineTokens(lineText, lineFrom, stripImageEmbeds, tokens);
    return { tokens };
}

/**
 * Returns true if any selection range touches [from, to] inclusively.
 */
export function selectionTouchesRange(
    ranges: readonly Pick<SelectionRange, "from" | "to">[],
    from: number,
    to: number
): boolean {
    for (const r of ranges) {
        if (r.from <= to && r.to >= from) {
            return true;
        }
    }
    return false;
}

function buildLiveDecorations(
    view: EditorView,
    stripImageEmbeds: boolean
): DecorationSet {
    const decos: CmRange<Decoration>[] = [];
    const doc = view.state.doc;
    const selectionRanges = view.state.selection.ranges;

    // Precompute fenced code line states up to viewport end
    const maxLineNum = doc.lineAt(view.viewport.to).number;
    const fencedFlags = new Array<boolean>(maxLineNum + 1).fill(false);
    let inFence = false;
    for (let ln = 1; ln <= maxLineNum; ln++) {
        const line = doc.line(ln);
        const trimmed = line.text.trim();
        if (trimmed.startsWith("```")) {
            fencedFlags[ln] = true;
            inFence = !inFence;
        } else {
            fencedFlags[ln] = inFence;
        }
    }

    const processedLines = new Set<number>();
    for (const vis of view.visibleRanges) {
        let pos = vis.from;
        while (pos <= vis.to) {
            const line = doc.lineAt(pos);
            if (!processedLines.has(line.number)) {
                processedLines.add(line.number);
                const analysis = analyzeLiveMarkdownLine(line.text, line.from, {
                    stripImageEmbeds,
                    inFencedCode: fencedFlags[line.number] ?? false,
                });

                if (analysis.lineClass) {
                    decos.push(Decoration.line({ class: analysis.lineClass }).range(line.from));
                }

                // Track replace ranges on this line to guarantee zero CM6 overlap errors
                const pendingReplaces: Array<{ from: number; to: number; deco: Decoration }> = [];

                for (const token of analysis.tokens) {
                    for (const m of token.markRanges) {
                        if (m.to > m.from) {
                            decos.push(Decoration.mark({ class: m.className }).range(m.from, m.to));
                        }
                    }

                    const active = selectionTouchesRange(selectionRanges, token.spanFrom, token.spanTo);
                    if (!active) {
                        if (token.replaceWidget) {
                            const w = token.replaceWidget;
                            if (w.to > w.from) {
                                const widget = w.kind === "bullet"
                                    ? bulletWidgetInstance
                                    : hrWidgetInstance;
                                pendingReplaces.push({
                                    from: w.from,
                                    to: w.to,
                                    deco: Decoration.replace({ widget }),
                                });
                            }
                        } else {
                            for (const h of token.hideRanges) {
                                if (h.to > h.from) {
                                    pendingReplaces.push({
                                        from: h.from,
                                        to: h.to,
                                        deco: Decoration.replace({}),
                                    });
                                }
                            }
                        }
                    } else {
                        for (const s of token.syntaxRanges) {
                            if (s.to > s.from) {
                                decos.push(
                                    Decoration.mark({ class: "fluent-cm-syntax" }).range(s.from, s.to)
                                );
                            }
                        }
                    }
                }

                pendingReplaces.sort((a, b) => a.from - b.from || a.to - b.to);
                let lastReplaceTo = -1;
                for (const rep of pendingReplaces) {
                    if (rep.from < lastReplaceTo) continue;
                    decos.push(rep.deco.range(rep.from, rep.to));
                    lastReplaceTo = rep.to;
                }
            }

            if (line.to >= doc.length) break;
            pos = line.to + 1;
        }
    }

    return Decoration.set(decos, true);
}

export interface ExternalSyncDecisionInput {
    nextProp: string;
    lastSyncedProp: string;
    lastEmittedValue: string;
    currentDoc: string;
    isComposing: boolean;
    viewComposing: boolean;
    hasFocus: boolean;
    recentEmits: readonly string[];
}

/**
 * Decides whether an incoming `value` prop change should overwrite the live CM6 document.
 * Blocks stale self-echoes, no-op prop repeats, and active IME composition so caret position
 * is never clobbered during typing.
 */
export function shouldSyncExternalEditorValue(input: ExternalSyncDecisionInput): boolean {
    if (input.isComposing || input.viewComposing) return false;
    if (input.nextProp === input.lastSyncedProp) return false;
    if (input.nextProp === input.lastEmittedValue) return false;
    if (input.nextProp === input.currentDoc) return false;
    if (input.hasFocus && input.recentEmits.includes(input.nextProp)) return false;
    return true;
}

/**
 * Builds the CodeMirror 6 Live Preview ViewPlugin extension.
 */
export function createLiveMarkdownExtension(options?: { stripImageEmbeds?: boolean }): Extension {
    const stripImageEmbeds = Boolean(options?.stripImageEmbeds);
    return ViewPlugin.fromClass(
        class {
            decorations: DecorationSet;

            constructor(view: EditorView) {
                this.decorations = buildLiveDecorations(view, stripImageEmbeds);
            }

            update(update: ViewUpdate) {
                if (update.docChanged || update.selectionSet || update.viewportChanged) {
                    this.decorations = buildLiveDecorations(update.view, stripImageEmbeds);
                }
            }
        },
        {
            decorations: (v) => v.decorations,
        }
    );
}
