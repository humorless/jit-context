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
| applies to files matched by path, such as Clojure conventions for `*.clj` | Claude Code's `.claude/rules/` with `paths` |
| applies to files that use a library, such as `next.jdbc` | jit-context, `content` trigger |
| applies when the agent runs a command, such as `brepl` | jit-context, `command` trigger |
| the agent must see before it acts, even when it writes a new file | jit-context, `deny-once` mode |
| blocks an action while a precondition fails, such as nREPL being down | jit-context, `guard` mode |

Checked on Claude Code 2.1.355: a `paths` rule arrives right after the agent reads a matching file (also with `cat` from Bash), so before its first edit, and right after a Write of a new file. Use Claude Code rules where they are enough; they need no plugin.

## Why

A CLAUDE.md full of conditional rules ("when you see `deps.edn`, load the brepl skill", "before committing, check Mermaid diagrams") has two problems:

1. **The agent has to remember and choose to follow them.** Asking an agent to read something tends to get skipped ("I know what I'm doing"). Putting the text into its context at the right moment works.
2. **Rules loaded every session dilute the ones that matter.** Most of them are irrelevant to most sessions.

With Claude Code rules and jit-context, CLAUDE.md keeps only the rules that matter in every session. The author's global CLAUDE.md went from 4.2 KB to 1.2 KB; the rest became path rules in `~/.claude/rules/` and [jit-context rules](rules/) that arrive when they apply.

The idea comes from Lukas Domagala's talk [Just in Time Context for Agents](https://www.youtube.com/watch?v=_yd3ADQ0xCk) (AI Tools & Practices @ Clojure/Conj 2026).

## Does the agent follow them?

Measured with `claude plugin eval`: each case runs with and without the plugin in a sandbox with no user CLAUDE.md, plugins or memory (claude-opus-5-5, 3 runs per arm). Score 1.00 means the agent followed the rule in every run.

| The agent is asked to | Rule it should follow | With | Without |
| --- | --- | --- | --- |
| record a decision in `docs/decisions.md` | use the Before/Decision/Reason entry format | 1.00 | 0.00 |
| write an architecture doc with one Mermaid diagram | validate the diagram with mmdc | 1.00 | 0.00 |
| evaluate code with brepl while nREPL is down | tell the user how to start nREPL | 1.00 | 0.00 |
| write a doc whose point is a Mermaid diagram | validate the diagram with mmdc | 1.00 | 0.67 |

The last row shows where a rule matters less: the model often validates a diagram on its own when the diagram is the task (0 to 3 of 3 runs without the plugin, varying between eval runs), and never when the diagram is a side detail. Cases, graders and notes are in [`evals/`](evals/).

## Who it is for

The mechanism works for any project. The bundled rules are one developer's Clojure-centric workflow (brepl, nREPL, Mermaid, next.jdbc, a decisions log): keep the ones that match yours, disable the rest, and add your own rules in `~/.claude/jit-rules/` or in a project's `.claude/jit-rules/`. No fork needed. That developer's path-only rules (Clojure conventions, Markdown linting) are plain Claude Code rules in `~/.claude/rules/`, so they are not part of the plugin.

## How it works

A single Babashka script runs as a `PreToolUse` hook (Edit, Write, MultiEdit, Bash, Read) and a `SessionStart` hook. It holds no rule of its own: every rule is a Markdown file whose frontmatter says when it fires and how.

| Mode | What happens | Used for |
| --- | --- | --- |
| `context` | The rule text is added as `additionalContext`, once per session | Rules that can be applied after the first edit |
| `deny-once` | The first attempt is denied with the rule text as the reason; the retry passes | Rules the agent must know before acting |
| `guard` | Denied every time while the rule's check fails | `brepl` while nREPL is down |

Claude Code delivers a PreToolUse `additionalContext` alongside the tool's result, so the agent sees a `context` rule just after its first matching action. That is why rules needed beforehand use `deny-once`, or trigger on `Read`: Claude Code requires a Read before an Edit of an existing file, so a rule triggered by Read arrives before the first edit.

After compaction or `/clear`, the per-session record is reset, so rules come back the next time they trigger.

How a `deny-once` rule reaches the agent before it acts:

```mermaid
sequenceDiagram
    participant A as Agent
    participant H as jit-context hook
    participant F as docs/decisions.md
    A->>H: Write docs/decisions.md
    H-->>A: Denied, reason = entry format rule
    A->>H: Write again, now in the right format
    H->>F: Allowed (rule already seen this session)
```

### Writing a rule

A rule is one `.md` file. Its id is the file name without `.md`, or `id:` in the frontmatter (letters, digits, `.`, `_`, `-`); its body is the text the agent receives.

```markdown
---
mode: context            # context | deny-once | guard
triggers:                # the rule fires when ANY trigger matches
  - tools: [Read, Edit, Write, MultiEdit]
    globs: ["**/*.clj", "**/*.cljc"]
    content: 'next\.jdbc'
---
# next.jdbc

Text injected into the agent's context.
```

All fields of one trigger must match:

| Field | Matches |
| --- | --- |
| `tools` | Required. Any of Edit, Write, MultiEdit, Bash, Read. |
| `globs` | The file path. Java glob syntax, case-insensitive; a leading `**/` also matches zero directories. A file inside the project is matched by its path relative to the project, a file outside by its absolute path. |
| `content` | A regex. Read: the first 8 KB of the file. Edit, Write, MultiEdit: the newly written text. |
| `command`, `command-not` | Regexes over the Bash command; `command-not` excludes. |

Other fields:

- `inject-file`: inject this file instead of the body when it exists (its frontmatter stripped), else fall back to the body. `~/.claude/` means the config directory, `~/` the home directory, a relative path the rule's directory. `inject-file-intro` is put in front of the file's content.
- `check` (with `mode: guard` only): a named check implemented in jit-context. A rule file never runs commands. The one check so far is `port-open`:

  ```yaml
  check:
    port-open:
      port-from:            # the first source that gives a port wins
        - flag: '-p|--port' # the number after this flag in the Bash command
        - file: .nrepl-port # a number in this file, relative to the tool call's cwd
        - value: 1667
  ```

  The body can use `{{port}}`.

A rule file that does not parse is skipped with a message on stderr; the other rules still fire.

### Where rules come from

| Layer | Directory | Config file |
| --- | --- | --- |
| bundled | `rules/` in the plugin | |
| user | `~/.claude/jit-rules/` | `~/.claude/jit-context.edn` |
| project | `<project>/.claude/jit-rules/` | `<project>/.claude/jit-context.edn` |

The closer layer wins: a rule with the same id replaces the farther one entirely, and a layer's config file can disable rules of the farther layers:

```clojure
{:disable-bundled true            ; drop every bundled rule
 :disable ["mermaid" "next-jdbc"]} ; drop these ids from the farther layers
```

The project is `$CLAUDE_PROJECT_DIR` (set by Claude Code), else the tool call's working directory. Project rules may come from a repository you cloned, so their `inject-file` and `port-from` `file:` must point inside the project. Every rule regex, in every layer, gets 100 ms per match: a pattern that backtracks longer, such as `(a*)*\1b`, counts as no match and is reported on stderr with its rule file.

### Bundled rules

| Rule | Trigger | Mode |
| --- | --- | --- |
| `brepl-guide` | running `brepl` (injects your `~/.claude/skills/brepl/SKILL.md` if present, else a short guide) | context |
| `nrepl-down` | running `brepl` while its nREPL port does not answer | guard |
| `mermaid` | writing a mermaid block, or editing `.mmd` | context |
| `decisions` | editing `docs/decisions.md` (entry format) | deny-once |
| `next-jdbc` | reading or editing a Clojure file that mentions `next.jdbc` or `clojure.java.jdbc` | context |

The rules live in [`rules/`](rules/). They are the author's own and are on as soon as the plugin is installed.

### Turning off bundled rules

Create `~/.claude/jit-context.edn` to turn them off in every project, or `<project>/.claude/jit-context.edn` for one project:

```clojure
{:disable-bundled true}               ; turn off every bundled rule
```

```clojure
{:disable ["decisions" "nrepl-down"]} ; turn off only these, by id (the file name without .md)
```

The file is read on every tool call, so the change applies at once, with no restart. To change a bundled rule instead of dropping it, put a rule with the same id in `~/.claude/jit-rules/` or `<project>/.claude/jit-rules/`; it replaces the bundled one.

## Install

Requirements: Claude Code and [Babashka](https://babashka.org) (`bb` on your PATH). The bundled rules also mention `brepl`, `mmdc`, `tmux` and `clojure`.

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

If you previously registered `jit_context.bb` by hand in `~/.claude/settings.json`, remove that entry, or every rule fires twice.

## Logs and state

- Every trigger appends one line to `~/.claude/logs/jit-context.jsonl`: time, session, agent id and type (inside a subagent), transcript path, tool, target, rules, mode. Use it to see which rules fire and to check in the transcript whether the agent followed them:

  ```bash
  jq -r '"\(.rules|join(",")) \(.mode)"' ~/.claude/logs/jit-context.jsonl | sort | uniq -c | sort -rn
  ```

- Which rules a session has seen: one empty marker file per rule in `~/.claude/state/jit-context/<session_id>/` (subagents: `<session_id>__<agent_id>/`, since they share the session's `session_id` but have their own context and must receive rules the main session has already seen). Creating a marker is atomic, so parallel tool calls inject a rule once without any lock. Records untouched for 7 days are deleted.
- `~/.claude` above means `$CLAUDE_CONFIG_DIR` when it is set, else `$HOME/.claude`, so sandboxed runs such as `claude plugin eval` keep their state and logs in their own config directory.
- Environment overrides: `JIT_CONTEXT_DIR` (bundled rules), `JIT_CONTEXT_STATE_DIR`, `JIT_CONTEXT_LOG`.

Any error inside the hook is written to stderr and the tool call is allowed, so a broken hook never blocks work.

## Development

```bash
bb test   # runs the hook as a subprocess against simulated hook JSON
bb lint   # clj-kondo + cljfmt
claude plugin validate . --strict
```

## Limitations

- Only edits made through Claude Code's own tools are seen; a file changed with `sed` or `cat >` from Bash does not trigger anything.
- The mermaid rule looks only at the newly written text.
- A `context` rule arrives with the result of the first matching action, so the agent sees it just after that action, not before.
- A subagent's own compaction does not reset its record; only the main session's does.
- A `content` trigger on Read sees only the first 8 KB of the file.
- The hook reads the rule files on every matching tool call; keep rule directories small.

See [CHANGELOG.md](CHANGELOG.md) for what changed in each version.

## License

MIT
