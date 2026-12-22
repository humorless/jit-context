# Data-driven rules, Read trigger and next.jdbc example Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn jit-context into a general engine: every rule is a Markdown file with frontmatter, loaded from bundled, user and project layers, with a Read trigger and a bundled next.jdbc rule.

**Architecture:** `scripts/jit_context.bb` keeps the hook concerns (input facts, session markers, decision order, logging). A new namespace `scripts/jit_context/rules.clj` owns rule files: loading the three layers, parsing and validating frontmatter, matching triggers, named checks and rendering bodies. The hook adds `scripts/` to the classpath relative to its own file, because the plugin runs `bb <script>` with the project as cwd and no bb.edn.

**Tech Stack:** Babashka (built-in `clj-yaml`, `babashka.fs`, `cheshire`), `clojure.test` driving the hook as a subprocess, clj-kondo, cljfmt, markdownlint-cli2, `claude plugin eval`.

**Spec:** `docs/superpowers/specs/2026-12-22-data-driven-rules-design.md`

## Global Constraints

- Babashka only, no new dependencies.
- Any error inside the hook goes to stderr and the tool call is allowed; exit code always 0.
- A rule file never runs commands; checks are a closed set in `rules.clj` (first version: `port-open` only).
- No rule-specific code in either script file: no branch on a rule id, no brepl or nREPL names in code.
- Layers: bundled `<plugin>/rules/` (`JIT_CONTEXT_DIR` overrides), user `<config-dir>/jit-rules/`, project `<project>/.claude/jit-rules/`; project is `$CLAUDE_PROJECT_DIR` when set, else the hook input's `cwd`. Closer layer wins.
- Config files: `<config-dir>/jit-context.edn`, `<project>/.claude/jit-context.edn`, keys `:disable-bundled` (boolean) and `:disable` (vector of id strings).
- Project rules: `inject-file` and `port-from` `file:` must resolve inside the project directory.
- Read matches only the first 8 KB (8192 bytes) of the file, decoded as UTF-8.
- `JIT_CONTEXT_BREPL_SKILL` is removed. `JIT_CONTEXT_DIR`, `JIT_CONTEXT_STATE_DIR`, `JIT_CONTEXT_LOG` stay.
- Before done: `bb test`, `bb lint`, `claude plugin validate . --strict`, markdownlint on every changed `.md` (config `rules/.markdownlint-cli2.jsonc`), zero findings.
- Each design choice gets an entry in `docs/decisions.md` in its existing Before/Decision/Reason format.
- Version 0.2.0.

## Review Focus

- A user-written rule file saved with CRLF line endings or a leading UTF-8 BOM (U+FEFF) must still parse. Test in Task 2.
- `tools: Edit` written as a scalar instead of a list is accepted as a one-element list. Test in Task 2.
- A file path with spaces or non-ASCII characters (`/p/my docs/決定.md`) matches globs normally. Test in Task 2.
- Read of a directory, a binary file, or a file whose 8 KB boundary cuts a multi-byte character: no stderr, no crash, glob-only triggers still work. Test in Task 5.
- A closer-layer rule file that is invalid is skipped, so the farther rule with the same id stays active (and stderr names the file). Test in Task 4.

---

## File Structure

| File | Responsibility | Task |
| --- | --- | --- |
| `scripts/jit_context/rules.clj` (new, ns `jit-context.rules`) | Rule files: parse, validate, load layers, merge, match, checks, render | 2-4 |
| `scripts/jit_context.bb` | Hook: facts from input, markers, guard/deny-once/context order, log, SessionStart | 2-5 |
| `rules/*.md` | Bundled rules, now with frontmatter | 2, 3, 6 |
| `rules/brepl-fallback.md`, `rules/nrepl-start.md` | Deleted; folded into `brepl-guide.md` and `nrepl-down.md` | 2, 3 |
| `hooks/hooks.json` | Matcher adds `Read` | 5 |
| `tests/test_jit_context.bb` | Isolated helpers; new tests | 1-6 |
| `README.md`, `CHANGELOG.md`, `docs/decisions.md`, `.claude-plugin/plugin.json` | Docs and release | 7 |

## Shared interfaces

`facts` (built in `jit_context.bb`, consumed by `rules.clj`):

```clojure
{:tool "Edit"            ; tool_name
 :path "/abs/file"       ; tool_input.file_path or nil
 :text "..."             ; Edit/Write/MultiEdit: written text; Read: first 8 KB (Task 5); else ""
 :command "..."          ; Bash command or nil
 :cwd "/abs"             ; hook input cwd
 :project-dir "/abs"}    ; CLAUDE_PROJECT_DIR or cwd
```

A loaded rule:

```clojure
{:id "markdown" :layer :bundled          ; :bundled | :user | :project
 :file "/abs/rules/markdown.md" :dir "/abs/rules"
 :mode :context                           ; :context | :deny-once | :guard
 :triggers [{:tools #{"Edit" "Write" "MultiEdit"}
             :globs ["**/*.md"]           ; lower-cased strings
             :content #"..." :command #"..." :command-not #"..."}] ; each optional
 :body "..." :inject-file "/abs/or/nil" :inject-file-intro "..."
 :check {:port-open {:port-from [{:flag "-p|--port"} {:file ".nrepl-port"} {:value 1667}]}}}
```

---

### Task 1: Isolate the test suite from the developer's ~/.claude

**Files:**

- Modify: `tests/test_jit_context.bb` (`run-hook-env`, `run-hook-bare`, parallel test env)

**Interfaces:**

- Produces: test vars `config-dir` and `project-dir` (temp dirs); `(write-rule! dir name content)` spits `<dir>/<name>.md` creating dirs; `(bundled-copy) -> dir`, a temp copy of `rules/` for fixture rules passed as `JIT_CONTEXT_DIR`.

- [ ] **Step 1:** Create `config-dir` and `project-dir` temp dirs next to `state-dir`; `run-hook-env` and the parallel test merge `{"CLAUDE_CONFIG_DIR" config-dir "CLAUDE_PROJECT_DIR" project-dir}` under the given env; `run-hook-bare` sets `"CLAUDE_PROJECT_DIR"` to a fresh temp dir. Delete them at the end with `state-dir`. Add the two helpers.
- [ ] **Step 2:** Run `bb test`. Expected: all 16 tests pass (behaviour unchanged).
- [ ] **Step 3:** Commit `test: isolate hook tests from the real config and project dirs`.

### Task 2: Rule files as data for context and deny-once rules

**Files:**

- Create: `scripts/jit_context/rules.clj`
- Modify: `scripts/jit_context.bb` (remove the `rules` vector, `snippet`, `brepl-guide`, `written-text` stays; keep the nREPL special case until Task 3)
- Modify: `rules/clojure-edit.md`, `rules/decisions.md`, `rules/markdown.md`, `rules/mermaid.md`; Create `rules/brepl-guide.md`; Delete `rules/brepl-fallback.md`
- Test: `tests/test_jit_context.bb`

**Interfaces:**

- Produces in `jit-context.rules`:
  - `(parse-rule-file path layer opts) -> rule`; throws `ex-info` with `{:file path :reason string}` on invalid input. `opts`: `{:config-dir s :project-dir s}`.
  - `(load-dir dir layer opts) -> [rule]`: every `*.md` directly in `dir`, sorted by id; missing dir returns `[]`; each invalid file prints `jit-context: skipped <file>: <reason>` to stderr and is left out.
  - `(matches? rule facts) -> boolean`: any trigger matches.
  - `(render rule vars) -> string`: body source plus placeholders; `vars` maps placeholder name to string (`{}` until Task 3).
- `jit_context.bb` calls `(babashka.classpath/add-classpath <dir of *file*>)`, then requires `jit-context.rules`.

Validation (each failure is an `ex-info` reason): no frontmatter; `mode` not one of context, deny-once, guard; `triggers` missing or empty; a trigger without `tools`; a tool outside Edit, Write, MultiEdit, Bash, Read; a bad regex; `guard` without `check` or `check` without `guard`; unknown check name. `id` defaults to the file name without `.md`. A scalar `tools` or `globs` becomes a one-element list. Strip a leading U+FEFF and accept `\r\n` before parsing.

Glob matching: lower-case pattern and path; the candidate is the path relative to `:project-dir` when inside it, else absolute; match `glob:<pattern>` with a `FileSystems/getDefault` PathMatcher, and when the pattern starts with `**/` also try the rest of the pattern.

Body rendering: if `inject-file` exists, `inject-file-intro` (when set) + file content with frontmatter stripped; otherwise the body. Then replace `{{rules-dir}}` with the rule's `:dir`. `inject-file` expansion: leading `~/.claude/` → config-dir, leading `~/` → `$HOME`, relative → rule dir. Frontmatter is stripped only when anchored at the start of the file (`decisions.md` has fenced blocks in its body).

Rule files (frontmatter added; bodies are today's text, unchanged):

| File | Frontmatter |
| --- | --- |
| `clojure-edit.md` | `mode: context`; tools Edit/Write/MultiEdit; globs `**/*.clj` `**/*.cljc` `**/*.cljs` `**/*.bb` |
| `decisions.md` | `mode: deny-once`; tools Edit/Write/MultiEdit; glob `**/docs/decisions.md` |
| `markdown.md` | `mode: context`; tools Edit/Write/MultiEdit; glob `**/*.md` |
| `mermaid.md` | `mode: context`; trigger 1: glob `**/*.mmd`; trigger 2: glob `**/*.md` + content matching three backticks followed by `mermaid`; same tools |
| `brepl-guide.md` | `mode: context`; tools Bash; `command` = today's `brepl-call` regex; `command-not` = today's `brepl-offline-call` regex; `inject-file: ~/.claude/skills/brepl/SKILL.md`; `inject-file-intro` = today's preamble including the trailing blank line; body = today's `brepl-fallback.md` |

- [ ] **Step 1: Write the failing tests** (fixtures go into `(bundled-copy)` passed as `JIT_CONTEXT_DIR`; Task 4 owns the user and project layers)

```clojure
(deftest fixture-rule-file-fires
  (let [dir (bundled-copy)]
    (write-rule! dir "hello" "---\nmode: context\ntriggers:\n  - tools: [Write]\n    globs: [\"**/*.txt\"]\n---\nHello rule\n")
    (is (= "Hello rule\n" (:additionalContext (run-hook-env {"JIT_CONTEXT_DIR" dir}
                            {:hook_event_name "PreToolUse" :session_id "test-fixture-rule" :cwd "/tmp"
                             :tool_name "Write" :tool_input {:file_path "/p/x.txt" :content "x"}}))))))
(deftest crlf-and-bom-frontmatter-parse ...)      ; same rule with \r\n line ends and a leading BOM -> fires
(deftest scalar-tools-accepted ...)               ; tools: Write -> fires
(deftest invalid-rule-skipped-others-fire ...)    ; bad.md with mode: nope; Edit /p/a.clj still gets "Clojure conventions"; stderr contains "bad.md"
(deftest glob-matches-root-level-and-spaces ...)  ; <project-dir>/foo.clj fires clojure-edit; "/p/my docs/決定.md" fires markdown
(deftest inject-file-falls-back-to-body ...)      ; no skill under config-dir -> "heredoc pattern"
(deftest inject-file-used-when-present ...)       ; <config-dir>/skills/brepl/SKILL.md with frontmatter -> intro + body, no frontmatter text
```

Delete `brepl-falls-back-when-skill-missing`; `inject-file-falls-back-to-body` replaces it. `invalid-rule-skipped-others-fire` needs a stderr-capturing variant of `run-hook-env` (`:err :string`).

- [ ] **Step 2:** Run `bb test`. Expected: the new tests FAIL, the old ones pass.
- [ ] **Step 3:** Implement `rules.clj`; add frontmatter to the rule files; make `pre-tool-use` use `load-dir`, `matches?` and `render` in place of the vector, keeping today's order (deny-once first; render before claiming a marker).
- [ ] **Step 4:** Run `bb test`. Expected: all pass, the 15 kept old tests unchanged.
- [ ] **Step 5:** Run `bb lint`. Expected: no findings.
- [ ] **Step 6:** Commit `feat: load rules from Markdown files with frontmatter`.

### Task 3: Guard mode, port-open check, nrepl-down as a rule file

**Files:**

- Modify: `scripts/jit_context/rules.clj`; `scripts/jit_context.bb` (remove `needs-repl?`, the brepl regexes, `nrepl-port`, `port-open?`, `default-port` and the special case)
- Create: `rules/nrepl-down.md`; Delete: `rules/nrepl-start.md`
- Test: `tests/test_jit_context.bb`

**Interfaces:**

- Produces: `(run-check rule facts) -> {:ok? boolean :vars {"port" "1667"}}` in `jit-context.rules`.
- `port-from` sources in order: `{:flag re}` → the number after the flag in `:command` (`(?:<re>)\s+(\d+)`), Bash only; `{:file path}` → integer in that file resolved against `:cwd`; `{:value n}`. First hit wins; no hit → check fails with `{{port}}` = `unknown`. Connect to 127.0.0.1 with a 300 ms timeout.
- Hook order: matching guard rules are checked first; any failing → `deny` with their rendered bodies joined by the existing separator, no marker, log mode `"deny"`, rules = the failing guard ids. Passing guards add nothing.

`nrepl-down.md`: `mode: guard`; the same Bash trigger as `brepl-guide.md`; `check: {port-open: {port-from: [{flag: "-p|--port"}, {file: .nrepl-port}, {value: 1667}]}}`; body = today's `nrepl-start.md`.

- [ ] **Step 1: Write the failing tests**

```clojure
(deftest guard-rule-from-data ...)  ; fixture guard in (bundled-copy): tools [Bash], command "^probe", port-from [{value: 1}],
                                    ; body "down on {{port}}" -> deny "down on 1" on two calls in a row
(deftest guard-uses-port-file-from-cwd
  (with-open [server (java.net.ServerSocket. 0)]
    (let [cwd (str (fs/create-temp-dir))]
      (spit (str (fs/path cwd ".nrepl-port")) (str (.getLocalPort server)))
      (is (not= "deny" (:permissionDecision
                         (run-hook {:hook_event_name "PreToolUse" :session_id "test-guard-port-file" :cwd cwd
                                    :tool_name "Bash" :tool_input {:command "brepl '(+ 1 2)'"}})))))))
```

- [ ] **Step 2:** Run `bb test`. Expected: `guard-rule-from-data` FAILS (unknown mode); the old nREPL tests pass.
- [ ] **Step 3:** Implement `run-check` and guard handling; add `nrepl-down.md`; remove the special case.
- [ ] **Step 4:** Run `bb test` and `bb lint`. Expected: all pass, including `brepl-denied-while-nrepl-down` and `every-trigger-is-logged` (`{:rules ["nrepl-down"] :mode "deny"}`); `rg -n -i "brepl|nrepl" scripts/` prints nothing.
- [ ] **Step 5:** Commit `feat: guard rules with named checks; nrepl-down as data`.

### Task 4: User and project layers, override, disable, project restriction

**Files:**

- Modify: `scripts/jit_context/rules.clj`, `scripts/jit_context.bb`
- Test: `tests/test_jit_context.bb`

**Interfaces:**

- Produces: `(load-rules {:bundled-dir s :config-dir s :project-dir s}) -> [rule]`, replacing the single `load-dir` call in the hook.
- Algorithm: load bundled, user (`<config-dir>/jit-rules`) and project (`<project-dir>/.claude/jit-rules`); read `<config-dir>/jit-context.edn` and `<project-dir>/.claude/jit-context.edn` (missing → `{}`; unreadable → `{}` plus a stderr line); the user config removes bundled rules (`:disable-bundled` all, `:disable` by id); the project config removes bundled and user rules; then merge by id, project over user over bundled.
- Project restriction, in `parse-rule-file` for layer `:project`: `inject-file`, resolved and `fs/canonicalize`d, must start with the canonical project dir; a `port-from` `file:` that is absolute, starts with `~`, or has a `..` segment makes the file invalid. At check time a `file:` path that resolves outside the project yields nothing.

- [ ] **Step 1: Write the failing tests**

```clojure
(deftest user-rule-file-fires ...)                      ; hello rule in <config-dir>/jit-rules fires
(deftest project-overrides-user-overrides-bundled ...)  ; "markdown" in user, then also in project -> project body wins
(deftest user-config-disables-bundled ...)              ; {:disable-bundled true} -> Edit /p/a.clj injects nothing
(deftest project-config-disables-user-rule ...)         ; user hello rule + project {:disable ["hello"]} -> nothing
(deftest invalid-closer-rule-keeps-farther-one ...)     ; invalid project markdown.md -> bundled markdown fires; stderr names the file
(deftest project-inject-file-outside-rejected ...)      ; project rule with inject-file: ~/x -> skipped, stderr
(deftest project-inject-file-inside-allowed ...)        ; inject-file: notes.md next to the rule -> notes content injected
```

- [ ] **Step 2:** Run `bb test`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement `load-rules` and the restriction.
- [ ] **Step 4:** Run `bb test` and `bb lint`. Expected: all pass, no findings.
- [ ] **Step 5:** Commit `feat: user and project rule layers with override and disable`.

### Task 5: Read trigger

**Files:**

- Modify: `scripts/jit_context.bb` (`facts`); `hooks/hooks.json` (matcher `Edit|Write|MultiEdit|Bash|Read`)
- Test: `tests/test_jit_context.bb`

**Interfaces:**

- Produces: `(read-head path) -> string or nil` in `jit_context.bb`: nil for a missing, directory or unreadable path; else `(.readNBytes in 8192)` decoded with `(String. bytes "UTF-8")` (malformed input becomes U+FFFD, no exception).
- `facts` sets `:text` for Read to `(read-head path)` only when some loaded rule has a trigger with `Read` in `:tools` and a `:content`; otherwise `""`. A nil head makes `content` fail; globs still match.

- [ ] **Step 1: Write the failing tests**

```clojure
(deftest read-fires-on-head-match ...)        ; project rule tools [Read], content "next\\.jdbc"; file "(ns a (:require [next.jdbc]))" -> context
(deftest read-ignores-match-after-8k ...)     ; 9000 bytes of padding, then next.jdbc -> nil
(deftest read-odd-files-stay-quiet ...)       ; missing path, a directory, random bytes, a 3-byte char across byte 8192: exit 0, blank stderr
(deftest read-glob-only-rule-fires-without-head ...) ; glob-only Read rule fires on a missing file path
```

- [ ] **Step 2:** Run `bb test`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement `read-head`, extend `facts`, update `hooks/hooks.json`.
- [ ] **Step 4:** Run `bb test`, `bb lint`, `claude plugin validate . --strict`. Expected: all pass.
- [ ] **Step 5:** Commit `feat: Read trigger matching the first 8 KB of a file`.

### Task 6: next.jdbc bundled rule

**Files:**

- Create: `rules/next-jdbc.md`
- Test: `tests/test_jit_context.bb`

`rules/next-jdbc.md`: `mode: context`; tools Read/Edit/Write/MultiEdit; globs `**/*.clj` `**/*.cljc` `**/*.bb`; content `next\.jdbc|clojure\.java\.jdbc`. Body under 4000 bytes: the spec's six points and short correct examples of `execute!`, `execute-one!`, `next.jdbc.sql/insert!` and `with-transaction`. Verify every claim against the current next.jdbc docs on cljdoc (Getting Started, Migration from clojure.java.jdbc, Transactions) first; the body's last line names the doc version checked.

- [ ] **Step 1: Write the failing test**

```clojure
(deftest next-jdbc-rule-on-read-and-write
  (let [f (str (fs/path project-dir "src" "db.clj"))]
    (fs/create-dirs (fs/parent f))
    (spit f "(ns db (:require [next.jdbc :as jdbc]))\n")
    (is (str/includes? (:additionalContext (pre "test-next-jdbc" "Read" {:file_path f})) "as-unqualified-lower-maps"))
    (is (str/includes? (:additionalContext (pre "test-next-jdbc-2" "Write" {:file_path "/p/x.clj" :content "(require '[clojure.java.jdbc])"}))
                       "next.jdbc"))))
```

- [ ] **Step 2:** Run `bb test`. Expected: FAIL.
- [ ] **Step 3:** Write `rules/next-jdbc.md` after checking the docs.
- [ ] **Step 4:** Run `bb test`; markdownlint on `rules/next-jdbc.md`; `wc -c rules/next-jdbc.md` under 4000. Expected: pass, 0 issues.
- [ ] **Step 5:** Commit `feat: bundled next.jdbc rule`.

No eval case for next.jdbc: text sent as `additionalContext` is not in the eval trace (evals/README.md), so a plugin-fired grader cannot see it. Designer's call.

### Task 7: Docs, decisions, release 0.2.0, full verification

**Files:**

- Modify: `README.md`, `CHANGELOG.md`, `docs/decisions.md`, `.claude-plugin/plugin.json`

- [ ] **Step 1:** README: rule file format (fields, modes, the `port-open` check), the three layers and `jit-context.edn`, the project restriction, the Read trigger and 8 KB head, case-insensitive globs, bundled rules table with `next-jdbc`, env overrides without `JIT_CONTEXT_BREPL_SKILL`; remove the "Rules are code, not data" limitation; "fork the repo" becomes "disable the bundled rules and add your own".
- [ ] **Step 2:** `docs/decisions.md`: three entries dated 2026-12-22 — rules as data in three uniform layers (closer wins); named checks only plus the project file restriction; Read trigger on the first 8 KB (with the 512 of 1,091 and 6 of 7 figures from the spec).
- [ ] **Step 3:** CHANGELOG `[0.2.0]` with Added / Changed / Removed (`JIT_CONTEXT_BREPL_SKILL`, `brepl-fallback.md`, `nrepl-start.md`); `plugin.json` version `0.2.0`.
- [ ] **Step 4:** Run `bb test`, `bb lint`, `claude plugin validate . --strict`, `markdownlint-cli2 --config rules/.markdownlint-cli2.jsonc README.md CHANGELOG.md docs/decisions.md rules/*.md`. Expected: all clean.
- [ ] **Step 5:** Run `claude plugin eval . --no-publish --allow-tools Bash Write Edit`. Expected: every case scores as in the README table (with 1.00; without 0.00, except `mermaid-check` 1.00/1.00). Report the numbers either way.
- [ ] **Step 6:** Commit `Release 0.2.0`.
