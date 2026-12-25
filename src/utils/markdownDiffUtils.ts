/**
 * markdownDiffUtils.ts
 * Markdown-aware row-aligned split diff engine built on textDiffUtils + markdownRenderUtils.
 * Renders full Fluent Tasks Markdown styling first, then injects word/CJK-level diff <mark>
 * highlights directly onto rendered TextNodes without ever breaking Markdown syntax tags.
 */

import { renderTaskMarkdown } from "./markdownRenderUtils";
import {
    computeInlineDiff,
    computeSplitDiffRows,
    type InlineDiffSegment,
    type SplitDiffCell,
} from "./textDiffUtils";

export interface AlignedMarkdownDiffCell {
    type: "equal" | "del" | "add";
    lineNo: number;
    rawText: string;
    rawSegments?: InlineDiffSegment[];
    renderedHtml: string;
    hasInlineDiff: boolean;
    formatOnlyChanged: boolean;
    isBlankLine: boolean;
}

export interface AlignedMarkdownDiffRow {
    left: AlignedMarkdownDiffCell | null;
    right: AlignedMarkdownDiffCell | null;
    kind: "equal" | "modified" | "del-only" | "add-only";
}

interface MarkdownUnit {
    text: string;
    startLine: number;
}

/**
 * Split raw Markdown text into line units while keeping fenced code blocks (``` ... ```)
 * grouped as single atomic units so opening/closing fences never tear across diff rows.
 */
function splitMarkdownUnits(rawText: string): MarkdownUnit[] {
    const normalized = (rawText ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    if (normalized === "") return [];
    const lines = normalized.split("\n");
    const units: MarkdownUnit[] = [];

    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        if (/^\s*```/.test(line)) {
            const startLine = i + 1;
            const blockLines = [line];
            i += 1;
            while (i < lines.length) {
                blockLines.push(lines[i]);
                if (/^\s*```\s*$/.test(lines[i])) {
                    i += 1;
                    break;
                }
                i += 1;
            }
            units.push({ text: blockLines.join("\n"), startLine });
        } else {
            units.push({ text: line, startLine: i + 1 });
            i += 1;
        }
    }
    return units;
}

/** Compute LCS alignment over atomic Markdown units (reuses exact SplitDiffCell model). */
function alignMarkdownUnits(leftUnits: MarkdownUnit[], rightUnits: MarkdownUnit[]): Array<{
    left: SplitDiffCell | null;
    right: SplitDiffCell | null;
}> {
    const m = leftUnits.length;
    const n = rightUnits.length;
    if (m === 0 && n === 0) return [];

    // Fast path when no multi-line fenced code blocks exist: delegate directly to computeSplitDiffRows
    const hasMultilineUnit =
        leftUnits.some((u) => u.text.includes("\n")) ||
        rightUnits.some((u) => u.text.includes("\n"));
    if (!hasMultilineUnit) {
        return computeSplitDiffRows(
            leftUnits.map((u) => u.text).join("\n"),
            rightUnits.map((u) => u.text).join("\n")
        );
    }

    const a = leftUnits.map((u) => u.text);
    const b = rightUnits.map((u) => u.text);
    const ops: Array<{ op: "equal" | "del" | "add"; aIdx?: number; bIdx?: number }> = [];

    if (m * n > 250000) {
        let prefix = 0;
        while (prefix < m && prefix < n && a[prefix] === b[prefix]) {
            ops.push({ op: "equal", aIdx: prefix, bIdx: prefix });
            prefix++;
        }
        let suffix = 0;
        while (suffix < m - prefix && suffix < n - prefix && a[m - 1 - suffix] === b[n - 1 - suffix]) {
            suffix++;
        }
        for (let i = prefix; i < m - suffix; i++) ops.push({ op: "del", aIdx: i });
        for (let j = prefix; j < n - suffix; j++) ops.push({ op: "add", bIdx: j });
        for (let k = 0; k < suffix; k++) {
            ops.push({ op: "equal", aIdx: m - suffix + k, bIdx: n - suffix + k });
        }
    } else {
        const dp = new Int32Array((m + 1) * (n + 1));
        const stride = n + 1;
        for (let i = m - 1; i >= 0; i--) {
            const rowOffset = i * stride;
            const nextRowOffset = (i + 1) * stride;
            for (let j = n - 1; j >= 0; j--) {
                if (a[i] === b[j]) {
                    dp[rowOffset + j] = 1 + dp[nextRowOffset + j + 1];
                } else {
                    const down = dp[nextRowOffset + j];
                    const right = dp[rowOffset + j + 1];
                    dp[rowOffset + j] = down >= right ? down : right;
                }
            }
        }
        let i = 0;
        let j = 0;
        while (i < m && j < n) {
            if (a[i] === b[j]) {
                ops.push({ op: "equal", aIdx: i, bIdx: j });
                i++;
                j++;
            } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
                ops.push({ op: "del", aIdx: i });
                i++;
            } else {
                ops.push({ op: "add", bIdx: j });
                j++;
            }
        }
        while (i < m) ops.push({ op: "del", aIdx: i++ });
        while (j < n) ops.push({ op: "add", bIdx: j++ });
    }

    const rows: Array<{ left: SplitDiffCell | null; right: SplitDiffCell | null }> = [];
    let idx = 0;
    while (idx < ops.length) {
        const cur = ops[idx];
        if (cur.op === "equal") {
            const aIdx = cur.aIdx!;
            const bIdx = cur.bIdx!;
            rows.push({
                left: { type: "equal", lineNo: leftUnits[aIdx].startLine, text: a[aIdx] },
                right: { type: "equal", lineNo: rightUnits[bIdx].startLine, text: b[bIdx] },
            });
            idx++;
            continue;
        }
        const dels: number[] = [];
        const adds: number[] = [];
        while (idx < ops.length && ops[idx].op !== "equal") {
            if (ops[idx].op === "del") dels.push(ops[idx].aIdx!);
            else adds.push(ops[idx].bIdx!);
            idx++;
        }
        const pairCount = Math.max(dels.length, adds.length);
        for (let k = 0; k < pairCount; k++) {
            const hasL = k < dels.length;
            const hasR = k < adds.length;
            if (hasL && hasR) {
                const lText = a[dels[k]];
                const rText = b[adds[k]];
                const { leftSegments, rightSegments } = computeInlineDiff(lText, rText);
                rows.push({
                    left: { type: "del", lineNo: leftUnits[dels[k]].startLine, text: lText, segments: leftSegments },
                    right: { type: "add", lineNo: rightUnits[adds[k]].startLine, text: rText, segments: rightSegments },
                });
            } else if (hasL) {
                rows.push({
                    left: { type: "del", lineNo: leftUnits[dels[k]].startLine, text: a[dels[k]] },
                    right: null,
                });
            } else if (hasR) {
                rows.push({
                    left: null,
                    right: { type: "add", lineNo: rightUnits[adds[k]].startLine, text: b[adds[k]] },
                });
            }
        }
    }
    return rows;
}

function escapeHtmlText(text: string): string {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function unescapeHtmlEntities(text: string): string {
    return text
        .replace(/&#0?39;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&gt;/g, ">")
        .replace(/&lt;/g, "<")
        .replace(/&amp;/g, "&");
}

interface HtmlToken {
    isTag: boolean;
    raw: string;
    plain: string;
}

function tokenizeRenderedHtml(renderedHtml: string): HtmlToken[] {
    const tokens: HtmlToken[] = [];
    const re = /(<[^>]+>|[^<]+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(renderedHtml)) !== null) {
        const part = m[1];
        if (part.startsWith("<")) {
            tokens.push({ isTag: true, raw: part, plain: "" });
        } else {
            tokens.push({ isTag: false, raw: part, plain: unescapeHtmlEntities(part) });
        }
    }
    return tokens;
}

/**
 * Wrap exact visible character intervals inside rendered Markdown HTML text tokens with <mark>.
 * Pure string-token pass: preserves all HTML tags/nesting, never touches innerHTML, XSS-safe.
 */
function injectInlineMarksIntoHtml(
    renderedHtml: string,
    segments: InlineDiffSegment[],
    targetOp: "del" | "add"
): string {
    if (!renderedHtml) return renderedHtml;

    const intervals: Array<[number, number]> = [];
    let offset = 0;
    for (const seg of segments) {
        const len = seg.text.length;
        if (seg.op === targetOp && len > 0) {
            intervals.push([offset, offset + len]);
        }
        offset += len;
    }
    if (intervals.length === 0) return renderedHtml;

    const markClass = targetOp === "del" ? "ft-md-diff-inline is-del" : "ft-md-diff-inline is-add";
    const tokens = tokenizeRenderedHtml(renderedHtml);
    const out: string[] = [];
    let cursor = 0;
    let ivIdx = 0;

    for (const tok of tokens) {
        if (tok.isTag) {
            out.push(tok.raw);
            continue;
        }
        const value = tok.plain;
        const nodeStart = cursor;
        const nodeEnd = cursor + value.length;
        cursor = nodeEnd;

        if (value.length === 0) continue;

        while (ivIdx < intervals.length && intervals[ivIdx][1] <= nodeStart) {
            ivIdx++;
        }
        if (ivIdx >= intervals.length || intervals[ivIdx][0] >= nodeEnd) {
            out.push(tok.raw);
            continue;
        }

        let localPos = 0;
        let scanIdx = ivIdx;
        while (scanIdx < intervals.length && intervals[scanIdx][0] < nodeEnd) {
            const [ivStart, ivEnd] = intervals[scanIdx];
            const relStart = Math.max(0, ivStart - nodeStart);
            const relEnd = Math.min(value.length, ivEnd - nodeStart);

            if (relStart > localPos) {
                out.push(escapeHtmlText(value.slice(localPos, relStart)));
            }
            if (relEnd > relStart) {
                out.push(`<mark class="${markClass}">${escapeHtmlText(value.slice(relStart, relEnd))}</mark>`);
            }
            localPos = Math.max(localPos, relEnd);
            if (ivEnd <= nodeEnd) {
                scanIdx++;
            } else {
                break;
            }
        }
        if (localPos < value.length) {
            out.push(escapeHtmlText(value.slice(localPos)));
        }
    }

    return out.join("");
}

function renderSingleMarkdownCell(rawText: string): { html: string; plainText: string; isBlank: boolean } {
    if (!rawText || !rawText.trim()) {
        return { html: "", plainText: "", isBlank: true };
    }
    const html = renderTaskMarkdown(rawText);
    const plainText = tokenizeRenderedHtml(html)
        .filter((t) => !t.isTag)
        .map((t) => t.plain)
        .join("");
    return {
        html,
        plainText,
        isBlank: false,
    };
}

/**
 * Compute row-aligned split diff rows containing BOTH raw diff segments (for Raw mode)
 * and rendered Markdown HTML with injected inline <mark> highlights (for Rendered mode).
 */
export function computeAlignedMarkdownDiffRows(
    leftText: string,
    rightText: string
): AlignedMarkdownDiffRow[] {
    const leftUnits = splitMarkdownUnits(leftText || "");
    const rightUnits = splitMarkdownUnits(rightText || "");
    const rawRows = alignMarkdownUnits(leftUnits, rightUnits);

    return rawRows.map((row): AlignedMarkdownDiffRow => {
        const l = row.left;
        const r = row.right;

        // Equal line
        if (l && r && l.type === "equal" && r.type === "equal") {
            const rendered = renderSingleMarkdownCell(l.text);
            const cellBase = {
                type: "equal" as const,
                renderedHtml: rendered.html,
                hasInlineDiff: false,
                formatOnlyChanged: false,
                isBlankLine: rendered.isBlank,
            };
            return {
                kind: "equal",
                left: { ...cellBase, lineNo: l.lineNo, rawText: l.text },
                right: { ...cellBase, lineNo: r.lineNo, rawText: r.text },
            };
        }

        // Modified pair (del on left + add on right)
        if (l && r) {
            const lRen = renderSingleMarkdownCell(l.text);
            const rRen = renderSingleMarkdownCell(r.text);

            let leftHtml = lRen.html;
            let rightHtml = rRen.html;
            let hasInlineDiff = false;
            let formatOnlyChanged = false;

            if (!lRen.isBlank && !rRen.isBlank) {
                if (lRen.plainText === rRen.plainText) {
                    formatOnlyChanged = l.text !== r.text;
                } else {
                    const { leftSegments, rightSegments } = computeInlineDiff(lRen.plainText, rRen.plainText);
                    const hasLeftChange = leftSegments.some((s) => s.op === "del");
                    const hasRightChange = rightSegments.some((s) => s.op === "add");
                    const hasShared = leftSegments.some((s) => s.op === "equal" && s.text.trim().length > 0);
                    if (hasShared && (hasLeftChange || hasRightChange)) {
                        leftHtml = injectInlineMarksIntoHtml(lRen.html, leftSegments, "del");
                        rightHtml = injectInlineMarksIntoHtml(rRen.html, rightSegments, "add");
                        hasInlineDiff = true;
                    }
                }
            }

            return {
                kind: "modified",
                left: {
                    type: "del",
                    lineNo: l.lineNo,
                    rawText: l.text,
                    rawSegments: l.segments,
                    renderedHtml: leftHtml,
                    hasInlineDiff,
                    formatOnlyChanged,
                    isBlankLine: lRen.isBlank,
                },
                right: {
                    type: "add",
                    lineNo: r.lineNo,
                    rawText: r.text,
                    rawSegments: r.segments,
                    renderedHtml: rightHtml,
                    hasInlineDiff,
                    formatOnlyChanged,
                    isBlankLine: rRen.isBlank,
                },
            };
        }

        // Pure deletion
        if (l && !r) {
            const lRen = renderSingleMarkdownCell(l.text);
            return {
                kind: "del-only",
                left: {
                    type: "del",
                    lineNo: l.lineNo,
                    rawText: l.text,
                    renderedHtml: lRen.html,
                    hasInlineDiff: false,
                    formatOnlyChanged: false,
                    isBlankLine: lRen.isBlank,
                },
                right: null,
            };
        }

        // Pure addition
        const rCell = r!;
        const rRen = renderSingleMarkdownCell(rCell.text);
        return {
            kind: "add-only",
            left: null,
            right: {
                type: "add",
                lineNo: rCell.lineNo,
                rawText: rCell.text,
                renderedHtml: rRen.html,
                hasInlineDiff: false,
                formatOnlyChanged: false,
                isBlankLine: rRen.isBlank,
            },
        };
    });
}
