#!/usr/bin/env bash
# Scaffold for every eval case: copy the example rules into the sandbox's user
# layer (<config dir>/jit-rules/), as a user would copy them into
# ~/.claude/jit-rules/. Not the workspace's .claude/: the agent can read files
# there, which leaked the rules into the no-plugin arm.
# The scaffold gets no CLAUDE_CONFIG_DIR; on Claude Code 2.1.355 the run's
# config dir is the "config" directory next to the sandbox HOME.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
config="${CLAUDE_CONFIG_DIR:-$HOME/../config}"
mkdir -p "$config/jit-rules"
cp "$here/../examples/"*.md "$config/jit-rules/"
