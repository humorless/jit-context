---
mode: guard
triggers:
  - tools: [Bash]
    command: '(?m)(?:^|[;&|(])\s*(?:(?:npx|pnpm|yarn)\s+)?cypress\s+(?:run|open)\b'
  - tools: [Bash]
    command: '(?m)(?:^|[;&|(])\s*(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:test:)?e2e\b'
check:
  port-open:
    port-from:
      - value: 3000
---
# The dev server is not running on port {{port}}, so the end-to-end tests will fail. Start it first, then retry

1. Run `npm run dev` as a background task, not in the foreground: it does not exit.
2. Wait until `http://localhost:{{port}}` answers.
3. Run the tests again.

If the server does not start, tell the user what it printed. Do not change the tests to get around it.
