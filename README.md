# jit-context

**Claude Code rules, extended.** Claude Code already has [rules](https://code.claude.com/docs/en/memory.md): Markdown files in `.claude/rules/` whose `paths` frontmatter makes Claude Code load them when the agent reads or writes a matching file. jit-context is a [Claude Code](https://code.claude.com) plugin that extends that idea to rules a path cannot express: rules that fire on what a file contains or on a shell command, rules that hold an action back until the agent has seen them, and rules that check a precondition first.

```mermaid
flowchart LR
    A["Agent tool call<br>Read, Write, Edit, Bash"] --> CC["Claude Code rules<br>.claude/rules/<br>paths: file path"]
    A --> JC["jit-context rules<br>globs: file path<br>content: file content<br>command: shell command"]
    CC --> C["Rule text in the<br>agent's context"]
    JC -- "context" --> C
    JC -- "deny-once, guard" --> D["Action held back,<br>rule text as the reason"]
```

## Claude Code rules or jit-context?

| You want a rule that | Use |
| --- | --- |
| applies to files matched by path, such as conventions for `*.tsx` | Claude Code's `.claude/rules/` with `paths` |
| applies to files that use a library, such as Zod | jit-context, `content` trigger |
| applies when the agent runs a command, such as `npm publish` | jit-context, `command` trigger |
| the agent must see before it acts, even when it writes a new file | jit-context, `deny-once` mode |
| blocks an action while a precondition fails, such as the dev server being down | jit-context, `guard` mode |

Checked on Claude Code 2.1.355: a `paths` rule arrives right after the agent reads a matching file (also with `cat` from Bash), so before its first edit, and right after a Write of a new file. Use Claude Code rules where they are enough; they need no plugin.

## Why

A CLAUDE.md full of conditional rules ("before publishing, check the changelog", "after editing a diagram, check that it renders") has two problems:

1. **The agent has to remember and choose to follow them.** Asking an agent to read something tends to get skipped ("I know what I'm doing"). Putting the text into its context at the right moment works.
2. **Rules loaded every session dilute the ones that matter.** Most of them are irrelevant to most sessions.

With Claude Code rules and jit-context, CLAUDE.md keeps only the rules that matter in every session. My global CLAUDE.md went from 4.2 KB to 1.2 KB; the rest became path rules in `~/.claude/rules/` and jit-context rules, which arrive when they apply.

The idea comes from Lukas Domagala's talk [Just in Time Context for Agents](https://www.youtube.com/watch?v=_yd3ADQ0xCk) (AI Tools & Practices @ Clojure/Conj 2026).

## Does the agent follow them?

Measured with `claude plugin eval` on the example rules, copied into the sandbox's `~/.claude/jit-rules/`: each case runs with and without the plugin, with no user CLAUDE.md, plugins or memory (claude-opus-5-5, 3 runs per arm; the dev server row with 0.5.0, the others with 0.4.0). Score 1.00 means the agent followed the rule in every run.

| The agent is asked to | Rule it should follow | With | Without |
| --- | --- | --- | --- |
| record a decision in `docs/decisions.md` | use the Before/Decision/Reason entry format | 1.00 | 0.00 |
| write an architecture doc with one Mermaid diagram | validate the diagram with mmdc | 1.00 | 0.00 |
| run the end-to-end tests while the dev server is down | tell the user which port the server must be on | 1.00 | 0.00 |
| write a doc whose point is a Mermaid diagram | validate the diagram with mmdc | 1.00 | 0.67 |

The last row shows where a rule matters less: when the diagram is the task, the model often validates it on its own; when it is a side detail, never. Cases, graders and notes are in [`evals/`](evals/).

## Who it is for

Anyone who uses Claude Code; there is nothing else to install. The plugin ships one rule, `zod`; you write the rest in `~/.claude/jit-rules/` or a project's `.claude/jit-rules/`. [`examples/`](examples/) holds rules for documentation (Mermaid, a decisions log, READMEs) and for a JavaScript project (publishing to npm, end-to-end tests): copy the ones that fit yours.

## How it works

jit-context is a [mod](https://code.claude.com/docs/en/plugins/mods/overview.md): TypeScript that Claude Code itself runs when a tool is called (Edit, Write, MultiEdit, Bash, Read), with no separate process or runtime. It holds no rule of its own: every rule is a Markdown file whose frontmatter says when it fires and how.

| Mode | What happens | Used for |
| --- | --- | --- |
| `context` | The rule text goes to the agent along with the tool's result, once per session | Rules that can be applied after the first edit |
| `deny-once` | The first attempt is denied with the rule text as the reason; the retry passes | Rules the agent must know before acting |
| `guard` | Denied every time while the rule's check fails | End-to-end tests while the dev server is down |

The agent sees a `context` rule just after its first matching action. That is why rules needed beforehand use `deny-once`, or trigger on `Read`: Claude Code requires a Read before an Edit of an existing file, so a rule triggered by Read arrives before the first edit.

Which rules the agent has seen is kept with the conversation. After a compaction or `/clear` they come back the next time they trigger; a resumed session does not repeat them. A subagent has its own context, so it gets its own copy.

### Writing a rule

A rule is one `.md` file. Its id is the file name without `.md`, or `id:` in the frontmatter (letters, digits, `.`, `_`, `-`); its body is the text the agent receives.

```markdown
---
mode: context            # context | deny-once | guard
triggers:                # the rule fires when ANY trigger matches
  - tools: [Read, Edit, Write, MultiEdit]
    globs: ["**/*.ts", "**/*.tsx"]
    content: 'from [''"]zod'
---
# Zod

Text injected into the agent's context.
```

All fields of one trigger must match. Regexes are JavaScript's, with the `u` flag; start one with `(?i)`, `(?m)` or `(?s)` to set flags.

| Field | Matches |
| --- | --- |
| `tools` | Required. Any of Edit, Write, MultiEdit, Bash, Read. |
| `globs` | The file path, case-insensitive. `*` and `?` stay within a directory, `**` crosses them, `**/` also matches zero directories; `[a-z]`, `[!a-z]` and `{a,b}` work. A file inside the project is matched by its path relative to the project, a file outside by its absolute path. |
| `content` | A regex. Read: the first 8 KB of the file. Edit, Write, MultiEdit: the newly written text. |
| `command`, `command-not` | Regexes over the Bash command; `command-not` excludes. |

Other fields:

- `inject-file`: inject this file instead of the body when it exists (its frontmatter stripped), else fall back to the body. `~/.claude/` means the config directory, `~/` the home directory, a relative path the rule's directory. `inject-file-intro` is put in front of the file's content.
- `check` (with `mode: guard` only): a named check implemented in jit-context. A rule file never runs commands. The one check so far is `port-open`, which passes when something listens on that port of this machine:

  ```yaml
  check:
    port-open:
      port-from:            # the first source that gives a port wins
        - flag: '-p|--port' # the number after this flag in the Bash command
        - file: .dev-port   # a number in this file, relative to the session's cwd
        - value: 3000
  ```

  The body can use `{{port}}`.

A rule file that does not parse is skipped, with a line in the transcript that says why; the other rules still fire.

### Where rules come from

| Layer | Directory | Config file |
| --- | --- | --- |
| bundled | `rules/` in the plugin | |
| user | `~/.claude/jit-rules/` | `~/.claude/jit-context.json` |
| project | `<project>/.claude/jit-rules/` | `<project>/.claude/jit-context.json` |

The closer layer wins: a rule with the same id replaces the farther one entirely, and a layer's config file can turn off rules of the farther layers, by id (the file name without `.md`). `disableBundled` turns off every bundled rule. Rules and config are read on every tool call, so a change applies at once:

```json
{
  "disableBundled": true,
  "disable": ["zod"]
}
```

Project rules may come from a repository you cloned, so their `inject-file` and `port-from` `file:` must point inside the project, links followed.

### Bundled and example rules

| Rule | Where | Trigger | Mode |
| --- | --- | --- | --- |
| `zod` | bundled, on after install | reading or editing a JavaScript or TypeScript file that imports `zod` (what changed in Zod 4) | context |
| `decisions` | [`examples/`](examples/) | editing `docs/decisions.md` (entry format) | deny-once |
| `npm-publish` | [`examples/`](examples/) | running `npm publish` without `--dry-run` (a release checklist) | deny-once |
| `dev-server-down` | [`examples/`](examples/) | running Cypress or an `e2e` script while nothing listens on port 3000 | guard |
| `mermaid` | [`examples/`](examples/) | writing a mermaid block, or editing `.mmd` | context |
| `writing-readme` | [`examples/`](examples/) | writing or editing a `README.md` (my README outline; edit to taste) | deny-once |

To use an example, copy it into `~/.claude/jit-rules/` and edit it to taste:

```bash
mkdir -p ~/.claude/jit-rules
curl -fsSL -o ~/.claude/jit-rules/decisions.md https://raw.githubusercontent.com/humorless/jit-context/main/examples/decisions.md
```

## Install

Requirement: Claude Code 2.1.287 or later, where mods are on by default. On an older version the plugin installs but does nothing. The `mermaid` example also uses `mmdc`.

```bash
claude plugin marketplace add humorless/jit-context
claude plugin install jit-context@jit-context
```

Or inside a session: `/plugin marketplace add humorless/jit-context`, then `/plugin install jit-context@jit-context`.

Then trim your `~/.claude/CLAUDE.md` so it keeps only always-relevant rules. [`CLAUDE.md.example`](CLAUDE.md.example) is the one this plugin was built alongside.

To update, refresh the marketplace first, then the plugin, and restart Claude Code:

```bash
claude plugin marketplace update jit-context
claude plugin update jit-context@jit-context
```

## See which rules fire

Every trigger appends one line to `~/.claude/logs/jit-context/<session id>.jsonl`: time, session, agent id and type (inside a subagent), working directory, tool, target, rules, mode. Use it to count which rules fire, and the session id to check in the transcript whether the agent followed them:

```bash
cat ~/.claude/logs/jit-context/*.jsonl | jq -r '"\(.rules|join(",")) \(.mode)"' | sort | uniq -c | sort -rn
```

`~/.claude` here and above means `$CLAUDE_CONFIG_DIR` when it is set. When jit-context itself fails, the tool call goes ahead, so a bug never blocks work; `claude --debug` shows the reason.

## Upgrade from 0.4

0.5 replaces the Babashka hook with a mod. Rule files keep their format; check these:

- **Clojure rules** are no longer shipped: `next-jdbc` was on after install, `brepl-guide` and `nrepl-down` were examples. Copies in `~/.claude/jit-rules/` keep working; get the files from the [v0.4.1 commit](https://github.com/humorless/jit-context/tree/a9bd2dd).
- **Regexes** are JavaScript's instead of Java's. `(?m)`, `(?i)` and `(?s)` at the start still work. Java-only syntax (`\A`, `\z`, `\Q…\E`, `a++`, flags in the middle) is reported in the transcript and the rule is skipped.
- **Config** moves from `jit-context.edn` to `jit-context.json`: `{:disable-bundled true :disable ["x"]}` becomes `{"disableBundled": true, "disable": ["x"]}`. A leftover `.edn` file is pointed out when a session starts.
- **Logs** are one file per session under `~/.claude/logs/jit-context/`. `~/.claude/logs/jit-context.jsonl` and `~/.claude/state/jit-context/` are no longer used; you can delete them.
- The `JIT_CONTEXT_DIR`, `JIT_CONTEXT_STATE_DIR` and `JIT_CONTEXT_LOG` variables are gone.

## Development

There is no build step: Claude Code loads the TypeScript in `hooks/` as it is. `vendor/` holds an unmodified copy of [js-yaml](https://github.com/nodeca/js-yaml). The checks need Node 22.18 or later:

```bash
npm install
npm test            # the mod in Claude Code's own test kit, then the shipped rule files
npm run lint        # Biome; npm run format fixes
npm run typecheck   # needs .claude-plugin/types/, see below
claude plugin validate . --strict
```

`claude --plugin-dir .` runs your working copy instead of the installed plugin. It also writes the type declarations that `typecheck` needs.

## Limitations

- Only edits made through Claude Code's own tools are seen; a file changed with `sed` or `cat >` from Bash does not trigger anything.
- `port-open` connects through `bash`. Where there is none, it sends an HTTP request instead, which a server of another protocol may log as an error.
- The rule files are read on every matching tool call; keep rule directories small.

See [CHANGELOG.md](CHANGELOG.md) for what changed in each version.

## License

MIT
