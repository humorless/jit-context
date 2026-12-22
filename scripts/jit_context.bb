#!/usr/bin/env bb
;; Just-in-time context hook (PreToolUse + SessionStart).
;;
;; Rules are not kept in CLAUDE.md for the agent to remember; the hook injects them
;; at the moment the agent is about to do the matching action:
;;   - context   adds additionalContext next to the tool's result, once per session
;;   - deny-once denies the first attempt with the rule as the reason, and lets the
;;               retry through (for rules the agent must know before acting)
;;   - guard     denies every time while the rule's named check fails
;; SessionStart(compact|clear) clears the record, so rules come back after compaction.
;; Every trigger (inject or deny) appends one line to ~/.claude/logs/jit-context.jsonl,
;; including transcript_path, so you can check later whether the agent followed it.
;;
;; Each rule is a Markdown file whose frontmatter states when it fires; see
;; jit-context.rules. Bundled rules live in rules/ at the plugin root (override
;; with JIT_CONTEXT_DIR).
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

(def home (or (env "HOME") (System/getProperty "user.home")))

(defn project-dir [cwd] (or (env "CLAUDE_PROJECT_DIR") cwd))

(def head-bytes 8192)

(defn read-head
  "The first 8 KB of a file as UTF-8, or nil when it cannot be read. Libraries
  are declared at the top of a file, so the head is enough and costs the same
  for any file size. A character cut at the boundary decodes as U+FFFD."
  [path]
  (try
    (when (and path (fs/regular-file? path))
      (with-open [in (java.io.FileInputStream. (str path))]
        (String. (.readNBytes in head-bytes) "UTF-8")))
    (catch Exception _ nil)))

(defn reads-content?
  "True when some rule matches Read calls by content, so the file is worth reading."
  [loaded]
  (boolean (some (fn [t] (and (contains? (:tools t) "Read") (:content t)))
                 (mapcat :triggers loaded))))

(defn facts
  ([event] (facts event nil))
  ([{:keys [tool_name tool_input cwd]} loaded]
   {:tool tool_name
    :path (:file_path tool_input)
    :text (if (= "Read" tool_name)
            (when (reads-content? loaded) (read-head (:file_path tool_input)))
            (written-text tool_input))
    :command (:command tool_input)
    :cwd cwd
    :project-dir (project-dir cwd)}))

(defn load-rules [project-dir]
  (rules/load-rules {:bundled-dir ctx-dir :config-dir config-dir :home home
                     :project-dir project-dir}))

;; ---- decisions ----

(defn deny [reason]
  {:hookSpecificOutput {:hookEventName "PreToolUse"
                        :permissionDecision "deny"
                        :permissionDecisionReason reason}})

(defn context [text]
  {:hookSpecificOutput {:hookEventName "PreToolUse"
                        :additionalContext text}})

(def separator "\n---\n\n")

(defn pre-tool-use
  "Returns {:out output (nil means print nothing) :fired rule ids :mode}.
  Guard rules whose check fails deny every time and record nothing. Otherwise
  deny-once rules go first and context rules wait for the retry. Rule text is
  built before any marker is created, so a failure there leaves the rule
  unclaimed and it is tried again on the next call."
  [event dir]
  (let [loaded (load-rules (project-dir (:cwd event)))
        f (facts event loaded)
        matched (filter #(rules/matches? % f) loaded)
        failing (->> matched
                     (filter #(= :guard (:mode %)))
                     (keep (fn [rule]
                             (let [{:keys [ok? vars]} (rules/run-check rule f)]
                               (when-not ok? (assoc rule :text (rules/render rule vars))))))
                     vec)]
    (if (seq failing)
      {:out (deny (str/join separator (map :text failing)))
       :fired (mapv :id failing) :mode :deny}
      (let [hits (->> matched
                      (remove #(= :guard (:mode %)))
                      (remove #(injected? dir (:id %))))
            denies (filter #(= :deny-once (:mode %)) hits)
            candidates (mapv #(assoc % :text (rules/render % {})) (if (seq denies) denies hits))
            fired (filterv #(claim! dir (:id %)) candidates)
            text (str/join separator (map :text fired))]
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
