<script lang="ts">
    import type { SplitDiffCell } from "../utils/textDiffUtils";

    export let cells: Array<SplitDiffCell | null> = [];
    export let side: "left" | "right" = "left";
</script>

<div class="task-history-diff-block" class:is-left={side === "left"} class:is-right={side === "right"}>
    {#each cells as cell, idx (idx)}
        {#if cell === null}
            <div class="task-history-diff-line is-spacer" aria-hidden="true">
                <span class="task-history-diff-lineno"></span>
                <span class="task-history-diff-gutter"></span>
                <span class="task-history-diff-code">&nbsp;</span>
            </div>
        {:else}
            <div
                class="task-history-diff-line"
                class:is-equal={cell.type === "equal"}
                class:is-del={cell.type === "del"}
                class:is-add={cell.type === "add"}
            >
                <span class="task-history-diff-lineno">{cell.lineNo}</span>
                <span class="task-history-diff-gutter">
                    {#if cell.type === "del"}−{:else if cell.type === "add"}+{:else}&nbsp;{/if}
                </span>
                <span class="task-history-diff-code">
                    {#if cell.segments && cell.segments.length > 0}
                        {#each cell.segments as seg, sIdx (sIdx)}
                            {#if seg.op === "del"}
                                <mark class="task-history-diff-inline is-del">{seg.text}</mark>
                            {:else if seg.op === "add"}
                                <mark class="task-history-diff-inline is-add">{seg.text}</mark>
                            {:else}
                                {seg.text}
                            {/if}
                        {/each}
                    {:else if cell.text.length > 0}
                        {cell.text}
                    {:else}
                        &nbsp;
                    {/if}
                </span>
            </div>
        {/if}
    {/each}
</div>
