// RONDO_PASSWORD=... npm run create-user -- dispatcher lina@shop.ma "Lina"
import { hashPassword } from "./auth.ts";
import { connect, migrate } from "./db.ts";

const [role, email, name] = process.argv.slice(2);
const password = process.env.RONDO_PASSWORD ?? "";
if (!process.env.DATABASE_URL || !["dispatcher", "driver"].includes(role ?? "") || !email || !name || password.length < 10) {
  console.error('Usage: DATABASE_URL=... RONDO_PASSWORD=<10+ characters> npm run create-user -- <dispatcher|driver> <email> "<name>"');
  process.exit(1);
}
const db = connect(process.env.DATABASE_URL);
await migrate(db);
await db.query("insert into users (name, email, role, password_hash) values ($1, $2, $3, $4)", [
  name,
  email.trim().toLowerCase(),
  role,
  await hashPassword(password),
]);
await db.close();
console.log(`Created ${role} ${email}`);
