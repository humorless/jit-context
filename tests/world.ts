// The world beneath the plugin: a file system, a network and a session in
// memory, so no test reads the developer's own rules or writes outside itself.

import type { On, ToolCallResult } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import { mock } from 'claude-code/testing'

export const PROJECT = '/work/app'
export const USER = '/home/ada/.claude'
export const USER_RULES = `${USER}/jit-rules`
export const PROJECT_RULES = `${PROJECT}/.claude/jit-rules`
/** Stands for the plugin's own rules/, wherever the plugin is. */
export const BUNDLED = '/plugin/rules'

type Listener = 'http' | 'other-protocol' | 'silent'

export type World = {
  files: Map<string, string>
  /** Symbolic links, path to target. */
  links: Map<string, string>
  /** What listens where, by `host:port`. */
  listeners: Map<string, Listener>
  session: { id: string }
  reads: string[]
  notices: string[]
  fetches: string[]
  /** What the tool answers beneath the plugin. */
  answer: (e: { tool: string }) => ToolCallResult
  /** Whether the machine has bash, which connects without sending anything. */
  hasBash: boolean
  /** Makes every file system call fail. */
  isDiskBroken: boolean
  isReadOnly: boolean
}

export const rule = (frontmatter: string, body: string): string =>
  `---\n${frontmatter}\n---\n${body}\n`

export const onWrite = (glob: string, body: string, mode = 'context'): string =>
  rule(`mode: ${mode}\ntriggers:\n  - tools: [Write]\n    globs: ["${glob}"]`, body)

export const createWorld = (on: On, files: Record<string, string> = {}): World => {
  const world: World = {
    files: new Map(Object.entries(files)),
    links: new Map(),
    listeners: new Map(),
    session: { id: 'session-1' },
    reads: [],
    notices: [],
    fetches: [],
    answer: () => ({ result: {} }),
    hasBash: true,
    isDiskBroken: false,
    isReadOnly: false,
  }
  const land = (path: string): string => {
    const own = path.replace(/^.*\/rules(?=\/|$)/, found =>
      found.includes('.claude/') ? found : BUNDLED,
    )
    for (const [link, target] of world.links) {
      if (own === link || own.startsWith(`${link}/`)) return land(target + own.slice(link.length))
    }
    return own
  }
  const isDir = (path: string): boolean =>
    [...world.files.keys()].some(file => file.startsWith(`${path}/`))
  const check = (): void => {
    if (world.isDiskBroken) throw new Error('EIO')
  }

  mock.env(on, { HOME: '/home/ada' })
  mock.clock(on, { now: Date.UTC(2026, 11, 29) })
  on('session.root', () => ({ value: PROJECT }))
  on('session.cwd', () => ({ value: PROJECT }))
  on('session.id', () => ({ value: world.session.id }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('agent.list', () => ({ value: [{ id: 'agent-2', type: 'Explore' }] as never }))
  on('ui.log', (_, e) => {
    world.notices.push(e.text)
    return { value: undefined }
  })
  on('fs.stat', (_, e) => {
    check()
    const path = land(e.path)
    const text = world.files.get(path)
    if (text === undefined && !isDir(path)) return { deny: 'ENOENT' }
    return {
      value: {
        kind: text === undefined ? 'dir' : 'file',
        size: text?.length ?? 0,
        mtimeMs: 0,
        isLink: world.links.has(e.path),
        realPath: path,
      },
    }
  })
  on('fs.list', (_, e) => {
    check()
    const dir = land(e.path ?? PROJECT)
    const names = [...world.files.keys()]
      .filter(file => file.startsWith(`${dir}/`))
      .map(file => file.slice(dir.length + 1))
      .filter(name => !name.includes('/'))
    return {
      value: names.map(name => ({ name, kind: 'file', size: 0, mtimeMs: 0, isLink: false })),
    }
  })
  on('fs.read', (_, e) => {
    check()
    world.reads.push(e.path)
    const text = world.files.get(land(e.path))
    if (text === undefined) return { deny: 'ENOENT' }
    const { offset = 0, length = text.length } = e
    return { value: text.slice(offset, offset + length) }
  })
  on('fs.write', (_, e) => {
    check()
    if (world.isReadOnly) return { deny: 'EROFS' }
    world.files.set(e.path, e.text)
    return { value: undefined }
  })
  on('process.run', (_, e) => {
    if (!world.hasBash) return { deny: 'ENOENT: bash' }
    const [host, port] = e.argv.slice(-2)
    const isOpen = world.listeners.has(
      host?.includes(':') ? `[${host}]:${port}` : `${host}:${port}`,
    )
    const stderr = isOpen ? '' : 'bash: connect: Connection refused'
    return { value: { exitCode: isOpen ? 0 : 1, stdout: '', stderr } as never }
  })
  on('http.fetch', (_, e) => {
    world.fetches.push(e.url)
    const listener = world.listeners.get(new URL(e.url).host)
    if (listener === undefined) return { deny: 'ECONNREFUSED: Unable to connect' }
    if (listener === 'other-protocol') return { deny: 'Malformed_HTTP_Response' }
    if (listener === 'silent') return { deny: 'aborted: no complete answer within 300ms' }
    return { value: { status: 404, ok: false, headers: {}, text: '' } }
  })
  on('tool.call', (_, e) => world.answer(e) as never)
  return world
}

export const write = ($: Engine, path: string, content = 'x', agentId?: string) =>
  $.tool.call({ tool: 'Write', file_path: path, content, ...(agentId && { agentId }) })

export const read = ($: Engine, path: string) => $.tool.call({ tool: 'Read', file_path: path })

export const bash = ($: Engine, command: string) => $.tool.call({ tool: 'Bash', command })

export const logLines = (world: World, session = 'session-1'): Record<string, unknown>[] =>
  (world.files.get(`${USER}/logs/jit-context/${session}.jsonl`) ?? '')
    .split('\n')
    .filter(line => line !== '')
    .map(line => JSON.parse(line))
