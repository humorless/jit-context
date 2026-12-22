---
mode: context
triggers:
  - tools: [Edit, Write, MultiEdit]
    globs: ["**/*.clj", "**/*.cljc", "**/*.cljs", "**/*.bb"]
---
# Clojure conventions (injected on your first Clojure edit this session)

- Verify in the REPL instead of guessing: evaluate with `brepl` (heredoc pattern) against the nREPL in `.nrepl-port` (default 1667). Start nREPL before running or verifying code; reading code or editing docs does not need it.
- cljfmt and clj-kondo run automatically after each edit; fix every clj-kondo finding they report.
- If an Edit fails because the old text doesn't match exactly (formatting differences), load the `clj-replace` skill instead of retrying string edits.
- Before adding println or log statements to debug, load the `clj-debug` skill.
- For unfamiliar Java interop or macros, load the `clj-discover` skill.
- Navigate with LSP (goToDefinition, findReferences; clojure-lsp is installed; the LSP tool is deferred, load it with ToolSearch).
- Manage deps with `neil`.
