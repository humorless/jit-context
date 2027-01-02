<!-- markdownlint-configure-file {"MD024": {"siblings_only": true}} -->

# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html). The reasoning behind each change is in [docs/decisions.md](docs/decisions.md).

## [Unreleased]

### Changed

- README: reordered, with an example before Install, a quick start, how to remove the plugin, and limitations and security in one section. The rule file reference moves to [docs/writing-rules.md](docs/writing-rules.md), the notes on upgrading from 0.4 to the 0.5.0 entry below.
- README: choosing a rule and writing one are separate sections, and the first links to [humorless/jit-rules](https://github.com/humorless/jit-rules).

### Removed

- Example rule `writing-readme`, which now lives only in [humorless/jit-rules](https://github.com/humorless/jit-rules). Copies in `~/.claude/jit-rules/` keep working.

## [0.5.0] - 2026-12-29

### Changed

- **Breaking:** the Babashka hook is replaced by a [mod](https://code.claude.com/docs/en/plugins/mods/overview.md), TypeScript that Claude Code runs itself. Babashka is no longer needed; Claude Code 2.1.287 or later is.
- **Breaking:** rule regexes are JavaScript's instead of Java's. A leading `(?i)`, `(?m)` or `(?s)` still works; Java-only syntax (`\A`, `\z`, `\Q…\E`, `a++`, flags in the middle) is reported and the rule skipped.
- **Breaking:** the config file is `jit-context.json` instead of `jit-context.edn`: `{:disable-bundled true :disable ["x"]}` becomes `{"disableBundled": true, "disable": ["x"]}`. A leftover `.edn` file is pointed out when a session starts.
- **Breaking:** the log is one file per session, `~/.claude/logs/jit-context/<session id>.jsonl`, without `transcript_path`; a guard's lines have the mode `guard` instead of `deny`. The old `~/.claude/logs/jit-context.jsonl` can be deleted.
- Problems in a rule or config file appear in the transcript instead of on the hook's stderr.
- `**/` matches zero directories anywhere in a glob, not only at its start.
- `port-open` also accepts a server that listens on `::1` alone.

### Fixed

- A resumed or rewound conversation keeps the right record of the rules it has seen.
- A subagent's own compaction brings its rules back.
- A `context` rule is no longer used up by a tool call that was refused.

### Removed

- **Breaking:** the Clojure rules: the bundled `next-jdbc` and the examples `brepl-guide` and `nrepl-down`. Copies in `~/.claude/jit-rules/` keep working; get the files from the [v0.4.1 commit](https://github.com/humorless/jit-context/tree/a9bd2dd).
- The `JIT_CONTEXT_DIR`, `JIT_CONTEXT_STATE_DIR` and `JIT_CONTEXT_LOG` variables, and the state directory `~/.claude/state/jit-context/`, which can be deleted.
- The 100 ms limit per regex: the engine that runs mods bounds backtracking itself, and a test checks that it does.

### Added

- Bundled rule `zod`: what changed in Zod 4, sent when a file imports it.
- Example rules `npm-publish` (`deny-once`) and `dev-server-down` (`guard`).
- Example rule `writing-readme`: an outline and checks the agent sees before it writes a `README.md` (`deny-once`). Like the other examples, it is off until you copy it into `~/.claude/jit-rules/`.

## [0.4.1] - 2026-12-28

### Fixed

- A `jit-rules` directory that is itself a symlink no longer loads zero rules in silence.

## [0.4.0] - 2026-12-22

### Changed

- The author's workflow rules (`decisions`, `brepl-guide`, `nrepl-down`, `mermaid`) move from `rules/` to `examples/` and are no longer on after install. To keep them, copy them into `~/.claude/jit-rules/`. The plugin ships only `next-jdbc`.
- Eval cases copy the example rules into the sandbox's user layer through a scaffold script; run them with `--scaffold`.
- README: shorter, with the bundled and example rules in one table.

## [0.3.1] - 2026-12-22

### Added

- README: a diagram of how Claude Code rules and jit-context each handle an agent's tool call.

### Fixed

- A rule regex that backtracks for a long time no longer stalls every tool call. Each match gets 100 ms; on timeout it counts as no match and stderr names the rule file. Plain nested quantifiers such as `(a+)+$` are fast in Java, but a backreference such as `(a*)*\1b` ran for more than 10 s before.

## [0.3.0] - 2026-12-22

### Changed

- jit-context is now described as an extension of Claude Code rules (`.claude/rules/` with `paths`): use those for rules a path can express, and jit-context for content and command triggers, `deny-once` and `guard`. The README says when to use which.
- The repo's markdownlint config moved from `rules/` to the repo root.

### Removed

- Bundled `clojure-edit` and `markdown` rules. They only matched a file extension, which Claude Code rules do on their own; put them in `~/.claude/rules/` with `paths` if you used them.
- The `{{rules-dir}}` placeholder, used only by the markdown rule.
- The `markdown-lint` eval case.

## [0.2.0] - 2026-12-22

### Added

- Rules are Markdown files with YAML frontmatter: `mode` (`context`, `deny-once`, `guard`) and `triggers` (`tools`, `globs`, `content`, `command`, `command-not`), plus `inject-file`, `inject-file-intro` and `check`.
- User rules in `~/.claude/jit-rules/` and project rules in `<project>/.claude/jit-rules/`; the closer layer wins. `jit-context.edn` in either place disables farther rules (`:disable-bundled`, `:disable`).
- `guard` mode with named checks; the first is `port-open`. A rule file never runs commands.
- Read trigger: a `content` trigger on Read matches the first 8 KB of the file, so a rule can reach the agent before its first edit.
- Bundled `next-jdbc` rule, checked against the next.jdbc 1.4.72 docs.
- A rule's `id` must be one plain name (letters, digits, `.`, `_`, `-`); other ids make the rule file invalid.

### Changed

- The bundled rules, including `nrepl-down`, are rule files; the script holds no rule-specific code. Their behaviour is unchanged.
- Project rules can only read files inside the project (`inject-file`, `port-from` `file:`).
- Globs are case-insensitive, and a leading `**/` also matches files at the project root.

### Removed

- `JIT_CONTEXT_BREPL_SKILL`: the brepl guide is found under `$CLAUDE_CONFIG_DIR` or `$HOME/.claude` like every other path.
- `rules/brepl-fallback.md` and `rules/nrepl-start.md`, folded into `brepl-guide.md` and `nrepl-down.md`.

## [0.1.5] - 2026-12-19

### Added

- Plugin-fired indicators (`arm: with-only` graders) for the `decisions-format` and `nrepl-down` eval cases.

### Changed

- README leads with the goal (a shorter CLAUDE.md that is followed more often), shows the eval results, adds a deny-once sequence diagram and update instructions.
- Test session ids are named after their tests, and `/test-*/` is git-ignored.

### Removed

- `s15/`, an empty test marker directory committed by accident in 0.1.4.

## [0.1.4] - 2026-12-19

### Fixed

- State, logs and the brepl skill are now found under `$CLAUDE_CONFIG_DIR`, else `$HOME/.claude`. Before, Babashka's `user.home` ignored `$HOME`, so sandboxed runs such as `claude plugin eval` wrote into the real `~/.claude` and read the user's own skills.

## [0.1.3] - 2026-12-19

### Changed

- The injection record is now one empty marker file per rule instead of a locked EDN file. Creating a marker is atomic, so parallel tool calls still inject a rule exactly once, without a lock, and calls that match no rule no longer touch the file system. Records from earlier versions are not read, so each rule is injected once more after upgrading.

### Added

- This changelog and version tags.

## [0.1.2] - 2026-12-19

### Fixed

- Parallel tool calls from one agent no longer inject the same rule several times, and can no longer read a half-written record and skip the injection. The record is now locked and written atomically.

### Added

- An eval suite for `claude plugin eval` (`evals/`) that runs each case with and without the plugin: decisions.md format, Markdown linting, Mermaid checks (as the point of the task and as a side detail), and brepl while nREPL is down. Results are in `evals/README.md`.

### Changed

- Code comments in the hook and its tests are in English.

## [0.1.1] - 2026-12-19

### Fixed

- Subagents now receive rules the main session has already seen. Subagents share the session's `session_id` but have their own context, so each subagent now keeps its own record.

### Added

- Log lines include `agent_id` and `agent_type` when the call comes from a subagent.

## [0.1.0] - 2026-12-19

### Added

- Initial release as a Claude Code plugin that is its own marketplace.
- A PreToolUse hook that injects rules just in time, with two modes: `context` (added next to the tool's result, once per session) and `deny-once` (the first attempt is denied with the rule text; the retry passes).
- Bundled rules: Clojure edits, the brepl guide, nREPL-down blocking, Markdown linting, Mermaid checks and the docs/decisions.md entry format.
- Rules are injected again after compaction or `/clear`.
- A trigger log at `~/.claude/logs/jit-context.jsonl`.

[Unreleased]: https://github.com/humorless/jit-context/compare/v0.1.5...HEAD
[0.1.5]: https://github.com/humorless/jit-context/compare/v0.1.4...v0.1.5
[0.1.4]: https://github.com/humorless/jit-context/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/humorless/jit-context/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/humorless/jit-context/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/humorless/jit-context/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/humorless/jit-context/releases/tag/v0.1.0
