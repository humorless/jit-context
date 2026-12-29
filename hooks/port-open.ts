// The `port-open` check of guard rules.
import type { EngineInterface } from 'claude-code'
import { staysInside } from './load.ts'
import { leavesFolder, resolve } from './paths.ts'
import type { Facts, PortSource, Rule } from './rules.ts'

const TIMEOUT_MS = 300
const NOBODY_LISTENS =
  /refused|unreachable|cannot assign|not supported|no route|ECONNREFUSED|EADDRNOTAVAIL|EAFNOSUPPORT|ENETUNREACH|EHOSTUNREACH/i

async function portOf(
  $: EngineInterface,
  source: PortSource,
  rule: Rule,
  { command, projectDir }: Facts,
  cwd: string,
): Promise<number | undefined> {
  if ('value' in source) return source.value
  if ('flag' in source) {
    const found = command === undefined ? undefined : source.flag.exec(command)?.at(-1)
    return found === undefined ? undefined : Number(found)
  }
  if (rule.layer === 'project' && leavesFolder(source.file)) return undefined
  const file = resolve(cwd, source.file)
  if (rule.layer === 'project' && !(await staysInside($, projectDir, file))) return undefined
  const text = await $.fs.read(file, { offset: 0, length: 32 }).catch(() => '')
  return /^\s*\d+\s*$/.test(text) ? Number(text) : undefined
}

/**
 * Connects and sends nothing, through bash's /dev/tcp: a mod has no sockets of
 * its own. Undefined where there is no bash, or one built without /dev/tcp.
 */
async function connects(
  $: EngineInterface,
  host: string,
  port: number,
): Promise<boolean | undefined> {
  const argv = ['bash', '-c', 'exec 3<>"/dev/tcp/$0/$1"', host, String(port)]
  const run = await $.process
    .run(argv, { timeoutMs: TIMEOUT_MS, env: { LC_ALL: 'C' } })
    .catch(() => undefined)
  if (run === undefined) return undefined
  if (run.exitCode === 0) return true
  return NOBODY_LISTENS.test(run.stderr) ? false : undefined
}

/**
 * The fallback asks over HTTP, which a server of another protocol may log as
 * garbage. Only a refused connection means nobody listens: a server that
 * answers something else, or nothing in time, is there. So is one the check
 * cannot judge, since a guard that is unsure must not block work.
 */
async function answersHttp($: EngineInterface, host: string, port: number): Promise<boolean> {
  try {
    await $.http.fetch(`http://${host.includes(':') ? `[${host}]` : host}:${port}/`, {
      method: 'HEAD',
      timeoutMs: TIMEOUT_MS,
      redirect: 'manual',
    })
    return true
  } catch (error) {
    return !NOBODY_LISTENS.test(String(error))
  }
}

async function isListening($: EngineInterface, host: string, port: number): Promise<boolean> {
  return (await connects($, host, port)) ?? (await answersHttp($, host, port))
}

export async function checkPort(
  $: EngineInterface,
  rule: Rule,
  facts: Facts,
): Promise<{ isOpen: boolean; port: string }> {
  const cwd = await $.session.cwd()
  for (const source of rule.portFrom ?? []) {
    const port = await portOf($, source, rule, facts, cwd)
    if (port === undefined) continue
    // Many development servers listen on ::1 alone when told "localhost".
    const answers = await Promise.all(['127.0.0.1', '::1'].map(host => isListening($, host, port)))
    return { isOpen: answers.includes(true), port: String(port) }
  }
  return { isOpen: false, port: 'unknown' }
}
