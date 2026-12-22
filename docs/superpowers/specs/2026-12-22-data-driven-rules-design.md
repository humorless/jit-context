# Data-driven rules, Read trigger and a next.jdbc example

Date: 2026-12-22
Status: draft for approval

## Intent

jit-context injects a rule into the agent's context at the moment it applies. Today the rule text lives in `rules/*.md`, but the triggers live in code: the `rules` vector and the nREPL special case in `scripts/jit_context.bb`. Anyone who wants different rules has to fork the repo.

This change makes jit-context a general engine:

1. Every rule, including the nREPL guard, is a Markdown file whose frontmatter states when it fires and how. The script holds no rule-specific code.
2. Rules come from three places: the plugin's bundled rules, the user's `~/.claude`, and the project's `.claude`. Other users can switch off the bundled rules, which are one developer's personal examples.
3. A `Read` trigger lets a rule arrive before the agent edits a file, so library documentation reaches the agent when it opens a file that uses the library. A bundled next.jdbc rule demonstrates it.

## Goals

- Add or change a rule without editing code: drop a Markdown file in a rules directory.
- Rules in `~/.claude/jit-rules/` apply to every project; rules in `<project>/.claude/jit-rules/` apply to that project and can be committed with it.
- A user or project can disable all bundled rules, or any farther rule by id.
- A rule with the same id in a closer location replaces the farther one (project over user over bundled), so a bundled rule can be rewritten without forking.
- Preconditions, such as "nREPL must be up before brepl runs", are expressed as data through named checks.
- A rule can fire when the agent reads a file whose content matches.
- The bundled rules behave exactly as they do in 0.1.5. All existing tests and evals still pass.

## Non-goals

- Prompt keyword triggers (`UserPromptSubmit`). A likely next step, not part of this change.
- Section imports (`@docs/x.md#section`) as rule-fairy does.
- Fetching documentation from the network.
- Reading Cursor `.mdc` files or being compatible with rule-fairy's format.
- Tools other than Edit, Write, MultiEdit, Bash and Read.

## Anti-goals

- **A rule file must never run arbitrary commands.** Project rules arrive with a cloned repository, so a rule that could run a shell command would run untrusted code on the user's machine on every matching tool call. Checks are a closed set implemented in the script; a rule file only selects one and passes parameters.
- **A cloned project must not read files outside itself.** Beyond the ban on commands, a project rule can only read files inside the project (see "Project rule restriction").
- **A broken rule file must never block work.** As today, any error is written to stderr and the tool call is allowed. An invalid rule file is skipped and the other rules still fire.
- **No rule-specific code in the script.** If a bundled rule needs behaviour the format cannot express, extend the format generically (a new named check, a new trigger field), never with an `if` on a rule id.

## Rule file format

A rule is one `.md` file. The id is the file name without `.md` unless the frontmatter sets `id`. The body is the text injected (or given as the deny reason).

```markdown
---
mode: context            # context | deny-once | guard
triggers:                # the rule fires when ANY trigger matches
  - tools: [Read, Edit, Write, MultiEdit]
    globs: ["**/*.clj", "**/*.cljc", "**/*.bb"]
    content: "next\\.jdbc|clojure\\.java\\.jdbc"
inject-file: ~/.claude/skills/x/SKILL.md   # optional, see below
check:                   # required for guard, not allowed otherwise
  port-open:
    port-from:
      - flag: "-p|--port"
      - file: .nrepl-port
      - value: 1667
---
# Body text injected into the agent's context
```

### Trigger fields

All fields in one trigger must match (AND). A trigger with no field other than `tools` matches every call of those tools.

| Field | Matches against | Notes |
| --- | --- | --- |
| `tools` | the tool name | Required. Any of Edit, Write, MultiEdit, Bash, Read. |
| `globs` | the file path of Edit, Write, MultiEdit, Read | Java glob syntax, with one addition: a leading `**/` also matches zero directories (gitignore-style), so `**/*.clj` matches `foo.clj` at the project root. A file inside the project is matched by its path relative to the project directory; a file outside it by its absolute path. So `**/` patterns match anywhere, and `src/**` matches only inside the project. |
| `content` | Read: the file's current content. Edit, Write, MultiEdit: the newly written text (`content`, `new_string`, each edit's `new_string`), as the mermaid rule does today | Java regex, `find` semantics. |
| `command` | the Bash command | Java regex, `find` semantics. |
| `command-not` | the Bash command | The trigger fails if this regex is found. Used to let `brepl balance`, `--help` and so on through. |

Several triggers express OR. The mermaid rule needs it: "a `.mmd` file, or a `.md` file whose new text contains a mermaid fence".

### Modes

| Mode | Behaviour | Recorded as seen? |
| --- | --- | --- |
| `context` | Body added as `additionalContext`, once per session. | Yes |
| `deny-once` | First matching call denied with the body as the reason; the retry passes. | Yes |
| `guard` | Evaluate `check`. If it fails, deny with the body as the reason, every time. If it passes, do nothing. | No |

Every mode may be used with every tool. A `flag:` port source yields nothing outside Bash and the next source is tried.

Order within one call, as today: guards first; if any guard denies, only guard texts are returned. Otherwise deny-once rules; if any fire, only they are returned and context rules wait for the retry. Otherwise context rules. Several rules of the same kind are joined with the existing `\n---\n\n` separator.

### Named checks

The first version has one check. More can be added later in the script.

`port-open`: true when a TCP connection to 127.0.0.1 on the port succeeds within 300 ms (as today). `port-from` is an ordered list; the first source that yields a port wins:

- `flag: <regex>`: the number after this flag in the Bash command, e.g. `brepl -p 7888`.
- `file: <path>`: an integer read from this file, relative to the tool call's `cwd`.
- `value: <int>`: a fixed default.

A check exposes its values as placeholders in the body: `port-open` provides `{{port}}`.

An unknown check name makes the rule file invalid (skipped, reported on stderr).

### Body sources and placeholders

- `inject-file`: when the file exists, its content (with any YAML frontmatter stripped) is injected instead of the body; otherwise the body is the fallback. `~` expands to the home directory, and a leading `~/.claude` expands to the config directory (`$CLAUDE_CONFIG_DIR`, else `$HOME/.claude`) so sandboxed runs read their own copy. A relative path is relative to the rule file's directory. This replaces the brepl-guide special case.
- `inject-file-intro`: optional text put before the injected file's content (not before the fallback body). brepl-guide uses it for today's preamble "brepl usage guide (the brepl skill, injected on your first brepl call this session):".
- `JIT_CONTEXT_BREPL_SKILL` is removed: the generic `CLAUDE_CONFIG_DIR` resolution covers the sandbox case, and the test that used it points `CLAUDE_CONFIG_DIR` at a temp directory instead.
- `{{rules-dir}}` is replaced with the directory that holds the rule file, so a rule can point at a config file next to it (the markdown rule's lint config).
- Check placeholders such as `{{port}}`.

## Rule locations, override and disabling

| Location | Path |
| --- | --- |
| bundled | `<plugin>/rules/` (`JIT_CONTEXT_DIR` still overrides it) |
| user | `<config-dir>/jit-rules/`, where config-dir is `$CLAUDE_CONFIG_DIR`, else `$HOME/.claude` |
| project | `<project>/.claude/jit-rules/`, where project is `$CLAUDE_PROJECT_DIR` when set, else the hook input's `cwd` |

Only `*.md` files directly in each directory are rules. Other files (such as `.markdownlint-cli2.jsonc`) are ignored.

One model for everything: **bundled, then user, then project; the closer layer wins.** Rules from all three locations are merged by id. A closer layer replaces a farther rule with the same id entirely (no field merging), and can disable any farther rule. All three layers follow the same rules.

Disabling uses an EDN file next to each rules directory: `<config-dir>/jit-context.edn` and `<project>/.claude/jit-context.edn`:

```clojure
{:disable-bundled true           ; drop every bundled rule
 :disable ["markdown" "mermaid"]} ; drop these ids from every farther layer
```

The user file can disable bundled rules; the project file can disable bundled and user rules. Disabling an id does not affect a rule with that id defined in the same or a closer layer.

### Project rule restriction

Rules in `<project>/.claude/jit-rules/` may come from a repository cloned from a stranger. One limit applies, and only to them: `inject-file` and `port-from` `file:` must resolve (after following symlinks) to a path inside the project directory. Otherwise the rule file is invalid: skipped, reported on stderr.

Nothing else is restricted. A project could already neutralise a user rule by overriding its id, so limiting what it may disable would add complexity without adding safety. A project rule's body is text from the repository, like the project's own CLAUDE.md, which Claude Code already loads.

## Read trigger

- `hooks/hooks.json`: the PreToolUse matcher becomes `Edit|Write|MultiEdit|Bash|Read`.
- For Read, the script reads only the first 8 KB of the file named by `file_path`, whatever the file's size, and matches `content` triggers against that head. A missing or unreadable file makes `content` triggers fail for that call (glob-only triggers still can). Offset and limit in the Read input are ignored.
- Why the head: libraries are declared in the `ns` form's `:require`, at the top of the file. In the author's repositories, 512 of 1,091 Clojure files exceed 8 KB, so skipping large files would lose half of them; of the 7 files that mention `next.jdbc` or `clojure.java.jdbc`, 6 do so within the first 8 KB and the seventh only in a test string. Reading a fixed head keeps the cost constant for any file size (reading and matching a 780 KB file took 16 ms, against 40-50 ms for the whole hook).
- Consequence: a `content` trigger on Read cannot see text past the first 8 KB. Content triggers on Edit, Write and MultiEdit still match the whole written text.
- Read the head as bytes and decode as UTF-8; a multi-byte character cut at the boundary must not cause an error.
- Read only matters to rules whose triggers list `Read`. When no loaded rule lists Read, the script returns before reading the file.

Why this gives docs before the edit: Claude Code requires a Read before an Edit of an existing file, so a rule triggered by Read arrives with the Read result, before the first edit. A new file created with Write still gets the rule after the write, through the Write trigger.

Cost: each Read now starts one `bb` process (about 40-50 ms today).

## Bundled rules after the change

Each existing rule becomes a rule file with the same id, the same text and the same behaviour:

| Rule | Mode | Trigger as data |
| --- | --- | --- |
| `clojure-edit` | context | Edit/Write/MultiEdit, globs `**/*.clj` `**/*.cljc` `**/*.cljs` `**/*.bb` |
| `decisions` | deny-once | Edit/Write/MultiEdit, glob `**/docs/decisions.md` |
| `markdown` | context | Edit/Write/MultiEdit, glob `**/*.md` |
| `mermaid` | context | trigger 1: glob `**/*.mmd`; trigger 2: glob `**/*.md` and content matching a mermaid fence |
| `brepl-guide` | context | Bash, `command` = today's `brepl-call` regex, `command-not` = today's offline-subcommand regex; `inject-file: ~/.claude/skills/brepl/SKILL.md`, body = today's `brepl-fallback.md` |
| `nrepl-down` | guard | same Bash trigger; `check: port-open` with port-from `-p\|--port`, `.nrepl-port`, 1667; body = today's `nrepl-start.md` |
| `next-jdbc` (new) | context | Read/Edit/Write/MultiEdit, globs `**/*.clj` `**/*.cljc` `**/*.bb`, content `next\.jdbc\|clojure\.java\.jdbc` |

Extension matching must stay case-insensitive as today (`ext` lower-cases). The builder decides how: a case-insensitive glob option, or lower-casing the path before matching.

The current `brepl-fallback.md` and `nrepl-start.md` files are folded into their rule files.

### next.jdbc rule content

A short guide, 2-3 KB, aimed at the mistakes a model with older training data makes. Source: the official next.jdbc docs on cljdoc (Getting Started; Migration from clojure.java.jdbc). It must cover:

1. Use next.jdbc, not clojure.java.jdbc: no `jdbc/query`, `jdbc/insert!` from the old library, no `{:subprotocol ...}` db-spec. Prefer a datasource from `jdbc/get-datasource`.
2. Result keys are table-qualified by default (`:users/id`). For plain keys use `{:builder-fn rs/as-unqualified-lower-maps}`, or wrap the datasource with `jdbc/with-options`; options cannot be set in the db-spec.
3. `execute-one!` returns `nil` for no rows and drops extra rows silently; an UPDATE returns `{:next.jdbc/update-count n}`.
4. Nested `with-transaction` does not behave like clojure.java.jdbc; `next.jdbc.transaction/*nested-tx*` can be `:ignore` or `:prohibit`.
5. JDBC URLs need the `jdbc:` prefix.
6. Joins with unqualified keys collide; alias columns in SQL.

Plus a few short correct examples (`execute!`, `execute-one!`, `next.jdbc.sql/insert!`, `with-transaction`). The builder verifies each claim against the current next.jdbc docs before writing it.

## Unchanged behaviour

Session records (marker files, per-agent directories, reset on compact/clear, 7-day cleanup), logging to `jit-context.jsonl`, config-dir resolution and the "errors never block" rule stay as they are. The log line keeps its fields; `rules` holds the fired ids.

## Constraints

- Babashka only, no new dependencies. `clj-yaml` is built into bb (verified: `clj-yaml.core/parse-string` works).
- Hook latency should stay near today's 40-50 ms for calls that match nothing. Load and parse rule files on each call (the hook is a fresh process); keep it cheap.
- A rule file that fails to parse or validate (unknown mode, unknown check, guard without check, missing `tools`, bad regex or glob) is skipped with a message on stderr naming the file and the reason; it is not fatal.
- Follow the repo's checks before calling it done: `bb test`, `bb lint`, `claude plugin validate . --strict`, markdownlint on changed Markdown.
- Each design choice gets an entry in `docs/decisions.md` in its existing Before/Decision/Reason format: rules as data; named checks only; Read trigger.

## Tests and evals

- All existing tests in `tests/test_jit_context.bb` keep their assertions. The test helpers change so every test runs with `CLAUDE_CONFIG_DIR` and `CLAUDE_PROJECT_DIR` set to temp directories, so the developer's own `~/.claude` rules and config never affect the suite. Tests that use `JIT_CONTEXT_BREPL_SKILL` or fixture rules move to the new mechanisms.
- New tests at least for: project `inject-file` outside the project rejected; project `:disable` of a user rule; glob `**/*.clj` matching a root-level file; user rule loaded; project rule loaded; project overrides user overrides bundled by id; `:disable-bundled` and `:disable`; Read with matching content in the first 8 KB fires, Read with the match only after 8 KB or of a missing file does not; guard with a custom port source; invalid rule file skipped while others fire; `inject-file` fallback; `{{rules-dir}}` resolves to the rule's own directory.
- All five existing evals still score as in the README.
- Recommended, the builder's call: one eval for next.jdbc (agent asked to add a query function to a file that already requires next.jdbc; graders check it uses next.jdbc APIs and handles qualified keys).

## Docs and release

- README: rule format, locations, disabling, Read trigger, the next.jdbc example; remove the "Rules are code, not data" limitation.
- CHANGELOG entry and version bump to 0.2.0 (rule format and locations are new public surface).

## Calls made by the designer

These were not discussed with the user; they are the designer's decisions and the user may revisit them:

- Rule directory names `jit-rules/` and config file `jit-context.edn`.
- OR between triggers via a `triggers` list; AND within a trigger.
- Override by id replaces the whole rule, no field merging.
- Glob semantics: leading `**/` matches zero directories; project-relative inside the project, absolute outside.
- `inject-file-intro` field; removal of `JIT_CONTEXT_BREPL_SKILL`.
- Every mode allowed with every tool.
- Read matches only the first 8 KB (agreed with the user), regardless of offset/limit.
- next.jdbc rule also triggers on `clojure.java.jdbc`.
- Version 0.2.0.

## Left to the builder

- Internal structure of the script (one file or split namespaces).
- Exact regexes moved from code into the bundled rule files, as long as behaviour is identical.
- How case-insensitive extension matching is done.
- Whether rule files are cached between calls (not required).
