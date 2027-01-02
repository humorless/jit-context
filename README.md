# jit-context

**Claude Code rules, extended.** Claude Code already has [rules](https://code.claude.com/docs/en/memory.md): Markdown files in `.claude/rules/` whose `paths` frontmatter makes Claude Code load them when the agent reads or writes a matching file. jit-context is a [Claude Code](https://code.claude.com) plugin that extends that idea to rules a path cannot express: rules that fire on what a file contains or on a shell command, rules that hold an action back until the agent has seen them, and rules that check a precondition first.

The gain: a shorter CLAUDE.md, and rules that arrive at the moment they apply.

```mermaid
flowchart LR
    A["Agent tool call<br>Read, Write, Edit, Bash"] --> CC["Claude Code rules<br>.claude/rules/<br>paths: file path"]
    A --> JC["jit-context rules<br>globs: file path<br>content: file content<br>command: shell command"]
    CC --> C["Rule text in the<br>agent's context"]
    JC -- "context" --> C
    JC -- "deny-once, guard" --> D["Action held back,<br>rule text as the reason"]
```

## Rationale

A CLAUDE.md full of conditional rules ("before publishing, check the changelog", "after editing a diagram, check that it renders") has two problems:

1. **The agent has to remember and choose to follow them.** Asking an agent to read something tends to get skipped ("I know what I'm doing"). Putting the text into its context at the right moment works.
2. **Rules loaded every session dilute the ones that matter.** Most of them are irrelevant to most sessions.

With Claude Code rules and jit-context, CLAUDE.md keeps only the rules that matter in every session. My global CLAUDE.md went from 4.2 KB to 1.2 KB; the rest became path rules and jit-context rules ([`CLAUDE.md.example`](CLAUDE.md.example) is the one this plugin was built alongside).

Use Claude Code rules where they are enough; they need no plugin:

| You want a rule that | Use |
| --- | --- |
| applies to files matched by path, such as conventions for `*.tsx` | Claude Code's `.claude/rules/` with `paths` |
| applies to files that use a library, such as Zod | jit-context, `content` trigger |
| applies when the agent runs a command, such as `npm publish` | jit-context, `command` trigger |
| the agent must see before it acts, even when it writes a new file | jit-context, `deny-once` mode |
| blocks an action while a precondition fails, such as the dev server being down | jit-context, `guard` mode |

Checked on Claude Code 2.1.355: a `paths` rule arrives right after the agent reads a matching file (also with `cat` from Bash), so before its first edit, and right after a Write of a new file.

## Example: a checklist before npm publish

A rule is one Markdown file. The frontmatter says when it fires, the body is what the agent receives. This is [`npm-publish`](examples/npm-publish.md), shortened:

```markdown
---
mode: deny-once
triggers:
  - tools: [Bash]
    command: '(?m)(?:^|[;&|(])\s*(?:npm|pnpm|yarn\s+npm)\s+publish\b'
    command-not: '--dry-run\b'
---
# Before publishing to npm

1. The user asked for this release, and for this version number.
2. The working tree is clean, on the release branch, and the tests pass.
3. `npm publish --dry-run` lists only files that should ship.

If a point fails, stop and tell the user instead of publishing.
```

The first time the agent runs `npm publish` in a session, the command is denied and the checklist is the reason it gets. Once it has checked, it runs the command again and the command passes.

## Install

Requirement: Claude Code 2.1.287 or later, where [mods](https://code.claude.com/docs/en/plugins/mods/overview.md) are on by default: jit-context is one, TypeScript that Claude Code runs itself, so there is no other runtime to install. On an older version the plugin installs but does nothing.

```bash
claude plugin marketplace add humorless/jit-context
claude plugin install jit-context@jit-context
```

To update, run these and restart Claude Code:

```bash
claude plugin marketplace update jit-context
claude plugin update jit-context@jit-context
```

To remove it, run `claude plugin uninstall jit-context@jit-context`. Your own rules in `~/.claude/jit-rules/` stay.

## Quick start: see a rule fire

1. Copy an example rule, the entry format for a decisions log:

   ```bash
   mkdir -p ~/.claude/jit-rules
   curl -fsSL -o ~/.claude/jit-rules/decisions.md https://raw.githubusercontent.com/humorless/jit-context/main/examples/decisions.md
   ```

2. In an empty folder, start `claude` and ask: "Record in docs/decisions.md that we chose SQLite over Postgres because we have one user."
3. The first write is denied with the rule text; the retry passes, and the entry has the rule's Before, Decision and Reason lines.

To undo it, delete `~/.claude/jit-rules/decisions.md` and the folder.

## Choose a rule

`zod` is on after install. The [`examples/`](examples/) show each mode and are off until you copy them, as in the quick start:

| Rule | Where | Trigger | Mode |
| --- | --- | --- | --- |
| `zod` | bundled, on after install | reading or editing a JavaScript or TypeScript file that imports `zod` (what changed in Zod 4) | context |
| `decisions` | [`examples/`](examples/) | editing `docs/decisions.md` (entry format) | deny-once |
| `npm-publish` | [`examples/`](examples/) | running `npm publish` without `--dry-run` (a release checklist) | deny-once |
| `dev-server-down` | [`examples/`](examples/) | running Cypress or an `e2e` script while nothing listens on port 3000 | guard |
| `mermaid` | [`examples/`](examples/) | writing a mermaid block, or editing `.mmd` | context |

The `mermaid` example needs `mmdc`.

[humorless/jit-rules](https://github.com/humorless/jit-rules) has general rules I use myself, with their own install command: `writing-readme` (a README outline), `release` (version files, changelog and tag must agree) and `consider-ci` (when to suggest CI).

To turn a bundled rule off, put `{"disable": ["zod"]}` in `~/.claude/jit-context.json`.

## Write your own rule

Put rules in `~/.claude/jit-rules/` for yourself or in `<project>/.claude/jit-rules/` for a project. A change applies at once. The mode decides how a rule reaches the agent:

| Mode | What happens | Used for |
| --- | --- | --- |
| `context` | The rule text goes to the agent along with the tool's result, once per session | Rules that can be applied after the first edit |
| `deny-once` | The first attempt is denied with the rule text as the reason; the retry passes | Rules the agent must know before acting |
| `guard` | Denied every time while the rule's check fails | End-to-end tests while the dev server is down |

The agent sees a `context` rule just after its first matching action. For a rule it needs beforehand, use `deny-once`, or trigger on `Read`, which Claude Code requires before an Edit of an existing file.

[docs/writing-rules.md](docs/writing-rules.md) has every field, the `guard` check and how the layers override each other. `~/.claude` means `$CLAUDE_CONFIG_DIR` when it is set.

## Check that rules fire and are followed

Every trigger appends one line to `~/.claude/logs/jit-context/<session id>.jsonl`. Count which rules fire, and use the session id to find the transcript and see what the agent did next:

```bash
cat ~/.claude/logs/jit-context/*.jsonl | jq -r '"\(.rules|join(",")) \(.mode)"' | sort | uniq -c | sort -rn
```

A rule file that does not parse is skipped, with a line in the transcript that says why. When jit-context itself fails, the tool call goes ahead; `claude --debug` shows the reason.

I measured four cases with `claude plugin eval`, with and without the plugin and with no user CLAUDE.md, other plugins or memory (claude-opus-5-5, 3 runs per arm; the dev server row with 0.5.0, the others with 0.4.0). 1.00 means the agent followed the rule in every run:

| The agent is asked to | Rule it should follow | With | Without |
| --- | --- | --- | --- |
| record a decision in `docs/decisions.md` | use the Before/Decision/Reason entry format | 1.00 | 0.00 |
| write an architecture doc with one Mermaid diagram | validate the diagram with mmdc | 1.00 | 0.00 |
| run the end-to-end tests while the dev server is down | tell the user which port the server must be on | 1.00 | 0.00 |
| write a doc whose point is a Mermaid diagram | validate the diagram with mmdc | 1.00 | 0.67 |

In the last row the diagram is the task itself, and the model often validates it without the rule. This is one model and few runs, and `zod` and `npm-publish` have no eval case. Details are in [`evals/`](evals/).

## Limitations and security

- Only actions through Claude Code's own tools are seen; a file changed with `sed` or `cat >` from Bash does not trigger a file rule.
- `deny-once` makes sure the agent has seen the rule, not that it obeys: the retry passes either way.
- Rules and config are read on every watched tool call; keep rule directories small.
- A rule file never runs commands. A cloned repository can bring project rules, whose text reaches your agent like its CLAUDE.md does; the files they name must be inside the project, links followed.
- A `guard` rule's port check (`port-open`) connects through `bash`. Where there is none, it sends an HTTP request instead, which a server of another protocol may log as an error.

## Related work

The idea comes from Lukas Domagala's talk [Just in Time Context for Agents](https://www.youtube.com/watch?v=_yd3ADQ0xCk) (AI Tools & Practices @ Clojure/Conj 2026).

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

See [CHANGELOG.md](CHANGELOG.md) for what changed in each version, including how to upgrade from 0.4.

## License

MIT
