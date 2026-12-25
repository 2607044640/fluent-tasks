<script lang="ts">
    import type { AlignedMarkdownDiffRow } from "../utils/markdownDiffUtils";
    import { renderTaskMarkdown } from "../utils/markdownRenderUtils";

    export let rows: AlignedMarkdownDiffRow[] = [];
    export let renderMarkdown: boolean = true;
    export let showDiff: boolean = true;
    export let leftFallbackText: string = "";
    export let rightFallbackText: string = "";
    export let emptyLeftLabel: string = "";
    export let formatChangedLabel: string = "格式变更";
</script>

{#if showDiff}
    <div
        class="ft-compare-grid"
        class:is-rendered={renderMarkdown}
        class:is-raw={!renderMarkdown}
    >
        {#each rows as row, idx (idx)}
            <div class="ft-compare-row kind-{row.kind}">
                <!-- Left Cell (Current / Old) -->
                {#if row.left === null}
                    <div class="ft-diff-cell is-left is-spacer" aria-hidden="true">
                        {#if !renderMarkdown}
                            <span class="ft-diff-lineno"></span>
                        {/if}
                        <span class="ft-diff-gutter"></span>
                        <div class="ft-diff-body">&nbsp;</div>
                    </div>
                {:else}
                    <div
                        class="ft-diff-cell is-left"
                        class:is-equal={row.left.type === "equal"}
                        class:is-del={row.left.type === "del"}
                        class:is-partial={row.left.hasInlineDiff}
                        class:is-format-only={row.left.formatOnlyChanged}
                        class:is-blank={row.left.isBlankLine}
                    >
                        {#if !renderMarkdown}
                            <span class="ft-diff-lineno">{row.left.lineNo}</span>
                        {/if}
                        <span class="ft-diff-gutter">
                            {#if row.left.type === "del"}−{:else}&nbsp;{/if}
                        </span>
                        <div class="ft-diff-body">
                            {#if renderMarkdown}
                                {#if row.left.isBlankLine}
                                    <span class="ft-diff-blank-spacer">&nbsp;</span>
                                {:else}
                                    <div class="ft-md-diff-rendered fluent-md-content">
                                        {@html row.left.renderedHtml}
                                    </div>
                                {/if}
                                {#if row.left.formatOnlyChanged}
                                    <span class="ft-diff-format-pill">{formatChangedLabel}</span>
                                {/if}
                            {:else}
                                <span class="ft-diff-raw-code">
                                    {#if row.left.rawSegments && row.left.rawSegments.length > 0}
                                        {#each row.left.rawSegments as seg, sIdx (sIdx)}
                                            {#if seg.op === "del"}
                                                <mark class="ft-md-diff-inline is-del">{seg.text}</mark>
                                            {:else}
                                                {seg.text}
                                            {/if}
                                        {/each}
                                    {:else if row.left.rawText.length > 0}
                                        {row.left.rawText}
                                    {:else}
                                        &nbsp;
                                    {/if}
                                </span>
                            {/if}
                        </div>
                    </div>
                {/if}

                <!-- Right Cell (Target / Proposed) -->
                {#if row.right === null}
                    <div class="ft-diff-cell is-right is-spacer" aria-hidden="true">
                        {#if !renderMarkdown}
                            <span class="ft-diff-lineno"></span>
                        {/if}
                        <span class="ft-diff-gutter"></span>
                        <div class="ft-diff-body">&nbsp;</div>
                    </div>
                {:else}
                    <div
                        class="ft-diff-cell is-right"
                        class:is-equal={row.right.type === "equal"}
                        class:is-add={row.right.type === "add"}
                        class:is-partial={row.right.hasInlineDiff}
                        class:is-format-only={row.right.formatOnlyChanged}
                        class:is-blank={row.right.isBlankLine}
                    >
                        {#if !renderMarkdown}
                            <span class="ft-diff-lineno">{row.right.lineNo}</span>
                        {/if}
                        <span class="ft-diff-gutter">
                            {#if row.right.type === "add"}+{:else}&nbsp;{/if}
                        </span>
                        <div class="ft-diff-body">
                            {#if renderMarkdown}
                                {#if row.right.isBlankLine}
                                    <span class="ft-diff-blank-spacer">&nbsp;</span>
                                {:else}
                                    <div class="ft-md-diff-rendered fluent-md-content">
                                        {@html row.right.renderedHtml}
                                    </div>
                                {/if}
                                {#if row.right.formatOnlyChanged}
                                    <span class="ft-diff-format-pill">{formatChangedLabel}</span>
                                {/if}
                            {:else}
                                <span class="ft-diff-raw-code">
                                    {#if row.right.rawSegments && row.right.rawSegments.length > 0}
                                        {#each row.right.rawSegments as seg, sIdx (sIdx)}
                                            {#if seg.op === "add"}
                                                <mark class="ft-md-diff-inline is-add">{seg.text}</mark>
                                            {:else}
                                                {seg.text}
                                            {/if}
                                        {/each}
                                    {:else if row.right.rawText.length > 0}
                                        {row.right.rawText}
                                    {:else}
                                        &nbsp;
                                    {/if}
                                </span>
                            {/if}
                        </div>
                    </div>
                {/if}
            </div>
        {/each}
    </div>
{:else}
    <!-- Clean Side-by-Side Preview (Diff OFF) -->
    <div class="ft-compare-preview-pair">
        <div class="ft-compare-preview-col is-left">
            {#if !leftFallbackText && emptyLeftLabel}
                <div class="ft-compare-preview-placeholder">{emptyLeftLabel}</div>
            {:else if renderMarkdown}
                <div class="task-history-title-md fluent-md-content">
                    {@html renderTaskMarkdown(leftFallbackText)}
                </div>
            {:else}
                <pre class="task-history-raw-text">{leftFallbackText}</pre>
            {/if}
        </div>
        <div class="ft-compare-preview-col is-right">
            {#if renderMarkdown}
                <div class="task-history-title-md fluent-md-content">
                    {@html renderTaskMarkdown(rightFallbackText)}
                </div>
            {:else}
                <pre class="task-history-raw-text">{rightFallbackText}</pre>
            {/if}
        </div>
    </div>
{/if}
