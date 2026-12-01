/**
 * markdownRenderUtils.ts
 * Synchronous, XSS-safe Markdown-to-HTML renderer and theme registry for Fluent Tasks.
 */

export type MarkdownThemeId =
    | "opencode-sky"
    | "ice-blue"
    | "github-dark"
    | "tokyo-night"
    | "catppuccin-mocha"
    | "minimal";

export type MarkdownColorKey =
    | "headingColor"
    | "strongColor"
    | "bodyColor"
    | "markColor"
    | "codeColor"
    | "codeBg"
    | "codeBorder"
    | "markerColor"
    | "linkColor"
    | "quoteBorderColor";

export type ResolvedMarkdownColors = Record<MarkdownColorKey, string>;
export type MarkdownCustomColors = Partial<ResolvedMarkdownColors>;

export interface MarkdownThemePreset {
    id: MarkdownThemeId;
    label: string;
    colors: ResolvedMarkdownColors;
}

export interface MarkdownThemeOption {
    id: MarkdownThemeId;
    label: string;
}

export interface MarkdownColorFieldMeta {
    key: MarkdownColorKey;
    section: "headings" | "accents";
    label: string;
    description: string;
    cssVar: string;
}

export const MARKDOWN_THEME_PRESETS: Record<MarkdownThemeId, MarkdownThemePreset> = {
    "opencode-sky": {
        id: "opencode-sky",
        label: "OpenCode Sky (Default)",
        colors: {
            headingColor: "#38BDF8",
            strongColor: "#F4F4F5",
            bodyColor: "#D1D5DB",
            markColor: "#E0F2FE",
            codeColor: "#BAE6FD",
            codeBg: "#161D2B",
            codeBorder: "#25587A",
            markerColor: "#38BDF8",
            linkColor: "#38BDF8",
            quoteBorderColor: "#38BDF8",
        },
    },
    "ice-blue": {
        id: "ice-blue",
        label: "Ice Blue (Soft Sky)",
        colors: {
            headingColor: "#94C6FF",
            strongColor: "#F0F6FC",
            bodyColor: "#D8E4F2",
            markColor: "#E6F1FF",
            codeColor: "#AED4FF",
            codeBg: "#162030",
            codeBorder: "#34577D",
            markerColor: "#6B8FB5",
            linkColor: "#94C6FF",
            quoteBorderColor: "#6B8FB5",
        },
    },
    "github-dark": {
        id: "github-dark",
        label: "GitHub Dark",
        colors: {
            headingColor: "#58A6FF",
            strongColor: "#FFFFFF",
            bodyColor: "#E6EDF3",
            markColor: "#F0E6B2",
            codeColor: "#E6EDF3",
            codeBg: "#262C36",
            codeBorder: "#444C56",
            markerColor: "#58A6FF",
            linkColor: "#58A6FF",
            quoteBorderColor: "#3B434B",
        },
    },
    "tokyo-night": {
        id: "tokyo-night",
        label: "Tokyo Night",
        colors: {
            headingColor: "#7AA2F7",
            strongColor: "#FFFFFF",
            bodyColor: "#C0CAF5",
            markColor: "#E0AF68",
            codeColor: "#7DCFFF",
            codeBg: "#1F2335",
            codeBorder: "#3F6282",
            markerColor: "#BB9AF7",
            linkColor: "#7DCFFF",
            quoteBorderColor: "#7AA2F7",
        },
    },
    "catppuccin-mocha": {
        id: "catppuccin-mocha",
        label: "Catppuccin Mocha",
        colors: {
            headingColor: "#89B4FA",
            strongColor: "#F5E0DC",
            bodyColor: "#CDD6F4",
            markColor: "#F9E2AF",
            codeColor: "#CBA6F7",
            codeBg: "#1E1E2E",
            codeBorder: "#5C4C78",
            markerColor: "#FAB387",
            linkColor: "#89DCEB",
            quoteBorderColor: "#89B4FA",
        },
    },
    "minimal": {
        id: "minimal",
        label: "Minimal (Obsidian Native)",
        colors: {
            headingColor: "#8B5CF6",
            strongColor: "#FFFFFF",
            bodyColor: "#DCDDDE",
            markColor: "#FFFFFF",
            codeColor: "#E2E8F0",
            codeBg: "#262930",
            codeBorder: "#3F4451",
            markerColor: "#8B5CF6",
            linkColor: "#8B5CF6",
            quoteBorderColor: "#8B5CF6",
        },
    },
};

export const MARKDOWN_THEME_OPTIONS: readonly MarkdownThemeOption[] = Object.values(
    MARKDOWN_THEME_PRESETS
).map((preset) => ({
    id: preset.id,
    label: preset.label,
}));

export const MARKDOWN_COLOR_FIELDS: readonly MarkdownColorFieldMeta[] = [
    {
        key: "headingColor",
        section: "headings",
        label: "Heading color (H1–H6)",
        description: "Text and divider accent color across heading levels H1 through H6.",
        cssVar: "--fmd-h1",
    },
    {
        key: "strongColor",
        section: "headings",
        label: "Bold text color",
        description: "Color for **bold** emphasis spans inside tasks, steps, and notes.",
        cssVar: "--fmd-strong",
    },
    {
        key: "bodyColor",
        section: "headings",
        label: "Body text color",
        description: "Primary foreground color for Markdown paragraphs and list text.",
        cssVar: "--fmd-body",
    },
    {
        key: "markColor",
        section: "headings",
        label: "Highlight text color",
        description: "Text color for ==highlighted== spans inside rendered tasks.",
        cssVar: "--fmd-mark-color",
    },
    {
        key: "codeColor",
        section: "accents",
        label: "Inline code text",
        description: "Foreground color inside `inline code` pills.",
        cssVar: "--fmd-code-color",
    },
    {
        key: "codeBg",
        section: "accents",
        label: "Inline code background",
        description: "Pill fill color behind `inline code` spans.",
        cssVar: "--fmd-code-bg",
    },
    {
        key: "codeBorder",
        section: "accents",
        label: "Inline code border",
        description: "Stroke outline color around `inline code` pills.",
        cssVar: "--fmd-code-border",
    },
    {
        key: "markerColor",
        section: "accents",
        label: "List marker color",
        description: "Color for bullet points (-) and numbered list (1. 2. 3.) markers.",
        cssVar: "--fmd-marker",
    },
    {
        key: "linkColor",
        section: "accents",
        label: "Link text color",
        description: "Foreground color for clickable Markdown links.",
        cssVar: "--fmd-link",
    },
    {
        key: "quoteBorderColor",
        section: "accents",
        label: "Blockquote border color",
        description: "Left accent bar color on rendered > blockquote callouts.",
        cssVar: "--fmd-quote-border",
    },
] as const;

/** Normalize a #RGB / #RRGGBB string (with or without leading #) into uppercase #RRGGBB. */
export function normalizeHexColor(input: string | undefined | null): string | null {
    if (!input) return null;
    const raw = input.trim().replace(/^#/, "");
    if (/^[0-9a-fA-F]{3}$/.test(raw)) {
        const expanded = raw
            .split("")
            .map((ch) => ch + ch)
            .join("");
        return `#${expanded.toUpperCase()}`;
    }
    if (/^[0-9a-fA-F]{6}$/.test(raw)) {
        return `#${raw.toUpperCase()}`;
    }
    return null;
}

/** Resolve active preset + any custom hex overrides into a complete palette. */
export function resolveMarkdownColors(
    themeId: string | undefined,
    customColors?: MarkdownCustomColors
): ResolvedMarkdownColors {
    const validId: MarkdownThemeId =
        themeId && themeId in MARKDOWN_THEME_PRESETS
            ? (themeId as MarkdownThemeId)
            : "opencode-sky";
    const resolved: ResolvedMarkdownColors = { ...MARKDOWN_THEME_PRESETS[validId].colors };
    if (!customColors) return resolved;

    for (const field of MARKDOWN_COLOR_FIELDS) {
        const normalized = normalizeHexColor(customColors[field.key]);
        if (normalized) {
            resolved[field.key] = normalized;
        }
    }
    return resolved;
}

/** Count how many valid per-token overrides are currently configured. */
export function countCustomColorOverrides(customColors?: MarkdownCustomColors): number {
    if (!customColors) return 0;
    let count = 0;
    for (const field of MARKDOWN_COLOR_FIELDS) {
        if (normalizeHexColor(customColors[field.key])) {
            count += 1;
        }
    }
    return count;
}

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
    const withPlaceholders = escaped.replace(
        FENCED_CODE_RE,
        (fullMatch: string, _lang: string, body: string, offset: number, source: string) => {
            const idx = fencedBlocks.length;
            const trimmedBody = body.replace(/\n$/, "");
            fencedBlocks.push(`<pre class="fluent-md-pre"><code class="fluent-md-code-block">${trimmedBody}</code></pre>`);
            const hasLeadingNl = offset === 0 || source[offset - 1] === "\n";
            const afterIdx = offset + fullMatch.length;
            const hasTrailingNl = afterIdx >= source.length || source[afterIdx] === "\n";
            return `${hasLeadingNl ? "" : "\n"}\u2063FMD_FENCE_${idx}\u2063${hasTrailingNl ? "" : "\n"}`;
        }
    );

    const lines = withPlaceholders.split("\n");
    const htmlParts: string[] = [];
    let pendingBlankLines = 0;
    let i = 0;

    const flushBlankLines = () => {
        if (htmlParts.length > 0 && pendingBlankLines > 0) {
            for (let b = 0; b < pendingBlankLines; b++) {
                htmlParts.push('<div class="fluent-md-blank-line" aria-hidden="true"></div>');
            }
        }
        pendingBlankLines = 0;
    };

    while (i < lines.length) {
        const line = lines[i];
        const trimmed = line.trim();

        if (!trimmed) {
            if (htmlParts.length > 0) {
                pendingBlankLines++;
            }
            i++;
            continue;
        }

        const fenceMatch = /^\u2063FMD_FENCE_(\d+)\u2063$/.exec(trimmed);
        if (fenceMatch) {
            flushBlankLines();
            htmlParts.push(fencedBlocks[Number(fenceMatch[1])] ?? "");
            i++;
            continue;
        }

        if (HR_RE.test(trimmed)) {
            flushBlankLines();
            htmlParts.push('<hr class="fluent-md-hr">');
            i++;
            continue;
        }

        const headingMatch = HEADING_RE.exec(trimmed);
        if (headingMatch) {
            flushBlankLines();
            const level = headingMatch[1].length;
            const inner = renderInlineMarkdown(headingMatch[2]);
            htmlParts.push(`<h${level} class="fluent-md-h${level}">${inner}</h${level}>`);
            i++;
            continue;
        }

        if (QUOTE_RE.test(trimmed)) {
            flushBlankLines();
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
            flushBlankLines();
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
            flushBlankLines();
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
            flushBlankLines();
            htmlParts.push(`<p class="fluent-md-p">${paraLines.join("<br>")}</p>`);
        }
    }

    return htmlParts.join("");
}
