import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { marketplaceMigrations } from "../db/marketplace-migrations.mjs";

export function sqliteD1(filename = ":memory:", { migrate = true } = {}) {
  const sqlite = new DatabaseSync(filename);
  for (const migration of migrate ? marketplaceMigrations : [])
    sqlite.exec(
      readFileSync(new URL("../db/" + migration, import.meta.url), "utf8"),
    );
  // Match workerd D1, including trigger writes (node:sqlite run().changes excludes them).
  const counter = sqlite.prepare("SELECT total_changes() AS n");
  function statement(sql, values = []) {
    function execute() {
      const before = counter.get().n;
      sqlite.prepare(sql).run(...values);
      return { success: true, meta: { changes: counter.get().n - before } };
    }
    return {
      bind: (...next) => statement(sql, next),
      async first() {
        return sqlite.prepare(sql).get(...values) || null;
      },
      async all() {
        return { results: sqlite.prepare(sql).all(...values) };
      },
      async run() { return execute(); },
      execute,
    };
  }
  return {
    prepare: (sql) => statement(sql),
    async batch(statements) {
      sqlite.exec("BEGIN IMMEDIATE");
      try {
        const result = statements.map((entry) => entry.execute());
        sqlite.exec("COMMIT");
        return result;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
    close: () => sqlite.close(),
    sqlite,
  };
}
