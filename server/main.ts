import { buildApp } from "./app.ts";
import { connect, migrate } from "./db.ts";
import { DEPOT, seedDemo } from "./demo.ts";

const env = process.env;
const production = env.NODE_ENV === "production";
const demo = env.DEMO ? env.DEMO === "1" : !production;

if (production && !env.DATABASE_URL && !demo) {
  console.error("Set DATABASE_URL, or DEMO=1 to run on an in-memory database.");
  process.exit(1);
}

const db = connect(env.DATABASE_URL);
await migrate(db);
if (demo) await seedDemo(db);

const app = await buildApp(db, {
  depot: { lat: Number(env.DEPOT_LAT ?? DEPOT.lat), lng: Number(env.DEPOT_LNG ?? DEPOT.lng) },
  demo,
  secureCookies: production,
  trustProxy: env.TRUST_PROXY === "1",
  logger: production,
});
const address = await app.listen({ port: Number(env.PORT ?? 8095), host: env.HOST ?? "127.0.0.1" });
console.log(`Rondo is running on ${address}${env.DATABASE_URL ? "" : " (in-memory database)"}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await app.close();
    await db.close();
    process.exit(0);
  });
}
