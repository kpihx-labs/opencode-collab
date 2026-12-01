/**
 * Local mirror of the OpenCode 2 TUI plugin contract (`@opencode/plugin/tui`).
 *
 * `Plugin.define` is an *identity brand* — the real implementation is literally
 * `define(plugin) { return plugin }`. It exists so the host can type-check a
 * plugin definition; the host is the one that validates `{ id, setup }` and
 * executes `setup`.
 *
 * The real module is provided by the running TUI and must not become a package
 * dependency (it pulls the whole effect runtime). Keeping the mirror here lets
 * `bun test`, `tsc` and `bun build` work unchanged, and because `define` is pure
 * identity the behaviour under the host is identical whether the host resolves
 * its own copy (runtime specifier rewrite) or this one gets inlined.
 *
 * `tsconfig.json` maps `@opencode/plugin/tui` to this module.
 */
// biome-ignore-all lint/suspicious/noExplicitAny: mirrors upstream, where the setup context is host-generic.
// biome-ignore-all lint/suspicious/noConfusingVoidType: mirrors the upstream `Cleanup | void` union verbatim.

/** Returned by `setup`; the host calls it when the plugin unloads. */
export type Cleanup = () => Promise<void> | void

/** The `{ id, setup }` object the TUI host validates and runs. */
export interface Definition {
  readonly id: string
  readonly setup: (context: any) => Promise<Cleanup | void> | Cleanup | void
}

export const Plugin = {
  define<const Plugin extends Definition>(plugin: Plugin): Plugin {
    return plugin
  },
}
