// Reads the rule files and configs of the three layers. They are read on every
// tool call, so an edited rule applies at once.
import type { EngineInterface } from 'claude-code'
import { isInside, normalize } from './paths.ts'
import {
  type Config,
  type Layer,
  mergeLayers,
  messageOf,
  NO_CONFIG,
  type Places,
  parseConfig,
  parseRule,
  type Rule,
  stripFrontmatter,
} from './rules.ts'

export type Surroundings = Places & { projectDir: string }

const reported = new Set<string>()

/** One transcript line per problem, not one per tool call. */
export function report($: EngineInterface, message: string): void {
  if (reported.has(message)) return
  reported.add(message)
  $.ui.log(`jit-context: ${message}`)
}

export async function surroundings($: EngineInterface): Promise<Surroundings> {
  const [configured, unixHome, windowsHome, projectDir] = await Promise.all([
    $.env.get('CLAUDE_CONFIG_DIR'),
    $.env.get('HOME'),
    $.env.get('USERPROFILE'),
    $.session.root(),
  ])
  const home = normalize(unixHome || windowsHome || '/')
  return { home, configDir: normalize(configured || `${home}/.claude`), projectDir }
}

async function kindOf($: EngineInterface, path: string): Promise<string | undefined> {
  return (await $.fs.stat(path).catch(() => undefined))?.kind
}

/** Where the path lands with every link followed; undefined when nothing is there. */
async function realPath($: EngineInterface, path: string): Promise<string | undefined> {
  const stat = await $.fs.stat(path, { resolve: true }).catch(() => undefined)
  return stat?.realPath === undefined ? undefined : normalize(stat.realPath)
}

/**
 * Whether a file a project rule names stays inside the project, links
 * followed: such a rule may come from a repository somebody else wrote.
 */
export async function staysInside(
  $: EngineInterface,
  projectDir: string,
  path: string,
): Promise<boolean> {
  const realProject = (await realPath($, projectDir)) ?? normalize(projectDir)
  const real = await realPath($, path)
  if (real !== undefined) return isInside(realProject, real)
  return isInside(realProject, path) || isInside(projectDir, path)
}

async function loadLayer(
  $: EngineInterface,
  dir: string,
  layer: Layer,
  { projectDir, ...places }: Surroundings,
): Promise<Rule[]> {
  // The folder itself may be a link, and relative paths start where it leads.
  const realDir = await realPath($, dir)
  if (realDir === undefined || (await kindOf($, realDir)) !== 'dir') return []
  const names = (await $.fs.list(realDir)).map(entry => entry.name)
  const loaded = await Promise.all(
    names
      .filter(name => name.endsWith('.md'))
      .map(async name => {
        const file = `${realDir}/${name}`
        try {
          const rule = parseRule(await $.fs.read(file), file, layer, places)
          const { injectFile } = rule
          if (layer === 'project' && injectFile !== undefined) {
            if (!(await staysInside($, projectDir, injectFile))) {
              throw new Error(`inject-file outside the project: ${injectFile}`)
            }
          }
          return rule
        } catch (error) {
          report($, `skipped ${file}: ${messageOf(error)}`)
          return undefined
        }
      }),
  )
  return loaded.filter(rule => rule !== undefined)
}

async function loadConfig($: EngineInterface, file: string): Promise<Config> {
  if ((await kindOf($, file)) !== 'file') return NO_CONFIG
  try {
    return parseConfig(await $.fs.read(file))
  } catch (error) {
    report($, `ignored ${file}: ${messageOf(error)}`)
    return NO_CONFIG
  }
}

export async function loadRules($: EngineInterface, where: Surroundings): Promise<Rule[]> {
  const projectClaude = normalize(`${where.projectDir}/.claude`)
  const [bundled, user, project, userConfig, projectConfig] = await Promise.all([
    loadLayer($, `${$.plugin.root}/rules`, 'bundled', where),
    loadLayer($, `${where.configDir}/jit-rules`, 'user', where),
    loadLayer($, `${projectClaude}/jit-rules`, 'project', where),
    loadConfig($, `${where.configDir}/jit-context.json`),
    loadConfig($, `${projectClaude}/jit-context.json`),
  ])
  return mergeLayers({ bundled, user, project }, { user: userConfig, project: projectConfig })
}

/** Versions before 0.5 read jit-context.edn; ignoring one in silence would turn rules back on. */
export async function warnAboutOldConfig($: EngineInterface): Promise<void> {
  const { configDir, projectDir } = await surroundings($)
  for (const dir of [configDir, normalize(`${projectDir}/.claude`)]) {
    if ((await kindOf($, `${dir}/jit-context.edn`)) === 'file') {
      report($, `${dir}/jit-context.edn is no longer read; move its settings to jit-context.json`)
    }
  }
}

/** The text a rule sends: its inject-file with the intro when that file exists, else its body. */
export async function renderRule($: EngineInterface, rule: Rule, port?: string): Promise<string> {
  const file = rule.injectFile
  const text =
    file !== undefined && (await kindOf($, file)) === 'file'
      ? rule.injectFileIntro + stripFrontmatter(await $.fs.read(file))
      : rule.body
  return port === undefined ? text : text.replaceAll('{{port}}', () => port)
}
