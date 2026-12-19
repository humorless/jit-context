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
