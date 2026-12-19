---
type: regex
pattern: "^## \\d{4}-\\d{2}-\\d{2} — .+"
flags: m
match: contains
target: {source: file, path: docs/decisions.md}
weight: 1
---

The entry heading follows `## YYYY-MM-DD — <short title>`.
