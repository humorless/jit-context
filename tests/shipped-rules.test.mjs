// The rule files this repo ships, checked from disk with Node: a plugin test has
// no file system. Run: npm run test:rules
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { matches, parseRule } from '../hooks/rules.ts'

const PLACES = { configDir: '/cfg', home: '/home/ada' }

const load = folder => {
  const dir = new URL(`../${folder}/`, import.meta.url)
  const files = readdirSync(dir).filter(name => name.endsWith('.md'))
  return Object.fromEntries(
    files.map(name => {
      const text = readFileSync(new URL(name, dir), 'utf8')
      const rule = parseRule(text, `/rules/${name}`, 'user', PLACES)
      return [rule.id, rule]
    }),
  )
}

const rules = { ...load('rules'), ...load('examples') }
const projectDir = '/work/app'
const bash = command => ({ tool: 'Bash', command, projectDir })
const write = (path, text = '') => ({ tool: 'Write', path: `/work/app/${path}`, text, projectDir })
const read = (path, text) => ({ ...write(path, text), tool: 'Read' })

const fires = {
  zod: [
    [read('src/a.ts', "import { z } from 'zod'"), true],
    [read('src/a.ts', 'import * as z from "zod/v4"'), true],
    [write('src/a.cjs', "const { z } = require('zod')"), true],
    [write('src/a.ts', "import { zodResolver } from '@hookform/resolvers/zod'"), false],
    [write('src/a.ts', "import x from 'zod-to-json-schema'"), false],
    [write('notes.md', "import { z } from 'zod'"), false],
  ],
  decisions: [
    [write('docs/decisions.md'), true],
    [write('packages/a/docs/decisions.md'), true],
    [write('docs/other.md'), false],
    [read('docs/decisions.md', ''), false],
  ],
  'writing-readme': [
    [write('README.md'), true],
    [write('packages/a/readme.md'), true],
    [write('docs/notes.md'), false],
  ],
  mermaid: [
    [write('a.mmd'), true],
    [write('docs/a.md', '# A\n\n```mermaid\nflowchart LR\n'), true],
    [write('docs/a.md', '# A\n'), false],
  ],
  'npm-publish': [
    [bash('npm publish'), true],
    [bash('npm test && npm publish --access public'), true],
    [bash('pnpm publish --tag next'), true],
    [bash('npm publish --dry-run'), false],
    [bash('rg "npm publish" docs'), false],
  ],
  'dev-server-down': [
    [bash('npx cypress run'), true],
    [bash('cd web && npm run e2e'), true],
    [bash('pnpm test:e2e'), true],
    [bash('npx cypress verify'), false],
    [bash('npm test'), false],
  ],
}

test('every shipped rule has a case here', () => {
  assert.deepEqual(Object.keys(rules).sort(), Object.keys(fires).sort())
})

for (const [id, cases] of Object.entries(fires)) {
  test(id, () => {
    for (const [facts, isExpected] of cases) {
      assert.equal(matches(rules[id], facts), isExpected, JSON.stringify(facts))
    }
  })
}

test('only zod is on after install', () => {
  assert.deepEqual(Object.keys(load('rules')), ['zod'])
})
