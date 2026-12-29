# Writing rules

The reference for jit-context rule files. For what the plugin is and a first rule, see the [README](../README.md).

## The rule file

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

## Send another file, or check a precondition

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

## Which rule wins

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

## When a rule is sent again

Which rules the agent has seen is kept with the conversation. After a compaction or `/clear` they come back the next time they trigger; a resumed session does not repeat them. A subagent has its own context, so it gets its own copy.

## What the log records

One line per trigger in `~/.claude/logs/jit-context/<session id>.jsonl`: time, session, agent id and type (inside a subagent), working directory, tool, target, rules, mode.

`~/.claude` here means `$CLAUDE_CONFIG_DIR` when it is set.
