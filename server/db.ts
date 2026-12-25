import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";

export interface Queryable {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
}

export interface Db extends Queryable {
  /** Runs fn in one transaction. Anything it throws rolls everything back. */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** PostgreSQL when a URL is given. Without one, PGlite: PostgreSQL compiled to WebAssembly, in this process. */
export function connect(url?: string, onPool?: (pool: pg.Pool) => void): Db {
  return url ? connectServer(url, onPool) : connectEmbedded();
}

function connectServer(url: string, onPool?: (pool: pg.Pool) => void): Db {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  onPool?.(pool);
  pool.on("error", (err) => console.error("idle database connection failed:", err.message));
  return {
    query: async (sql, params) => (await pool.query(sql, params)).rows,
    async tx(fn) {
      const client = await pool.connect();
      let broken: Error | undefined;
      try {
        await client.query("begin");
        const result = await fn({ query: async (sql, params) => (await client.query(sql, params)).rows });
        await client.query("commit");
        return result;
      } catch (err) {
        await client.query("rollback").catch((e: Error) => (broken = e));
        throw err;
      } finally {
        client.release(broken);
      }
    },
    close: () => pool.end(),
  };
}

function connectEmbedded(): Db {
  const lite = new PGlite();
  return {
    query: async <T>(sql: string, params?: unknown[]) => (await lite.query<T>(sql, params)).rows,
    tx: (fn) =>
      lite.transaction((t) =>
        fn({ query: async <T>(sql: string, params?: unknown[]) => (await t.query<T>(sql, params)).rows }),
      ),
    close: () => lite.close(),
  };
}

/** Applies each file of server/migrations once, in name order. */
export async function migrate(db: Db): Promise<void> {
  const dir = new URL("./migrations/", import.meta.url);
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  await db.query("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");
  for (const name of files) {
    const statements = splitSql(await readFile(new URL(name, dir), "utf8"));
    await db.tx(async (q) => {
      // Two servers starting together must not both apply the same file.
      await q.query("lock table schema_migrations in exclusive mode");
      const done = await q.query("select 1 from schema_migrations where name = $1", [name]);
      if (done.length) return;
      for (const sql of statements) await q.query(sql);
      await q.query("insert into schema_migrations (name) values ($1)", [name]);
    });
  }
}

/** Splits a migration on semicolons, leaving $$ function bodies whole. */
export function splitSql(text: string): string[] {
  return text
    .replace(/^\s*--.*$/gm, "")
    .split(/(\$\$[\s\S]*?\$\$)/)
    .map((part) => (part.startsWith("$$") ? part : part.replaceAll(";", "\u0000")))
    .join("")
    .split("\u0000")
    .map((s) => s.trim())
    .filter(Boolean);
}
