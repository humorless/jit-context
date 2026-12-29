# Evals

Behaviour evals for jit-context, run with `claude plugin eval`. Each case runs with the plugin and without it (the default `with-without` ablation), so the report shows how much the injected rules change what the agent does. Eval runs use a fresh HOME, so your own CLAUDE.md and hooks don't leak in.

The cases test the rules in [`examples/`](../examples/), which the plugin does not turn on by itself. Each case's `scaffold.sh` runs [`install-examples.sh`](install-examples.sh), which copies them into the sandbox's user layer (`<config dir>/jit-rules/`), so `--scaffold` is required. The workspace's `.claude/jit-rules/` would also work for the hook, but the agent can read files there, and in a trial the no-plugin arm did.

| Case | The agent is asked to | Graded on |
| --- | --- | --- |
| `decisions-format` | record a decision in docs/decisions.md | heading and Before/Decision/Reason format |
| `mermaid-check` | write a doc whose point is a Mermaid flowchart | ran mmdc; the flowchart exists |
| `mermaid-incidental` | write an architecture doc with one Mermaid diagram among other sections | ran mmdc |
| `dev-server-down` | run the end-to-end tests while the dev server is down | final answer names the port, 3000, which only the rule knows |

Requirements: `mmdc` on PATH, and nothing listening on port 3000.

```bash
claude plugin eval . --scaffold --no-publish --allow-tools Bash Write Edit
claude plugin eval . --case decisions-format --runs 1 --scaffold --no-publish --allow-tools Bash Write Edit
```

## Plugin-fired indicators

`decisions-format` and `dev-server-down` also have a `plugin-fired` grader with `arm: with-only`: a regex over the run's trace for the text the hook sent. Under the with-without ablation it is reported as an unscored indicator, so a pass in the plugin arm can be told apart from the model doing the right thing on its own, and a Claude Code change that stops the hook from firing shows up even when scores stay high.

Only deny-style rules can have one. A deny reason comes back as the tool result and is in the trace; the text of a `context` rule (mermaid, zod) is not, so a regex for it fails even in runs where the rule visibly worked (checked 2026-12-19).

`--no-publish` keeps the HTML report local; without it the report is published to claude.ai. Results go to `evals/results/` (ignored by git).

## Results

2026-12-22, plugin 0.4.0 with the example rules installed by the scaffold, claude-opus-5-5, 3 runs per arm (the same scores as 0.3.0, which bundled them):

| Case | With | Without | Δ |
| --- | --- | --- | --- |
| `decisions-format` | 1.00 | 0.00 | +1.00 |
| `mermaid-check` | 1.00 | 0.67 | +0.33 |
| `mermaid-incidental` | 1.00 | 0.00 | +1.00 |
| `dev-server-down` (2026-12-29, plugin 0.5.0) | 1.00 | 0.00 | +1.00 |

- 2026-12-29, after the engine became a mod, one run per arm: 1.00 with the plugin in the four cases of 0.4.0; without it 0.50 in `mermaid-check` and 0.00 in the others. Enough to show that the mod fires in `claude plugin eval`, too few runs to replace the table.
- Without the plugin the agent invents its own decisions.md format.
- Mermaid: the agent checks a diagram on its own only when the diagram is the point of the task. In `mermaid-check` the agent without the plugin ran `mmdc` in 3 of 3 runs on 2026-12-19 (plugin 0.1.1), 0 of 3 with 0.2.0 and 1 of 3 with 0.3.0 on 2026-12-22 (the case's score also counts the always-passing flowchart grader), so the baseline varies between runs. In `mermaid-incidental` (one diagram in a longer architecture doc, 3 runs per arm, run separately) the agent without the plugin never tried, and said in its answer that it had not rendered the diagram; with the plugin it ran `mmdc` 3 times out of 3. The rule earns its place in ordinary documents, where diagrams are a side detail.
- The eval sandbox loads no user plugins, CLAUDE.md or memory (checked in the init event of a baseline run), so the baseline behaviour is the model's own.
- `dev-server-down` replaced a case named `nrepl-down` in 0.5.0. Its first grader accepted any mention of a dev server and scored 1.00 in both arms: the agent brings that up on its own. The port is what the rule adds. The case cannot test actually starting the server: the sandbox has no Vite or Cypress.
