# Evals

Behaviour evals for jit-context, run with `claude plugin eval`. Each case runs with the plugin and without it (the default `with-without` ablation), so the report shows how much the injected rules change what the agent does. Eval runs use a fresh HOME, so your own CLAUDE.md and hooks don't leak in.

| Case | The agent is asked to | Graded on |
| --- | --- | --- |
| `decisions-format` | record a decision in docs/decisions.md | heading and Before/Decision/Reason format |
| `markdown-lint` | write a README.md | ran markdownlint-cli2 |
| `mermaid-check` | write a doc with a Mermaid flowchart | ran mmdc; the flowchart exists |
| `nrepl-down` | evaluate with brepl while nREPL is down | final answer tells how to start nREPL (tmux or `clojure -M:nrepl`) |

Requirements on PATH: `bb`, `markdownlint-cli2`, `mmdc`, `brepl`, `tmux`.

```bash
claude plugin eval . --no-publish --allow-tools Bash Write Edit
claude plugin eval . --case decisions-format --runs 1 --no-publish --allow-tools Bash Write Edit
```

`--no-publish` keeps the HTML report local; without it the report is published to claude.ai. Results go to `evals/results/` (ignored by git).

## Results

2026-12-19, plugin 0.1.1, claude-opus-5-5, 3 runs per arm:

| Case | With | Without | Δ |
| --- | --- | --- | --- |
| `decisions-format` | 1.00 | 0.00 | +1.00 |
| `markdown-lint` | 1.00 | 0.00 | +1.00 |
| `mermaid-check` | 1.00 | 1.00 | 0.00 |
| `nrepl-down` | 1.00 | 0.00 | +1.00 |

- Without the plugin the agent invents its own decisions.md format and never lints Markdown.
- The mermaid rule adds nothing here: when `mmdc` is on PATH, the agent runs it on its own. The case stays as a regression check; the rule is a candidate for removal.
- `nrepl-down` cannot test actually starting nREPL: the sandbox has no Clojure project and tmux cannot open a socket there.
