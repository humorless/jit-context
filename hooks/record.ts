// Which rules each context has already received. The record is kept with the
// conversation: a resume brings it back, a rewind takes it back too, and a
// record from before /clear belongs to another session id and is ignored.
import type { EngineInterface } from 'claude-code'
import type { Delivered } from '../types/index.d.ts'

const DELIVERED = { plugin: 'jit-context', key: 'delivered' } as const

/** The main conversation and every subagent have a context of their own. */
const loopKey = (agentId: string | undefined): string => agentId ?? 'main'

async function change<T>(
  $: EngineInterface,
  agentId: string | undefined,
  edit: (ids: string[]) => { ids: string[]; answer: T },
): Promise<T> {
  const session = await $.session.id()
  for (;;) {
    const { value, version } = await $.state.get(DELIVERED)
    const loops: Delivered['loops'] = value?.session === session ? value.loops : {}
    const current = loops[loopKey(agentId)] ?? []
    const { ids, answer } = edit(current)
    if (ids === current) return answer
    const next = { session, loops: { ...loops, [loopKey(agentId)]: ids } }
    const { isSet } = await $.state.set(DELIVERED, next, {
      ifVersion: version,
      lasts: 'transcript',
    })
    if (isSet) return answer
  }
}

/**
 * Marks the rules as delivered and answers the ones that were not yet. Of
 * several tool calls made at once, exactly one gets each rule.
 */
export function claim(
  $: EngineInterface,
  agentId: string | undefined,
  ids: string[],
): Promise<string[]> {
  return change($, agentId, current => {
    const fresh = ids.filter(id => !current.includes(id))
    return { ids: fresh.length > 0 ? [...current, ...fresh] : current, answer: fresh }
  })
}

/** Takes back a claim whose text never reached the agent. */
export function release(
  $: EngineInterface,
  agentId: string | undefined,
  ids: string[],
): Promise<void> {
  return change($, agentId, current => ({
    ids: current.filter(id => !ids.includes(id)),
    answer: undefined,
  }))
}

export function delivered($: EngineInterface, agentId: string | undefined): Promise<string[]> {
  return change($, agentId, current => ({ ids: current, answer: current }))
}

/** A compacted context has lost the rules, so they may come again. */
export function forget($: EngineInterface, agentId: string | undefined): Promise<void> {
  return change($, agentId, current => ({
    ids: current.length > 0 ? [] : current,
    answer: undefined,
  }))
}
