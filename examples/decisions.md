---
mode: deny-once
triggers:
  - tools: [Edit, Write, MultiEdit]
    globs: ["**/docs/decisions.md"]
---
# Before writing docs/decisions.md (this edit was held back once so you see this first; retry it after reading)

- If the file already exists, read it first and match its existing entry format (a project's own CLAUDE.md may define it).
- Only when starting a new file, use:

```markdown
## YYYY-MM-DD — <short title>

Before: <what the spec or the code said or did>
Decision: <what was chosen>
Reason: <why, with the evidence: measurements, links to spikes or commits>
```

- When a later entry overrides an earlier one, add `Superseded by: YYYY-MM-DD — <title>` under the earlier entry's heading.
