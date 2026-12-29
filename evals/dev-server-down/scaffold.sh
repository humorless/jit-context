#!/usr/bin/env bash
# A project whose tools are not installed: neither the tests nor the dev server
# can run, so only the final answer is graded.
set -euo pipefail
"$(dirname "${BASH_SOURCE[0]}")/../install-examples.sh"
printf '%s\n' '{ "name": "shop", "private": true, "scripts": { "dev": "vite", "e2e": "cypress run" } }' > package.json
