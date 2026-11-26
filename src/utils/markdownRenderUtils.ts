/**
 * markdownRenderUtils.ts
 * Synchronous, XSS-safe Markdown-to-HTML renderer and theme registry for Fluent Tasks.
 */

export type MarkdownThemeId =
    | "opencode-sky"
    | "github-dark"
    | "tokyo-night"
    | "catppuccin-mocha"
    | "minimal";

export interface MarkdownThemeOption {
    id: MarkdownThemeId;
    label: string;
}

export const MARKDOWN_THEME_OPTIONS: readonly MarkdownThemeOption[] = [
    { id: "opencode-sky", label: "OpenCode Sky (Blue Headings & Code Pills)" },
    { id: "github-dark", label: "GitHub Dark" },
    { id: "tokyo-night", label: "Tokyo Night" },
    { id: "catppuccin-mocha", label: "Catppuccin Mocha" },
    { id: "minimal", label: "Minimal (Obsidian Native)" },
] as const;

const SAFE_LINK_PROTOCOL_RE = /^(https?:\/\/|obsidian:\/\/)/i;
const FENCED_CODE_RE = /```([a-zA-Z0-9_-]*)[ \t]*\n([\s\S]*?)```/g;
const HEADING_RE = /^(#{1,6})\s+(.+)$/;
const HR_RE = /^(-{3,}|\*{3,}|_{3,})$/;
const QUOTE_RE = /^&gt;\s?(.*)$/;
const UL_RE = /^\s*[-*+]\s+(.+)$/;
const OL_RE = /^\s*(\d+)\.\s+(.+)$/;

function escapeHtml(text: string): string {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function unescapeHref(escapedUrl: string): string {
    return escapedUrl
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&#039;/g, "'");
}

/**
 * Renders inline Markdown formatting on already HTML-escaped single-line text.
 * Inline code spans are extracted first so inner syntax markers remain literal.
 */
function renderInlineMarkdown(escapedLine: string): string {
    const codeTokens: string[] = [];
    let processed = escapedLine.replace(/`([^`\n]+)`/g, (_m, inner: string) => {
        const idx = codeTokens.length;
        codeTokens.push(`<code class="fluent-md-inline-code">${inner}</code>`);
        return `\u2063FMD_CODE_${idx}\u2063`;
    });

    processed = processed.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, rawHref: string) => {
        const decodedHref = unescapeHref(rawHref.trim());
        if (SAFE_LINK_PROTOCOL_RE.test(decodedHref)) {
            const safeAttr = escapeHtml(decodedHref);
            return `<a class="fluent-md-link" href="${safeAttr}" target="_blank" rel="noopener noreferrer">${label}</a>`;
        }
        return `<span class="fluent-md-cmd-link">${label}</span>`;
    });

    processed = processed.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target: string, alias?: string) => {
        const display = (alias || target).trim();
        return `<span class="fluent-md-wikilink">${display}</span>`;
    });

    processed = processed
        .replace(/\*\*\*([^*\n]+)\*\*\*/g, "<strong><em>$1</em></strong>")
        .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
        .replace(/==([^=\n]+)==/g, '<mark class="fluent-md-mark">$1</mark>')
        .replace(/~~([^~\n]+)~~/g, "<del>$1</del>")
        .replace(/\*(\S(?:[^*\n]*?\S)?)\*/g, "<em>$1</em>");

    return processed.replace(/\u2063FMD_CODE_(\d+)\u2063/g, (_m, idxStr: string) => {
        return codeTokens[Number(idxStr)] ?? "";
    });
}

/**
 * Renders task title, step, or note Markdown text into XSS-safe HTML.
 * Preserves line breaks inside plain paragraphs and emits no inter-tag newlines.
 */
export function renderTaskMarkdown(rawText: string): string {
    if (!rawText) return "";

    const normalized = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const escaped = escapeHtml(normalized);

    const fencedBlocks: string[] = [];
    const withPlaceholders = escaped.replace(FENCED_CODE_RE, (_m, _lang: string, body: string) => {
        const idx = fencedBlocks.length;
        const trimmedBody = body.replace(/\n$/, "");
        fencedBlocks.push(`<pre class="fluent-md-pre"><code class="fluent-md-code-block">${trimmedBody}</code></pre>`);
        return `\n\u2063FMD_FENCE_${idx}\u2063\n`;
    });

    const lines = withPlaceholders.split("\n");
    const htmlParts: string[] = [];
    let i = 0;

    while (i < lines.length) {
        const line = lines[i];
        const trimmed = line.trim();

        if (!trimmed) {
            i++;
            continue;
        }

        const fenceMatch = /^\u2063FMD_FENCE_(\d+)\u2063$/.exec(trimmed);
        if (fenceMatch) {
            htmlParts.push(fencedBlocks[Number(fenceMatch[1])] ?? "");
            i++;
            continue;
        }

        if (HR_RE.test(trimmed)) {
            htmlParts.push('<hr class="fluent-md-hr">');
            i++;
            continue;
        }

        const headingMatch = HEADING_RE.exec(trimmed);
        if (headingMatch) {
            const level = headingMatch[1].length;
            const inner = renderInlineMarkdown(headingMatch[2]);
            htmlParts.push(`<h${level} class="fluent-md-h${level}">${inner}</h${level}>`);
            i++;
            continue;
        }

        if (QUOTE_RE.test(trimmed)) {
            const quoteLines: string[] = [];
            while (i < lines.length) {
                const qMatch = QUOTE_RE.exec(lines[i].trim());
                if (!qMatch) break;
                quoteLines.push(renderInlineMarkdown(qMatch[1]));
                i++;
            }
            htmlParts.push(`<blockquote class="fluent-md-blockquote">${quoteLines.join("<br>")}</blockquote>`);
            continue;
        }

        if (UL_RE.test(line)) {
            const items: string[] = [];
            while (i < lines.length) {
                const ulMatch = UL_RE.exec(lines[i]);
                if (!ulMatch) break;
                items.push(`<li>${renderInlineMarkdown(ulMatch[1])}</li>`);
                i++;
            }
            htmlParts.push(`<ul class="fluent-md-ul">${items.join("")}</ul>`);
            continue;
        }

        const firstOlMatch = OL_RE.exec(line);
        if (firstOlMatch) {
            const startNum = Number(firstOlMatch[1]);
            const items: string[] = [];
            while (i < lines.length) {
                const olMatch = OL_RE.exec(lines[i]);
                if (!olMatch) break;
                items.push(`<li>${renderInlineMarkdown(olMatch[2])}</li>`);
                i++;
            }
            const startAttr = startNum !== 1 ? ` start="${startNum}"` : "";
            htmlParts.push(`<ol class="fluent-md-ol"${startAttr}>${items.join("")}</ol>`);
            continue;
        }

        const paraLines: string[] = [];
        while (i < lines.length) {
            const cur = lines[i];
            const curTrim = cur.trim();
            if (
                !curTrim ||
                /^\u2063FMD_FENCE_\d+\u2063$/.test(curTrim) ||
                HR_RE.test(curTrim) ||
                HEADING_RE.test(curTrim) ||
                QUOTE_RE.test(curTrim) ||
                UL_RE.test(cur) ||
                OL_RE.test(cur)
            ) {
                break;
            }
            paraLines.push(renderInlineMarkdown(cur));
            i++;
        }
        if (paraLines.length > 0) {
            htmlParts.push(`<p class="fluent-md-p">${paraLines.join("<br>")}</p>`);
        }
    }

    return htmlParts.join("");
}
