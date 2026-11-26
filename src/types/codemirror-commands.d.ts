declare module "@codemirror/commands" {
    import type { Extension } from "@codemirror/state";
    import type { KeyBinding } from "@codemirror/view";

    export function history(config?: { minDepth?: number; newGroupDelay?: number }): Extension;
    export const historyKeymap: readonly KeyBinding[];
    export const defaultKeymap: readonly KeyBinding[];
}
