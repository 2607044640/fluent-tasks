export type DetailSearchZone = "title" | "step" | "note" | "why" | "custom";

export interface DetailSearchMatch {
    globalIndex: number;
    zone: DetailSearchZone;
    stepId?: string;
    chipIndex?: number;
    customKey?: string;
}

export interface DetailSearchStepInput {
    id: string;
    text: string;
}

export interface DetailSearchCustomMetaInput {
    key: string;
    value: string;
}

export interface DetailSearchInput {
    titleText: string;
    steps: DetailSearchStepInput[];
    noteText: string;
    whys: string[];
    customMeta: DetailSearchCustomMetaInput[];
}

export interface DetailSearchResult {
    totalMatches: number;
    matches: DetailSearchMatch[];
    titleHtml: string;
    stepHtmlById: Record<string, string>;
    noteHtml: string;
    whyHtmlByIndex: Record<number, string>;
    customKeyHtmlByKey: Record<string, string>;
    customValueHtmlByKey: Record<string, string>;
}

// Keep existing callers clean while sharing a single traversal implementation.
export type DetailMarkdownSearchResult = DetailSearchResult;
export type DetailPlainSearchResult = DetailSearchResult;

const BLOCK_BOUNDARY_TAG_RE = /^<\/?(?:p|div|h[1-6]|li|ul|ol|blockquote|pre|hr|br|table|tr|td|th)\b/i;

export function escapeSearchHtml(text: string): string {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

export function decodeSearchHtmlEntities(text: string): string {
    return text.replace(
        /&(amp|lt|gt|quot|#0?39|apos|nbsp|#\d+|#x[0-9a-fA-F]+);/g,
        (entity, code: string) => {
            switch (code) {
                case "amp":
                    return "&";
                case "lt":
                    return "<";
                case "gt":
                    return ">";
                case "quot":
                    return '"';
                case "#39":
                case "#039":
                case "apos":
                    return "'";
                case "nbsp":
                    return " ";
                default: {
                    const num = code.startsWith("#x")
                        ? Number.parseInt(code.slice(2), 16)
                        : Number.parseInt(code.slice(1), 10);
                    return Number.isFinite(num) && num > 0 && num <= 0x10ffff
                        ? String.fromCodePoint(num)
                        : entity;
                }
            }
        }
    );
}

export function normalizePlainSearchMatchCount(text: string, query: string): number {
    if (!text || !query.trim()) return 0;
    const lowerText = text.toLowerCase();
    const lowerQuery = query.toLowerCase();
    const queryLen = lowerQuery.length;
    if (queryLen === 0) return 0;

    let count = 0;
    let pos = 0;
    while (pos < lowerText.length) {
        const idx = lowerText.indexOf(lowerQuery, pos);
        if (idx === -1) break;
        count++;
        pos = idx + queryLen;
    }
    return count;
}

export function renderPlainHighlightedText(
    text: string,
    query: string,
    startGlobalIndex: number,
    activeGlobalIndex: number
): { html: string; matchesCount: number } {
    if (!text) return { html: "", matchesCount: 0 };
    if (!query.trim()) {
        return { html: escapeSearchHtml(text), matchesCount: 0 };
    }

    const lowerText = text.toLowerCase();
    const lowerQuery = query.toLowerCase();
    const queryLen = lowerQuery.length;

    let result = "";
    let lastPos = 0;
    let count = 0;

    while (lastPos < text.length) {
        const idx = lowerText.indexOf(lowerQuery, lastPos);
        if (idx === -1) break;

        if (idx > lastPos) {
            result += escapeSearchHtml(text.slice(lastPos, idx));
        }

        const globalIdx = startGlobalIndex + count;
        const isActive = globalIdx === activeGlobalIndex;
        const matchedText = text.slice(idx, idx + queryLen);
        result += `<mark class="task-steps-search-mark${isActive ? " is-active" : ""}" id="detail-search-mark-${globalIdx}">${escapeSearchHtml(matchedText)}</mark>`;

        count++;
        lastPos = idx + queryLen;
    }

    if (lastPos < text.length) {
        result += escapeSearchHtml(text.slice(lastPos));
    }

    return { html: result, matchesCount: count };
}

interface HtmlToken {
    type: "tag" | "text";
    raw: string;
    decoded: string;
    startOffset: number;
    endOffset: number;
}

/**
 * Highlights matches in already-sanitized Markdown HTML without ever matching
 * inside HTML tags/attributes or corrupting entities, while still supporting
 * matches that span inline tags such as `<strong>foo</strong> bar`.
 */
export function highlightMarkdownHtml(
    renderedHtml: string,
    query: string,
    startGlobalIndex: number,
    activeGlobalIndex: number
): { html: string; matchesCount: number } {
    if (!renderedHtml) return { html: "", matchesCount: 0 };
    if (!query.trim()) {
        return { html: renderedHtml, matchesCount: 0 };
    }

    const tokens: HtmlToken[] = [];
    const tagRe = /<[^>]+>/g;
    let lastIndex = 0;
    let plainText = "";
    let match: RegExpExecArray | null;

    while ((match = tagRe.exec(renderedHtml)) !== null) {
        if (match.index > lastIndex) {
            const rawText = renderedHtml.slice(lastIndex, match.index);
            const decoded = decodeSearchHtmlEntities(rawText);
            const startOffset = plainText.length;
            plainText += decoded;
            tokens.push({
                type: "text",
                raw: rawText,
                decoded,
                startOffset,
                endOffset: plainText.length
            });
        }

        const tagRaw = match[0];
        // Insert a non-space sentinel at block boundaries so text in adjacent
        // blocks does not accidentally concatenate into a single match.
        if (BLOCK_BOUNDARY_TAG_RE.test(tagRaw)) {
            plainText += "\u0000";
        }
        tokens.push({
            type: "tag",
            raw: tagRaw,
            decoded: "",
            startOffset: plainText.length,
            endOffset: plainText.length
        });

        lastIndex = tagRe.lastIndex;
    }

    if (lastIndex < renderedHtml.length) {
        const rawText = renderedHtml.slice(lastIndex);
        const decoded = decodeSearchHtmlEntities(rawText);
        const startOffset = plainText.length;
        plainText += decoded;
        tokens.push({
            type: "text",
            raw: rawText,
            decoded,
            startOffset,
            endOffset: plainText.length
        });
    }

    const lowerPlain = plainText.toLowerCase();
    const lowerQuery = query.toLowerCase();
    const queryLen = lowerQuery.length;
    if (queryLen === 0) {
        return { html: renderedHtml, matchesCount: 0 };
    }

    const spans: Array<{ start: number; end: number; globalIdx: number }> = [];
    let searchPos = 0;
    while (searchPos < lowerPlain.length) {
        const found = lowerPlain.indexOf(lowerQuery, searchPos);
        if (found === -1) break;
        const globalIdx = startGlobalIndex + spans.length;
        spans.push({ start: found, end: found + queryLen, globalIdx });
        searchPos = found + queryLen;
    }

    if (spans.length === 0) {
        return { html: renderedHtml, matchesCount: 0 };
    }

    const emittedIds = new Set<number>();
    let output = "";
    let spanCursor = 0;

    for (const token of tokens) {
        if (token.type === "tag") {
            output += token.raw;
            continue;
        }

        const tokStart = token.startOffset;
        const tokEnd = token.endOffset;
        if (tokStart === tokEnd) continue;

        while (spanCursor < spans.length && spans[spanCursor].end <= tokStart) {
            spanCursor++;
        }

        let cursor = 0;
        let idx = spanCursor;
        while (idx < spans.length && spans[idx].start < tokEnd) {
            const span = spans[idx];
            const relStart = Math.max(0, span.start - tokStart);
            const relEnd = Math.min(token.decoded.length, span.end - tokStart);

            if (relStart > cursor) {
                output += escapeSearchHtml(token.decoded.slice(cursor, relStart));
            }
            if (relEnd > relStart) {
                const isActive = span.globalIdx === activeGlobalIndex;
                const needsId = !emittedIds.has(span.globalIdx);
                if (needsId) emittedIds.add(span.globalIdx);
                const idAttr = needsId ? ` id="detail-search-mark-${span.globalIdx}"` : "";
                output += `<mark class="task-steps-search-mark${isActive ? " is-active" : ""}"${idAttr}>${escapeSearchHtml(token.decoded.slice(relStart, relEnd))}</mark>`;
            }
            cursor = relEnd;
            if (span.end <= tokEnd) {
                idx++;
            } else {
                break;
            }
        }

        if (cursor < token.decoded.length) {
            output += escapeSearchHtml(token.decoded.slice(cursor));
        }
    }

    return { html: output, matchesCount: spans.length };
}

function appendMatches(
    matches: DetailSearchMatch[],
    count: number,
    template: Omit<DetailSearchMatch, "globalIndex">
): void {
    for (let i = 0; i < count; i++) {
        matches.push({
            globalIndex: matches.length,
            ...template
        });
    }
}

export function buildDetailSearch(
    input: DetailSearchInput,
    query: string,
    activeGlobalIndex: number,
    renderMarkdownFn?: (raw: string) => string
): DetailSearchResult {
    const matches: DetailSearchMatch[] = [];
    const stepHtmlById: Record<string, string> = {};
    const whyHtmlByIndex: Record<number, string> = {};
    const customKeyHtmlByKey: Record<string, string> = {};
    const customValueHtmlByKey: Record<string, string> = {};

    const renderField = (text: string) => {
        if (renderMarkdownFn) {
            const rendered = text.trim() ? renderMarkdownFn(text) : "";
            return highlightMarkdownHtml(rendered, query, matches.length, activeGlobalIndex);
        }
        return renderPlainHighlightedText(text, query, matches.length, activeGlobalIndex);
    };

    const titleHighlighted = renderField(input.titleText);
    appendMatches(matches, titleHighlighted.matchesCount, { zone: "title" });

    for (const step of input.steps) {
        const stepHighlighted = renderField(step.text);
        stepHtmlById[step.id] = stepHighlighted.html;
        appendMatches(matches, stepHighlighted.matchesCount, { zone: "step", stepId: step.id });
    }

    const noteHighlighted = renderField(input.noteText);
    appendMatches(matches, noteHighlighted.matchesCount, { zone: "note" });

    input.whys.forEach((why, index) => {
        const res = renderPlainHighlightedText(why, query, matches.length, activeGlobalIndex);
        whyHtmlByIndex[index] = res.html;
        appendMatches(matches, res.matchesCount, { zone: "why", chipIndex: index });
    });

    for (const entry of input.customMeta) {
        const keyRes = renderPlainHighlightedText(entry.key, query, matches.length, activeGlobalIndex);
        customKeyHtmlByKey[entry.key] = keyRes.html;
        appendMatches(matches, keyRes.matchesCount, { zone: "custom", customKey: entry.key });

        const valRes = renderPlainHighlightedText(entry.value, query, matches.length, activeGlobalIndex);
        customValueHtmlByKey[entry.key] = valRes.html;
        appendMatches(matches, valRes.matchesCount, { zone: "custom", customKey: entry.key });
    }

    return {
        totalMatches: matches.length,
        matches,
        titleHtml: titleHighlighted.html,
        stepHtmlById,
        noteHtml: noteHighlighted.html,
        whyHtmlByIndex,
        customKeyHtmlByKey,
        customValueHtmlByKey
    };
}

export function buildDetailMarkdownSearch(
    input: DetailSearchInput,
    query: string,
    activeGlobalIndex: number,
    renderMarkdownFn: (raw: string) => string
): DetailMarkdownSearchResult {
    return buildDetailSearch(input, query, activeGlobalIndex, renderMarkdownFn);
}

export function buildDetailPlainSearch(
    input: DetailSearchInput,
    query: string,
    activeGlobalIndex: number
): DetailPlainSearchResult {
    return buildDetailSearch(input, query, activeGlobalIndex);
}
