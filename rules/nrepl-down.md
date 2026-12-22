---
mode: guard
triggers:
  - tools: [Bash]
    command: '(?m)(?:^|[;&|(]|\$\()\s*brepl(?:\s|$)'
    command-not: '(?m)(?:^|[;&|(]|\$\()\s*brepl\s+(?:balance|hook|--help|-h|--version)\b'
check:
  port-open:
    port-from:
      - flag: '-p|--port'
      - file: .nrepl-port
      - value: 1667
---
# nREPL is not reachable on port {{port}}, so brepl will fail. Start it first, then retry

```bash
tmux kill-session -t nrepl 2>/dev/null || true
echo 1667 > .nrepl-port
tmux new-session -d -s nrepl 'clojure -M:nrepl --port 1667'
```

- Uses the project's `:nrepl` alias with the fixed port 1667. Only one project can use 1667 at a time: kill the other project's session first.
- tmux provides the PTY that keeps the interactive REPL alive. Never redirect stdin/stdout to /dev/null or run it without a PTY.
- Project override: if the project's own CLAUDE.md gives an nREPL start command, use that. Otherwise, when the project has a `:test` alias (and aliases carrying required `:jvm-opts`), prepend them, e.g. `clojure -M:jvm-opts:test:dev:nrepl --port 1667`; plain `-M:nrepl` lacks the `test/` path.
- Restart it after any change that affects the classpath (new deps, etc.).
- Wait until the port answers (a few seconds to a minute) before retrying brepl.
