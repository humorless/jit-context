# Decisions

## 2026-12-19 — Just-in-time context hooks replace conditional CLAUDE.md rules

Before: The global CLAUDE.md (4.2 KB, loaded every session) held conditional rules: "on seeing deps.edn load the brepl skill", the nREPL start procedure, the Markdown lint command, the mmdc check and the decisions.md entry template. The agent had to remember and choose to follow them.
Decision: Move those rules to rule files and inject them with a PreToolUse hook when the matching action happens: Clojure edit, brepl call, Markdown edit, mermaid block, docs/decisions.md edit. Each rule is injected once per session; SessionStart(compact|clear) resets that. Rules needed before the action (decisions.md format) deny the first attempt with the rule text; brepl is denied while nREPL is down. The brepl skill body is injected directly instead of asking the agent to load it. CLAUDE.md keeps only always-relevant rules (1.2 KB).
Reason: "Just in Time Context for Agents" (Lukas Domagala, Clojure/Conj 2026): asking an agent to read docs gets skipped; injecting at the moment of the edit works, and rules loaded every session dilute the ones that matter. Claude Code docs: PreToolUse additionalContext arrives alongside the tool result, hence deny-once for rules that must precede the action. Observed live on first use: the decisions.md write was held once and passed on retry; Markdown and Clojure rules were injected.

## 2026-12-19 — Ship as a Claude Code plugin that is its own marketplace

Before: The hook lived in ~/.claude/hooks with its rules in ~/.claude/jit-context and was registered by hand in ~/.claude/settings.json, so a new machine needed manual setup.
Decision: Package the repo as a plugin (hooks/hooks.json using ${CLAUDE_PLUGIN_ROOT}) and as a single-plugin marketplace (source "./"). The script finds rules relative to itself (../rules); the markdownlint config path is filled in through a {{rules-dir}} placeholder. The brepl guide falls back to a bundled short version when ~/.claude/skills/brepl/SKILL.md is missing. State and logs stay under ~/.claude so they survive plugin updates.
Reason: Plugins register their own hooks, so installing on a new machine is two commands. ${CLAUDE_PLUGIN_ROOT} changes on every update, which rules out keeping state there.

## 2026-12-19 — Keep a separate injection record per subagent

Before: The "already injected" record was keyed by session_id alone. Subagents get the parent's session_id, so a rule the main session had seen was never injected into a subagent, and a rule a subagent triggered counted as seen for the main session, although each has its own context.
Decision: Key the record by session_id plus agent_id, which Claude Code adds to hook input only for calls made inside a subagent (`<session_id>__<agent_id>.edn`). Log agent_id and agent_type too. Compaction still resets only the main session's record.
Reason: Observed live in 0.1.0: a subagent editing a .clj file got no Clojure rules; a subagent's brepl call was logged with the parent's session_id; the raw hook input from the subagent carried `agent_id` and `agent_type`, the main session's did not. Covered by the test `subagents-keep-their-own-record`, which failed before the fix.

## 2026-12-19 — Lock the injection record and write it atomically

Before: Each hook call read the record, decided, and wrote it back with a plain `spit`. Parallel tool calls from one agent all read the record before any of them wrote it, so a rule was injected several times; a reader could also catch a half-written file, fail to parse it, and inject nothing.
Decision: Hold an exclusive `FileChannel` lock on `<record>.lock` around read, decide and write, and write the record to a temp file that is then renamed over it. An empty record file reads as "nothing injected yet".
Reason: The test `parallel-calls-inject-once-without-errors` (24 simultaneous Edit calls in one session) injected the rule more than once on 3 of 3 runs before the fix and exactly once on 3 of 3 runs after. A lock is needed, not only an atomic write: the atomic write stops torn reads but not the lost update. Hook latency stays at 40-50 ms. Babashka allows `FileChannel.lock` but not methods on the returned lock, so the lock is released by closing the channel.
