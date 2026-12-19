# jit-context

**A shorter CLAUDE.md that gets followed more often.** jit-context is a [Claude Code](https://code.claude.com) plugin that moves conditional rules out of CLAUDE.md and hands each one to the agent at the moment it applies: when it edits a matching file or runs a matching command.

## Why

A CLAUDE.md full of conditional rules ("when you see `deps.edn`, load the brepl skill", "before committing, check Mermaid diagrams") has two problems:

1. **The agent has to remember and choose to follow them.** Asking an agent to read something tends to get skipped ("I know what I'm doing"). Putting the text into its context at the right moment works.
2. **Rules loaded every session dilute the ones that matter.** Most of them are irrelevant to most sessions.

With jit-context, CLAUDE.md keeps only the rules that matter in every session. The author's global CLAUDE.md went from 4.2 KB to 1.2 KB; the rest became [rules](rules/) the hook injects when they apply.

The idea comes from Lukas Domagala's talk [Just in Time Context for Agents](https://www.youtube.com/watch?v=_yd3ADQ0xCk) (AI Tools & Practices @ Clojure/Conj 2026).

## Does the agent follow them?

Measured with `claude plugin eval`: each case runs with and without the plugin in a sandbox with no user CLAUDE.md, plugins or memory (claude-opus-5-5, 3 runs per arm). Score 1.00 means the agent followed the rule in every run.

| The agent is asked to | Rule it should follow | With | Without |
| --- | --- | --- | --- |
| record a decision in `docs/decisions.md` | use the Before/Decision/Reason entry format | 1.00 | 0.00 |
| write a README | lint it with markdownlint-cli2 | 1.00 | 0.00 |
| write an architecture doc with one Mermaid diagram | validate the diagram with mmdc | 1.00 | 0.00 |
| evaluate code with brepl while nREPL is down | tell the user how to start nREPL | 1.00 | 0.00 |
| write a doc whose point is a Mermaid diagram | validate the diagram with mmdc | 1.00 | 1.00 |

The last row shows where a rule is not needed: the model validates a diagram on its own when the diagram is the task, and skips it when the diagram is a side detail. Cases, graders and notes are in [`evals/`](evals/).

## Who it is for

The mechanism works for any project. The bundled rules are one developer's Clojure-centric workflow (brepl, nREPL, clj-kondo, Mermaid, a decisions log): install it as is if that matches yours, or fork it and replace the rules with your own.

## How it works

A single Babashka script runs as a `PreToolUse` hook (Edit, Write, MultiEdit, Bash) and a `SessionStart` hook.

| Mode | What happens | Used for |
| --- | --- | --- |
| `context` | The rule text is added as `additionalContext`, once per session | Rules that can be applied after the first edit |
| `deny-once` | The first attempt is denied with the rule text as the reason; the retry passes | Rules the agent must know before acting |
| state check | Denied every time while a precondition fails | `brepl` while nREPL is down |

Claude Code delivers a PreToolUse `additionalContext` alongside the tool's result, so the agent sees a `context` rule just after its first matching action. That is why rules needed beforehand use `deny-once`.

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

### Bundled rules

| Rule | Trigger | Mode |
| --- | --- | --- |
| `clojure-edit` | editing `.clj` `.cljc` `.cljs` `.bb` | context |
| `brepl-guide` | running `brepl` (injects your `~/.claude/skills/brepl/SKILL.md` if present, else a short guide) | context |
| `nrepl-down` | running `brepl` while its nREPL port does not answer | deny (every time) |
| `markdown` | editing `.md` (markdownlint-cli2 with the bundled config) | context |
| `mermaid` | writing a mermaid block, or editing `.mmd` | context |
| `decisions` | editing `docs/decisions.md` (entry format) | deny-once |

The rule text lives in [`rules/`](rules/); the triggers are the `rules` vector in [`scripts/jit_context.bb`](scripts/jit_context.bb). These are one developer's Clojure-centric rules: fork the repo and edit both to make it yours.

## Install

Requirements: Claude Code and [Babashka](https://babashka.org) (`bb` on your PATH). The bundled rules also mention `brepl`, `markdownlint-cli2`, `mmdc`, `cljfmt`, `clj-kondo` and `neil`.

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
- Environment overrides: `JIT_CONTEXT_DIR` (rules), `JIT_CONTEXT_STATE_DIR`, `JIT_CONTEXT_LOG`, `JIT_CONTEXT_BREPL_SKILL`.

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
- Rules are code, not data: adding one means editing the `rules` vector.

See [CHANGELOG.md](CHANGELOG.md) for what changed in each version.

## License

MIT
