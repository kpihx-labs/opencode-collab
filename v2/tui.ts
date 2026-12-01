/**
 * OpenCode 2 TUI entry point for opencode-collab.
 *
 * The host resolves a local plugin directory to `<dir>/tui` (TUI runtime) and
 * `<dir>/index` (server runtime), independently. `v2/index.ts` is the server
 * adapter; this file is its TUI counterpart and owns no logic of its own — the
 * sidebar lives in `src/tui.ts` so the V1 and V2 hosts share one implementation.
 *
 * Registered in `~/.config/opencode/cli.json` as:
 *   file://{env:HOME}/.agents/skills/k-opencode/scripts/plugins/opencode-collab/v2
 */

export type { CollabTuiContext, SidebarSlotInput } from "../src/tui.ts"
export { default, PLUGIN_ID, registerSidebar, renderSidebar, resolveDatabasePath, TUI_PLUGIN_ID, tui } from "../src/tui.ts"
