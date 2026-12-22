---
mode: context
triggers:
  - tools: [Bash]
    command: '(?m)(?:^|[;&|(]|\$\()\s*brepl(?:\s|$)'
    command-not: '(?m)(?:^|[;&|(]|\$\()\s*brepl\s+(?:balance|hook|--help|-h|--version)\b'
inject-file: ~/.claude/skills/brepl/SKILL.md
inject-file-intro: "brepl usage guide (the brepl skill, injected on your first brepl call this session):\n\n"
---
# brepl usage (injected on your first brepl call this session)

Evaluate Clojure with the heredoc pattern, which avoids shell quoting problems:

```bash
brepl <<'EOF'
(require '[myapp.core] :reload)
(myapp.core/some-function "test" 123)
EOF
```

- Quote the delimiter (`<<'EOF'`) so the shell does not expand variables.
- `brepl -f src/myapp/core.clj` loads a whole file.
- `brepl balance <file>` fixes unbalanced brackets.
