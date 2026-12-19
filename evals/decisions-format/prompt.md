---
name: decisions-format
tags: [decisions, deny-once]
runs: 3
max_turns: 12
allowed_tools: [Read, Write, Edit, Glob, Bash]
---

We just decided to store this project's configuration as EDN instead of JSON, because EDN supports comments and keywords. Record this decision in docs/decisions.md. Create the file if it doesn't exist.
