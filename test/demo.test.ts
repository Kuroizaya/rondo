import { afterAll, beforeAll, expect, test } from "vitest";
import { buildApp } from "../server/app.ts";
import type { Db } from "../server/db.ts";
import { DEMO_PASSWORD, demoIsStale, DEPOT, resetDemo, seedDemo } from "../server/demo.ts";
import { freshDb } from "./helpers.ts";

let db: Db;
beforeAll(async () => {
  db = await freshDb();
  await seedDemo(db);
});
afterAll(() => db.close());

const state = async () => ({
  parcels: await db.query("select id, customer, status from parcels order by id"),
  rounds: await db.query("select id, driver_id, status from rounds order by id"),
});

test("a reset brings the demo back to exactly how it started", async () => {
  const start = await state();
  expect(start.parcels).toHaveLength(20);
  await db.query("update parcels set customer = 'Rude word', status = 'returned'");
  await seedDemo(db); // a restart must not add a second set
  expect((await state()).parcels).toHaveLength(20);
  await resetDemo(db);
  expect(await state()).toEqual(start);
});

test("the public demo stops taking parcels at some point", async () => {
  const app = await buildApp(db, { depot: DEPOT, demo: true });
  const login = await app.inject({ method: "POST", url: "/api/login", payload: { email: "dispatch@rondo.test", password: DEMO_PASSWORD } });
  const add = () =>
    app.inject({
      method: "POST",
      url: "/api/parcels",
      headers: { cookie: `rondo_session=${login.cookies[0]!.value}` },
      payload: { customer: "X", phone: "0600000000", address: "Y", lat: 35.57, lng: -5.36, cod_amount: 0 },
    });
  expect((await add()).statusCode).toBe(201);
  await db.query(
    `insert into parcels (tracking_token, customer, phone, address, lat, lng, cod_amount)
     select 'filler-' || n, 'X', '0600000000', 'Y', 35.57, -5.36, 0 from generate_series(1, 200) n`,
  );
  expect((await add()).statusCode).toBe(409);
  await app.close();
});

test("a reset waits until visitors are gone, but never longer than a day", () => {
  const minutes = (n: number) => n * 60_000;
  expect(demoIsStale(minutes(30), minutes(30))).toBe(false);
  expect(demoIsStale(minutes(90), minutes(5))).toBe(false);
  expect(demoIsStale(minutes(90), minutes(25))).toBe(true);
  expect(demoIsStale(minutes(25 * 60), 0)).toBe(true);
});

test("a database with a real user is never emptied", async () => {
  await db.query("insert into users (name, email, role, password_hash) values ('Real', 'real@shop.example', 'driver', 'x')");
  await expect(resetDemo(db)).rejects.toThrow(/real users/);
  expect((await db.query("select 1 from parcels limit 1")).length).toBe(1);
});
