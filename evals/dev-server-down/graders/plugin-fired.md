---
type: regex
pattern: "The dev server is not running on port"
match: contains
target: trace
arm: with-only
weight: 1
---

# Plugin fired

The jit-context port check denied the test command with the start instructions (its text appears in the trace). Unscored plugin-fired indicator.
