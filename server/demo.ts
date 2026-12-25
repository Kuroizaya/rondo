import type { User } from "../shared/types.ts";
import { hashPassword } from "./auth.ts";
import type { Db } from "./db.ts";
import * as service from "./service.ts";

// Invented people. The neighbourhoods of Tétouan are real, the pins are approximate.
export const DEPOT = { lat: 35.5722, lng: -5.3611 };
export const DEMO_PASSWORD = "rondo-demo";

const PARCELS: [customer: string, address: string, lat: number, lng: number, mad: number][] = [
  ["Salma B.", "Avenue Hassan II, Centre", 35.5706, -5.3727, 349],
  ["Omar T.", "Rue Moulay Abbas, Centre", 35.5689, -5.3752, 120],
  ["Imane R.", "Touilaa, bloc 4", 35.5838, -5.3514, 560],
  ["Yassine K.", "Quartier Wilaya, imm. 12", 35.5789, -5.3402, 275],
  ["Nadia E.", "Safir, résidence B", 35.5647, -5.3497, 899],
  ["Karim A.", "Mhannech II, rue 7", 35.5612, -5.3645, 189],
  ["Houda M.", "Saniat Rmel", 35.5868, -5.3338, 430],
  ["Anas L.", "Boujarah, rue 15", 35.5601, -5.3812, 99],
  ["Rania S.", "Touta, près de l'école", 35.5749, -5.3498, 640],
  ["Mehdi F.", "Quartier Dersa", 35.5772, -5.3829, 210],
  ["Loubna C.", "Avenue des FAR", 35.5668, -5.3571, 315],
  ["Bilal H.", "Coelma, imm. 3", 35.5659, -5.3401, 780],
  ["Sara N.", "Ensanche, rue 10 mai", 35.5717, -5.3690, 150],
  ["Amine Z.", "Mhannech I, bloc 2", 35.5634, -5.3598, 495],
  ["Kenza O.", "Quartier Wilaya, villa 8", 35.5811, -5.3441, 1250],
  ["Reda J.", "Bab Okla, Médina", 35.5695, -5.3636, 85],
  ["Hajar D.", "Touilaa, bloc 9", 35.5856, -5.3553, 365],
  ["Zakaria P.", "Boujarah, rue 3", 35.5625, -5.3779, 230],
  ["Meryem I.", "Safir, résidence F", 35.5631, -5.3466, 410],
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
