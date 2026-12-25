import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import type { User } from "../shared/types.ts";
import type { Queryable } from "./db.ts";

export const SESSION_DAYS = 7;

const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 32, { N: 16384, r: 8, p: 1 }, (err, key) => (err ? reject(err) : resolve(key))),
  );

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString("base64")}:${(await derive(password, salt)).toString("base64")}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, key] = stored.split(":").map((part) => Buffer.from(part, "base64"));
  return timingSafeEqual(await derive(password, salt!), key!);
}

// Checked when the email is unknown, so the answer takes as long as for a real account.
const decoy = hashPassword(randomBytes(16).toString("hex"));

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export async function login(db: Queryable, email: string, password: string): Promise<{ user: User; token: string } | null> {
  const [row] = await db.query<User & { password_hash: string }>(
    "select id, name, email, role, password_hash from users where email = $1",
    [email.trim().toLowerCase()],
  );
  const ok = await verifyPassword(password, row?.password_hash ?? (await decoy));
  if (!row || !ok) return null;
  const token = randomBytes(32).toString("base64url");
  await db.query("delete from sessions where expires_at < now()");
  await db.query("insert into sessions (token_hash, user_id, expires_at) values ($1, $2, now() + make_interval(days => $3))", [
    hashToken(token),
    row.id,
    SESSION_DAYS,
  ]);
  return { user: { id: row.id, name: row.name, email: row.email, role: row.role }, token };
}

export async function userForToken(db: Queryable, token: string | undefined): Promise<User | null> {
  if (!token) return null;
  const [user] = await db.query<User>(
    `select u.id, u.name, u.email, u.role from sessions s join users u on u.id = s.user_id
     where s.token_hash = $1 and s.expires_at > now()`,
    [hashToken(token)],
  );
  return user ?? null;
}

export async function logout(db: Queryable, token: string | undefined): Promise<void> {
  if (token) await db.query("delete from sessions where token_hash = $1", [hashToken(token)]);
}

/** Counts failed sign-ins per key and refuses more after `max` within `windowMs`. */
export function attemptLimiter(max: number, windowMs: number, now = Date.now) {
  const failures = new Map<string, number[]>();
  const recent = (key: string) => (failures.get(key) ?? []).filter((t) => now() - t < windowMs);
  return {
    blocked: (key: string) => recent(key).length >= max,
    fail(key: string) {
      if (failures.size > 10_000) for (const k of failures.keys()) if (!recent(k).length) failures.delete(k);
      failures.set(key, [...recent(key), now()]);
    },
    clear: (key: string) => void failures.delete(key),
  };
}
