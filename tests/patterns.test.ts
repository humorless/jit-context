import { describe, expect, test } from 'claude-code/testing'
import { compileGlob, compileRegex } from '../hooks/patterns.ts'

describe('globs', () => {
  const cases: [glob: string, path: string, isMatch: boolean][] = [
    ['**/*.md', 'a.md', true],
    ['**/*.md', 'docs/deep/a.md', true],
    ['**/*.md', '/elsewhere/a.md', true],
    ['**/*.md', 'c:/elsewhere/a.md', true],
    ['**/*.md', 'a.mdx', false],
    ['*.md', 'docs/a.md', false],
    ['docs/**/a.md', 'docs/a.md', true],
    ['docs/**/a.md', 'docs/x/y/a.md', true],
    ['docs/**', 'docs/x/y.txt', true],
    ['docs/**', 'src/docs.txt', false],
    ['**/docs/a.md', 'mydocs/a.md', false],
    ['**/README.md', 'readme.md', true],
    ['src/?.ts', 'src/a.ts', true],
    ['src/?.ts', 'src/ab.ts', false],
    ['src?a.ts', 'src/a.ts', false],
    ['**/*.{ts,tsx}', 'src/a.tsx', true],
    ['**/*.{ts,tsx}', 'src/a.tsxx', false],
    ['[a-c].ts', 'b.ts', true],
    ['[!a-c].ts', 'b.ts', false],
    ['[!a-c].ts', 'd.ts', true],
    ['x[!a]y', 'x/y', false],
    ['a+b(1).txt', 'a+b(1).txt', true],
    ['a.txt', 'abtxt', false],
    ['\\*.txt', '*.txt', true],
    ['\\*.txt', 'a.txt', false],
    ['**/my docs/*.md', 'my docs/決定.md', true],
  ]
  for (const [glob, path, isMatch] of cases) {
    test(`${glob} ${isMatch ? 'matches' : 'does not match'} ${path}`, () => {
      expect(compileGlob(glob).test(path)).toBe(isMatch)
    })
  }

  for (const glob of ['a[bc', '{a,b', '{a,{b,c}}']) {
    test(`${glob} is refused`, () => {
      expect(() => compileGlob(glob)).toThrow()
    })
  }
})

describe('regexes', () => {
  test('leading inline flags apply', () => {
    expect(compileRegex('(?m)^b$').test('a\nb\nc')).toBe(true)
    expect(compileRegex('^b$').test('a\nb\nc')).toBe(false)
    expect(compileRegex('(?i)abc').test('ABC')).toBe(true)
    expect(compileRegex('(?is)a.c').test('A\nC')).toBe(true)
  })

  test('escaped punctuation is the character itself', () => {
    expect(compileRegex('git\\-\\"x\\"\\ y').test('git-"x" y')).toBe(true)
    expect(compileRegex('[\\w\\-]+$').test('a-b')).toBe(true)
    expect(compileRegex('\\\\"').test('\\"')).toBe(true)
  })

  test('unicode classes work', () => {
    expect(compileRegex('^\\p{L}+$').test('決定')).toBe(true)
  })

  // Valid in Java, so in rules written for versions before 0.5. In JavaScript
  // without the u flag some of them would match something else in silence.
  for (const source of [
    '\\Afoo',
    'foo\\z',
    '\\Qa.b\\E',
    '\\h+',
    'a++',
    '(?>a)',
    '(?x)a b',
    'a(?i)b',
  ]) {
    test(`${source} is refused`, () => {
      expect(() => compileRegex(source)).toThrow()
    })
  }

  test('a regex is reusable: it keeps no position', () => {
    const regex = compileRegex('a')
    expect([regex.test('a'), regex.test('a')]).toEqual([true, true])
  })
})

// The plugin sets no time limit of its own; this fails if the engine under it
// ever stops bounding backtracking. A stuck match outlasts the test's 5 s.
describe('runaway patterns end quickly', () => {
  const run = 'a'.repeat(40)
  const cases: [source: string, text: string][] = [
    ['(a*)*\\1b', run],
    ['(a+)+$', `${run}!`],
    ['(a|aa)+$', `${run}!`],
    ['(\\w+)*\\1x', run],
    ['(.*){1,32000}[bc]', run],
    ['(x+x+)+y', 'x'.repeat(40)],
  ]
  for (const [source, text] of cases) {
    test(source, () => {
      const start = Date.now()
      compileRegex(source).test(text)
      expect(Date.now() - start).toBeLessThan(1000)
    })
  }

  test('a glob of many stars', () => {
    const start = Date.now()
    compileGlob(`${'**a'.repeat(20)}b`).test('a'.repeat(200))
    expect(Date.now() - start).toBeLessThan(1000)
  })
})
