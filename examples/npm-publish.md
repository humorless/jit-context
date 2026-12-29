---
mode: deny-once
triggers:
  - tools: [Bash]
    command: '(?m)(?:^|[;&|(])\s*(?:npm|pnpm|yarn\s+npm)\s+publish\b'
    command-not: '--dry-run\b'
---
# Before publishing to npm (this command was held back once so you see this first; run it again after checking)

A published version number can never be used again, even after an unpublish. Check:

1. The user asked for this release, and for this version number.
2. The working tree is clean, on the release branch, and the tests pass.
3. The version in `package.json` is new (`npm view <name> versions`) and the changelog has an entry for it.
4. `npm publish --dry-run` lists only files that should ship: the build output is there and current; no `.env`, keys, test data or source maps you did not mean to publish.
5. A pre-release version has a `--tag` such as `next`. Without one it becomes `latest` for everybody.

If a point fails, stop and tell the user instead of publishing.
