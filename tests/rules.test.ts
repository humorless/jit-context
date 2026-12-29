import { describe, expect, test } from 'claude-code/testing'
import { isInside, leavesFolder, normalize, relativeTo, resolve } from '../hooks/paths.ts'
import { type Layer, parseConfig, parseRule } from '../hooks/rules.ts'

const PLACES = { configDir: '/cfg', home: '/home/ada' }
const TRIGGERS = 'triggers:\n  - tools: [Write]'
const parse = (frontmatter: string, layer: Layer = 'user') =>
  parseRule(`---\n${frontmatter}\n---\nBody\n`, '/rules/name.md', layer, PLACES)

describe('a valid rule file', () => {
  test('the id is the file name unless the frontmatter sets one', () => {
    expect(parse(`mode: context\n${TRIGGERS}`).id).toBe('name')
    expect(parse(`id: other\nmode: context\n${TRIGGERS}`).id).toBe('other')
  })

  test('a byte order mark and CRLF line ends are accepted', () => {
    const text = `${String.fromCharCode(0xfeff)}---\r\nmode: context\r\n${TRIGGERS.replace('\n', '\r\n')}\r\n---\r\nBody\r\n`
    expect(parseRule(text, '/r/a.md', 'user', PLACES).body).toBe('Body\n')
  })

  test('a single value stands for a list of one', () => {
    const rule = parse('mode: context\ntriggers:\n  tools: Write\n  globs: "*.txt"')
    expect(rule.triggers[0]?.tools).toEqual(['Write'])
    expect(rule.triggers[0]?.globs).toHaveLength(1)
  })

  test('a --- line in the body stays in the body', () => {
    const text = `---\nmode: context\n${TRIGGERS}\n---\none\n---\ntwo\n`
    expect(parseRule(text, '/r/a.md', 'user', PLACES).body).toBe('one\n---\ntwo\n')
  })

  const paths: [written: string, path: string][] = [
    ['~/.claude/skills/x.md', '/cfg/skills/x.md'],
    ['~/notes.md', '/home/ada/notes.md'],
    ['../notes.md', '/notes.md'],
    ['/abs/notes.md', '/abs/notes.md'],
  ]
  for (const [written, path] of paths) {
    test(`inject-file ${written}`, () => {
      expect(parse(`mode: context\ninject-file: ${written}\n${TRIGGERS}`).injectFile).toBe(path)
    })
  }
})

describe('an invalid rule file says why', () => {
  const guard = (sources: string): string =>
    `mode: guard\n${TRIGGERS}\ncheck:\n  port-open:\n    port-from: ${sources}`
  const cases: [frontmatter: string, reason: string][] = [
    [`mode: nope\n${TRIGGERS}`, 'unknown mode: nope'],
    [TRIGGERS, 'unknown mode: undefined'],
    ['mode: context', 'no triggers'],
    ['mode: context\ntriggers: [x]', 'each trigger must be a map'],
    ['mode: context\ntriggers:\n  - globs: "*"', 'a trigger has no tools'],
    ['mode: context\ntriggers:\n  - tools: [Wrote]', 'unknown tool: Wrote'],
    ['mode: context\ntriggers:\n  - tools: Write\n    content: "("', 'bad regex in content'],
    [
      'mode: context\ntriggers:\n  - tools: Bash\n    command-not: "a++"',
      'bad regex in command-not',
    ],
    ['mode: context\ntriggers:\n  - tools: Write\n    globs: "[a"', 'bad glob [a'],
    ['mode: [', 'bad YAML'],
    ['just text', 'frontmatter is not a map'],
    [`mode: guard\n${TRIGGERS}`, 'mode guard needs a check'],
    [
      `mode: context\n${TRIGGERS}\ncheck:\n  port-open:\n    port-from: [{value: 1}]`,
      'only allowed with mode guard',
    ],
    [`mode: guard\n${TRIGGERS}\ncheck:\n  run: rm`, 'unknown check: run'],
    [guard('[]'), 'port-open needs port-from'],
    [guard('[{value: x}]'), 'must be an integer'],
    [guard('[{env: PORT}]'), 'unknown port-from source: env'],
    [guard('[{value: 1, file: x}]'), 'exactly one of'],
    [`id: ../../escaped\nmode: context\n${TRIGGERS}`, 'id must be'],
    [`id: a/b\nmode: context\n${TRIGGERS}`, 'id must be'],
  ]
  for (const [frontmatter, reason] of cases) {
    test(reason, () => {
      expect(() => parse(frontmatter)).toThrow(reason)
    })
  }

  test('no frontmatter', () => {
    expect(() => parseRule('# Notes\n', '/r/a.md', 'user', PLACES)).toThrow('no frontmatter')
  })

  for (const file of ['/etc/port', '~/port', '../port', 'a/../../port']) {
    test(`a project rule may not take its port from ${file}`, () => {
      expect(() => parse(guard(`[{file: ${file}}]`), 'project')).toThrow('outside the project')
      expect(parse(guard(`[{file: ${file}}]`), 'user').mode).toBe('guard')
    })
  }
})

describe('config', () => {
  test('one id or a list', () => {
    expect(parseConfig('{"disable": "a"}').disable).toEqual(['a'])
    expect(parseConfig('{"disable": ["a", "b"]}').disable).toEqual(['a', 'b'])
    expect(parseConfig('{}')).toEqual({ disableBundled: false, disable: [] })
  })

  test('anything but an object is refused', () => {
    expect(() => parseConfig('[]')).toThrow()
    expect(() => parseConfig('{:disable-bundled true}')).toThrow()
  })
})

describe('paths', () => {
  test('dots, doubled slashes and backslashes fold', () => {
    expect(normalize('/a/./b//../c')).toBe('/a/c')
    expect(normalize('/../a')).toBe('/a')
    expect(normalize('C:\\work\\..\\a')).toBe('C:/a')
    expect(resolve('/a/b', '../c')).toBe('/a/c')
  })

  test('inside means a whole folder name', () => {
    expect(relativeTo('/work/app', '/work/app/src/a.ts')).toBe('src/a.ts')
    expect(isInside('/work/app', '/work/application/a.ts')).toBe(false)
    expect(isInside('/work/app', '/work/app/../b')).toBe(false)
    expect(relativeTo('C:\\app', 'C:\\app\\a.ts')).toBe('a.ts')
  })

  test('a name that starts with dots does not leave the folder', () => {
    expect(leavesFolder('..port')).toBe(false)
    expect(leavesFolder('.port')).toBe(false)
    expect(leavesFolder('a\\..\\..\\b')).toBe(true)
  })
})
