import type { User } from "../shared/types.ts";
import { hashPassword, SESSION_DAYS } from "./auth.ts";
import type { Db, Queryable } from "./db.ts";
import * as service from "./service.ts";

// Invented people. The neighbourhoods of Tétouan are real, the pins are approximate.
export const DEPOT = { lat: 35.5722, lng: -5.3611 };
export const DEMO_PASSWORD = "rondo-demo";

const PARCELS: [customer: string, address: string, lat: number, lng: number, mad: number][] = [
  ["Salma B.", "Avenue Hassan II, Centre", 35.5706, -5.3727, 349],
  ["Omar T.", "Rue Moulay Abbas, Centre", 35.5689, -5.3752, 120],
  ["Imane R.", "Touilaa, bloc 4", 35.5883, -5.3500, 560],
  ["Yassine K.", "Quartier Wilaya, imm. 12", 35.5789, -5.3402, 275],
  ["Nadia E.", "Safir, résidence B", 35.5821, -5.3525, 899],
  ["Karim A.", "Mhannech II, rue 7", 35.5633, -5.3585, 189],
  ["Houda M.", "Saniat Rmel", 35.5744, -5.3556, 430],
  ["Anas L.", "Boujarah, rue 15", 35.5857, -5.3592, 99],
  ["Rania S.", "Touabel, près de l'école", 35.5802, -5.3462, 640],
  ["Mehdi F.", "Quartier Dersa", 35.5745, -5.3745, 210],
  ["Loubna C.", "Avenue des FAR", 35.5795, -5.3556, 315],
  ["Bilal H.", "Coelma, imm. 3", 35.5642, -5.3449, 780],
  ["Sara N.", "Ensanche, rue 10 mai", 35.5717, -5.3690, 150],
  ["Amine Z.", "Mhannech I, bloc 2", 35.5650, -5.3560, 495],
  ["Kenza O.", "Quartier Wilaya, villa 8", 35.5811, -5.3441, 1250],
  ["Reda J.", "Bab Okla, Médina", 35.5695, -5.3636, 85],
  ["Hajar D.", "Touilaa, bloc 9", 35.5874, -5.3513, 365],
  ["Zakaria P.", "Boujarah, rue 3", 35.5869, -5.3575, 230],
  ["Meryem I.", "Safir, résidence F", 35.5810, -5.3508, 410],
  ["Ilyas G.", "Route de Martil", 35.5823, -5.3289, 540],
];

/** Fills an empty database with a day in progress, through the same functions the API uses. */
export async function seedDemo(db: Db): Promise<void> {
  if ((await db.query("select 1 from users limit 1")).length) return;
  const hash = await hashPassword(DEMO_PASSWORD);
  const addUser = async (name: string, email: string, role: User["role"]): Promise<User> => {
    const [row] = await db.query<{ id: number }>(
      "insert into users (name, email, role, password_hash) values ($1, $2, $3, $4) returning id",
      [name, email, role, hash],
    );
    return { id: row!.id, name, email, role };
  };
  const dispatcher = await addUser("Lina", "dispatch@rondo.test", "dispatcher");
  const youssef = await addUser("Youssef", "youssef@rondo.test", "driver");
  const adil = await addUser("Adil", "adil@rondo.test", "driver");

  const parcels: number[] = [];
  for (const [i, [customer, address, lat, lng, mad]] of PARCELS.entries()) {
    const phone = `06 00 00 00 ${String(i + 1).padStart(2, "0")}`;
    const parcel = await service.createParcel(db, dispatcher, { customer, phone, address, lat, lng, cod_amount: mad * 100 });
    parcels.push(parcel.id);
  }

  const run = async (driver: User, ids: number[], results: ("ok" | string)[]) => {
    const roundId = await service.createRound(db, dispatcher, DEPOT, driver.id, ids);
    await service.startRound(db, driver, roundId);
    const round = await service.getRound(db, dispatcher, roundId, DEPOT);
    for (const [i, outcome] of results.entries()) {
      const stop = round.stop_list[i]!;
      await service.recordStop(db, driver, roundId, stop.parcel_id,
        outcome === "ok" ? { result: "delivered", cash: stop.cod_amount } : { result: "failed", reason: outcome });
    }
    return service.getRound(db, dispatcher, roundId, DEPOT);
  };

  // Adil is back and has not handed over his cash. Youssef is still on the road.
  await run(adil, parcels.slice(0, 4), ["ok", "ok", "No answer", "ok"]);
  await run(youssef, parcels.slice(4, 10), ["ok", "ok"]);
}

/** Called at each sign-in. Starts the demo over if it is stale, so a new visitor does not find the last one's mess. */
export async function refreshDemo(db: Db): Promise<void> {
  if (!(await needsReset(db))) return;
  await db.tx(async (q) => {
    // Of two visitors arriving together, the second waits here, then finds a fresh demo.
    await q.query("lock table users in access exclusive mode");
    if (!(await needsReset(q))) return;
    await q.query("truncate users, sessions, parcels, rounds, stops, parcel_events restart identity");
    await seedDemo({ query: (sql, params) => q.query(sql, params), tx: (fn) => fn(q), close: async () => {} });
  });
}

/** Never true for a database that holds anyone who is not a demo user. */
async function needsReset(q: Queryable): Promise<boolean> {
  const [row] = await q.query<{ real: boolean; age: number | null; idle: number | null }>(
    `select exists (select 1 from users where email not like '%@rondo.test') as real,
            extract(epoch from now() - (select min(created_at) from users))::float8 * 1000 as age,
            extract(epoch from now() - greatest(
              (select max(expires_at) from sessions) - make_interval(days => $1),
              (select max(at) from parcel_events)))::float8 * 1000 as idle`,
    [SESSION_DAYS],
  );
  const { real, age, idle } = row!;
  return !real && (age === null || demoIsStale(age, idle ?? age));
}

const HOUR = 3_600_000;

/** Stale: over an hour old with nobody signing in or changing anything for 20 minutes, or over a day old. */
export function demoIsStale(ageMs: number, idleMs: number): boolean {
  return ageMs > 24 * HOUR || (ageMs > HOUR && idleMs > HOUR / 3);
}
