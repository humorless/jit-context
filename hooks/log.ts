// One JSON line per trigger, in a file per session, so you can see which rules
// fire and look the session up in its transcript.
import type { EngineInterface } from 'claude-code'
import type { Facts, Mode, Rule } from './rules.ts'

let queue: Promise<unknown> = Promise.resolve()

async function append($: EngineInterface, file: string, line: string): Promise<void> {
  const before = await $.fs.read(file).catch(() => '')
  await $.fs.write(file, `${before}${line}\n`)
}

export async function logTrigger(
  $: EngineInterface,
  configDir: string,
  agentId: string | undefined,
  facts: Facts,
  rules: Rule[],
  mode: Mode,
): Promise<void> {
  const [session, cwd, now, agents] = await Promise.all([
    $.session.id(),
    $.session.cwd(),
    $.clock.now(),
    agentId === undefined ? [] : $.agent.list().catch(() => []),
  ])
  const line = JSON.stringify({
    ts: new Date(now).toISOString(),
    session_id: session,
    agent_id: agentId,
    agent_type: agents.find(agent => agent.id === agentId)?.type,
    cwd,
    tool: facts.tool,
    target: facts.path ?? facts.command?.slice(0, 200),
    rules: rules.map(rule => rule.id),
    mode,
  })
  // There is no append on $.fs: calls made at once take turns.
  const turn = queue.then(() => append($, `${configDir}/logs/jit-context/${session}.jsonl`, line))
  queue = turn.catch(() => undefined)
  await turn
}
