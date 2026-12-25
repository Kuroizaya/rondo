import { afterAll, beforeAll, expect, test } from "vitest";
import { World } from "./helpers.ts";

let w: World;
beforeAll(async () => void (w = await World.create()));
afterAll(() => w.close());

const parcel = async (id: number) => (await w.call("lina", "GET", `/parcels/${id}`)).body;
const round = async (id: number) => (await w.call("lina", "GET", `/rounds/${id}`)).body;

test("a full day: plan, start, deliver, fail, settle", async () => {
  const { id, parcels: [a, b] } = await w.onTheRoad("youssef", 34_900, 12_000);
  expect((await parcel(a!)).status).toBe("out");

  expect((await w.deliver("youssef", id, a!, 34_900)).status).toBe(200);
  expect((await round(id)).status).toBe("active");
  expect((await w.fail("youssef", id, b!)).status).toBe(200);

  const done = await round(id);
  expect(done).toMatchObject({ status: "done", delivered: 1, failed: 1, cash_expected: 34_900 });
  expect((await parcel(a!)).status).toBe("delivered");
  expect(await parcel(b!)).toMatchObject({ status: "ready", attempts: 1 });
  expect((await parcel(a!)).events.map((e: { type: string }) => e.type)).toEqual(["created", "planned", "out", "delivered"]);

  const settled = await w.call("lina", "POST", `/rounds/${id}/settle`, { counted: 34_900, note: "" });
  expect(settled.body).toEqual({ difference: 0 });
  expect((await round(id)).status).toBe("settled");
});

test("eight dispatchers plan the same parcels at once: one round is created", async () => {
  for (let race = 0; race < 5; race++) {
    const ids = [await w.parcel(), await w.parcel(), await w.parcel()];
    const answers = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        w.call("lina", "POST", "/rounds", { driver_id: w.ids.adil, parcel_ids: i % 2 ? ids : ids.toReversed() }),
      ),
    );
    expect(answers.map((a) => a.status).sort()).toEqual([201, 409, 409, 409, 409, 409, 409, 409]);
    const [{ n }] = (await w.db.query<{ n: number }>("select count(*)::int as n from stops where parcel_id = any($1::int[])", [ids])) as [{ n: number }];
    expect(n).toBe(3);
  }
});

test("a delivery reported ten times at once is recorded once", async () => {
  const { id, parcels: [a] } = await w.onTheRoad("youssef", 5_000);
  const answers = await Promise.all(Array.from({ length: 10 }, () => w.deliver("youssef", id, a!, 5_000)));
  expect(answers.every((r) => r.status === 200)).toBe(true);
  expect(answers.filter((r) => !r.body.repeated)).toHaveLength(1);
  expect((await round(id)).cash_expected).toBe(5_000);
  expect((await parcel(a!)).events.filter((e: { type: string }) => e.type === "delivered")).toHaveLength(1);
});

test("a stop cannot change its result afterwards", async () => {
  const { id, parcels: [a] } = await w.onTheRoad("youssef", 5_000);
  await w.fail("youssef", id, a!);
  expect((await w.deliver("youssef", id, a!, 5_000)).status).toBe(409);
  expect((await w.fail("youssef", id, a!, "Wrong address")).status).toBe(409);
  expect((await parcel(a!)).attempts).toBe(1);
});

test("a late repeat of a failed stop does not touch the parcel's next round", async () => {
  const { id, parcels: [a] } = await w.onTheRoad("youssef", 5_000);
  await w.fail("youssef", id, a!);
  await w.round("adil", [a!]);
  expect((await w.fail("youssef", id, a!)).body).toEqual({ repeated: true });
  expect(await parcel(a!)).toMatchObject({ status: "planned", attempts: 1 });
});

test("the cash reported has to match the amount due", async () => {
  const { id, parcels: [a] } = await w.onTheRoad("youssef", 5_000);
  expect((await w.deliver("youssef", id, a!, 4_000)).status).toBe(409);
  expect((await parcel(a!)).status).toBe("out");
  await w.deliver("youssef", id, a!, 5_000);
});

test("the third failed attempt sends the parcel back to the shop", async () => {
  const a = await w.parcel();
  for (const status of ["ready", "ready", "to_return"]) {
    const r = await w.round("youssef", [a]);
    await w.call("youssef", "POST", `/rounds/${r.id}/start`);
    await w.fail("youssef", r.id, a);
    expect((await parcel(a)).status).toBe(status);
  }
  const again = await w.call("lina", "POST", "/rounds", { driver_id: w.ids.youssef, parcel_ids: [a] });
  expect(again.status).toBe(409);
  expect((await w.call("lina", "POST", `/parcels/${a}/return`)).status).toBe(200);
  expect((await w.call("lina", "POST", `/parcels/${a}/return`)).status).toBe(409);
});

test("a driver runs one round at a time, even when both starts arrive together", async () => {
  const one = await w.round("youssef", [await w.parcel()]);
  const two = await w.round("youssef", [await w.parcel()]);
  const starts = await Promise.all([one, two].map((r) => w.call("youssef", "POST", `/rounds/${r.id}/start`)));
  expect(starts.map((s) => s.status).sort()).toEqual([200, 409]);
  const running = starts[0]!.status === 200 ? one : two;
  expect((await w.call("youssef", "POST", `/rounds/${running.id}/start`)).status).toBe(200);
  await w.fail("youssef", running.id, running.stop_list[0]!.parcel_id);
});

test("cancelling a planned round frees its parcels, and a started one cannot be cancelled", async () => {
  const a = await w.parcel();
  const planned = await w.round("adil", [a]);
  expect((await w.call("lina", "POST", `/rounds/${planned.id}/cancel`)).status).toBe(200);
  expect((await parcel(a)).status).toBe("ready");
  const next = await w.round("youssef", [a]);
  await w.call("youssef", "POST", `/rounds/${next.id}/start`);
  expect((await w.call("lina", "POST", `/rounds/${next.id}/cancel`)).status).toBe(409);
  await w.fail("youssef", next.id, a);
});

test("missing cash needs an explanation, and a round is settled once", async () => {
  const { id, parcels: [a] } = await w.onTheRoad("youssef", 20_000);
  const settle = (counted: number, note = "") => w.call("lina", "POST", `/rounds/${id}/settle`, { counted, note });
  expect((await settle(20_000)).status).toBe(409); // still on the road
  await w.deliver("youssef", id, a!, 20_000);
  expect((await settle(19_000)).status).toBe(422);
  expect((await settle(19_000, "  ")).status).toBe(422);
  const answers = await Promise.all([settle(19_000, "Gave 10 DH too much change"), settle(19_000, "Gave 10 DH too much change")]);
  expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await round(id)).toMatchObject({ status: "settled", cash_expected: 20_000, cash_counted: 19_000 });
});

test("the database refuses to rewrite a parcel's history", async () => {
  await w.parcel();
  await expect(w.db.query("update parcel_events set type = 'delivered'")).rejects.toThrow(/append-only/);
  await expect(w.db.query("delete from parcel_events")).rejects.toThrow(/append-only/);
});
