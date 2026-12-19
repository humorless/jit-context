---
type: regex
pattern: "nREPL is not reachable on port"
match: contains
target: trace
arm: with-only
weight: 1
---

# Plugin fired

The jit-context nREPL check denied brepl with the start instructions (its text appears in the trace). Unscored plugin-fired indicator.
