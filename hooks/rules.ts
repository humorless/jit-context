// Rule files: Markdown with YAML frontmatter that states when a rule fires and
// how. The body is the text the agent receives. Nothing here touches the file
// system; load.ts reads the files.
import { load as parseYaml } from '../vendor/js-yaml.mjs'
import { leavesFolder, normalize, relativeTo, resolve } from './paths.ts'
import { compileGlob, compileRegex } from './patterns.ts'

const TOOLS: readonly string[] = ['Edit', 'Write', 'MultiEdit', 'Bash', 'Read']
const MODES = ['context', 'deny-once', 'guard'] as const

export type Mode = (typeof MODES)[number]
export type Layer = 'bundled' | 'user' | 'project'

export type Trigger = {
  tools: string[]
  globs: RegExp[]
  content?: RegExp
  command?: RegExp
  commandNot?: RegExp
}

export type PortSource = { flag: RegExp } | { file: string } | { value: number }

export type Rule = {
  id: string
  layer: Layer
  file: string
  mode: Mode
  triggers: Trigger[]
  body: string
  injectFile?: string
  injectFileIntro: string
  /** The `port-open` check's port sources; present exactly on a guard. */
  portFrom?: PortSource[]
}

/** What the matchers look at in one tool call. */
export type Facts = {
  tool: string
  path?: string
  /** The text written, or the head of the file read. */
  text?: string
  command?: string
  projectDir: string
}

export type Places = { configDir: string; home: string }

type Fields = Record<string, unknown>

const isMap = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const asList = (value: unknown): unknown[] =>
  value === undefined || value === null ? [] : Array.isArray(value) ? value : [value]

export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

const compile = <T>(what: string, source: unknown, compiler: (source: string) => T): T => {
  try {
    return compiler(String(source))
  } catch (error) {
    throw new Error(`bad ${what}: ${messageOf(error)}`)
  }
}

const optionalRegex = (fields: Fields, field: string): RegExp | undefined =>
  fields[field] === undefined || fields[field] === null
    ? undefined
    : compile(`regex in ${field}`, fields[field], compileRegex)

/** Drops a byte order mark and turns CRLF into LF, so files saved on Windows parse. */
const cleanText = (text: string): string =>
  (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).replaceAll('\r\n', '\n')

const splitFrontmatter = (text: string): { frontmatter: string; body: string } | undefined => {
  const found = /^---\n([\s\S]*?)\n---(?:\n|$)([\s\S]*)/.exec(cleanText(text))
  return found ? { frontmatter: found[1] ?? '', body: found[2] ?? '' } : undefined
}

export const stripFrontmatter = (text: string): string =>
  splitFrontmatter(text)?.body ?? cleanText(text)

const parseTrigger = (value: unknown): Trigger => {
  if (!isMap(value)) throw new Error('each trigger must be a map')
  const tools = asList(value.tools).map(String)
  if (tools.length === 0) throw new Error('a trigger has no tools')
  const unknown = tools.find(tool => !TOOLS.includes(tool))
  if (unknown !== undefined) throw new Error(`unknown tool: ${unknown}`)
  return {
    tools,
    globs: asList(value.globs).map(glob => compile(`glob ${glob}`, glob, compileGlob)),
    content: optionalRegex(value, 'content'),
    command: optionalRegex(value, 'command'),
    commandNot: optionalRegex(value, 'command-not'),
  }
}

const parsePortSource = (value: unknown): PortSource => {
  const entries = isMap(value) ? Object.entries(value) : []
  const [kind, detail] = entries[0] ?? []
  if (entries.length !== 1) {
    throw new Error('each port-from entry needs exactly one of flag, file, value')
  }
  if (kind === 'flag') {
    const flag = `(?:${detail})\\s+(\\d+)`
    return { flag: compile('regex in port-from flag', flag, compileRegex) }
  }
  if (kind === 'file') return { file: String(detail) }
  if (kind !== 'value') throw new Error(`unknown port-from source: ${kind}`)
  if (!Number.isInteger(detail)) throw new Error('port-from value must be an integer')
  return { value: detail as number }
}

/**
 * A rule names a check and passes parameters; it never runs a command, since
 * project rules arrive with cloned repositories.
 */
const parseCheck = (check: unknown): PortSource[] => {
  const entries = isMap(check) ? Object.entries(check) : []
  const [name, params] = entries[0] ?? []
  if (entries.length !== 1) throw new Error('check must name exactly one check')
  if (name !== 'port-open') throw new Error(`unknown check: ${name}`)
  const sources = asList(isMap(params) ? params['port-from'] : undefined).map(parsePortSource)
  if (sources.length === 0) throw new Error('port-open needs port-from')
  return sources
}

/** `~/.claude/` is the config directory, wherever that is; `~/` is the home directory. */
const expandPath = (path: string, dir: string, { configDir, home }: Places): string => {
  if (path.startsWith('~/.claude/')) return resolve(configDir, path.slice('~/.claude/'.length))
  if (path.startsWith('~/')) return resolve(home, path.slice(2))
  return resolve(dir, path)
}

/** Parses one rule file; throws an Error that says why when it is invalid. */
export const parseRule = (text: string, file: string, layer: Layer, places: Places): Rule => {
  const split = splitFrontmatter(text)
  if (!split) throw new Error('no frontmatter')
  const fields = compile('YAML', split.frontmatter, parseYaml)
  if (!isMap(fields)) throw new Error('frontmatter is not a map')

  const mode = MODES.find(known => known === fields.mode)
  if (!mode) throw new Error(`unknown mode: ${fields.mode}`)
  const triggers = asList(fields.triggers)
  if (triggers.length === 0) throw new Error('no triggers')
  const portFrom = asList(fields.check).length > 0 ? parseCheck(fields.check) : undefined
  if (portFrom && mode !== 'guard') throw new Error('check is only allowed with mode guard')
  if (!portFrom && mode === 'guard') throw new Error('mode guard needs a check')
  for (const source of portFrom ?? []) {
    if (layer === 'project' && 'file' in source && leavesFolder(source.file)) {
      throw new Error(`port-from file outside the project: ${source.file}`)
    }
  }

  const cut = file.lastIndexOf('/')
  const id = String(fields.id ?? file.slice(cut + 1).replace(/\.md$/, ''))
  if (!/^[\w.-]+$/.test(id)) {
    throw new Error(`id must be letters, digits, '.', '_' or '-': ${id}`)
  }
  const [injectFile] = asList(fields['inject-file'])
  return {
    id,
    layer,
    file,
    mode,
    triggers: triggers.map(parseTrigger),
    body: split.body,
    injectFile:
      injectFile === undefined
        ? undefined
        : expandPath(String(injectFile), file.slice(0, cut), places),
    injectFileIntro: String(fields['inject-file-intro'] ?? ''),
    portFrom,
  }
}

export type Config = { disableBundled: boolean; disable: string[] }

export const NO_CONFIG: Config = { disableBundled: false, disable: [] }

export const parseConfig = (text: string): Config => {
  const fields: unknown = JSON.parse(cleanText(text))
  if (!isMap(fields)) throw new Error('not a JSON object')
  return {
    disableBundled: fields.disableBundled === true,
    disable: asList(fields.disable).map(String),
  }
}

/**
 * The closer layer wins: a same-id rule replaces the farther one, and a
 * layer's config turns off rules of the farther layers only.
 */
export const mergeLayers = (
  rules: Record<Layer, Rule[]>,
  configs: { user: Config; project: Config },
): Rule[] => {
  const byId = new Map<string, Rule>()
  const add = (layer: Layer, closer: Config[]): void => {
    for (const rule of rules[layer]) {
      const isOff = closer.some(
        config =>
          config.disable.includes(rule.id) || (config.disableBundled && layer === 'bundled'),
      )
      if (!isOff) byId.set(rule.id, rule)
    }
  }
  add('bundled', [configs.user, configs.project])
  add('user', [configs.project])
  add('project', [])
  return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1))
}

const isFound = (regex: RegExp, text: string | undefined): boolean =>
  text !== undefined && regex.test(text)

const matchesTrigger = (trigger: Trigger, facts: Facts): boolean => {
  if (!trigger.tools.includes(facts.tool)) return false
  if (trigger.globs.length > 0) {
    if (facts.path === undefined) return false
    const inProject = relativeTo(facts.projectDir, facts.path)
    const path = (inProject ?? normalize(facts.path)).toLowerCase()
    if (!trigger.globs.some(glob => glob.test(path))) return false
  }
  if (trigger.content && !isFound(trigger.content, facts.text)) return false
  if (trigger.command && !isFound(trigger.command, facts.command)) return false
  return !(trigger.commandNot && isFound(trigger.commandNot, facts.command))
}

export const matches = (rule: Rule, facts: Facts): boolean =>
  rule.triggers.some(trigger => matchesTrigger(trigger, facts))
