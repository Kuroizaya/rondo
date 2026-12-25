// Applies the migrations and stops, for hosts that build the app and run it separately.
import { connect, migrate } from "./db.ts";

if (!process.env.DATABASE_URL) {
  console.error("Set DATABASE_URL.");
  process.exit(1);
}
const db = connect(process.env.DATABASE_URL);
await migrate(db);
await db.close();
