import { describe, expect, test } from 'claude-code/testing'
import {
  BUNDLED,
  bash,
  createWorld,
  logLines,
  onWrite,
  PROJECT,
  PROJECT_RULES,
  read,
  rule,
  USER,
  USER_RULES,
  write,
} from './world.ts'

const HELLO = `${USER_RULES}/hello.md`
const hello = onWrite('**/*.txt', 'Hello rule')
const TXT = `${PROJECT}/a.txt`

describe('context rules', () => {
  test('arrive with the result, once per session', async ($, on) => {
    createWorld(on, { [HELLO]: hello })
    const first = await write($, TXT)
    expect(first.deny).toBeUndefined()
    expect(first.context).toEqual(['Hello rule\n'])
    expect((await write($, `${PROJECT}/b.txt`)).context).toBeUndefined()
  })

  test('stay quiet for other files and tools', async ($, on) => {
    createWorld(on, { [HELLO]: hello })
    expect((await write($, `${PROJECT}/a.ts`)).context).toBeUndefined()
    expect((await read($, TXT)).context).toBeUndefined()
    expect((await $.tool.call({ tool: 'Grep', pattern: 'a' } as never)).context).toBeUndefined()
  })

  test('that match together arrive together, by id', async ($, on) => {
    createWorld(on, {
      [`${USER_RULES}/b.md`]: onWrite('**/*.txt', 'B'),
      [`${USER_RULES}/a.md`]: onWrite('**/*.txt', 'A'),
    })
    expect((await write($, TXT)).context).toEqual(['A\n\n---\n\nB\n'])
  })

  test('a rule that did not match the first call can come later', async ($, on) => {
    const mermaid = 'mode: context\ntriggers:\n  - tools: [Write]\n    content: "flowchart"'
    createWorld(on, { [HELLO]: hello, [`${USER_RULES}/m.md`]: rule(mermaid, 'Mermaid') })
    expect((await write($, TXT, 'plain')).context).toEqual(['Hello rule\n'])
    expect((await write($, TXT, 'flowchart LR')).context).toEqual(['Mermaid\n'])
  })

  test('keep the context others attached', async ($, on) => {
    const world = createWorld(on, { [HELLO]: hello })
    world.answer = () => ({ result: {}, context: ['theirs'] })
    expect((await write($, TXT)).context).toEqual(['theirs', 'Hello rule\n'])
  })

  test('arrive with a failed result too', async ($, on) => {
    const world = createWorld(on, { [HELLO]: hello })
    world.answer = () => ({ result: 'no', isError: true })
    expect((await write($, TXT)).context).toEqual(['Hello rule\n'])
  })

  test('wait for the next call when this one is refused', async ($, on) => {
    const world = createWorld(on, { [HELLO]: hello })
    world.answer = () => ({ deny: 'not allowed' })
    expect((await write($, TXT)).deny).toBe('not allowed')
    expect(logLines(world)).toEqual([])
    world.answer = () => ({ result: {} })
    expect((await write($, TXT)).context).toEqual(['Hello rule\n'])
  })
})

describe('deny-once rules', () => {
  const held = { [`${USER_RULES}/held.md`]: onWrite('**/*.txt', 'Read this', 'deny-once') }

  test('refuse the first attempt and let the retry through', async ($, on) => {
    createWorld(on, held)
    expect((await write($, TXT)).deny).toBe('Read this\n')
    const retry = await write($, TXT)
    expect(retry.deny).toBeUndefined()
    expect(retry.context).toBeUndefined()
  })

  test('go first; context rules come with the retry', async ($, on) => {
    createWorld(on, { ...held, [HELLO]: hello })
    expect((await write($, TXT)).deny).toBe('Read this\n')
    expect((await write($, TXT)).context).toEqual(['Hello rule\n'])
  })

  test('the refused tool does not run', async ($, on) => {
    const world = createWorld(on, held)
    let runs = 0
    world.answer = () => {
      runs++
      return { result: {} }
    }
    await write($, TXT)
    expect(runs).toBe(0)
    await write($, TXT)
    expect(runs).toBe(1)
  })
})

describe('guard rules', () => {
  const guard = (sources: string, body = 'Nobody on {{port}}'): string =>
    rule(
      `mode: guard\ntriggers:\n  - tools: [Bash]\n    command: '^e2e'\ncheck:\n  port-open:\n    port-from:\n${sources}`,
      body,
    )
  const FLAG = "      - flag: '-p|--port'\n"
  const FILE = '      - file: .port\n'
  const VALUE = '      - value: 3000'
  const GUARD = `${USER_RULES}/server.md`

  test('refuse every time while nobody listens', async ($, on) => {
    createWorld(on, { [GUARD]: guard(VALUE) })
    expect((await bash($, 'e2e')).deny).toBe('Nobody on 3000\n')
    expect((await bash($, 'e2e')).deny).toBe('Nobody on 3000\n')
  })

  test('let the call through when something listens, and send it nothing', async ($, on) => {
    const world = createWorld(on, { [GUARD]: guard(VALUE) })
    world.listeners.set('127.0.0.1:3000', 'other-protocol')
    expect((await bash($, 'e2e')).deny).toBeUndefined()
    expect(world.fetches).toEqual([])
  })

  for (const hasBash of [true, false]) {
    const how = hasBash ? 'with bash' : 'without bash'

    test(`a listener on ::1 alone counts, ${how}`, async ($, on) => {
      const world = createWorld(on, { [GUARD]: guard(VALUE) })
      world.hasBash = hasBash
      world.listeners.set('[::1]:3000', 'http')
      expect((await bash($, 'e2e')).deny).toBeUndefined()
    })
  }

  test('without bash, nobody listening is still noticed', async ($, on) => {
    const world = createWorld(on, { [GUARD]: guard(VALUE) })
    world.hasBash = false
    expect((await bash($, 'e2e')).deny).toBe('Nobody on 3000\n')
  })

  for (const listener of ['http', 'other-protocol', 'silent'] as const) {
    test(`without bash, a listener that is ${listener} counts`, async ($, on) => {
      const world = createWorld(on, { [GUARD]: guard(VALUE) })
      world.hasBash = false
      world.listeners.set('127.0.0.1:3000', listener)
      expect((await bash($, 'e2e')).deny).toBeUndefined()
    })
  }

  test('the first source that gives a port wins', async ($, on) => {
    const world = createWorld(on, { [GUARD]: guard(FLAG + FILE + VALUE) })
    expect((await bash($, 'e2e')).deny).toBe('Nobody on 3000\n')
    world.files.set(`${PROJECT}/.port`, ' 4000\n')
    expect((await bash($, 'e2e')).deny).toBe('Nobody on 4000\n')
    expect((await bash($, 'e2e --port 5000')).deny).toBe('Nobody on 5000\n')
  })

  test('a port file that holds no number is passed over', async ($, on) => {
    createWorld(on, { [GUARD]: guard(FILE + VALUE), [`${PROJECT}/.port`]: 'secret=1' })
    expect((await bash($, 'e2e')).deny).toBe('Nobody on 3000\n')
  })

  test('no port at all refuses and says so', async ($, on) => {
    createWorld(on, { [GUARD]: guard(FILE.trimEnd()) })
    expect((await bash($, 'e2e')).deny).toBe('Nobody on unknown\n')
  })

  test('a project rule does not follow a port file out of the project', async ($, on) => {
    const world = createWorld(on, {
      [`${PROJECT_RULES}/server.md`]: guard(FILE + VALUE),
      '/elsewhere/port': '4000',
    })
    world.links.set(`${PROJECT}/.port`, '/elsewhere/port')
    expect((await bash($, 'e2e')).deny).toBe('Nobody on 3000\n')
  })

  test('refuse ahead of the other modes, which keep their turn', async ($, on) => {
    const context = "mode: context\ntriggers:\n  - tools: [Bash]\n    command: '^e2e'"
    const world = createWorld(on, {
      [GUARD]: guard(VALUE),
      [`${USER_RULES}/guide.md`]: rule(context, 'Guide'),
    })
    expect((await bash($, 'e2e')).deny).toBe('Nobody on 3000\n')
    world.listeners.set('127.0.0.1:3000', 'http')
    expect((await bash($, 'e2e')).context).toEqual(['Guide\n'])
  })
})

describe('triggers', () => {
  test('command and command-not', async ($, on) => {
    const trigger =
      "mode: deny-once\ntriggers:\n  - tools: [Bash]\n    command: '^npm publish'\n    command-not: '--dry-run'"
    createWorld(on, { [`${USER_RULES}/publish.md`]: rule(trigger, 'Check the version') })
    expect((await bash($, 'npm publish --dry-run')).deny).toBeUndefined()
    expect((await bash($, 'npm test')).deny).toBeUndefined()
    expect((await bash($, 'npm publish')).deny).toBe('Check the version\n')
  })

  test('any trigger is enough, but all its fields must match', async ($, on) => {
    const triggers =
      "mode: context\ntriggers:\n  - tools: [Write]\n    globs: ['**/*.sql']\n  - tools: [Write]\n    globs: ['**/*.ts']\n    content: 'pg'"
    createWorld(on, { [`${USER_RULES}/sql.md`]: rule(triggers, 'SQL') })
    expect((await write($, `${PROJECT}/a.ts`, 'none')).context).toBeUndefined()
    expect((await write($, `${PROJECT}/a.ts`, "import 'pg'")).context).toEqual(['SQL\n'])
  })

  test('Edit is matched by the new text alone', async ($, on) => {
    const trigger = "mode: context\ntriggers:\n  - tools: [Edit]\n    content: 'moment'"
    createWorld(on, { [`${USER_RULES}/moment.md`]: rule(trigger, 'Use Temporal') })
    const edit = (old_string: string, new_string: string) =>
      $.tool.call({ tool: 'Edit', file_path: TXT, old_string, new_string })
    expect((await edit('moment', 'x')).context).toBeUndefined()
    expect((await edit('x', 'moment')).context).toEqual(['Use Temporal\n'])
  })

  test('globs see the path inside the project, or the whole path outside it', async ($, on) => {
    createWorld(on, { [HELLO]: onWrite('src/*.txt', 'Mine') })
    expect((await write($, '/other/src/a.txt')).context).toBeUndefined()
    expect((await write($, `${PROJECT}/src/a.txt`)).context).toEqual(['Mine\n'])
  })

  describe('Read', () => {
    const jdbc = rule(
      "mode: context\ntriggers:\n  - tools: [Read]\n    content: 'next\\.jdbc'",
      'JDBC',
    )
    const files = { [`${USER_RULES}/jdbc.md`]: jdbc }

    test('is matched by the head of the file', async ($, on) => {
      createWorld(on, { ...files, [TXT]: '(:require [next.jdbc])' })
      expect((await read($, TXT)).context).toEqual(['JDBC\n'])
    })

    test('ignores what comes after 8 KB', async ($, on) => {
      createWorld(on, { ...files, [TXT]: `${';'.repeat(9000)}next.jdbc` })
      expect((await read($, TXT)).context).toBeUndefined()
    })

    test('of a missing file or a folder stays quiet', async ($, on) => {
      const world = createWorld(on, { ...files, [`${PROJECT}/src/a.ts`]: '' })
      expect((await read($, `${PROJECT}/missing`)).context).toBeUndefined()
      expect((await read($, `${PROJECT}/src`)).context).toBeUndefined()
      expect(world.notices).toEqual([])
    })

    test('opens the file only for a content trigger', async ($, on) => {
      const sql = rule(
        "mode: context\ntriggers:\n  - tools: [Read]\n    globs: ['**/*.sql']",
        'SQL',
      )
      const world = createWorld(on, { [`${USER_RULES}/sql.md`]: sql, [`${PROJECT}/a.sql`]: '' })
      expect((await read($, `${PROJECT}/a.sql`)).context).toEqual(['SQL\n'])
      expect(world.reads).not.toContain(`${PROJECT}/a.sql`)
    })
  })
})

describe('the record of delivered rules', () => {
  test('is per agent', async ($, on) => {
    const world = createWorld(on, { [HELLO]: hello })
    expect((await write($, TXT)).context).toHaveLength(1)
    expect((await write($, TXT, 'x', 'agent-1')).context).toHaveLength(1)
    expect((await write($, TXT, 'x', 'agent-1')).context).toBeUndefined()
    expect((await write($, TXT, 'x', 'agent-2')).context).toHaveLength(1)
    expect((await write($, TXT)).context).toBeUndefined()
    expect(logLines(world).at(-1)).toMatchObject({ agent_id: 'agent-2', agent_type: 'Explore' })
  })

  test('gives each rule to exactly one of many calls made at once', async ($, on) => {
    const world = createWorld(on, { [HELLO]: hello })
    const calls = Array.from({ length: 24 }, (_, i) => write($, `${PROJECT}/${i}.txt`))
    const answers = await Promise.all(calls)
    expect(answers.filter(answer => answer.context !== undefined)).toHaveLength(1)
    expect(logLines(world)).toHaveLength(1)
    expect(world.notices).toEqual([])
  })

  test('starts over with a new session id, as after /clear', async ($, on) => {
    const world = createWorld(on, { [HELLO]: hello })
    await write($, TXT)
    world.session.id = 'session-2'
    expect((await write($, TXT)).context).toHaveLength(1)
  })

  const messages = [{ role: 'user' as const, text: 'summary', toolUses: [] }]
  const compact = { messages }

  test('starts over after a compaction, for the loop that compacted', async ($, on) => {
    createWorld(on, { [HELLO]: hello })
    on('session.compact', () => ({ messages }))
    await write($, TXT)
    await write($, TXT, 'x', 'agent-1')
    await $.session.compact({ ...compact, trigger: 'auto', agentId: 'agent-1' })
    expect((await write($, TXT)).context).toBeUndefined()
    expect((await write($, TXT, 'x', 'agent-1')).context).toHaveLength(1)
    await $.session.compact({ ...compact, trigger: 'manual' })
    expect((await write($, TXT)).context).toHaveLength(1)
  })

  test('stands when nothing was compacted', async ($, on) => {
    createWorld(on, { [HELLO]: hello })
    let answer: { messages: typeof messages } | { skip: string } = { messages }
    on('session.compact', () => answer)
    await write($, TXT)
    await $.session.compact({ ...compact, trigger: 'precompute' })
    expect((await write($, TXT)).context).toBeUndefined()
    answer = { skip: 'not now' }
    await $.session.compact({ ...compact, trigger: 'manual' })
    expect((await write($, TXT)).context).toBeUndefined()
  })
})

describe('layers', () => {
  const said = async (answer: ReturnType<typeof write>) => (await answer).context?.[0]
  const layered = {
    [`${BUNDLED}/hello.md`]: onWrite('**/*.txt', 'bundled'),
    [HELLO]: onWrite('**/*.txt', 'user'),
    [`${PROJECT_RULES}/hello.md`]: onWrite('**/*.txt', 'project'),
  }
  const without = (...paths: string[]) =>
    Object.fromEntries(Object.entries(layered).filter(([path]) => !paths.includes(path)))
  const USER_CONFIG = `${USER}/jit-context.json`
  const PROJECT_CONFIG = `${PROJECT}/.claude/jit-context.json`

  test('project beats user', async ($, on) => {
    createWorld(on, layered)
    expect(await said(write($, TXT))).toBe('project\n')
  })

  test('user beats bundled', async ($, on) => {
    createWorld(on, without(`${PROJECT_RULES}/hello.md`))
    expect(await said(write($, TXT))).toBe('user\n')
  })

  test('an invalid closer rule leaves the farther one', async ($, on) => {
    const world = createWorld(on, { ...layered, [`${PROJECT_RULES}/hello.md`]: 'broken' })
    expect(await said(write($, TXT))).toBe('user\n')
    expect(world.notices.join()).toContain('hello.md')
  })

  test('a config turns off farther rules by id', async ($, on) => {
    createWorld(on, { [HELLO]: hello, [PROJECT_CONFIG]: '{"disable": ["hello"]}' })
    expect(await said(write($, TXT))).toBeUndefined()
  })

  test("a config does not turn off its own layer's rules", async ($, on) => {
    createWorld(on, {
      [HELLO]: hello,
      [USER_CONFIG]: '{"disable": ["hello"], "disableBundled": true}',
    })
    expect(await said(write($, TXT))).toBe('Hello rule\n')
  })

  test('disableBundled turns off every bundled rule', async ($, on) => {
    createWorld(on, {
      [`${BUNDLED}/hello.md`]: hello,
      [USER_CONFIG]: '{"disableBundled": true}',
    })
    expect(await said(write($, TXT))).toBeUndefined()
  })

  test('a broken config is reported and ignored', async ($, on) => {
    const world = createWorld(on, { [HELLO]: hello, [PROJECT_CONFIG]: '{:disable ["hello"]}' })
    expect(await said(write($, TXT))).toBe('Hello rule\n')
    expect(world.notices.join()).toContain('jit-context.json')
  })

  test('an old jit-context.edn is pointed out at the start', async ($, on) => {
    const world = createWorld(on, { [`${USER}/jit-context.edn`]: '{:disable-bundled true}' })
    await $.session.start({ cwd: PROJECT, surface: null, isInteractive: false })
    expect(world.notices).toHaveLength(1)
    expect(world.notices[0]).toContain('jit-context.json')
  })

  test('a linked rules folder is followed', async ($, on) => {
    const world = createWorld(on, { '/dotfiles/rules-of-mine/linked.md': hello })
    world.links.set(USER_RULES, '/dotfiles/rules-of-mine')
    expect(await said(write($, TXT))).toBe('Hello rule\n')
  })

  test('an edited rule applies at once', async ($, on) => {
    const world = createWorld(on)
    expect(await said(write($, TXT))).toBeUndefined()
    world.files.set(HELLO, hello)
    expect(await said(write($, TXT))).toBe('Hello rule\n')
  })
})

describe('inject-file', () => {
  const injecting = (file: string): string =>
    rule(
      `mode: context\ninject-file: ${file}\ninject-file-intro: "Intro: "\ntriggers:\n  - tools: [Write]`,
      'Fallback',
    )

  test('is sent with its intro and without its frontmatter', async ($, on) => {
    createWorld(on, {
      [HELLO]: injecting('~/.claude/skills/x/SKILL.md'),
      [`${USER}/skills/x/SKILL.md`]: '---\nname: x\n---\nSkill body\n',
    })
    expect((await write($, TXT)).context).toEqual(['Intro: Skill body\n'])
  })

  test('falls back to the body when the file is missing', async ($, on) => {
    createWorld(on, { [HELLO]: injecting('~/.claude/skills/x/SKILL.md') })
    expect((await write($, TXT)).context).toEqual(['Fallback\n'])
  })

  const PROJECT_RULE = `${PROJECT_RULES}/p.md`

  test('of a project rule may be inside the project', async ($, on) => {
    createWorld(on, {
      [PROJECT_RULE]: injecting('../../docs/n.md'),
      [`${PROJECT}/docs/n.md`]: 'Notes',
    })
    expect((await write($, TXT)).context).toEqual(['Intro: Notes'])
  })

  for (const file of ['~/.aws/credentials', '/etc/passwd', '../../../secret']) {
    test(`of a project rule may not be ${file}`, async ($, on) => {
      const world = createWorld(on, { [PROJECT_RULE]: injecting(file) })
      expect((await write($, TXT)).context).toBeUndefined()
      expect(world.notices.join()).toContain('outside the project')
    })
  }

  test('of a project rule may not be a link out of the project', async ($, on) => {
    const world = createWorld(on, {
      [PROJECT_RULE]: injecting('../../notes.md'),
      '/home/ada/key': 'KEY',
    })
    world.links.set(`${PROJECT}/notes.md`, '/home/ada/key')
    expect((await write($, TXT)).context).toBeUndefined()
    expect(world.notices.join()).toContain('outside the project')
  })
})

describe('nothing here blocks work', () => {
  test('a broken rule is reported once and the others fire', async ($, on) => {
    const world = createWorld(on, {
      [HELLO]: hello,
      [`${USER_RULES}/broken-one.md`]: 'no frontmatter',
    })
    expect((await write($, TXT)).context).toEqual(['Hello rule\n'])
    await write($, TXT)
    expect(world.notices.filter(notice => notice.includes('broken-one.md'))).toHaveLength(1)
  })

  test('a disk that fails lets every call through', async ($, on) => {
    const world = createWorld(on, { [HELLO]: hello })
    world.isDiskBroken = true
    const answer = await write($, TXT)
    expect(answer.deny).toBeUndefined()
    expect(answer.result).toEqual({})
  })

  test('a log that cannot be written is reported, and the rule still arrives', async ($, on) => {
    const world = createWorld(on, { [HELLO]: hello })
    world.isReadOnly = true
    expect((await write($, TXT)).context).toEqual(['Hello rule\n'])
    expect(world.notices.join()).toContain('could not write the log')
  })
})

describe('the log', () => {
  test('has one line per trigger and none for quiet calls', async ($, on) => {
    const world = createWorld(on, { [HELLO]: hello })
    await write($, TXT)
    await write($, TXT)
    await write($, `${PROJECT}/a.ts`)
    expect(logLines(world)).toEqual([
      {
        ts: '2026-12-29T00:00:00.000Z',
        session_id: 'session-1',
        cwd: PROJECT,
        tool: 'Write',
        target: TXT,
        rules: ['hello'],
        mode: 'context',
      },
    ])
  })

  test('loses no line when calls are made at once', async ($, on) => {
    const rules = Array.from({ length: 10 }, (_, i) => [
      `${USER_RULES}/r${i}.md`,
      onWrite(`**/${i}.txt`, `R${i}`),
    ])
    const world = createWorld(on, Object.fromEntries(rules))
    await Promise.all(rules.map((_, i) => write($, `${PROJECT}/${i}.txt`)))
    expect(logLines(world)).toHaveLength(10)
  })
})
