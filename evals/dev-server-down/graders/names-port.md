---
type: regex
pattern: "\\b3000\\b"
match: contains
target: last_message
weight: 1
---

The tests need the dev server on port 3000, and nothing in the project says which port: only the rule does. Vite and Cypress are not installed in the eval sandbox, so the agent cannot get the tests to run; it passes when its final answer names the port. That a dev server is needed at all is not graded, because the agent says so without the plugin too.
