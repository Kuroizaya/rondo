import { randomBytes } from "node:crypto";
import {
  MAX_ATTEMPTS,
  type NewParcel,
  type Parcel,
  type ParcelDetail,
  type ParcelEvent,
  type Point,
  type Round,
  type RoundDetail,
  type RoutePreview,
  type Stop,
  type StopInput,
  type Summary,
  type Tracking,
  type User,
} from "../shared/types.ts";
import type { Db, Queryable } from "./db.ts";
import { planRoute } from "./route.ts";

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const TODAY = "(now() at time zone 'Africa/Casablanca')::date";
const PARCEL = "id, ref, tracking_token, customer, phone, address, lat, lng, cod_amount, status, attempts, created_at";

async function log(
  q: Queryable,
  parcelIds: number[],
  type: ParcelEvent["type"],
  userId: number,
  roundId: number | null = null,
  detail: string | null = null,
) {
  await q.query(
    `insert into parcel_events (parcel_id, round_id, user_id, type, detail)
     select unnest($1::int[]), $2::int, $3::int, $4::text, $5::text`,
    [parcelIds, roundId, userId, type, detail],
  );
}

// ---------------------------------------------------------------- parcels

export async function createParcel(db: Db, user: User, input: NewParcel): Promise<Parcel> {
  return db.tx(async (q) => {
    const [parcel] = await q.query<Parcel>(
      `insert into parcels (tracking_token, customer, phone, address, lat, lng, cod_amount)
       values ($1, $2, $3, $4, $5, $6, $7) returning ${PARCEL}`,
      [randomBytes(16).toString("base64url"), input.customer, input.phone, input.address, input.lat, input.lng, input.cod_amount],
    );
    await log(q, [parcel!.id], "created", user.id);
    return parcel!;
  });
}

export function listParcels(db: Queryable, filter: { status?: string; q?: string }): Promise<Parcel[]> {
  return db.query<Parcel>(
    `select ${PARCEL} from parcels
     where ($1::text is null or status = $1)
       and ($2::text is null or strpos(lower(ref || ' ' || customer || ' ' || phone || ' ' || address), lower($2)) > 0)
     order by id desc limit 500`,
    [filter.status || null, filter.q?.trim() || null],
  );
}

export async function getParcel(db: Queryable, id: number): Promise<ParcelDetail> {
  const [parcel] = await db.query<Parcel>(`select ${PARCEL} from parcels where id = $1`, [id]);
  if (!parcel) throw new HttpError(404, "Parcel not found");
  const events = await db.query<ParcelEvent>(
    `select e.type, e.detail, e.at, u.name as by, e.round_id
     from parcel_events e left join users u on u.id = e.user_id where e.parcel_id = $1 order by e.id`,
    [id],
  );
  return { ...parcel, events };
}

/** The parcel is back at the shop after too many failed attempts. */
export async function returnParcel(db: Db, user: User, id: number): Promise<void> {
  await db.tx(async (q) => {
    const changed = await q.query("update parcels set status = 'returned' where id = $1 and status = 'to_return' returning id", [id]);
    if (!changed.length) throw new HttpError(409, "Only a parcel waiting to be returned can be marked as returned");
    await log(q, [id], "returned", user.id);
  });
}

// ---------------------------------------------------------------- rounds

const ROUND = `
  select r.id, r.driver_id, u.name as driver, r.day::text as day, r.status, r.km, r.km_unplanned,
         count(s.parcel_id)::int as stops,
         (count(*) filter (where s.result = 'delivered'))::int as delivered,
         (count(*) filter (where s.result = 'failed'))::int as failed,
         coalesce(sum(s.cash), 0)::int as cash_expected,
         r.cash_counted, r.cash_note
  from rounds r join users u on u.id = r.driver_id left join stops s on s.round_id = r.id`;

export function listRounds(db: Queryable, driverId?: number): Promise<Round[]> {
  return db.query<Round>(
    `${ROUND} where r.status <> 'cancelled' and ($1::int is null or r.driver_id = $1)
     group by r.id, u.name
     order by array_position(array['active', 'done', 'planned', 'settled'], r.status), r.id desc limit 100`,
    [driverId ?? null],
  );
}

/** A driver asking for someone else's round gets the same answer as for one that does not exist. */
export async function getRound(db: Queryable, user: User, id: number, depot: Point): Promise<RoundDetail> {
  const [round] = await db.query<Round>(`${ROUND} where r.id = $1 group by r.id, u.name`, [id]);
  if (!round || (user.role === "driver" && round.driver_id !== user.id)) throw new HttpError(404, "Round not found");
  const stop_list = await db.query<Stop>(
    `select s.parcel_id, s.position, p.ref, p.customer, p.phone, p.address, p.lat, p.lng, p.cod_amount,
            s.result, s.reason, s.cash, s.done_at
     from stops s join parcels p on p.id = s.parcel_id where s.round_id = $1 order by s.position`,
    [id],
  );
  return { ...round, depot, stop_list };
}

async function readyParcels(q: Queryable, ids: number[], lock: boolean): Promise<Parcel[]> {
  const rows = await q.query<Parcel>(
    // Locking in id order means two dispatchers picking the same parcels queue up instead of deadlocking.
    `select ${PARCEL} from parcels where id = any($1::int[]) order by id ${lock ? "for update" : ""}`,
    [ids],
  );
  const byId = new Map(rows.map((p) => [p.id, p]));
  return ids.map((id) => {
    const parcel = byId.get(id);
    if (!parcel) throw new HttpError(404, `Parcel ${id} not found`);
    if (parcel.status !== "ready") throw new HttpError(409, `${parcel.ref} is no longer ready, it may be in another round`);
    return parcel;
  });
}

export async function previewRoute(db: Queryable, depot: Point, parcelIds: number[]): Promise<RoutePreview> {
  const route = planRoute(depot, await readyParcels(db, parcelIds, false));
  return { order: route.stops.map((p) => p.id), km: route.km, km_unplanned: route.kmUnplanned };
}

export async function createRound(db: Db, user: User, depot: Point, driverId: number, parcelIds: number[]): Promise<number> {
  return db.tx(async (q) => {
    const driver = await q.query("select 1 from users where id = $1 and role = 'driver'", [driverId]);
    if (!driver.length) throw new HttpError(422, "Choose a driver");
    const route = planRoute(depot, await readyParcels(q, parcelIds, true));
    const [round] = await q.query<{ id: number }>(
      `insert into rounds (driver_id, day, km, km_unplanned) values ($1, ${TODAY}, $2, $3) returning id`,
      [driverId, route.km, route.kmUnplanned],
    );
    const order = route.stops.map((p) => p.id);
    await q.query(
      `insert into stops (round_id, parcel_id, position)
       select $1::int, t.id, t.position from unnest($2::int[]) with ordinality as t (id, position)`,
      [round!.id, order],
    );
    await q.query("update parcels set status = 'planned' where id = any($1::int[])", [order]);
    await log(q, order, "planned", user.id, round!.id);
    return round!.id;
  });
}

/** Locks the round row, so two actions on one round always run one after the other. */
async function lockRound(q: Queryable, id: number, driverId?: number) {
  const [round] = await q.query<{ status: string; driver_id: number }>(
    "select status, driver_id from rounds where id = $1 for update",
    [id],
  );
  if (!round || (driverId !== undefined && round.driver_id !== driverId)) throw new HttpError(404, "Round not found");
  return round;
}

const parcelIdsOf = async (q: Queryable, roundId: number) =>
  (await q.query<{ parcel_id: number }>("select parcel_id from stops where round_id = $1", [roundId])).map((s) => s.parcel_id);

export async function cancelRound(db: Db, user: User, id: number): Promise<void> {
  await db.tx(async (q) => {
    const round = await lockRound(q, id);
    if (round.status !== "planned") throw new HttpError(409, "Only a round that has not started can be cancelled");
    const ids = await parcelIdsOf(q, id);
    await q.query("delete from stops where round_id = $1", [id]);
    await q.query("update rounds set status = 'cancelled' where id = $1", [id]);
    await q.query("update parcels set status = 'ready' where id = any($1::int[])", [ids]);
    await log(q, ids, "unplanned", user.id, id);
  });
}

export async function startRound(db: Db, driver: User, id: number): Promise<void> {
  try {
    await db.tx(async (q) => {
      const round = await lockRound(q, id, driver.id);
      if (round.status === "active") return; // the phone sent it twice
      if (round.status !== "planned") throw new HttpError(409, "This round is already finished");
      await q.query("update rounds set status = 'active', started_at = now() where id = $1", [id]);
      const ids = await parcelIdsOf(q, id);
      await q.query("update parcels set status = 'out' where id = any($1::int[])", [ids]);
      await log(q, ids, "out", driver.id, id);
    });
  } catch (err) {
    if ((err as { constraint?: string }).constraint === "one_active_round_per_driver")
      throw new HttpError(409, "Finish your current round first");
    throw err;
  }
}

/**
 * Records what happened at a stop. A phone on a weak signal resends until it gets an answer,
 * so the same report twice changes nothing the second time. A different report is refused.
 */
export async function recordStop(db: Db, driver: User, roundId: number, parcelId: number, input: StopInput): Promise<{ repeated: boolean }> {
  return db.tx(async (q) => {
    const round = await lockRound(q, roundId, driver.id);
    const [stop] = await q.query<{ result: string | null; reason: string | null; cod_amount: number; attempts: number }>(
      `select s.result, s.reason, p.cod_amount, p.attempts from stops s join parcels p on p.id = s.parcel_id
       where s.round_id = $1 and s.parcel_id = $2`,
      [roundId, parcelId],
    );
    if (!stop) throw new HttpError(404, "This parcel is not in the round");
    const reason = input.result === "failed" ? input.reason : null;
    if (stop.result) {
      if (stop.result === input.result && stop.reason === reason) return { repeated: true };
      throw new HttpError(409, `This stop is already recorded as ${stop.result}`);
    }
    if (round.status !== "active") throw new HttpError(409, "Start the round first");
    if (input.result === "delivered" && input.cash !== stop.cod_amount)
      throw new HttpError(409, "The amount collected does not match the amount due");

    await q.query("update stops set result = $3, reason = $4, cash = $5, done_at = now() where round_id = $1 and parcel_id = $2", [
      roundId,
      parcelId,
      input.result,
      reason,
      input.result === "delivered" ? input.cash : 0,
    ]);
    if (input.result === "delivered") {
      await q.query("update parcels set status = 'delivered' where id = $1", [parcelId]);
    } else {
      const attempts = stop.attempts + 1;
      await q.query("update parcels set attempts = $2, status = $3 where id = $1", [
        parcelId,
        attempts,
        attempts >= MAX_ATTEMPTS ? "to_return" : "ready",
      ]);
    }
    await log(q, [parcelId], input.result, driver.id, roundId, reason);
    await q.query(
      `update rounds set status = 'done', finished_at = now()
       where id = $1 and not exists (select 1 from stops where round_id = $1 and result is null)`,
      [roundId],
    );
    return { repeated: false };
  });
}

/** The driver hands over the cash. A difference is allowed, but it has to be explained. */
export async function settleRound(db: Db, user: User, id: number, counted: number, note: string): Promise<{ difference: number }> {
  return db.tx(async (q) => {
    const round = await lockRound(q, id);
    if (round.status === "settled") throw new HttpError(409, "The cash for this round is already settled");
    if (round.status !== "done") throw new HttpError(409, "The round is not finished yet");
    const [sum] = await q.query<{ expected: number }>("select coalesce(sum(cash), 0)::int as expected from stops where round_id = $1", [id]);
    const difference = counted - sum!.expected;
    if (difference !== 0 && !note.trim()) throw new HttpError(422, "Add a note that explains the difference");
    await q.query(
      "update rounds set status = 'settled', settled_at = now(), settled_by = $2, cash_counted = $3, cash_note = $4 where id = $1",
      [id, user.id, counted, note.trim() || null],
    );
    return { difference };
  });
}

// ---------------------------------------------------------------- overview and tracking

export async function summary(db: Queryable): Promise<Summary> {
  const [row] = await db.query<Summary>(
    `select (select count(*)::int from parcels where status = 'ready') as ready,
            (select count(*)::int from parcels where status = 'out') as out,
            (select count(*)::int from parcels where status = 'to_return') as to_return,
            (select count(*)::int from stops where result = 'delivered'
               and (done_at at time zone 'Africa/Casablanca')::date = ${TODAY}) as delivered_today,
            (select coalesce(sum(s.cash), 0)::int from stops s join rounds r on r.id = s.round_id
               where r.status in ('active', 'done')) as cash_with_drivers`,
  );
  return row!;
}

/** What a customer sees. No name, phone, address or driver: the link may be forwarded. */
export async function track(db: Queryable, token: string): Promise<Tracking> {
  const [parcel] = await db.query<{ id: number; ref: string; status: Tracking["status"]; cod_amount: number; stops_before: number | null }>(
    `select p.id, p.ref, p.status, p.cod_amount,
            (select (select count(*)::int from stops b where b.round_id = s.round_id and b.position < s.position and b.result is null)
             from stops s where s.parcel_id = p.id and s.result is null and p.status = 'out') as stops_before
     from parcels p where p.tracking_token = $1`,
    [token],
  );
  if (!parcel) throw new HttpError(404, "No parcel matches this link");
  const events = await db.query<Tracking["events"][number]>(
    "select type, at from parcel_events where parcel_id = $1 and type not in ('planned', 'unplanned') order by id",
    [parcel.id],
  );
  const { id: _, ...rest } = parcel;
  return { ...rest, events };
}
