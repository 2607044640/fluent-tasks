/**
 * markdownCaretUtils.ts
 * Maps click coordinates inside rendered Markdown previews back to exact raw
 * Markdown offsets in textarea editors while anchoring scroll position so the
 * clicked line stays directly under the cursor.
 */

import { findScrollableAncestor } from "./domUtils";

export interface PreviewClickCaretContext {
    rawOffset: number;
    clickClientY: number;
    scrollContainer: HTMLElement | null;
    savedScrollTop: number;
}

export interface RawMarkdownPlainMap {
    plain: string;
    rawIndices: number[];
}

interface CaretPositionLike {
    offsetNode: Node;
    offset: number;
}

type DocumentWithCaretApis = {
    caretPositionFromPoint?: (x: number, y: number) => CaretPositionLike | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
};

interface DomCaretPoint {
    node: Node;
    offset: number;
}

const FENCED_START_RE = /^```([a-zA-Z0-9_-]*)[ \t]*\n([\s\S]*?)```/;
const HEADING_RE = /^(#{1,6})\s+(.+)$/;
const HR_RE = /^(-{3,}|\*{3,}|_{3,})$/;
const QUOTE_RE = /^>\s?(.*)$/;
const UL_RE = /^\s*[-*+]\s+(.+)$/;
const OL_RE = /^\s*\d+\.\s+(.+)$/;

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

const BLOCK_TAGS = new Set([
    "P",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "LI",
    "BLOCKQUOTE",
    "PRE",
    "DIV",
    "HR",
]);

function pushMappedText(
    text: string,
    rawStartOffset: number,
    plainChars: string[],
    rawIndices: number[]
): void {
    for (let k = 0; k < text.length; k++) {
        plainChars.push(text[k]);
        rawIndices.push(rawStartOffset + k);
    }
}

function mapInlineSegment(
    segment: string,
    baseRawOffset: number,
    stripImageEmbeds: boolean,
    plainChars: string[],
    rawIndices: number[]
): void {
    let i = 0;
    while (i < segment.length) {
        const rest = segment.slice(i);

        if (stripImageEmbeds) {
            const imgWiki = IMG_WIKI_RE.exec(rest);
            if (imgWiki) {
                i += imgWiki[0].length;
                continue;
            }
            const imgMd = IMG_MD_RE.exec(rest);
            if (imgMd) {
                i += imgMd[0].length;
                continue;
            }
        }

        const codeMatch = INLINE_CODE_RE.exec(rest);
        if (codeMatch) {
            pushMappedText(codeMatch[1], baseRawOffset + i + 1, plainChars, rawIndices);
            i += codeMatch[0].length;
            continue;
        }

        const linkMatch = LINK_RE.exec(rest);
        if (linkMatch) {
            mapInlineSegment(
                linkMatch[1],
                baseRawOffset + i + 1,
                stripImageEmbeds,
                plainChars,
                rawIndices
            );
            i += linkMatch[0].length;
            continue;
        }

        const wikiMatch = WIKILINK_RE.exec(rest);
        if (wikiMatch) {
            const rawInner = wikiMatch[2] ?? wikiMatch[1];
            const innerOffsetInMatch = wikiMatch[2] !== undefined
                ? wikiMatch[0].indexOf("|") + 1
                : 2;
            const leadingSpaces = rawInner.length - rawInner.trimStart().length;
            const trimmed = rawInner.trim();
            pushMappedText(
                trimmed,
                baseRawOffset + i + innerOffsetInMatch + leadingSpaces,
                plainChars,
                rawIndices
            );
            i += wikiMatch[0].length;
            continue;
        }

        const biMatch = BOLD_ITALIC_RE.exec(rest);
        if (biMatch) {
            mapInlineSegment(biMatch[1], baseRawOffset + i + 3, stripImageEmbeds, plainChars, rawIndices);
            i += biMatch[0].length;
            continue;
        }

        const bMatch = BOLD_RE.exec(rest);
        if (bMatch) {
            mapInlineSegment(bMatch[1], baseRawOffset + i + 2, stripImageEmbeds, plainChars, rawIndices);
            i += bMatch[0].length;
            continue;
        }

        const mMatch = MARK_RE.exec(rest);
        if (mMatch) {
            mapInlineSegment(mMatch[1], baseRawOffset + i + 2, stripImageEmbeds, plainChars, rawIndices);
            i += mMatch[0].length;
            continue;
        }

        const sMatch = STRIKE_RE.exec(rest);
        if (sMatch) {
            mapInlineSegment(sMatch[1], baseRawOffset + i + 2, stripImageEmbeds, plainChars, rawIndices);
            i += sMatch[0].length;
            continue;
        }

        const itMatch = ITALIC_RE.exec(rest);
        if (itMatch) {
            mapInlineSegment(itMatch[1], baseRawOffset + i + 1, stripImageEmbeds, plainChars, rawIndices);
            i += itMatch[0].length;
            continue;
        }

        plainChars.push(segment[i]);
        rawIndices.push(baseRawOffset + i);
        i += 1;
    }
}

/**
 * Builds a rendered-visible plain character sequence from raw Markdown alongside
 * each character's exact byte/code-unit index in the normalized raw string.
 */
export function buildRawMarkdownPlainMap(
    rawText: string,
    stripImageEmbeds = false
): RawMarkdownPlainMap {
    const normalized = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const plainChars: string[] = [];
    const rawIndices: number[] = [];

    let pos = 0;
    let prevEmittedEndRaw = 0;
    let hasEmittedLine = false;

    const appendLineBreakIfNeeded = () => {
        if (hasEmittedLine) {
            plainChars.push("\n");
            rawIndices.push(prevEmittedEndRaw);
        }
    };

    while (pos < normalized.length) {
        const remaining = normalized.slice(pos);
        const fenceMatch = FENCED_START_RE.exec(remaining);
        if (fenceMatch) {
            const newlineOffset = remaining.indexOf("\n");
            const bodyStart = pos + newlineOffset + 1;
            const rawBody = fenceMatch[2].replace(/\n$/, "");
            appendLineBreakIfNeeded();
            pushMappedText(rawBody, bodyStart, plainChars, rawIndices);
            prevEmittedEndRaw = bodyStart + rawBody.length;
            hasEmittedLine = true;
            pos += fenceMatch[0].length;
            if (normalized[pos] === "\n") {
                pos += 1;
            }
            continue;
        }

        const nlIdx = normalized.indexOf("\n", pos);
        const lineEnd = nlIdx === -1 ? normalized.length : nlIdx;
        const line = normalized.slice(pos, lineEnd);
        const trimmed = line.trim();

        const advanceToNextLine = () => {
            pos = nlIdx === -1 ? normalized.length : nlIdx + 1;
        };

        if (!trimmed || HR_RE.test(trimmed)) {
            advanceToNextLine();
            continue;
        }

        const leadingTrimLen = line.length - line.trimStart().length;

        const headingMatch = HEADING_RE.exec(trimmed);
        if (headingMatch) {
            const prefixEndInTrimmed = trimmed.indexOf(headingMatch[2]);
            const contentOffset = pos + leadingTrimLen + prefixEndInTrimmed;
            appendLineBreakIfNeeded();
            mapInlineSegment(headingMatch[2], contentOffset, stripImageEmbeds, plainChars, rawIndices);
            prevEmittedEndRaw = lineEnd;
            hasEmittedLine = true;
            advanceToNextLine();
            continue;
        }

        const quoteMatch = QUOTE_RE.exec(trimmed);
        if (quoteMatch) {
            const afterChevron = trimmed.indexOf(">") + 1;
            const spaceSkip = trimmed[afterChevron] === " " || trimmed[afterChevron] === "\t" ? 1 : 0;
            const contentOffset = pos + leadingTrimLen + afterChevron + spaceSkip;
            appendLineBreakIfNeeded();
            mapInlineSegment(quoteMatch[1], contentOffset, stripImageEmbeds, plainChars, rawIndices);
            prevEmittedEndRaw = lineEnd;
            hasEmittedLine = true;
            advanceToNextLine();
            continue;
        }

        const ulMatch = UL_RE.exec(line);
        if (ulMatch) {
            const contentOffset = pos + line.length - ulMatch[1].length;
            appendLineBreakIfNeeded();
            mapInlineSegment(ulMatch[1], contentOffset, stripImageEmbeds, plainChars, rawIndices);
            prevEmittedEndRaw = lineEnd;
            hasEmittedLine = true;
            advanceToNextLine();
            continue;
        }

        const olMatch = OL_RE.exec(line);
        if (olMatch) {
            const contentOffset = pos + line.length - olMatch[1].length;
            appendLineBreakIfNeeded();
            mapInlineSegment(olMatch[1], contentOffset, stripImageEmbeds, plainChars, rawIndices);
            prevEmittedEndRaw = lineEnd;
            hasEmittedLine = true;
            advanceToNextLine();
            continue;
        }

        const tempChars: string[] = [];
        const tempIndices: number[] = [];
        mapInlineSegment(line, pos, stripImageEmbeds, tempChars, tempIndices);

        // If stripping an inline image embed left the line completely empty, skip it cleanly
        if (tempChars.length === 0 && stripImageEmbeds) {
            advanceToNextLine();
            continue;
        }

        appendLineBreakIfNeeded();
        for (let k = 0; k < tempChars.length; k++) {
            plainChars.push(tempChars[k]);
            rawIndices.push(tempIndices[k]);
        }
        prevEmittedEndRaw = lineEnd;
        hasEmittedLine = true;
        advanceToNextLine();
    }

    return {
        plain: plainChars.join(""),
        rawIndices,
    };
}

function isNonWhitespace(ch: string): boolean {
    return ch !== " " && ch !== "\t" && ch !== "\n" && ch !== "\r";
}

function extractCompactContext(text: string, offset: number, dir: -1 | 1, maxLen: number): string {
    const out: string[] = [];
    let i = dir === -1 ? offset - 1 : offset;
    while (i >= 0 && i < text.length && out.length < maxLen) {
        const ch = text[i];
        if (ch !== "\n" && ch !== "\r") {
            out.push(ch);
        }
        i += dir;
    }
    return dir === -1 ? out.reverse().join("") : out.join("");
}

function snapPlainIndexByContext(
    plain: string,
    renderedText: string,
    renderedOffset: number,
    anchorIdx: number
): number {
    const leftCtx = extractCompactContext(renderedText, renderedOffset, -1, 12);
    const rightCtx = extractCompactContext(renderedText, renderedOffset, 1, 12);
    if (!leftCtx && !rightCtx) return anchorIdx;

    const matchesAt = (idx: number, reqLeft: number, reqRight: number): boolean => {
        if (reqLeft > 0) {
            const sliceLeft = extractCompactContext(plain, idx, -1, reqLeft);
            if (sliceLeft !== leftCtx.slice(-reqLeft)) return false;
        }
        if (reqRight > 0) {
            const sliceRight = extractCompactContext(plain, idx, 1, reqRight);
            if (sliceRight !== rightCtx.slice(0, reqRight)) return false;
        }
        return true;
    };

    const fullLeft = Math.min(8, leftCtx.length);
    const fullRight = Math.min(8, rightCtx.length);
    if (matchesAt(anchorIdx, fullLeft, fullRight)) {
        return anchorIdx;
    }

    const minWin = Math.max(0, anchorIdx - 80);
    const maxWin = Math.min(plain.length, anchorIdx + 80);

    for (const targetLen of [8, 5, 3, 2]) {
        const reqL = Math.min(targetLen, leftCtx.length);
        const reqR = Math.min(targetLen, rightCtx.length);
        if (reqL === 0 && reqR === 0) continue;

        let bestIdx = -1;
        let bestDist = Infinity;
        for (let idx = minWin; idx <= maxWin; idx++) {
            if (matchesAt(idx, reqL, reqR)) {
                const dist = Math.abs(idx - anchorIdx);
                if (dist < bestDist) {
                    bestDist = dist;
                    bestIdx = idx;
                }
            }
        }
        if (bestIdx !== -1) {
            return bestIdx;
        }
    }

    return anchorIdx;
}

/**
 * Aligns a character offset from rendered preview text onto the corresponding
 * character index in raw Markdown text (immune to repeated words).
 */
export function mapRenderedOffsetToRawOffset(
    rawText: string,
    renderedText: string,
    renderedOffset: number,
    stripImageEmbeds = false
): number {
    const normalizedRaw = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    if (!normalizedRaw) return 0;

    const clampedRendered = Math.max(0, Math.min(renderedOffset, renderedText.length));
    const { plain, rawIndices } = buildRawMarkdownPlainMap(normalizedRaw, stripImageEmbeds);
    if (!plain.length) return 0;

    let nonWsBefore = 0;
    let newlinesAfterLastNonWs = 0;
    let trailingSpaces = 0;
    for (let i = 0; i < clampedRendered; i++) {
        const ch = renderedText[i];
        if (isNonWhitespace(ch)) {
            nonWsBefore += 1;
            newlinesAfterLastNonWs = 0;
            trailingSpaces = 0;
        } else if (ch === "\n") {
            newlinesAfterLastNonWs += 1;
            trailingSpaces = 0;
        } else if (ch === " " || ch === "\t") {
            trailingSpaces += 1;
        }
    }

    let plainIdx = 0;
    if (nonWsBefore > 0) {
        let seen = 0;
        while (plainIdx < plain.length && seen < nonWsBefore) {
            if (isNonWhitespace(plain[plainIdx])) {
                seen += 1;
            }
            plainIdx += 1;
        }
    }

    let nlConsumed = 0;
    while (nlConsumed < newlinesAfterLastNonWs && plainIdx < plain.length) {
        if (plain[plainIdx] === "\n") {
            nlConsumed += 1;
        }
        plainIdx += 1;
    }

    let spacesMoved = 0;
    while (
        spacesMoved < trailingSpaces &&
        plainIdx < plain.length &&
        (plain[plainIdx] === " " || plain[plainIdx] === "\t")
    ) {
        plainIdx += 1;
        spacesMoved += 1;
    }

    const bestPlainIdx = snapPlainIndexByContext(plain, renderedText, clampedRendered, plainIdx);

    if (bestPlainIdx <= 0) {
        return rawIndices[0] ?? 0;
    }
    if (bestPlainIdx >= plain.length) {
        return normalizedRaw.length;
    }

    return Math.max(0, Math.min(rawIndices[bestPlainIdx], normalizedRaw.length));
}

function getCaretFromPointRaw(clientX: number, clientY: number): DomCaretPoint | null {
    const docApis = document as unknown as DocumentWithCaretApis;
    if (typeof docApis.caretPositionFromPoint === "function") {
        const pos = docApis.caretPositionFromPoint(clientX, clientY);
        if (pos) {
            return { node: pos.offsetNode, offset: pos.offset };
        }
    }
    if (typeof docApis.caretRangeFromPoint === "function") {
        const range = docApis.caretRangeFromPoint(clientX, clientY);
        if (range) {
            return { node: range.startContainer, offset: range.startOffset };
        }
    }
    return null;
}

function fallbackCaretFromVisualLines(
    previewEl: HTMLElement,
    clientX: number,
    clientY: number
): DomCaretPoint | null {
    const walker = document.createTreeWalker(previewEl, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    let current = walker.nextNode();
    while (current) {
        if (current.nodeType === Node.TEXT_NODE && (current.textContent || "").length > 0) {
            textNodes.push(current as Text);
        }
        current = walker.nextNode();
    }
    if (textNodes.length === 0) return null;

    let minYDist = Infinity;
    const nodeYMetrics: Array<{ node: Text; yDist: number }> = [];
    const probeRange = document.createRange();

    for (const node of textNodes) {
        probeRange.selectNodeContents(node);
        const box = probeRange.getBoundingClientRect();
        if (box.width === 0 && box.height === 0) continue;
        const yDist = clientY < box.top
            ? box.top - clientY
            : clientY > box.bottom
                ? clientY - box.bottom
                : 0;
        if (yDist < minYDist) minYDist = yDist;
        nodeYMetrics.push({ node, yDist });
    }

    const candidates = nodeYMetrics.filter((entry) => entry.yDist <= minYDist + 8);
    let bestPoint: DomCaretPoint | null = null;
    let bestLineDistY = Infinity;
    let bestDistX = Infinity;

    for (const entry of candidates) {
        const text = entry.node.data;
        for (let i = 0; i < text.length; i++) {
            probeRange.setStart(entry.node, i);
            probeRange.setEnd(entry.node, i + 1);
            const rects = probeRange.getClientRects();
            for (let rIdx = 0; rIdx < rects.length; rIdx++) {
                const rect = rects[rIdx];
                if (rect.height === 0 && rect.width === 0) continue;

                const distY = clientY < rect.top
                    ? rect.top - clientY
                    : clientY > rect.bottom
                        ? clientY - rect.bottom
                        : 0;

                let offset = i;
                let distX = 0;
                if (clientX < rect.left) {
                    distX = rect.left - clientX;
                    offset = i;
                } else if (clientX > rect.right) {
                    distX = clientX - rect.right;
                    offset = i + 1;
                } else {
                    const midX = (rect.left + rect.right) / 2;
                    offset = clientX < midX ? i : i + 1;
                    distX = 0;
                }

                if (
                    distY < bestLineDistY - 1 ||
                    (Math.abs(distY - bestLineDistY) <= 1 && distX < bestDistX)
                ) {
                    bestLineDistY = distY;
                    bestDistX = distX;
                    bestPoint = { node: entry.node, offset };
                }
            }
        }
    }

    probeRange.detach();
    return bestPoint;
}

function resolveDomCaretPoint(
    previewEl: HTMLElement,
    clientX: number,
    clientY: number
): DomCaretPoint | null {
    const direct = getCaretFromPointRaw(clientX, clientY);
    if (direct && previewEl.contains(direct.node) && direct.node.nodeType === Node.TEXT_NODE) {
        const textNode = direct.node as Text;
        const len = textNode.data.length;
        if (len > 0) {
            const checkRange = document.createRange();
            const safeIdx = Math.min(direct.offset, len - 1);
            checkRange.setStart(textNode, safeIdx);
            checkRange.setEnd(textNode, Math.min(safeIdx + 1, len));
            const rect = checkRange.getBoundingClientRect();
            checkRange.detach();
            if (
                rect.height > 0 &&
                clientY >= rect.top - 6 &&
                clientY <= rect.bottom + 6 &&
                clientX >= rect.left - 12 &&
                clientX <= rect.right + 12
            ) {
                return direct;
            }
        }
    }

    const lineFallback = fallbackCaretFromVisualLines(previewEl, clientX, clientY);
    if (lineFallback) return lineFallback;
    if (direct && previewEl.contains(direct.node)) return direct;
    return null;
}

function extractRenderedTextAndOffset(
    previewEl: HTMLElement,
    point: DomCaretPoint | null
): { renderedText: string; renderedOffset: number } {
    const chunks: string[] = [];
    let totalLen = 0;
    let capturedOffset = -1;

    const endsWithNewline = (): boolean => {
        if (chunks.length === 0) return true;
        const last = chunks[chunks.length - 1];
        return last.endsWith("\n");
    };

    const appendText = (s: string) => {
        if (!s) return;
        chunks.push(s);
        totalLen += s.length;
    };

    const walkChildren = (parent: Node) => {
        const children = parent.childNodes;
        for (let i = 0; i < children.length; i++) {
            if (point && parent === point.node && point.offset === i && capturedOffset === -1) {
                capturedOffset = totalLen;
            }

            const child = children[i];
            if (child.nodeType === Node.TEXT_NODE) {
                const str = child.textContent || "";
                if (point && child === point.node && capturedOffset === -1) {
                    capturedOffset = totalLen + Math.max(0, Math.min(point.offset, str.length));
                }
                appendText(str);
                continue;
            }

            if (child.nodeType === Node.ELEMENT_NODE) {
                const el = child as HTMLElement;
                if (el.tagName === "BR") {
                    appendText("\n");
                    continue;
                }

                const isBlock = BLOCK_TAGS.has(el.tagName);
                if (isBlock && totalLen > 0 && !endsWithNewline()) {
                    appendText("\n");
                }
                walkChildren(el);
                if (isBlock && totalLen > 0 && !endsWithNewline()) {
                    appendText("\n");
                }
            }
        }

        if (
            point &&
            parent === point.node &&
            point.offset >= children.length &&
            capturedOffset === -1
        ) {
            capturedOffset = totalLen;
        }
    };

    walkChildren(previewEl);

    const renderedText = chunks.join("");
    const renderedOffset = capturedOffset === -1
        ? renderedText.length
        : Math.max(0, Math.min(capturedOffset, renderedText.length));
    return { renderedText, renderedOffset };
}

/**
 * Captures the clicked caret location and scroll state inside a Markdown preview
 * element right before switching to raw `<textarea>` editing.
 */
export function capturePreviewClickCaret(
    previewEl: HTMLElement,
    rawText: string,
    e: MouseEvent,
    options?: { stripImageEmbeds?: boolean }
): PreviewClickCaretContext {
    const scrollContainer = findScrollableAncestor(previewEl);
    const savedScrollTop = scrollContainer ? scrollContainer.scrollTop : 0;
    const domPoint = resolveDomCaretPoint(previewEl, e.clientX, e.clientY);
    const { renderedText, renderedOffset } = extractRenderedTextAndOffset(previewEl, domPoint);
    const rawOffset = mapRenderedOffsetToRawOffset(
        rawText,
        renderedText,
        renderedOffset,
        Boolean(options?.stripImageEmbeds)
    );

    return {
        rawOffset,
        clickClientY: e.clientY,
        scrollContainer,
        savedScrollTop,
    };
}

function measureCaretYInTextarea(textarea: HTMLTextAreaElement, offset: number): number {
    const cs = window.getComputedStyle(textarea);
    const rect = textarea.getBoundingClientRect();
    const mirror = document.body.createDiv();

    try {
        mirror.setCssStyles({
            position: "fixed",
            top: "-9999px",
            left: "-9999px",
            visibility: "hidden",
            pointerEvents: "none",
            boxSizing: "border-box",
            width: `${rect.width > 0 ? rect.width : parseFloat(cs.width) || 300}px`,
            paddingTop: cs.paddingTop,
            paddingRight: cs.paddingRight,
            paddingBottom: cs.paddingBottom,
            paddingLeft: cs.paddingLeft,
            borderTopWidth: cs.borderTopWidth,
            borderRightWidth: cs.borderRightWidth,
            borderBottomWidth: cs.borderBottomWidth,
            borderLeftWidth: cs.borderLeftWidth,
            borderStyle: "solid",
            fontFamily: cs.fontFamily,
            fontSize: cs.fontSize,
            fontWeight: cs.fontWeight,
            fontStyle: cs.fontStyle,
            fontVariant: cs.fontVariant,
            letterSpacing: cs.letterSpacing,
            wordSpacing: cs.wordSpacing,
            lineHeight: cs.lineHeight,
            textAlign: cs.textAlign,
            textTransform: cs.textTransform,
            textIndent: cs.textIndent,
            tabSize: cs.tabSize,
            whiteSpace: "pre-wrap",
            wordBreak: cs.wordBreak,
            overflowWrap: cs.overflowWrap,
            wordWrap: "break-word",
        });

        const prefix = textarea.value.slice(0, offset);
        mirror.appendChild(document.createTextNode(prefix));
        const marker = mirror.createSpan({ text: "\u200b" });
        return marker.offsetTop + marker.offsetHeight / 2;
    } finally {
        mirror.remove();
    }
}

function syncTextareaHeightSafely(textarea: HTMLTextAreaElement): void {
    const scroller = findScrollableAncestor(textarea);
    const prevScroll = scroller ? scroller.scrollTop : 0;
    textarea.setCssStyles({
        boxSizing: "border-box",
        height: "auto",
        minHeight: "0px",
    });
    const h = textarea.scrollHeight;
    if (h > 0) {
        textarea.setCssStyles({ height: `${h}px` });
    }
    if (scroller && scroller.scrollTop !== prevScroll) {
        scroller.scrollTop = prevScroll;
    }
}

/**
 * Focuses a newly revealed `<textarea>`, places the caret at the mapped raw offset,
 * and anchors the enclosing scroll container so the clicked line remains under the pointer.
 */
export function focusTextareaAtCaretContext(
    textarea: HTMLTextAreaElement,
    ctx?: PreviewClickCaretContext | null,
    fallbackAtEnd = true
): void {
    const targetOffset = ctx
        ? Math.max(0, Math.min(ctx.rawOffset, textarea.value.length))
        : (fallbackAtEnd ? textarea.value.length : 0);

    syncTextareaHeightSafely(textarea);

    try {
        textarea.focus({ preventScroll: true });
    } catch {
        textarea.focus();
    }
    textarea.setSelectionRange(targetOffset, targetOffset);

    if (!ctx?.scrollContainer || !ctx.scrollContainer.isConnected) {
        return;
    }

    const scroller = ctx.scrollContainer;
    const alignScrollToPointer = () => {
        if (!textarea.isConnected || !scroller.isConnected) return;
        const containerRect = scroller.getBoundingClientRect();
        const textareaRect = textarea.getBoundingClientRect();
        const caretY = measureCaretYInTextarea(textarea, targetOffset);
        const textareaTopInContent = textareaRect.top - containerRect.top + scroller.scrollTop;
        const desiredViewportY = ctx.clickClientY - containerRect.top;
        const targetScrollTop = textareaTopInContent + caretY - desiredViewportY;
        const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        scroller.scrollTop = Math.max(0, Math.min(maxScroll, targetScrollTop));
    };

    alignScrollToPointer();
    window.requestAnimationFrame(() => {
        if (document.activeElement === textarea) {
            syncTextareaHeightSafely(textarea);
            alignScrollToPointer();
        }
    });
}
