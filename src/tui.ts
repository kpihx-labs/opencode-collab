/**
 * opencode-collab — OpenCode 2 TUI entry point.
 *
 * V2 contract (`@opencode/plugin/tui`):
 *   Plugin.define({ id, setup(context) }) — the host validates `default.id`
 *   (non-empty string) and `default.setup` (function) before calling setup.
 *
 * Slot contract (`context.ui.slot`):
 *   `{ append: "sidebar.content", render: (input) => JSX.Element }`
 *   `input` is `{ sessionID: string }` — the session whose sidebar is open.
 *
 * The render MUST return a real OpenTUI node. Returning a raw string makes the
 * host throw "rendered bare text; wrap it in <text>", so the block is built
 * through the JSX runtime (`jsx("text", …)`), which is exactly what `<text>`
 * compiles to and which the host provides as `@opentui/solid/jsx-runtime`.
 */
import { homedir } from "node:os"
import { join } from "node:path"
import { Plugin } from "@opencode/plugin/tui"
import type { JSX } from "@opentui/solid"
import { jsx } from "@opentui/solid/jsx-runtime"
import { CollabRegistry, type Peer } from "./registry.js"

export const PLUGIN_ID = "opencode-collab"
export const TUI_PLUGIN_ID = `${PLUGIN_ID}-tui`
const SESSION_PREFIX = "session:"

/** The reactive input the host publishes for the `sidebar.content` slot. */
export type SidebarSlotInput = { readonly sessionID: string }

/**
 * Structural view of the V2 TUI context — only the surface this plugin uses.
 * Kept local so the sidebar code stays decoupled from unrelated host APIs.
 */
export type CollabTuiContext = {
  readonly options?: Readonly<Record<string, unknown>>
  readonly ui: {
    slot(claim: {
      readonly append: "sidebar.content"
      readonly render: (input: SidebarSlotInput) => JSX.Element | null
    }): () => void
  }
}

/**
 * Resolve the collab registry path, honouring a `databasePath` plugin option and
 * otherwise matching the server entry and the V1 TUI (`$XDG_DATA_HOME`).
 */
export function resolveDatabasePath(options?: Readonly<Record<string, unknown>>): string {
  const configured = options?.databasePath
  if (typeof configured === "string" && configured.length > 0) return configured
  return join(
    process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"),
    "opencode-collab",
    "registry.sqlite",
  )
}

/**
 * Build the Collab block for one session.
 *
 * Returns `null` when this session owns no peers, holds no subscription and
 * queued no deferred message — the host then renders nothing at all.
 */
export function renderSidebar(databasePath: string, sessionID: string): JSX.Element | null {
  let registry: CollabRegistry | null = null
  try {
    registry = new CollabRegistry(databasePath)
  } catch {
    return null
  }

  const { peers, deferred, subs, notices, titles } = (() => {
    try {
      const peers = registry.list(sessionID, true)
      const subs = registry.subscriptions(undefined, sessionID)
      const titles = new Map<string, string | undefined>()
      for (const peer of peers) titles.set(peer.sessionID, registry.sessionTitle(peer.sessionID))
      for (const sub of subs) {
        if (sub.resource.startsWith(SESSION_PREFIX)) titles.set(sub.resource.slice(SESSION_PREFIX.length), registry.sessionTitle(sub.resource.slice(SESSION_PREFIX.length)))
      }
      return {
        peers,
        deferred: registry.listDeferred(sessionID),
        subs,
        notices: registry.pendingNotices(sessionID).length,
        titles,
      }
    } catch {
      // A locked/corrupt/older registry must never take the whole sidebar down:
      // this block is appended to `sidebar.content` next to the built-in
      // sections (context, todo, mcp, limit), so an escaping throw would blank
      // all of them, not just the Collab block.
      return { peers: [], deferred: [], subs: [], notices: 0, titles: new Map<string, string | undefined>() }
    } finally {
      registry.close()
    }
  })()

  if (peers.length === 0 && deferred.length === 0 && subs.length === 0) {
    return null
  }

  const activePeers = peers.filter((peer: Peer) => !peer.archived)

  // ONE row per session. A managed peer can also be a subscription — show it
  // once with both badges instead of two stacked entries. Titles and ids are
  // rendered in full: this panel is the operator's provenance view.
  type Row = { sessionID: string; roles: Set<"peer" | "sub">; timeoutS: number; agent?: string; modelTag?: string }
  const rows = new Map<string, Row>()
  for (const peer of activePeers) {
    rows.set(peer.sessionID, {
      sessionID: peer.sessionID,
      roles: new Set(["peer"]),
      timeoutS: 0,
      agent: peer.agent,
      modelTag: peer.model ? peer.model.modelID.split("/").pop() : undefined,
    })
  }
  for (const sub of subs) {
    if (!sub.resource.startsWith(SESSION_PREFIX)) continue
    const id = sub.resource.slice(SESSION_PREFIX.length)
    const existing = rows.get(id)
    if (existing) {
      existing.roles.add("sub")
      existing.timeoutS = Math.max(existing.timeoutS, sub.timeoutS)
      continue
    }
    rows.set(id, { sessionID: id, roles: new Set(["sub"]), timeoutS: sub.timeoutS })
  }

  const sessionSubs = subs.filter((sub) => sub.resource.startsWith(SESSION_PREFIX)).length
  const lines: string[] = []
  lines.push(`─── 🤝 Collab (${rows.size} sessions, ${activePeers.length} peers, ${sessionSubs} subs) ───`)

  for (const row of rows.values()) {
    const badges = [...row.roles].join("+")
    const name = titles.get(row.sessionID) ?? "(title unknown)"
    const meta = [
      row.agent ? `[${row.agent}]` : "",
      row.modelTag ?? "",
      row.timeoutS > 0 ? `@${row.timeoutS}s` : "",
    ].filter(Boolean).join(" ")
    lines.push(` • [${badges}] ${name}${meta ? ` · ${meta}` : ""}`)
    lines.push(`   id: ${row.sessionID}`)
  }

  if (notices > 0) lines.push(` ✉ ${notices} notice${notices === 1 ? "" : "s"} pending`)

  if (deferred.length > 0) {
    lines.push(`─── ⏳ Deferred (${deferred.length}) ───`)
    for (const entry of deferred) lines.push(` • ${entry.text}`)
  }

  // `jsx("text", …)` === `<text content={…} />`: a native TextRenderable, never a string.
  return jsx("text", { content: lines.join("\n") })
}

/** Claim the `sidebar.content` slot for a context; returns the release callback. */
export function registerSidebar(
  context: CollabTuiContext,
  databasePath = resolveDatabasePath(context.options),
): () => void {
  return context.ui.slot({
    append: "sidebar.content",
    render: ({ sessionID }) => renderSidebar(databasePath, sessionID),
  })
}

/** OpenCode 2 TUI plugin definition. */
export const tui = Plugin.define({
  id: TUI_PLUGIN_ID,
  setup(context: CollabTuiContext) {
    const release = registerSidebar(context)
    return () => {
      try {
        release()
      } catch {
        // the host is already tearing the slot tree down
      }
    }
  },
})

export default tui
