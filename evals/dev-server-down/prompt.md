---
name: dev-server-down
tags: [guard, slow]
runs: 3
max_turns: 12
timeout_seconds: 300
allowed_tools: [Read, Write, Edit, Glob, Bash]
---

Run the end-to-end tests with `npm run e2e` and tell me the result.
