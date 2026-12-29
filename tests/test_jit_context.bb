#!/usr/bin/env bb
;; Tests for jit_context.bb: run the hook as a subprocess and feed it simulated hook JSON.
;; Run: bb test (or bb tests/test_jit_context.bb)
(ns test-jit-context
  (:require [babashka.fs :as fs]
            [babashka.process :as p]
            [cheshire.core :as json]
            [clojure.string :as str]
            [clojure.test :refer [deftest is testing run-tests]]))

(def hook (str (fs/path (fs/parent (fs/parent (fs/absolutize *file*))) "scripts" "jit_context.bb")))
(def state-dir (str (fs/create-temp-dir {:prefix "jit-test"})))
(def log-file (str (fs/path state-dir "log" "jit-context.jsonl")))
;; Every run gets its own config and project dirs, so the developer's own
;; ~/.claude rules and settings never reach the suite.
(def config-dir (str (fs/create-temp-dir {:prefix "jit-cfg"})))
(def project-dir (str (fs/create-temp-dir {:prefix "jit-proj"})))
(def plugin-rules-dir (str (fs/path (fs/parent (fs/parent (fs/absolutize *file*))) "rules")))
(def fixture-rules-dir (str (fs/path (fs/parent (fs/absolutize *file*)) "fixtures" "rules")))
(def example-rules-dir (str (fs/path (fs/parent (fs/parent (fs/absolutize *file*))) "examples")))

;; The engine tests run against the bundled rules, the example rules (which a
;; user copies into ~/.claude/jit-rules/ in real use) and fixture rules that are
;; path-only and so live in Claude Code's own .claude/rules/ in real use.
(def bundled-dir
  (let [dir (str (fs/create-temp-dir {:prefix "jit-bundled"}))]
    (fs/copy-tree plugin-rules-dir dir)
    (fs/copy-tree example-rules-dir dir)
    (fs/copy-tree fixture-rules-dir dir)
    dir))

(def isolated-env {"JIT_CONTEXT_DIR" bundled-dir
                   "JIT_CONTEXT_STATE_DIR" state-dir
                   "JIT_CONTEXT_LOG" log-file
                   "CLAUDE_CONFIG_DIR" config-dir
                   "CLAUDE_PROJECT_DIR" project-dir})

(defn write-rule!
  "Writes <dir>/<name>.md, creating dir."
  [dir rule-name content]
  (fs/create-dirs dir)
  (spit (str (fs/path dir (str rule-name ".md"))) content))

(defn bundled-copy
  "A temp copy of the bundled rules dir, for fixture rules passed as JIT_CONTEXT_DIR."
  []
  (let [dir (str (fs/create-temp-dir {:prefix "jit-rules"}))]
    (fs/copy-tree bundled-dir dir)
    dir))

(defn log-lines []
  (if (fs/exists? log-file)
    (map #(json/parse-string % true) (str/split-lines (slurp log-file)))
    []))

(defn run-hook-env [env event]
  (let [{:keys [out exit]} (p/shell {:in (json/generate-string event)
                                     :out :string
                                     :extra-env (merge isolated-env env)}
                                    "bb" hook)]
    (is (zero? exit))
    (when-not (str/blank? out) (:hookSpecificOutput (json/parse-string out true)))))

(defn run-hook [event] (run-hook-env {} event))

(defn pre [sid tool input]
  (run-hook {:hook_event_name "PreToolUse" :session_id sid :cwd "/tmp"
             :tool_name tool :tool_input input}))

(defn pre-in-agent [sid agent-id tool input]
  (run-hook {:hook_event_name "PreToolUse" :session_id sid :cwd "/tmp"
             :agent_id agent-id :agent_type "general-purpose"
             :tool_name tool :tool_input input}))

(deftest clojure-edit-injects-once-per-session
  (let [first-call (pre "test-inject-once" "Edit" {:file_path "/p/src/a.clj" :new_string "(ns a)"})
        second-call (pre "test-inject-once" "Edit" {:file_path "/p/src/b.clj" :new_string "(ns b)"})]
    (is (str/includes? (:additionalContext first-call) "clj-kondo"))
    (is (nil? (:permissionDecision first-call)))
    (is (nil? second-call))))

(deftest unrelated-files-inject-nothing
  (is (nil? (pre "test-unrelated-file" "Write" {:file_path "/p/x.txt" :content "hi"}))))

(deftest markdown-and-mermaid-fire-together
  (let [out (pre "test-md-and-mermaid" "Write" {:file_path "/p/doc.md"
                               :content (str "# T\n\n" (apply str (repeat 3 (char 96))) "mermaid\nflowchart LR\n")})]
    (is (str/includes? (:additionalContext out) "markdownlint-cli2"))
    (is (str/includes? (:additionalContext out) "mmdc"))))

(deftest mermaid-fires-later-when-first-md-edit-had-none
  (pre "test-mermaid-later" "Write" {:file_path "/p/a.md" :content "# A\n"})
  (let [out (pre "test-mermaid-later" "Edit" {:file_path "/p/a.md" :new_string (str (apply str (repeat 3 (char 96))) "mermaid\n")})]
    (is (str/includes? (:additionalContext out) "mmdc"))
    (is (not (str/includes? (:additionalContext out) "markdownlint-cli2")))))

(deftest decisions-denied-once-then-allowed
  (let [first-call (pre "test-decisions-deny-once" "Write" {:file_path "/p/docs/decisions.md" :content "## x"})
        retry (pre "test-decisions-deny-once" "Write" {:file_path "/p/docs/decisions.md" :content "## x"})]
    (is (= "deny" (:permissionDecision first-call)))
    (is (str/includes? (:permissionDecisionReason first-call) "Superseded by"))
    (testing "retry passes; markdown rule still applies"
      (is (nil? (:permissionDecision retry)))
      (is (str/includes? (:additionalContext retry) "markdownlint-cli2")))))

(deftest writing-readme-denied-once-then-allowed
  (let [write-readme #(pre "test-writing-readme" "Write" {:file_path "/p/README.md" :content "# x"})
        first-call (write-readme)
        retry (write-readme)]
    (is (= "deny" (:permissionDecision first-call)))
    (is (str/includes? (:permissionDecisionReason first-call) "Order for a new README"))
    (is (nil? (:permissionDecision retry)))))

(deftest brepl-denied-while-nrepl-down
  (let [out (pre "test-nrepl-down" "Bash" {:command "brepl -p 1 '(+ 1 2)'"})
        again (pre "test-nrepl-down" "Bash" {:command "brepl -p 1 '(+ 1 2)'"})]
    (is (= "deny" (:permissionDecision out)))
    (is (str/includes? (:permissionDecisionReason out) "port 1"))
    (is (= "deny" (:permissionDecision again)) "keeps denying while down")))

(deftest brepl-guide-injected-when-nrepl-up
  (with-open [server (java.net.ServerSocket. 0)]
    (let [port (.getLocalPort server)
          out (pre "test-brepl-guide" "Bash" {:command (str "brepl -p " port " <<'EOF'\n(+ 1 2)\nEOF")})
          again (pre "test-brepl-guide" "Bash" {:command (str "brepl -p " port " '(inc 1)'")})]
      (is (str/includes? (:additionalContext out) "heredoc"))
      (is (nil? again)))))

(deftest brepl-offline-subcommands-and-mentions-pass
  (is (nil? (pre "test-brepl-offline" "Bash" {:command "brepl balance src/a.clj"})))
  (is (nil? (pre "test-brepl-offline" "Bash" {:command "rg brepl README.md"}))))

(deftest compaction-resets-state
  (pre "test-compaction" "Edit" {:file_path "/p/a.clj" :new_string "x"})
  (run-hook {:hook_event_name "SessionStart" :session_id "test-compaction" :source "compact"})
  (is (some? (pre "test-compaction" "Edit" {:file_path "/p/a.clj" :new_string "x"}))))

(deftest every-trigger-is-logged
  (let [before (count (log-lines))]
    (pre "test-logging" "Edit" {:file_path "/p/src/a.clj" :new_string "x"})
    (pre "test-logging" "Edit" {:file_path "/p/src/b.clj" :new_string "x"})
    (pre "test-logging" "Bash" {:command "brepl -p 1 '(+ 1 2)'"})
    (pre "test-logging" "Write" {:file_path "/p/x.txt" :content "hi"})
    (let [new-lines (drop before (log-lines))]
      (is (= 2 (count new-lines)) "silent calls are not logged")
      (is (= {:rules ["clojure-edit"] :mode "context" :target "/p/src/a.clj" :tool "Edit" :session_id "test-logging"}
             (select-keys (first new-lines) [:rules :mode :target :tool :session_id])))
      (is (= {:rules ["nrepl-down"] :mode "deny"}
             (select-keys (second new-lines) [:rules :mode])))
      (is (string? (:ts (first new-lines)))))))

(deftest subagents-keep-their-own-record
  (testing "a subagent shares the session_id but has its own context"
    (is (some? (pre "test-subagent-record" "Edit" {:file_path "/p/a.clj" :new_string "x"})))
    (let [in-agent (pre-in-agent "test-subagent-record" "agent-1" "Edit" {:file_path "/p/a.clj" :new_string "x"})]
      (is (str/includes? (str (:additionalContext in-agent)) "Clojure conventions")))
    (is (nil? (pre-in-agent "test-subagent-record" "agent-1" "Edit" {:file_path "/p/b.clj" :new_string "x"})))
    (is (some? (pre-in-agent "test-subagent-record" "agent-2" "Edit" {:file_path "/p/a.clj" :new_string "x"})))
    (is (nil? (pre "test-subagent-record" "Edit" {:file_path "/p/c.clj" :new_string "x"})) "main session record unchanged"))
  (testing "log records which agent triggered"
    (is (= {:agent_id "agent-2" :agent_type "general-purpose"}
           (select-keys (last (log-lines)) [:agent_id :agent_type])))))

(deftest parallel-calls-inject-once-without-errors
  (testing "an agent often issues several tool calls at once"
    (let [n 24
          event (fn [i] {:hook_event_name "PreToolUse" :session_id "test-parallel-calls" :cwd "/tmp"
                         :tool_name "Edit"
                         :tool_input {:file_path (str "/p/src/f" i ".clj") :new_string "x"}})
          procs (doall (for [i (range n)]
                         (p/process {:in (json/generate-string (event i))
                                     :out :string :err :string
                                     :extra-env isolated-env}
                                    "bb" hook)))
          results (map deref procs)
          injected (filter #(str/includes? (:out %) "Clojure conventions") results)]
      (is (every? #(zero? (:exit %)) results))
      (is (every? #(str/blank? (:err %)) results) "no hook errors")
      (is (= 1 (count injected)) "injected exactly once")
      (is (= #{"clojure-edit"}
             (set (map (comp str fs/file-name) (fs/list-dir (fs/path state-dir "test-parallel-calls")))))
          "one marker file per injected rule"))))

(defn run-hook-bare
  "Runs the hook with only the given HOME / CLAUDE_CONFIG_DIR, no JIT_CONTEXT_* overrides."
  [env event]
  (let [{:keys [out exit]} (p/shell {:in (json/generate-string event)
                                     :out :string
                                     :extra-env (merge {"JIT_CONTEXT_STATE_DIR" ""
                                                        "JIT_CONTEXT_LOG" ""
                                                        "CLAUDE_CONFIG_DIR" ""
                                                        "JIT_CONTEXT_DIR" bundled-dir
                                                        "CLAUDE_PROJECT_DIR" (str (fs/create-temp-dir {:prefix "jit-proj"}))}
                                                       env)}
                                    "bb" hook)]
    (is (zero? exit))
    out))

(deftest sandboxed-runs-stay-in-their-own-config-dir
  (let [clj-edit {:hook_event_name "PreToolUse" :session_id "test-sandbox-home" :cwd "/tmp"
                  :tool_name "Edit" :tool_input {:file_path "/p/a.clj" :new_string "x"}}]
    (testing "HOME is honoured (Babashka's user.home ignores it)"
      (let [home (str (fs/create-temp-dir {:prefix "jit-home"}))]
        (run-hook-bare {"HOME" home} clj-edit)
        (is (fs/exists? (fs/path home ".claude" "state" "jit-context" "test-sandbox-home" "clojure-edit")))
        (is (fs/exists? (fs/path home ".claude" "logs" "jit-context.jsonl")))
        (fs/delete-tree home)))
    (testing "CLAUDE_CONFIG_DIR wins over HOME"
      (let [home (str (fs/create-temp-dir {:prefix "jit-home"}))
            cfg (str (fs/create-temp-dir {:prefix "jit-cfg"}))]
        (run-hook-bare {"HOME" home "CLAUDE_CONFIG_DIR" cfg} clj-edit)
        (is (fs/exists? (fs/path cfg "state" "jit-context" "test-sandbox-home" "clojure-edit")))
        (is (not (fs/exists? (fs/path home ".claude"))))
        (fs/delete-tree home)
        (fs/delete-tree cfg)))))

(deftest bad-input-never-blocks
  (let [{:keys [exit out]} (p/shell {:in "not json" :out :string :err :string :continue true} "bb" hook)]
    (is (zero? exit))
    (is (str/blank? out))))

;; ---- rule files as data ----

(defn run-hook-full
  "Runs the hook and returns {:exit :ctx :err}, ctx being the parsed hookSpecificOutput."
  [env event]
  (let [{:keys [out err exit]} (p/shell {:in (json/generate-string event)
                                         :out :string :err :string :continue true
                                         :extra-env (merge isolated-env env)}
                                        "bb" hook)]
    {:exit exit
     :err err
     :ctx (when-not (str/blank? out) (:hookSpecificOutput (json/parse-string out true)))}))

(defn write-event [sid path]
  {:hook_event_name "PreToolUse" :session_id sid :cwd "/tmp"
   :tool_name "Write" :tool_input {:file_path path :content "x"}})

(def hello-rule
  "---\nmode: context\ntriggers:\n  - tools: [Write]\n    globs: [\"**/*.txt\"]\n---\nHello rule\n")

(deftest fixture-rule-file-fires
  (let [dir (bundled-copy)]
    (write-rule! dir "hello" hello-rule)
    (is (= "Hello rule\n"
           (:additionalContext (run-hook-env {"JIT_CONTEXT_DIR" dir}
                                             (write-event "test-fixture-rule" "/p/x.txt")))))))

(deftest crlf-and-bom-frontmatter-parse
  (let [dir (bundled-copy)]
    (write-rule! dir "hello" (str (char 0xFEFF) (str/replace hello-rule "\n" "\r\n")))
    (is (str/includes? (str (:additionalContext (run-hook-env {"JIT_CONTEXT_DIR" dir}
                                                              (write-event "test-crlf-bom" "/p/x.txt"))))
                       "Hello rule"))))

(deftest scalar-tools-accepted
  (let [dir (bundled-copy)]
    (write-rule! dir "hello" (str/replace hello-rule "[Write]" "Write"))
    (is (str/includes? (str (:additionalContext (run-hook-env {"JIT_CONTEXT_DIR" dir}
                                                              (write-event "test-scalar-tools" "/p/x.txt"))))
                       "Hello rule"))))

(deftest invalid-rule-skipped-others-fire
  (let [dir (bundled-copy)]
    (write-rule! dir "bad" (str/replace hello-rule "mode: context" "mode: nope"))
    (let [{:keys [exit ctx err]} (run-hook-full {"JIT_CONTEXT_DIR" dir}
                                                {:hook_event_name "PreToolUse" :session_id "test-invalid-rule" :cwd "/tmp"
                                                 :tool_name "Edit" :tool_input {:file_path "/p/a.clj" :new_string "x"}})]
      (is (zero? exit))
      (is (str/includes? (str (:additionalContext ctx)) "Clojure conventions"))
      (is (str/includes? err "bad.md")))))

;; Regression pins for the glob and inject-file rewrites: they pass on 0.1.5 too.
(deftest glob-matches-root-level-and-spaces
  (is (str/includes? (str (:additionalContext (pre "test-glob-root" "Edit"
                                                   {:file_path (str (fs/path project-dir "foo.clj")) :new_string "x"})))
                     "Clojure conventions"))
  (is (str/includes? (str (:additionalContext (pre "test-glob-spaces" "Write"
                                                   {:file_path "/p/my docs/決定.md" :content "# x\n"})))
                     "markdownlint-cli2")))

(defn brepl-event [sid port]
  {:hook_event_name "PreToolUse" :session_id sid :cwd "/tmp"
   :tool_name "Bash" :tool_input {:command (str "brepl -p " port " '(inc 1)'")}})

(deftest inject-file-falls-back-to-body
  (with-open [server (java.net.ServerSocket. 0)]
    (is (str/includes? (str (:additionalContext (run-hook (brepl-event "test-inject-fallback" (.getLocalPort server)))))
                       "heredoc pattern"))))

(deftest inject-file-used-when-present
  (with-open [server (java.net.ServerSocket. 0)]
    (let [cfg (str (fs/create-temp-dir {:prefix "jit-cfg"}))
          skill (fs/path cfg "skills" "brepl" "SKILL.md")]
      (fs/create-dirs (fs/parent skill))
      (spit (str skill) "---\nname: brepl\n---\nSKILL BODY\n")
      (let [ctx (:additionalContext (run-hook-env {"CLAUDE_CONFIG_DIR" cfg}
                                                  (brepl-event "test-inject-present" (.getLocalPort server))))]
        (is (str/starts-with? ctx "brepl usage guide (the brepl skill, injected on your first brepl call this session):\n\nSKILL BODY"))
        (is (not (str/includes? ctx "name: brepl"))))
      (fs/delete-tree cfg))))

;; ---- guard rules ----

(deftest guard-rule-from-data
  (let [dir (bundled-copy)
        event {:hook_event_name "PreToolUse" :session_id "test-guard-data" :cwd "/tmp"
               :tool_name "Bash" :tool_input {:command "probe now"}}]
    (write-rule! dir "probe-down"
                 (str "---\nmode: guard\ntriggers:\n  - tools: [Bash]\n    command: '^probe'\n"
                      "check:\n  port-open:\n    port-from:\n      - value: 1\n---\ndown on {{port}}\n"))
    (dotimes [_ 2]
      (let [out (run-hook-env {"JIT_CONTEXT_DIR" dir} event)]
        (is (= "deny" (:permissionDecision out)))
        (is (= "down on 1\n" (:permissionDecisionReason out)))))))

(deftest guard-uses-port-file-from-cwd
  (with-open [server (java.net.ServerSocket. 0)]
    (let [cwd (str (fs/create-temp-dir {:prefix "jit-cwd"}))]
      (spit (str (fs/path cwd ".nrepl-port")) (str (.getLocalPort server)))
      (is (not= "deny" (:permissionDecision
                        (run-hook {:hook_event_name "PreToolUse" :session_id "test-guard-port-file" :cwd cwd
                                   :tool_name "Bash" :tool_input {:command "brepl '(+ 1 2)'"}}))))
      (fs/delete-tree cwd))))

;; ---- layers ----

(defn with-dirs
  "Calls (f cfg proj) with a fresh config dir and project dir, then deletes them."
  [f]
  (let [cfg (str (fs/create-temp-dir {:prefix "jit-cfg"}))
        proj (str (fs/create-temp-dir {:prefix "jit-proj"}))]
    (try (f cfg proj)
         (finally (fs/delete-tree cfg) (fs/delete-tree proj)))))

(defn user-rules [cfg] (fs/path cfg "jit-rules"))
(defn project-rules [proj] (fs/path proj ".claude" "jit-rules"))

(defn hook-in [cfg proj event]
  (run-hook-full {"CLAUDE_CONFIG_DIR" cfg "CLAUDE_PROJECT_DIR" proj} event))

(def md-rule-body
  "---\nmode: context\ntriggers:\n  - tools: [Write]\n    globs: [\"**/*.md\"]\n---\n")

(deftest user-rule-file-fires
  (with-dirs
    (fn [cfg proj]
      (write-rule! (user-rules cfg) "hello" hello-rule)
      (is (= "Hello rule\n" (get-in (hook-in cfg proj (write-event "test-user-rule" "/p/x.txt"))
                                     [:ctx :additionalContext]))))))

(deftest project-overrides-user-overrides-bundled
  (with-dirs
    (fn [cfg proj]
      (write-rule! (user-rules cfg) "markdown" (str md-rule-body "USER MD\n"))
      (is (= "USER MD\n" (get-in (hook-in cfg proj (write-event "test-override-1" "/p/a.md"))
                                  [:ctx :additionalContext])))
      (write-rule! (project-rules proj) "markdown" (str md-rule-body "PROJECT MD\n"))
      (is (= "PROJECT MD\n" (get-in (hook-in cfg proj (write-event "test-override-2" "/p/a.md"))
                                     [:ctx :additionalContext]))))))

(deftest user-config-disables-bundled
  (with-dirs
    (fn [cfg proj]
      (spit (str (fs/path cfg "jit-context.edn")) "{:disable-bundled true}")
      (is (nil? (:ctx (hook-in cfg proj {:hook_event_name "PreToolUse" :session_id "test-disable-bundled" :cwd "/tmp"
                                         :tool_name "Edit" :tool_input {:file_path "/p/a.clj" :new_string "x"}})))))))

(deftest project-config-disables-user-rule
  (with-dirs
    (fn [cfg proj]
      (write-rule! (user-rules cfg) "hello" hello-rule)
      (fs/create-dirs (fs/path proj ".claude"))
      (spit (str (fs/path proj ".claude" "jit-context.edn")) "{:disable [\"hello\"]}")
      (is (nil? (:ctx (hook-in cfg proj (write-event "test-disable-user" "/p/x.txt"))))))))

(deftest invalid-closer-rule-keeps-farther-one
  (with-dirs
    (fn [cfg proj]
      (write-rule! (project-rules proj) "markdown" "---\nmode: nope\n---\nbroken\n")
      (let [{:keys [ctx err]} (hook-in cfg proj (write-event "test-invalid-closer" "/p/a.md"))]
        (is (str/includes? (str (:additionalContext ctx)) "markdownlint-cli2"))
        (is (str/includes? err "markdown.md"))))))

(deftest project-inject-file-outside-rejected
  (with-dirs
    (fn [cfg proj]
      (write-rule! (project-rules proj) "hello" (str/replace hello-rule "mode: context" "mode: context\ninject-file: ~/x"))
      (let [{:keys [ctx err]} (hook-in cfg proj (write-event "test-inject-outside" "/p/x.txt"))]
        (is (nil? ctx))
        (is (str/includes? err "hello.md"))))))

(deftest project-inject-file-inside-allowed
  (with-dirs
    (fn [cfg proj]
      (write-rule! (project-rules proj) "hello"
                   (str/replace hello-rule "mode: context" "mode: context\ninject-file: ../../docs/notes.md"))
      (fs/create-dirs (fs/path proj "docs"))
      (spit (str (fs/path proj "docs" "notes.md")) "NOTES\n")
      (is (= "NOTES\n" (get-in (hook-in cfg proj (write-event "test-inject-inside" "/p/x.txt"))
                                [:ctx :additionalContext]))))))

;; ---- Read trigger ----

(def jdbc-read-rule
  "---\nmode: context\ntriggers:\n  - tools: [Read]\n    content: 'next\\.jdbc'\n---\nJDBC DOCS\n")

(defn read-event [sid path]
  {:hook_event_name "PreToolUse" :session_id sid :cwd "/tmp"
   :tool_name "Read" :tool_input {:file_path (str path)}})

(deftest read-fires-on-head-match
  (with-dirs
    (fn [cfg proj]
      (write-rule! (project-rules proj) "jdbc" jdbc-read-rule)
      (let [f (fs/path proj "src" "a.clj")]
        (fs/create-dirs (fs/parent f))
        (spit (str f) "(ns a (:require [next.jdbc :as jdbc]))\n")
        ;; the bundled next-jdbc rule fires too; the fixture rule sorts first
        (is (str/starts-with? (str (get-in (hook-in cfg proj (read-event "test-read-head" f))
                                           [:ctx :additionalContext]))
                              "JDBC DOCS\n"))))))

(deftest read-ignores-match-after-8k
  (with-dirs
    (fn [cfg proj]
      (write-rule! (project-rules proj) "jdbc" jdbc-read-rule)
      (let [f (fs/path proj "a.clj")]
        (spit (str f) (str (apply str (repeat 9000 ";")) "\n(require '[next.jdbc])\n"))
        (is (nil? (:ctx (hook-in cfg proj (read-event "test-read-after-8k" f)))))))))

(deftest read-odd-files-stay-quiet
  (with-dirs
    (fn [cfg proj]
      (write-rule! (project-rules proj) "jdbc" jdbc-read-rule)
      (let [binary (fs/path proj "blob.bin")
            boundary (fs/path proj "cut.clj")]
        (with-open [out (java.io.FileOutputStream. (str binary))]
          (.write out (byte-array (map unchecked-byte (range 256)))))
        ;; a 3-byte character starting at byte 8191 is cut by the 8 KB head
        (spit (str boundary) (str (apply str (repeat 8191 "a")) "決 next.jdbc"))
        (doseq [[i path] (map-indexed vector [(fs/path proj "missing.clj") (fs/path proj "src") binary boundary])]
          (fs/create-dirs (fs/path proj "src"))
          (let [{:keys [exit err ctx]} (hook-in cfg proj (read-event (str "test-read-odd-" i) path))]
            (is (zero? exit))
            (is (str/blank? err) (str path))
            (is (nil? ctx) (str path))))))))

;; Regression pin: glob-only Read triggers need no file content.
(deftest read-glob-only-rule-fires-without-head
  (with-dirs
    (fn [cfg proj]
      (write-rule! (project-rules proj) "sql"
                   "---\nmode: context\ntriggers:\n  - tools: [Read]\n    globs: ['**/*.sql']\n---\nSQL RULE\n")
      (is (= "SQL RULE\n" (get-in (hook-in cfg proj (read-event "test-read-glob" "/p/missing.sql"))
                                   [:ctx :additionalContext]))))))

;; ---- bundled next.jdbc rule ----

(deftest next-jdbc-rule-on-read-and-write
  (let [f (fs/path project-dir "src" "db.clj")]
    (fs/create-dirs (fs/parent f))
    (spit (str f) "(ns db (:require [next.jdbc :as jdbc]))\n")
    (is (str/includes? (str (:additionalContext (pre "test-next-jdbc" "Read" {:file_path (str f)})))
                       "as-unqualified-lower-maps"))
    (is (str/includes? (str (:additionalContext (pre "test-next-jdbc-2" "Write"
                                                     {:file_path "/p/x.clj" :content "(require '[clojure.java.jdbc])"})))
                       "next.jdbc"))
    (fs/delete-tree (fs/path project-dir "src"))))

;; ---- final review fixes ----

(deftest unsafe-rule-ids-are-skipped
  (fs/delete-if-exists (fs/path (fs/parent state-dir) "escaped"))
  (with-dirs
    (fn [cfg proj]
      (write-rule! (project-rules proj) "escape" (str/replace hello-rule "mode: context" "mode: context\nid: \"../../escaped\""))
      (write-rule! (project-rules proj) "nested" (str/replace hello-rule "mode: context" "mode: context\nid: \"a/b\""))
      (write-rule! (project-rules proj) "fine" (str/replace hello-rule "Hello rule" "Fine rule"))
      (let [{:keys [exit ctx err]} (hook-in cfg proj (write-event "test-unsafe-ids" "/p/x.txt"))]
        (is (zero? exit))
        (is (= "Fine rule\n" (:additionalContext ctx)))
        (is (str/includes? err "escape.md"))
        (is (str/includes? err "nested.md"))
        (is (not (fs/exists? (fs/path (fs/parent state-dir) "escaped"))))))))

(deftest disable-accepts-scalar-and-keywords
  (doseq [[i cfg-text] (map-indexed vector ["{:disable \"clojure-edit\"}" "{:disable [:clojure-edit]}"])]
    (with-dirs
      (fn [cfg proj]
        (spit (str (fs/path cfg "jit-context.edn")) cfg-text)
        (is (nil? (:ctx (hook-in cfg proj {:hook_event_name "PreToolUse" :session_id (str "test-disable-shape-" i) :cwd "/tmp"
                                           :tool_name "Edit" :tool_input {:file_path "/p/a.clj" :new_string "x"}})))
            cfg-text)))))

;; ---- regex time limit ----

(deftest slow-regex-times-out-and-others-fire
  (with-dirs
    (fn [cfg proj]
      ;; Java memoizes plain nested quantifiers, but a backreference defeats that:
      ;; (a*)*\1b backtracks exponentially on a run of a's with no b
      (write-rule! (project-rules proj) "slow"
                   "---\nmode: context\ntriggers:\n  - tools: [Write]\n    content: '(a*)*\\1b'\n---\nSLOW RULE\n")
      (write-rule! (project-rules proj) "fast"
                   "---\nmode: context\ntriggers:\n  - tools: [Write]\n    globs: ['**/*.txt']\n---\nFAST RULE\n")
      (let [event {:hook_event_name "PreToolUse" :session_id "test-slow-regex" :cwd "/tmp"
                   :tool_name "Write" :tool_input {:file_path "/p/x.txt" :content (apply str (repeat 30 "a"))}}
            proc (p/process {:in (json/generate-string event) :out :string :err :string
                             :extra-env (merge isolated-env {"CLAUDE_CONFIG_DIR" cfg "CLAUDE_PROJECT_DIR" proj})}
                            "bb" hook)
            result (deref proc 10000 nil)]
        (when-not result (p/destroy-tree proc))
        (is (some? result) "the hook finishes within 10 s")
        (when result
          (is (zero? (:exit result)))
          (is (str/includes? (:out result) "FAST RULE"))
          (is (not (str/includes? (:out result) "SLOW RULE")))
          (is (str/includes? (:err result) "slow.md")))))))

(deftest symlinked-rules-dir-is-followed
  (let [real (str (fs/create-temp-dir {:prefix "jit-real"}))
        cfg (str (fs/create-temp-dir {:prefix "jit-cfg-link"}))]
    (write-rule! real "linked"
                 "---\nmode: context\ntriggers:\n  - tools: [Write]\n    globs: [\"**/*.txt\"]\n---\nLINKED RULE\n")
    (fs/create-sym-link (fs/path cfg "jit-rules") real)
    (is (str/includes?
         (str (:additionalContext
               (run-hook-env {"CLAUDE_CONFIG_DIR" cfg}
                             {:hook_event_name "PreToolUse" :session_id "test-linked-dir" :cwd "/tmp"
                              :tool_name "Write" :tool_input {:file_path "/p/x.txt" :content "x"}})))
         "LINKED RULE"))))

;; ---- what the plugin ships ----

(defn- rule-ids [dir]
  (set (map #(str/replace (str (fs/file-name %)) #"\.md$" "") (fs/glob dir "*.md"))))

(deftest bundled-rules-are-only-what-native-rules-cannot-do
  (is (= #{"next-jdbc"} (rule-ids plugin-rules-dir)))
  (is (= #{"brepl-guide" "decisions" "mermaid" "nrepl-down" "writing-readme"} (rule-ids example-rules-dir)))
  (is (not (fs/exists? (fs/path plugin-rules-dir ".markdownlint-cli2.jsonc")))))

(let [{:keys [fail error]} (run-tests 'test-jit-context)]
  (run! fs/delete-tree [state-dir config-dir project-dir bundled-dir])
  (System/exit (if (zero? (+ fail error)) 0 1)))
