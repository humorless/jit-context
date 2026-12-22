#!/usr/bin/env bb
;; Just-in-time context hook (PreToolUse + SessionStart).
;;
;; Rules are not kept in CLAUDE.md for the agent to remember; the hook injects them
;; at the moment the agent is about to do the matching action:
;;   - :context   adds additionalContext next to the tool's result, once per session
;;   - :deny-once denies the first attempt with the rule as the reason, and lets the
;;                retry through (for rules the agent must know before acting)
;; Also: running brepl while nREPL is down is denied every time, with the start command.
;; SessionStart(compact|clear) clears the record, so rules come back after compaction.
;; Every trigger (inject or deny) appends one line to ~/.claude/logs/jit-context.jsonl,
;; including transcript_path, so you can check later whether the agent followed it.
;;
;; Rule text lives in rules/*.md at the plugin root (override with JIT_CONTEXT_DIR);
;; {{rules-dir}} in that text is replaced with the actual path.
;; Any exception lets the call through: a broken hook must never block work.
(ns jit-context
  (:require [babashka.classpath :as cp]
            [babashka.fs :as fs]
            [cheshire.core :as json]
            [clojure.string :as str]))

;; The plugin runs `bb <this file>` from the project directory, with no bb.edn,
;; so the rules namespace is found relative to this file.
(cp/add-classpath (str (fs/parent (fs/absolutize *file*))))
(require '[jit-context.rules :as rules])

(defn env [k] (let [v (System/getenv k)] (when-not (str/blank? v) v)))

;; Babashka's user.home ignores $HOME, so it is only the last resort. Claude Code
;; sets CLAUDE_CONFIG_DIR or HOME for sandboxed runs (e.g. claude plugin eval), and
;; those runs must not write into the real ~/.claude or read the user's skills.
(def config-dir (or (env "CLAUDE_CONFIG_DIR")
                    (some-> (env "HOME") (fs/path ".claude") str)
                    (str (fs/path (System/getProperty "user.home") ".claude"))))
(def ctx-dir (or (env "JIT_CONTEXT_DIR")
                 (str (fs/path (fs/parent (fs/parent (fs/absolutize *file*))) "rules"))))
(def state-dir (or (env "JIT_CONTEXT_STATE_DIR") (str (fs/path config-dir "state" "jit-context"))))
(def log-file (or (env "JIT_CONTEXT_LOG") (str (fs/path config-dir "logs" "jit-context.jsonl"))))
(def default-port 1667)

(defn snippet [file-name]
  (str/replace (slurp (str (fs/path ctx-dir file-name))) "{{rules-dir}}" ctx-dir))


;; ---- state ----

;; One directory per context, one empty marker file per injected rule. Creating a
;; file that must not exist yet is atomic, so when several tool calls run at once
;; exactly one of them creates the marker and injects the rule; no lock is needed.
;; Subagents share the session's session_id but have their own context. Claude Code
;; adds agent_id to calls made inside a subagent, so the directory is keyed by
;; session_id + agent_id.
(defn record-dir
  ([session-id] (record-dir session-id nil))
  ([session-id agent-id]
   (let [safe #(str/replace (str %) #"[^\w.-]" "_")]
     (str (fs/path state-dir (str (safe session-id)
                                  (when agent-id (str "__" (safe agent-id)))))))))

(defn injected? [dir id] (fs/exists? (fs/path dir (name id))))

(defn claim!
  "Creates the marker for rule id. True only for the one call that created it."
  [dir id]
  (fs/create-dirs dir)
  (try (fs/create-file (fs/path dir (name id)))
       true
       (catch java.nio.file.FileAlreadyExistsException _ false)))

;; ---- facts about the tool call ----

(defn written-text [input]
  (str (:content input) (:new_string input)
       (str/join (map :new_string (:edits input)))))

(def brepl-call #"(?m)(?:^|[;&|(]|\$\()\s*brepl(?:\s|$)")
(def brepl-offline-call #"(?m)(?:^|[;&|(]|\$\()\s*brepl\s+(?:balance|hook|--help|-h|--version)\b")

(defn needs-repl? [command]
  (boolean (and command
                (re-find brepl-call command)
                (not (re-find brepl-offline-call command)))))

(defn nrepl-port [command cwd]
  (or (some-> (re-find #"(?:-p|--port)\s+(\d+)" (str command)) second parse-long)
      (let [f (when cwd (fs/path cwd ".nrepl-port"))]
        (when (and f (fs/exists? f)) (parse-long (str/trim (slurp (str f))))))
      default-port))

(defn port-open? [port]
  (try (with-open [s (java.net.Socket.)]
         (.connect s (java.net.InetSocketAddress. "127.0.0.1" (int port)) 300)
         true)
       (catch Exception _ false)))

(def home (or (env "HOME") (System/getProperty "user.home")))

(defn project-dir [cwd] (or (env "CLAUDE_PROJECT_DIR") cwd))

(defn facts [{:keys [tool_name tool_input cwd]}]
  {:tool tool_name
   :path (:file_path tool_input)
   :text (written-text tool_input)
   :command (:command tool_input)
   :cwd cwd
   :project-dir (project-dir cwd)})

(defn load-rules []
  (rules/load-dir ctx-dir :bundled {:config-dir config-dir :home home}))

;; ---- decisions ----

(defn deny [reason]
  {:hookSpecificOutput {:hookEventName "PreToolUse"
                        :permissionDecision "deny"
                        :permissionDecisionReason reason}})

(defn context [text]
  {:hookSpecificOutput {:hookEventName "PreToolUse"
                        :additionalContext text}})

(defn pre-tool-use
  "Returns {:out output (nil means print nothing) :fired rule ids :mode}.
  Rule text is built before any marker is created, so a failure there leaves the
  rule unclaimed and it is tried again on the next call."
  [event dir]
  (let [f (facts event)]
    (if (and (= "Bash" (:tool f)) (needs-repl? (:command f))
             (not (port-open? (nrepl-port (:command f) (:cwd f)))))
      {:out (deny (str/replace (snippet "nrepl-start.txt") "{{port}}"
                               (str (nrepl-port (:command f) (:cwd f)))))
       :fired [:nrepl-down] :mode :deny}
      (let [hits (->> (load-rules)
                      (filter #(rules/matches? % f))
                      (remove #(injected? dir (:id %))))
            denies (filter #(= :deny-once (:mode %)) hits)
            ;; deny-once rules go first; context rules wait for the retry
            candidates (mapv #(assoc % :text (rules/render % {})) (if (seq denies) denies hits))
            fired (filterv #(claim! dir (:id %)) candidates)
            text (str/join "\n---\n\n" (map :text fired))]
        (cond
          (empty? fired) {}
          (seq denies) {:out (deny text) :fired (mapv :id fired) :mode :deny-once}
          :else {:out (context text) :fired (mapv :id fired) :mode :context})))))

(defn log! [event {:keys [fired mode]}]
  (let [{:keys [tool path command]} (facts event)
        target (or path (some-> command (subs 0 (min 200 (count command)))))]
    (fs/create-dirs (fs/parent log-file))
    (spit log-file
          (str (json/generate-string
                {:ts (str (java.time.Instant/now))
                 :session_id (:session_id event)
                 :agent_id (:agent_id event)
                 :agent_type (:agent_type event)
                 :transcript_path (:transcript_path event)
                 :cwd (:cwd event)
                 :tool tool
                 :target target
                 :rules (map name fired)
                 :mode (name mode)})
               "\n")
          :append true)))

(defn cleanup-old-state!
  "Deletes records (and files left by older versions) untouched for 7 days."
  []
  (when (fs/exists? state-dir)
    (let [cutoff (- (System/currentTimeMillis) (* 7 24 3600 1000))]
      (doseq [f (fs/list-dir state-dir)
              :when (< (.toMillis (fs/last-modified-time f)) cutoff)]
        (if (fs/directory? f) (fs/delete-tree f) (fs/delete-if-exists f))))))

(defn handle [event]
  (case (:hook_event_name event)
    "PreToolUse" (let [{:keys [out] :as result}
                       (pre-tool-use event (record-dir (:session_id event) (:agent_id event)))]
                   (when out
                     (try (log! event result)
                          (catch Exception e
                            (binding [*out* *err*] (println "jit-context log error:" (ex-message e))))))
                   out)
    "SessionStart" (do (when (contains? #{"compact" "clear"} (:source event))
                         (fs/delete-tree (record-dir (:session_id event))))
                       (cleanup-old-state!)
                       nil)
    nil))

(defn -main []
  (try
    (when-let [out (handle (json/parse-string (slurp *in*) true))]
      (println (json/generate-string out)))
    (catch Exception e
      (binding [*out* *err*] (println "jit-context hook error:" (ex-message e)))))
  (System/exit 0))

(when (= *file* (System/getProperty "babashka.file"))
  (-main))
