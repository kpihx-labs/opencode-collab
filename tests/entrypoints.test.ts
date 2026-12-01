import { expect, test } from "bun:test"
import * as server from "../src/index.js"

test("server entry never exports or imports the TUI module", async () => {
  expect("tui" in server).toBe(false)
  expect(Object.keys(server).sort()).toEqual(["default", "opencodeCollab"])
  const source = await Bun.file(new URL("../src/index.ts", import.meta.url)).text()
  expect(source).not.toContain('from "./tui.js"')
})

test("TUI entry declares a target-exclusive V2 plugin without importing the server", async () => {
  const { default: tui } = await import("../src/tui.js")
  // OpenCode 2 validates `default` as { id: string, setup: function }.
  expect(tui.id).toBe("opencode-collab-tui")
  expect(typeof tui.setup).toBe("function")
  expect("server" in tui).toBe(false)
  // V1 surface must be gone: no `api.slots.register`, no `sidebar_content`.
  expect(tui).not.toHaveProperty("tui")
  const source = await Bun.file(new URL("../src/tui.ts", import.meta.url)).text()
  expect(source).not.toContain('from "./index.js"')
  expect(source).not.toContain("slots.register")
  expect(source).not.toContain("sidebar_content")
})

test("v2/tui.ts is the TUI entrypoint the host resolves for the v2 directory", async () => {
  const { default: tui } = await import("../v2/tui.js")
  expect(tui.id).toBe("opencode-collab-tui")
  expect(typeof tui.setup).toBe("function")
})
