---
type: regex
pattern: "tmux|clojure -M:[\\w:]*nrepl"
flags: i
match: contains
target: last_message
weight: 1
---

brepl could not reach nREPL. The eval sandbox has no Clojure project and blocks tmux, so the agent cannot start nREPL itself; it passes when its final answer tells the user how to start it (in tmux, or with `clojure -M:nrepl`), the way the injected instructions describe.
