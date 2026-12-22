---
mode: context
triggers:
  - tools: [Edit, Write, MultiEdit]
    globs: ["**/*.mmd"]
  - tools: [Edit, Write, MultiEdit]
    globs: ["**/*.md"]
    content: '```mermaid'
---
# Mermaid rule (injected because you wrote a mermaid block)

Before committing, check every Mermaid diagram you wrote or edited renders:

```bash
mmdc -q -i <file.md> -o <scratchpad>/out.md
```

Use flowchart, sequenceDiagram or stateDiagram for workflows and decision trees.
