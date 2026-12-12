export type InlineDiffOp = "equal" | "del" | "add";

export interface InlineDiffSegment {
    op: InlineDiffOp;
    text: string;
}

export interface SplitDiffCell {
    type: "equal" | "del" | "add";
    lineNo: number;
    text: string;
    segments?: InlineDiffSegment[];
}

export interface SplitDiffRow {
    left: SplitDiffCell | null;
    right: SplitDiffCell | null;
}

/** Tokenize mixed Chinese/English text into words, whitespace runs, and individual CJK/symbol chars. */
function tokenizeInline(text: string): string[] {
    if (!text) return [];
    const tokens = text.match(/[A-Za-z0-9_]+|[ \t]+|./gu);
    return tokens ?? [];
}

function mergeSegments(segments: InlineDiffSegment[]): InlineDiffSegment[] {
    const merged: InlineDiffSegment[] = [];
    for (const seg of segments) {
        if (!seg.text) continue;
        const last = merged[merged.length - 1];
        if (last && last.op === seg.op) {
            last.text += seg.text;
        } else {
            merged.push({ ...seg });
        }
    }
    return merged;
}

/**
 * Compute inline diff segments for a modified line pair (leftText -> rightText).
 * Returns separate left (del/equal) and right (add/equal) segment lists.
 */
export function computeInlineDiff(
    leftText: string,
    rightText: string
): { leftSegments: InlineDiffSegment[]; rightSegments: InlineDiffSegment[] } {
    if (leftText === rightText) {
        return {
            leftSegments: [{ op: "equal", text: leftText }],
            rightSegments: [{ op: "equal", text: rightText }],
        };
    }

    const a = tokenizeInline(leftText);
    const b = tokenizeInline(rightText);

    // Trim shared prefix/suffix to shrink DP table
    let prefix = 0;
    while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
        prefix++;
    }
    let suffix = 0;
    while (
        suffix < a.length - prefix &&
        suffix < b.length - prefix &&
        a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
    ) {
        suffix++;
    }

    const midA = a.slice(prefix, a.length - suffix);
    const midB = b.slice(prefix, b.length - suffix);

    const leftSegs: InlineDiffSegment[] = [];
    const rightSegs: InlineDiffSegment[] = [];

    if (prefix > 0) {
        const prefixStr = a.slice(0, prefix).join("");
        leftSegs.push({ op: "equal", text: prefixStr });
        rightSegs.push({ op: "equal", text: prefixStr });
    }

    if (midA.length === 0 && midB.length === 0) {
        // Nothing in middle
    } else if (midA.length * midB.length > 160000) {
        if (midA.length > 0) leftSegs.push({ op: "del", text: midA.join("") });
        if (midB.length > 0) rightSegs.push({ op: "add", text: midB.join("") });
    } else {
        const m = midA.length;
        const n = midB.length;
        const dp = new Int32Array((m + 1) * (n + 1));
        const stride = n + 1;

        for (let i = m - 1; i >= 0; i--) {
            const rowOffset = i * stride;
            const nextRowOffset = (i + 1) * stride;
            for (let j = n - 1; j >= 0; j--) {
                if (midA[i] === midB[j]) {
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
            if (midA[i] === midB[j]) {
                leftSegs.push({ op: "equal", text: midA[i] });
                rightSegs.push({ op: "equal", text: midB[j] });
                i++;
                j++;
            } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
                leftSegs.push({ op: "del", text: midA[i] });
                i++;
            } else {
                rightSegs.push({ op: "add", text: midB[j] });
                j++;
            }
        }
        while (i < m) {
            leftSegs.push({ op: "del", text: midA[i++] });
        }
        while (j < n) {
            rightSegs.push({ op: "add", text: midB[j++] });
        }
    }

    if (suffix > 0) {
        const suffixStr = a.slice(a.length - suffix).join("");
        leftSegs.push({ op: "equal", text: suffixStr });
        rightSegs.push({ op: "equal", text: suffixStr });
    }

    return {
        leftSegments: mergeSegments(leftSegs),
        rightSegments: mergeSegments(rightSegs),
    };
}

/**
 * Compute aligned GitHub-style split diff rows between leftText (Current) and rightText (Historical).
 */
export function computeSplitDiffRows(leftText: string, rightText: string): SplitDiffRow[] {
    const a = (leftText ?? "").split(/\r?\n/);
    const b = (rightText ?? "").split(/\r?\n/);

    const m = a.length;
    const n = b.length;

    const ops: Array<{ op: "equal" | "del" | "add"; aIdx?: number; bIdx?: number }> = [];

    if (m * n > 250000) {
        // Fallback prefix/suffix alignment for exceptionally huge tasks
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

    // Group adjacent del/add hunks to pair modified lines & compute inline highlights
    const rows: SplitDiffRow[] = [];
    let idx = 0;
    while (idx < ops.length) {
        const cur = ops[idx];
        if (cur.op === "equal") {
            const aIdx = cur.aIdx!;
            const bIdx = cur.bIdx!;
            rows.push({
                left: { type: "equal", lineNo: aIdx + 1, text: a[aIdx] },
                right: { type: "equal", lineNo: bIdx + 1, text: b[bIdx] },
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
                    left: { type: "del", lineNo: dels[k] + 1, text: lText, segments: leftSegments },
                    right: { type: "add", lineNo: adds[k] + 1, text: rText, segments: rightSegments },
                });
            } else if (hasL) {
                rows.push({
                    left: { type: "del", lineNo: dels[k] + 1, text: a[dels[k]] },
                    right: null,
                });
            } else if (hasR) {
                rows.push({
                    left: null,
                    right: { type: "add", lineNo: adds[k] + 1, text: b[adds[k]] },
                });
            }
        }
    }

    return rows;
}
