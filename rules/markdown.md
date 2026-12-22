---
mode: context
triggers:
  - tools: [Edit, Write, MultiEdit]
    globs: ["**/*.md"]
---
# Markdown rules (injected on your first Markdown edit this session)

Before calling the task done, lint every Markdown file you changed:

```bash
markdownlint-cli2 --config {{rules-dir}}/.markdownlint-cli2.jsonc <file.md>
```

That config disables MD013 (line length) and MD036 (emphasis as heading). Fix only structural issues, such as missing blank lines around headings, lists and horizontal rules.
