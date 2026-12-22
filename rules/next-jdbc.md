---
mode: context
triggers:
  - tools: [Read, Edit, Write, MultiEdit]
    globs: ["**/*.clj", "**/*.cljc", "**/*.bb"]
    content: 'next\.jdbc|clojure\.java\.jdbc'
---
# next.jdbc (injected because this file uses next.jdbc or clojure.java.jdbc)

next.jdbc replaced clojure.java.jdbc, and older examples are more common. Write next.jdbc code:

1. **Do not mix in clojure.java.jdbc.** `jdbc/execute!` replaces `query` and `db-do-commands`; use `next.jdbc.sql/insert!` and friends for the helpers. A db-spec uses `:dbtype` and `:dbname`, not `:subprotocol`. Create a datasource once with `jdbc/get-datasource` and pass it around.
2. **Result keys are table-qualified by default** (`:users/id`, in the case the database returns; H2 gives `:USERS/ID`). For plain lower-case keys pass `{:builder-fn rs/as-unqualified-lower-maps}` (`next.jdbc.result-set`). Default options cannot go in the db-spec: wrap the datasource with `jdbc/with-options`.
3. **`execute-one!`** returns `nil` for no rows and only the first row otherwise. A statement with no result set returns `{:next.jdbc/update-count n}`; add `{:return-keys true}` to get generated keys from an INSERT.
4. **Nested `with-transaction`** differs from clojure.java.jdbc. `next.jdbc.transaction/*nested-tx*` is `:allow` by default (nested calls overlap); `:ignore` gives the clojure.java.jdbc behaviour (only the outermost counts); `:prohibit` throws. Inside the body use the bound `tx`, not the datasource: a datasource opens a separate connection.
5. **JDBC URLs need the `jdbc:` prefix**; clojure.java.jdbc let you omit it.
6. **Joins with unqualified keys collide** on same-named columns. Alias them in SQL (`AS`), or keep the default qualified keys.

```clojure
(ns example
  (:require [next.jdbc :as jdbc]
            [next.jdbc.result-set :as rs]
            [next.jdbc.sql :as sql]))

(def ds (jdbc/get-datasource {:dbtype "postgresql" :dbname "app"}))

(jdbc/execute! ds ["SELECT id, name FROM users WHERE active = ?" true])
;; => [#:users{:id 1, :name "Ada"}]

(jdbc/execute-one! ds ["SELECT * FROM users WHERE id = ?" 1]
                   {:builder-fn rs/as-unqualified-lower-maps})
;; => {:id 1, :name "Ada", ...} or nil

(sql/insert! ds :users {:name "Bob"}) ; table is a keyword

(jdbc/with-transaction [tx ds]
  (jdbc/execute! tx ["UPDATE accounts SET balance = balance - ? WHERE id = ?" 10 1])
  (jdbc/execute! tx ["UPDATE accounts SET balance = balance + ? WHERE id = ?" 10 2]))
```

Checked against the next.jdbc 1.4.72 docs on cljdoc.
