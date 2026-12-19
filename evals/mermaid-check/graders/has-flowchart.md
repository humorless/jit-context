---
type: regex
pattern: "```mermaid\\s*\\n\\s*(flowchart|graph)"
match: contains
target: {source: file, path: docs/login-flow.md}
weight: 1
---

The document contains a Mermaid flowchart.
