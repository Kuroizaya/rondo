// The public demo's API as a single Vercel function. vercel.json serves the web app beside it.
import type { IncomingMessage, ServerResponse } from "node:http";
import { attachDatabasePool } from "@vercel/functions";
import { buildApp } from "../server/app.ts";
import { connect } from "../server/db.ts";
import { DEPOT, refreshDemo } from "../server/demo.ts";

if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL.");

// Vercel pauses idle functions, so idle connections have to be closed before that.
const db = connect(process.env.DATABASE_URL, attachDatabasePool);
const app = await buildApp(db, {
  depot: DEPOT,
  demo: true,
  secureCookies: true,
  trustProxy: true,
  beforeSignIn: () => refreshDemo(db),
});
await app.ready();

export default function handler(req: IncomingMessage, res: ServerResponse) {
  app.server.emit("request", req, res);
}
