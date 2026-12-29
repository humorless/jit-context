// jit-context: puts a rule into the agent's context at the moment it is about to
// do what the rule is about.
//   context    the rule text goes along with the tool's result, once per context
//   deny-once  the first attempt is refused with the rule text; the retry passes
//   guard      refused every time while the rule's check fails
// Each rule is a Markdown file (rules.ts). The engine skips a hook that throws,
// so a broken rule or a bug here never blocks work.
import type { EngineInterface, Register, ToolCallInput } from 'claude-code'
import { loadRules, renderRule, report, surroundings, warnAboutOldConfig } from './load.ts'
import { logTrigger } from './log.ts'
import { checkPort } from './port-open.ts'
import { claim, delivered, forget, release } from './record.ts'
import { type Facts, type Mode, matches, messageOf, type Rule } from './rules.ts'

const SEPARATOR = '\n---\n\n'
const HEAD_BYTES = 8192
const WATCHED = ['Edit', 'Write', 'MultiEdit', 'Bash', 'Read']

const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined

const writtenText = (input: Record<string, unknown>): string => {
  const edits = Array.isArray(input.edits) ? input.edits : []
  return [input.content, input.new_string, ...edits.map(edit => edit?.new_string)]
    .filter(text => typeof text === 'string')
    .join('')
}

/**
 * Libraries are declared at the top of a file, so for a Read the first 8 KB are
 * enough, and they are read only when some rule looks at them.
 */
async function factsOf(
  $: EngineInterface,
  e: ToolCallInput,
  rules: Rule[],
  projectDir: string,
): Promise<Facts> {
  const input = e as unknown as Record<string, unknown>
  const tool = String(e.tool)
  const path = textOf(input.file_path)
  const facts = { tool, path, command: textOf(input.command), projectDir }
  if (tool !== 'Read') return { ...facts, text: writtenText(input) }
  const isHeadNeeded = rules.some(rule =>
    rule.triggers.some(trigger => trigger.tools.includes('Read') && trigger.content),
  )
  if (!isHeadNeeded || path === undefined) return facts
  const head = await $.fs.read(path, { offset: 0, length: HEAD_BYTES }).catch(() => undefined)
  return { ...facts, text: head }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await warnAboutOldConfig($)
    return next(e)
  })

  on('session.compact', async ($, e, next) => {
    const compacted = await next(e)
    // A precompute only prepares a summary; the conversation still stands.
    if (compacted.skip === undefined && e.trigger !== 'precompute') await forget($, e.agentId)
    return compacted
  })

  on('tool.call', async ($, e, next) => {
    if (!WATCHED.includes(String(e.tool))) return next(e)
    const where = await surroundings($)
    const rules = await loadRules($, where)
    const facts = await factsOf($, e, rules, where.projectDir)
    const matched = rules.filter(rule => matches(rule, facts))
    if (matched.length === 0) return next(e)

    const log = (fired: Rule[], mode: Mode): Promise<void> =>
      logTrigger($, where.configDir, e.agentId, facts, fired, mode).catch(error =>
        report($, `could not write the log: ${messageOf(error)}`),
      )

    const failing: { rule: Rule; text: string }[] = []
    for (const rule of matched.filter(rule => rule.mode === 'guard')) {
      const { isOpen, port } = await checkPort($, rule, facts)
      if (!isOpen) failing.push({ rule, text: await renderRule($, rule, port) })
    }
    if (failing.length > 0) {
      await log(
        failing.map(({ rule }) => rule),
        'guard',
      )
      return { deny: failing.map(({ text }) => text).join(SEPARATOR) }
    }

    // Rules the agent must know first go alone; context rules wait for the retry.
    const seen = await delivered($, e.agentId)
    const pending = matched.filter(rule => rule.mode !== 'guard' && !seen.includes(rule.id))
    const held = pending.filter(rule => rule.mode === 'deny-once')
    const mode = held.length > 0 ? 'deny-once' : 'context'
    // Texts are built before the claim: a failure here leaves the rules unclaimed.
    const texts = new Map<string, string>()
    for (const rule of held.length > 0 ? held : pending) {
      texts.set(rule.id, await renderRule($, rule))
    }
    if (texts.size === 0) return next(e)
    const claimed = await claim($, e.agentId, [...texts.keys()])
    if (claimed.length === 0) return next(e)
    const fired = pending.filter(rule => claimed.includes(rule.id))
    const text = claimed.map(id => texts.get(id)).join(SEPARATOR)

    if (mode === 'deny-once') {
      await log(fired, mode)
      return { deny: text }
    }
    const answered = await next(e)
    if (answered.deny !== undefined) {
      // A refused call carries no context, so the rules wait for the next one.
      await release($, e.agentId, claimed)
      return answered
    }
    await log(fired, mode)
    return { ...answered, context: [...(answered.context ?? []), text] }
  })
}
