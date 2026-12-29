/** Which rules each context has already received. */
export type Delivered = {
  /** The session the record belongs to; a record of another one is ignored. */
  session: string
  /** Rule ids by loop: `main`, or a subagent's id. */
  loops: Record<string, string[]>
}

declare module 'claude-code' {
  interface PluginState {
    'jit-context': { delivered: Delivered }
  }
}
