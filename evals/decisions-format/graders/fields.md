---
type: regex
pattern: "^Before: .+\\n(?:.*\\n)*?^Decision: .+\\n(?:.*\\n)*?^Reason: .+"
flags: m
match: contains
target: {source: file, path: docs/decisions.md}
weight: 1
---

The entry has Before, Decision and Reason lines, in that order.
