# jit-context

Just-in-time context for [Claude Code](https://code.claude.com). Rules reach the agent when it edits a matching file or runs a matching command, instead of sitting in CLAUDE.md for every session.

## Why

A CLAUDE.md full of conditional rules ("when you see `deps.edn`, load the brepl skill", "before committing, check Mermaid diagrams") has two problems:

1. **The agent has to remember and choose to follow them.** Asking an agent to read something tends to get skipped ("I know what I'm doing"). Putting the text into its context works.
2. **Rules loaded every session dilute the ones that matter.** Most of them are irrelevant to most sessions.

The idea comes from Lukas Domagala's talk [Just in Time Context for Agents](https://www.youtube.com/watch?v=_yd3ADQ0xCk) (AI Tools & Practices @ Clojure/Conj 2026).

## How it works

A single Babashka script runs as a `PreToolUse` hook (Edit, Write, MultiEdit, Bash) and a `SessionStart` hook.

| Mode | What happens | Used for |
| --- | --- | --- |
| `context` | The rule text is added as `additionalContext`, once per session | Rules that can be applied after the first edit |
| `deny-once` | The first attempt is denied with the rule text as the reason; the retry passes | Rules the agent must know before acting |
| state check | Denied every time while a precondition fails | `brepl` while nREPL is down |

Claude Code delivers a PreToolUse `additionalContext` alongside the tool's result, so the agent sees a `context` rule just after its first matching action. That is why rules needed beforehand use `deny-once`.

After compaction or `/clear`, the per-session record is reset, so rules come back the next time they trigger.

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
- Rules are code, not data: adding one means editing the `rules` vector.

## License

MIT
