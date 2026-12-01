import { afterEach, describe, expect, test } from "bun:test"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { TextRenderable } from "@opentui/core"
import type { TestRendererSetup } from "@opentui/core/testing"
import { testRender } from "@opentui/solid"
import { jsx } from "@opentui/solid/jsx-runtime"
import { CollabRegistry } from "../src/registry.js"
import plugin, { PLUGIN_ID, renderSidebar, resolveDatabasePath, TUI_PLUGIN_ID } from "../src/tui.js"

const WIDTH = 90
const HEIGHT = 24

let registry: CollabRegistry | undefined
afterEach(() => {
  registry?.close()
  registry = undefined
})

type Claim = {
  append: string
  render: (input: { sessionID: string }) => unknown
}

/**
 * Mount the exact contribution the plugin registered: the V2 host calls
 * `claim.render({ sessionID })` inside its renderer tree, so an element may only
 * be created there — `createElement` needs the host's RendererContext.
 */
async function mount(claim: Claim, sessionID: string) {
  let captured: unknown
  const harness: TestRendererSetup = await testRender(() => {
    captured = claim.render({ sessionID })
    return jsx("box", {
      width: WIDTH,
      height: HEIGHT,
      flexDirection: "column",
      children: captured as never,
    })
  }, { width: WIDTH, height: HEIGHT })
  await harness.renderOnce()
  return {
    node: captured,
    harness,
    frame: () => harness.captureCharFrame() as string,
  }
}

async function setup() {
  const databasePath = join(mkdtempSync(join(tmpdir(), "opencode-collab-tui-")), "registry.sqlite")
  registry = new CollabRegistry(databasePath)

  let claim: Claim | undefined
  const released: string[] = []
  const context = {
    options: { databasePath },
    ui: {
      slot(value: Claim) {
        claim = value
        return () => released.push("sidebar.content")
      },
    },
  }

  const cleanup = (plugin.setup as (context: unknown) => (() => void) | undefined)(context)
  if (!claim) throw new Error("Collab sidebar slot was not claimed")
  const claimed: Claim = claim

  return {
    db: registry,
    claim: claimed,
    released,
    cleanup,
    async show(sessionID = "parent-a") {
      const mounted = await mount(claimed, sessionID)
      const frame = mounted.frame()
      mounted.harness.renderer.destroy()
      return { frame, node: mounted.node }
    },
  }
}

function peer(sessionID: string, ownerSessionID = "parent-a") {
  return {
    ownerSessionID,
    sessionID,
    directory: "/work",
    agent: "checker",
    model: { providerID: "test", modelID: "test-model" },
  }
}

describe("V2 TUI plugin contract", () => {
  test("exposes the id/setup shape the host validates", () => {
    expect(plugin.id).toBe(TUI_PLUGIN_ID)
    expect(TUI_PLUGIN_ID).toBe(`${PLUGIN_ID}-tui`)
    expect(typeof plugin.setup).toBe("function")
  })

  test("claims sidebar.content with an append placement", async () => {
    const s = await setup()
    expect(s.claim.append).toBe("sidebar.content")
    expect("prepend" in s.claim).toBe(false)
    expect("replace" in s.claim).toBe(false)
  })

  test("setup returns the slot releasing cleanup", async () => {
    const s = await setup()
    expect(typeof s.cleanup).toBe("function")
    s.cleanup?.()
    expect(s.released).toEqual(["sidebar.content"])
  })

  test("honours the databasePath option, else falls back to XDG data", () => {
    expect(resolveDatabasePath({ databasePath: "/tmp/custom.sqlite" })).toBe("/tmp/custom.sqlite")
    expect(resolveDatabasePath({})).toContain("opencode-collab/registry.sqlite")
    expect(resolveDatabasePath()).toContain("opencode-collab/registry.sqlite")
  })
})

describe("native Collab sidebar rendering", () => {
  test("every branch yields null or a node — never bare text", async () => {
    const s = await setup()
    // Empty branch: the host receives null and renders nothing, which is legal.
    expect(await s.show("nothing-here")).toMatchObject({ node: null })

    // Populated branch: the host throws "rendered bare text; wrap it in <text>"
    // for any string/number child, so the contribution must be a real renderable.
    s.db.add(peer("ses_peer_1"))
    const { node } = await s.show()
    expect(node).not.toBeNull()
    expect(typeof node).not.toBe("string")
    expect(typeof node).not.toBe("number")
  })

  test("the claim renders a native text node with the expected content", async () => {
    const s = await setup()
    s.db.add(peer("ses_peer_1"))
    const { node, frame } = await s.show()
    expect(node).toBeInstanceOf(TextRenderable)
    expect(frame).toContain("Collab (1 sessions, 1 peers, 0 subs)")
    expect(frame).toContain("[peer]")
    expect(frame).toContain("id: ses_peer_1")
    expect(frame).toContain("[checker] test-model")
  })

  test("an empty network renders nothing at all", async () => {
    const s = await setup()
    const { frame } = await s.show()
    expect(frame).not.toContain("Collab (")
  })

  test("peers and subscriptions render inside a native text node", async () => {
    const s = await setup()
    s.db.add(peer("ses_peer_1"))
    s.db.subscribe("session:ses_other", "parent-a", "*", 30)
    const { frame } = await s.show()
    expect(frame).toContain("Collab (2 sessions, 1 peers, 1 subs)")
    expect(frame).toContain("[checker] test-model")
    expect(frame).toContain("id: ses_peer_1")
    expect(frame).toContain("[sub]")
    expect(frame).toContain("id: ses_other")
    expect(frame).toContain("@30s")
  })

  test("a peer that is also a sub appears once, with full title and id, never truncated", async () => {
    const s = await setup()
    const longTitle = "collab-veille-new-tech-2026-full-title-without-any-truncation-at-all-and-more"
    s.db.setSessionTitle("ses_peer_1", longTitle)
    s.db.add(peer("ses_peer_1"))
    s.db.subscribe("session:ses_peer_1", "parent-a", "*", 45)
    const { frame } = await s.show()
    expect(frame).toContain("Collab (1 sessions, 1 peers, 1 subs)")
    expect(frame).toContain("[peer+sub]")
    // The rendered frame word-wraps long strings; both halves must be present —
    // no slice(), no ellipsis, no dropped tail.
    expect(frame).toContain("collab-veille-new-tech-2026-full-title-without-any-truncation-at-all-and-")
    expect(frame).toContain("more · [checker]")
    expect(frame).not.toContain("...")
    expect(frame).toContain("id: ses_peer_1")
    expect(frame.split("id: ses_peer_1").length - 1).toBe(1)
    expect(frame).toContain("@45s")
  })

  test("undelivered notices are surfaced", async () => {
    const s = await setup()
    s.db.add(peer("ses_peer_1"))
    s.db.notify("parent-a", "ses_peer_1", "a notice")
    const { frame } = await s.show()
    expect(frame).toContain("1 notice pending")
  })

  test("archived peers are not counted as active", async () => {
    const s = await setup()
    s.db.add(peer("ses_peer_1"))
    s.db.archive("parent-a", "ses_peer_1")
    const { frame } = await s.show()
    expect(frame).toContain("Collab (0 sessions, 0 peers, 0 subs)")
  })

  test("deferred-only and mixed queues render safely", async () => {
    const s = await setup()
    s.db.enqueueDeferred("parent-a", "Review this after the turn")
    expect((await s.show()).frame).toContain("Deferred (1)")
    s.db.add(peer("mixed"))
    const { frame } = await s.show()
    expect(frame).toContain("Collab (1 sessions, 1 peers")
    expect(frame).toContain("Deferred (1)")
  })

  test("repeated narrow and wide resizes preserve native text parenting", async () => {
    const s = await setup()
    s.db.add(peer("resize"))
    const mounted = await mount(s.claim, "parent-a")
    try {
      expect(mounted.frame()).toContain("Collab (")
      for (const width of [30, 120, 42, 90]) {
        mounted.harness.resize(width, HEIGHT)
        await mounted.harness.renderOnce()
        expect(mounted.frame()).toContain("Collab (")
      }
    } finally {
      mounted.harness.renderer.destroy()
    }
  })

  test("switching sessions never leaks another owner's peers", async () => {
    const s = await setup()
    s.db.add(peer("only-a"))
    s.db.enqueueDeferred("parent-b", "Only parent B")
    expect((await s.show("parent-a")).frame).toContain("[checker]")
    const second = await s.show("parent-b")
    expect(second.frame).toContain("Only parent B")
    expect(second.frame).not.toContain("[checker]")
    expect((await s.show("empty-parent")).frame).not.toContain("Collab (")
    expect((await s.show("parent-a")).frame).toContain("[checker]")
  })

  test("renderSidebar is pure over the registry and tolerates a missing database", () => {
    expect(renderSidebar("/nonexistent/dir/registry.sqlite", "parent-a")).toBeNull()
  })
})
