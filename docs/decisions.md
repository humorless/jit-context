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

Superseded by: 2026-12-19 — Replace the locked record with one marker file per rule

Before: Each hook call read the record, decided, and wrote it back with a plain `spit`. Parallel tool calls from one agent all read the record before any of them wrote it, so a rule was injected several times; a reader could also catch a half-written file, fail to parse it, and inject nothing.
Decision: Hold an exclusive `FileChannel` lock on `<record>.lock` around read, decide and write, and write the record to a temp file that is then renamed over it. An empty record file reads as "nothing injected yet".
Reason: The test `parallel-calls-inject-once-without-errors` (24 simultaneous Edit calls in one session) injected the rule more than once on 3 of 3 runs before the fix and exactly once on 3 of 3 runs after. A lock is needed, not only an atomic write: the atomic write stops torn reads but not the lost update. Hook latency stays at 40-50 ms. Babashka allows `FileChannel.lock` but not methods on the returned lock, so the lock is released by closing the channel.

## 2026-12-19 — Replace the locked record with one marker file per rule

Before: One EDN file per context listed the injected rules. Every PreToolUse call took an exclusive FileChannel lock around read, decide and write, and wrote the file through a temp file and a rename.
Decision: One directory per context (`<session_id>` or `<session_id>__<agent_id>`) holding one empty marker file per injected rule. The call that creates a marker (`fs/create-file`, which throws FileAlreadyExistsException when the file exists) injects the rule; the others skip it. deny-once rules still go first: only their markers are created, so context rules are not recorded as injected when they were not sent. Rule text is built before any marker is created, so a failure there leaves the rule unclaimed. Compaction deletes the main session's directory.
Reason: Code review: the requirement is "inject each rule once", and creating a file that must not exist is an atomic test-and-set the OS already provides. It removes the lock, the temp-file rename, EDN parsing and the workaround for GraalVM blocking methods on FileLock (44 lines added, 62 removed). Calls that match no rule no longer touch the file system or wait on a lock, and different rules no longer block each other. Verified in Babashka that a second create-file throws a catchable FileAlreadyExistsException; `parallel-calls-inject-once-without-errors` passes on 3 of 3 runs. Records from 0.1.2 are not read, so each rule is injected once more after the upgrade; the 7-day cleanup removes the old files.

## 2026-12-19 — Resolve the config directory from CLAUDE_CONFIG_DIR and HOME

Before: State, log and the brepl skill path were built from Java's `user.home`, which Babashka takes from the user database and not from `$HOME`.
Decision: Use `$CLAUDE_CONFIG_DIR` when set, else `$HOME/.claude`, and only then `user.home`/.claude. Blank environment variables count as unset.
Reason: `claude plugin eval` runs each case with its own HOME and config directory, but 22 eval sessions wrote their state and 25 log lines into the real ~/.claude, polluting the trigger log meant for usage analysis, and eval runs read the user's own brepl skill instead of the bundled fallback. Verified `(System/getProperty "user.home")` stays /Users/... with HOME=/tmp/fakehome. The test `sandboxed-runs-stay-in-their-own-config-dir` failed against 0.1.3 and passes now; a decisions-format eval run after the fix left the real log and state directory unchanged.

## 2026-12-22 — Rules are data, loaded from three uniform layers

Before: Rule text lived in rules/*.md, but the triggers lived in code: the `rules` vector and an nREPL special case in scripts/jit_context.bb. Anyone who wanted different rules had to fork the repo, and the README listed "Rules are code, not data" as a limitation.
Decision: Every rule, including the nREPL guard, is a Markdown file whose YAML frontmatter states its mode (context, deny-once, guard) and triggers (tools, globs, content, command, command-not; several triggers mean OR). Rules come from the bundled `rules/`, `~/.claude/jit-rules/` and `<project>/.claude/jit-rules/`. One model for all three: the closer layer wins, a same-id rule replaces the farther one, and a layer's jit-context.edn can disable farther rules (`:disable-bundled`, `:disable`). The script holds no rule-specific code; rule parsing and matching live in scripts/jit_context/rules.clj. JIT_CONTEXT_BREPL_SKILL is replaced by a generic `inject-file` with `inject-file-intro`.
Reason: The goal is a general engine other people can install and then strip of one developer's examples. A rule that the closer layer may replace makes a restriction on what a project may disable pointless (it could override the id instead), so the simpler uniform model was chosen over one where projects could disable only bundled rules. Design: docs/superpowers/specs/2026-12-22-data-driven-rules-design.md. All 0.1.5 tests pass with unchanged assertions.

## 2026-12-22 — Preconditions are named checks; project rules stay inside the project

Before: The nREPL precondition was code in the hook. Making it data raised the question of letting a rule run a shell command.
Decision: A guard rule selects a check implemented in jit-context and passes parameters; it never runs a command. The first check is `port-open` with ordered port sources (`flag`, `file`, `value`). Project rules have one extra limit: `inject-file` and `port-from` `file:` must resolve inside the project directory, else the rule file is skipped with a stderr message.
Reason: Project rules arrive with cloned repositories. A rule that could run a command would run a stranger's code on every matching tool call, and an unrestricted `inject-file` could pull files such as ~/.aws/credentials into the agent's context. A rule body itself is text from the repository, like the project's own CLAUDE.md, so no trust list was added.

## 2026-12-22 — Read trigger matches the first 8 KB of a file

Before: Rules fired on Edit, Write, MultiEdit and Bash. A `context` rule arrived with the result of the first edit, after the agent had already written code.
Decision: The hook also runs on Read. A `content` trigger on Read matches the first 8 KB of the file, decoded as UTF-8; the file is read only when some rule needs it. A bundled next-jdbc rule uses it.
Reason: Claude Code requires a Read before an Edit of an existing file, so a Read-triggered rule reaches the agent before the first edit. Libraries are declared in the ns form at the top of a file. In the author's repositories 512 of 1,091 Clojure files exceed 8 KB, so skipping large files would lose half of them, while 6 of the 7 files that mention next.jdbc or clojure.java.jdbc do so within the first 8 KB (the seventh only in a test string). Reading and matching a 780 KB file took 16 ms against 40-50 ms for the whole hook; a fixed head keeps the cost constant.

## 2026-12-22 — Path-only rules move to Claude Code's own rules

Before: The plugin bundled `clojure-edit` and `markdown`, rules triggered only by a file extension, and `{{rules-dir}}` existed so the markdown rule could point at its lint config.
Decision: jit-context is positioned as an extension of Claude Code rules (`.claude/rules/` with `paths`). Rules a path can express are left to Claude Code: `clojure-edit` and `markdown` leave the plugin and become the author's own `~/.claude/rules/` files, `{{rules-dir}}` is removed, and the lint config moves to the repo root for the repo's own docs. The plugin keeps what Claude Code rules cannot do: content and command triggers, `deny-once` and `guard`. The `markdown-lint` eval case is removed because its rule is no longer in the plugin. The engine tests keep the two rules as fixtures.
Reason: Measured on Claude Code 2.1.355 with `claude -p` probes: a `paths` rule is not loaded at session start; it arrives right after a Read of a matching file (before any edit), right after a Write of a new matching file, and also after `cat` of a matching file from Bash, which jit-context does not see. A leading `**/` also matches root-level files. So for path-only rules Claude Code delivers no later than jit-context did, without a plugin, a hook process or the 10,000-character hook output cap. Caveat found on the way: Claude Code loads neither CLAUDE.md nor `.claude/rules/` for a project under `/private/tmp`.

## 2026-12-22 — Every rule regex gets a 100 ms time budget

Before: `content`, `command`, `command-not` and `port-from` `flag` regexes ran with `re-find` and no limit. Rules from a cloned project can carry any regex.
Decision: Every match runs in a future and is abandoned after 100 ms (`regex-budget-ms` in scripts/jit_context/rules.clj); a timeout counts as no match and stderr names the rule file and the pattern. The same limit applies to all three layers. The abandoned thread is ended by the hook process exiting.
Reason: A security review flagged the regexes as a slowdown risk. Measured in Babashka: Java memoizes plain nested quantifiers, so `(a+)+$`, `(a|aa)+$` and `(x+x+)+y` finished in under 1 ms, but patterns with a backreference (`(a*)*\1b`, `(\w+)*\1x`) or `(.*){1,32000}[bc]` ran past 3 s. Before the change, the test `slow-regex-times-out-and-others-fire` saw the hook run past 10 s; after it, the hook returns the other rules and reports the slow one. A deadline wrapper is simpler than rejecting "dangerous" patterns, which cannot be recognised reliably, and needs no new dependency such as RE2/J.

## 2026-12-22 — Personal rules move to examples/

Before: The plugin bundled five rules and all were on after install. Four of them (`decisions`, `brepl-guide`, `nrepl-down`, `mermaid`) are the author's workflow, so every other user had to find and disable them.
Decision: Those four move to `examples/`, off by default; users copy what fits into `~/.claude/jit-rules/`. The plugin keeps `next-jdbc` as a bundled demonstration of a library rule. The eval cases, which test the moved rules, get a `scaffold.sh` that copies `examples/` into the sandbox's user layer (`<config dir>/jit-rules/`, found as `$HOME/../config` on Claude Code 2.1.355 because the scaffold gets no CLAUDE_CONFIG_DIR). Engine tests load rules/, examples/ and fixtures together, so their assertions are unchanged.
Reason: The goal set earlier was a general engine that others can strip of one developer's rules; off-by-default does that without any config. A first scaffold put the rules in the workspace's `.claude/jit-rules/`; the no-plugin arm then scored 1.00 on `nrepl-down` (0.00 in every earlier run), most likely because the agent could read the rule file, so the user layer, outside the workspace, is used instead. Versioned 0.4.0 because installs lose rules they had.

## 2026-12-29 — Publish the README rule as an example named writing-readme

Superseded by: 2027-01-02 — writing-readme lives only in humorless/jit-rules

Before: The rule existed only in the author's `~/.claude/jit-rules/readme.md`. `examples/` held four rules.
Decision: Add it as `examples/writing-readme.md`, text unchanged, off by default like the other examples, and labelled in the README as one person's outline. It has no eval case yet, and the README's results table does not mention it.
Reason: It applies to most projects, not only Clojure ones, and shows why `deny-once` exists: a new README has no Read before it, so a `paths` rule arrives only after the Write. The file is not called `readme.md` because GitHub would show it as the description of the `examples/` directory.

## 2026-12-29 — Replace the Babashka hook with a mod

Before: One Babashka script ran as a PreToolUse and SessionStart command hook, a new process per tool call. Users had to install `bb`; without it the hook failed and no rule fired.
Decision: Rewrite the engine as a mod (`hooks/register.ts`, loaded through `modules` in hooks.json) and delete the Babashka version. TypeScript is loaded as it is, with no build step; js-yaml is vendored unmodified because a mod can import only its own files. The minimum is Claude Code 2.1.287, where mods are on by default. Pure modules (paths, patterns, rules) are separate from the ones that call `$`.
Reason: The goal is that people outside the Clojure community can use the plugin. A Node command hook was the alternative, but Claude Code's native installer does not bring Node, so it would trade one runtime for another. Two engines side by side would have to agree on every rule. A spike in `claude -p` on 2.1.358 showed that a `tool.call` hook can do all three modes. Refused calls, which include loading and matching the rules, took 10 to 25 ms in the debug log. The cost: the mod API is specific to Claude Code and its docs give no stability label.

## 2026-12-29 — Keep the record of delivered rules with the conversation

Before: One empty marker file per rule under `~/.claude/state/jit-context/<session>[__<agent>]/`, cleaned up after 7 days; only the main session's compaction reset it.
Decision: One `$.state` value with `lasts: 'transcript'`, holding the session id and the rule ids per loop (main or agent id), written with `ifVersion` so that of parallel calls one gets each rule. `session.compact` clears the loop that compacted; a record with another session id is ignored. A `context` claim is released when the call comes back refused.
Reason: The record should follow what the agent's context holds. Claude Code brings such a value back on resume and takes it back on rewind, which files keyed by session could not do. No directory, no cleanup. Checked live: a resumed session did not get the rule again.

## 2026-12-29 — Regexes and globs in JavaScript, no time limit of our own

Before: Java regexes with a 100 ms budget per match, enforced with a future, and Java globs.
Decision: Compile with the `u` flag. A leading `(?ims)` is turned into flags, and escaped punctuation that `u` refuses is rewritten. Globs are compiled by about 40 lines of our own. No time limit.
Reason: Without `u`, JavaScript reads `\A` as the letter A, so a Java rule would silently stop matching; with it the rule is reported. The leading `(?m)` is common in existing rules, the author's own included. A mod has no way to interrupt a running regex, but the engine bounds backtracking itself: six runaway patterns, among them `(a*)*\1b`, which ran past 3 s in Java, end in milliseconds. tests/patterns.test.ts fails if that changes.

## 2026-12-29 — port-open connects through bash, HTTP is the fallback

Before: A Java socket connected and closed.
Decision: Run a fixed `bash -c 'exec 3<>"/dev/tcp/$0/$1"'` with host and port as arguments; where bash cannot do it, send an HTTP HEAD request and take only a refused connection as "nobody listens". Both 127.0.0.1 and ::1 are tried.
Reason: A mod has no sockets. HTTP alone worked, but a real nREPL server printed a stack trace for every check, since the request is garbage in its protocol. The rule still runs no command: the argument vector is fixed and the port is a parsed integer. When the check cannot tell, the call goes through.

## 2026-12-29 — The config file is JSON

Before: `jit-context.edn`.
Decision: `jit-context.json` with `disableBundled` and `disable`. The old file is not read; a line in the transcript points it out at session start.
Reason: EDN is unknown outside Clojure and would need a second parser. Reading both formats would keep that parser for two settings.

## 2026-12-29 — Shipped rules are for a general audience

Before: The bundled `next-jdbc` rule and two of the examples (`brepl-guide`, `nrepl-down`) served a Clojure workflow.
Decision: Replace them one for one, so each mode still has an example: `zod` (bundled, content trigger), `npm-publish` (deny-once on a command), `dev-server-down` (guard). The `nrepl-down` eval case becomes `dev-server-down`. Released together with the mod as 0.5.0, so users adapt once.
Reason: Dropping Babashka opens the plugin to people who do not write Clojure, and the examples have to make sense to them. Zod was chosen because version 4 changed behaviour in ways that fail in silence, while most examples are for version 3. Every statement in the rule was checked by running Zod 4.6.7; one expected change (`z.record()` with one argument failing) turned out not to happen and was left out. The first grader of the new eval case accepted any mention of a dev server and scored 1.00 without the plugin too; it now asks for the port, which only the rule knows.

## 2026-12-29 — The README introduces, docs/writing-rules.md is the reference

Before: The README (213 lines) held the full rule reference before Install, the 0.4 upgrade notes, and security notes spread over three sections. It had no worked example, no quick start and no removal step.
Decision: Restructure it along `examples/writing-readme.md`. The rule fields, layers and resend behaviour move to `docs/writing-rules.md`, the upgrade notes to the 0.5.0 changelog entry.
Reason: A new reader wants to know what it is and see it work before reading syntax, and the project's own README should follow the outline it ships.

## 2027-01-02 — writing-readme lives only in humorless/jit-rules

Before: The same rule text was in `examples/writing-readme.md` here and in the humorless/jit-rules repository.
Decision: Delete the copy here, with its trigger test, and link to jit-rules from the README. `examples/` shows the modes and triggers and feeds the evals; jit-rules holds general rules to use as they are. The README section on choosing and writing rules becomes two sections.
Reason: Two copies have to be kept in sync by hand. No eval case used this one. The price is that nothing tests the rule's triggers any more, since jit-rules has no tests.
