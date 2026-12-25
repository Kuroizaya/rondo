import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Role, RoundDetail } from "../shared/types.ts";
import { buildApp } from "../server/app.ts";
import { hashPassword } from "../server/auth.ts";
import { connect, migrate, type Db } from "../server/db.ts";
import { DEPOT } from "../server/demo.ts";

export const PASSWORD = "correct horse";

/** In-process PostgreSQL by default. With TEST_DATABASE_URL, a throwaway schema on that server. */
export async function freshDb(): Promise<Db> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    const db = connect();
    await migrate(db);
    return db;
  }
  const schema = `test_${randomBytes(6).toString("hex")}`;
  const admin = connect(url);
  await admin.query(`create schema ${schema}`);
  const scoped = new URL(url);
  scoped.searchParams.set("options", `-c search_path=${schema}`);
  const db = connect(scoped.href);
  await migrate(db);
  return {
    ...db,
    async close() {
      await db.close();
      await admin.query(`drop schema ${schema} cascade`);
      await admin.close();
    },
  };
}

export class World {
  db!: Db;
  app!: FastifyInstance;
  cookies: Record<string, string> = {};
  ids: Record<string, number> = {};

  static async create(): Promise<World> {
    const world = new World();
    world.db = await freshDb();
    world.app = await buildApp(world.db, { depot: DEPOT });
    const hash = await hashPassword(PASSWORD);
    const people: [string, Role][] = [["lina", "dispatcher"], ["youssef", "driver"], ["adil", "driver"]];
    for (const [name, role] of people) {
      const [row] = await world.db.query<{ id: number }>(
        "insert into users (name, email, role, password_hash) values ($1, $2, $3, $4) returning id",
        [name, `${name}@rondo.test`, role, hash],
      );
      world.ids[name] = row!.id;
      const res = await world.app.inject({ method: "POST", url: "/api/login", payload: { email: `${name}@rondo.test`, password: PASSWORD } });
      world.cookies[name] = `rondo_session=${res.cookies[0]!.value}`;
    }
    return world;
  }

  async close() {
    await this.app.close();
    await this.db.close();
  }

  async call(who: string | null, method: "GET" | "POST", path: string, payload?: object) {
    const res = await this.app.inject({ method, url: `/api${path}`, payload, headers: who ? { cookie: this.cookies[who] } : {} });
    return { status: res.statusCode, body: res.json() };
  }

  async parcel(cod = 10_000, lat = 35.57, lng = -5.37): Promise<number> {
    const res = await this.call("lina", "POST", "/parcels", { customer: "Salma B.", phone: "06 00 00 00 01", address: "Centre", lat, lng, cod_amount: cod });
    if (res.status !== 201) throw new Error(JSON.stringify(res.body));
    return res.body.id;
  }

  async round(driver: string, parcelIds: number[]): Promise<RoundDetail> {
    const res = await this.call("lina", "POST", "/rounds", { driver_id: this.ids[driver], parcel_ids: parcelIds });
    if (res.status !== 201) throw new Error(JSON.stringify(res.body));
    return res.body;
  }

  /** A started round with one parcel per amount. */
  async onTheRoad(driver: string, ...amounts: number[]) {
    const parcels: number[] = [];
    for (const cod of amounts) parcels.push(await this.parcel(cod));
    const round = await this.round(driver, parcels);
    await this.call(driver, "POST", `/rounds/${round.id}/start`);
    return { id: round.id, parcels };
  }

  deliver = (driver: string, round: number, parcel: number, cash: number) =>
    this.call(driver, "POST", `/rounds/${round}/stops/${parcel}`, { result: "delivered", cash });
  fail = (driver: string, round: number, parcel: number, reason = "No answer") =>
    this.call(driver, "POST", `/rounds/${round}/stops/${parcel}`, { result: "failed", reason });
}
