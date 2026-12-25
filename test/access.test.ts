import { afterAll, beforeAll, expect, test } from "vitest";
import { attemptLimiter } from "../server/auth.ts";
import { buildApp } from "../server/app.ts";
import { splitSql } from "../server/db.ts";
import { DEPOT } from "../server/demo.ts";
import { World } from "./helpers.ts";

let w: World;
beforeAll(async () => void (w = await World.create()));
afterAll(() => w.close());

const DISPATCHER_ONLY: ["GET" | "POST", string, object?][] = [
  ["GET", "/summary"],
  ["GET", "/drivers"],
  ["GET", "/parcels"],
  ["POST", "/parcels", { customer: "X", phone: "0600000000", address: "Y", lat: 1, lng: 1, cod_amount: 1 }],
  ["GET", "/parcels/1"],
  ["POST", "/parcels/1/return"],
  ["POST", "/rounds/preview", { parcel_ids: [1] }],
  ["POST", "/rounds", { driver_id: 1, parcel_ids: [1] }],
  ["POST", "/rounds/1/cancel"],
  ["POST", "/rounds/1/settle", { counted: 0, note: "" }],
];
const DRIVER_ONLY: ["GET" | "POST", string, object?][] = [
  ["POST", "/rounds/1/start"],
  ["POST", "/rounds/1/stops/1", { result: "delivered", cash: 0 }],
];

test("every private route refuses visitors and the wrong role", async () => {
  for (const [method, path, body] of [...DISPATCHER_ONLY, ...DRIVER_ONLY, ["GET", "/rounds"], ["GET", "/rounds/1"], ["GET", "/me"]] as typeof DISPATCHER_ONLY)
    expect((await w.call(null, method, path, body)).status, `${method} ${path}`).toBe(401);
  for (const [method, path, body] of DISPATCHER_ONLY)
    expect((await w.call("youssef", method, path, body)).status, `driver ${method} ${path}`).toBe(403);
  for (const [method, path, body] of DRIVER_ONLY)
    expect((await w.call("lina", method, path, body)).status, `dispatcher ${method} ${path}`).toBe(403);
});

test("a driver cannot see or touch another driver's round", async () => {
  const { id, parcels: [a] } = await w.onTheRoad("youssef", 1_000);
  expect((await w.call("adil", "GET", `/rounds/${id}`)).status).toBe(404);
  expect((await w.call("adil", "POST", `/rounds/${id}/start`)).status).toBe(404);
  expect((await w.deliver("adil", id, a!, 1_000)).status).toBe(404);
  expect((await w.call("adil", "GET", "/rounds")).body).toEqual([]);
  expect((await w.call("youssef", "GET", "/rounds")).body).toHaveLength(1);
});

test("the tracking page gives away nothing personal", async () => {
  const a = await w.parcel(7_500);
  const { tracking_token } = (await w.call("lina", "GET", `/parcels/${a}`)).body;
  const { status, body } = await w.call(null, "GET", `/track/${tracking_token}`);
  expect(status).toBe(200);
  expect(Object.keys(body).sort()).toEqual(["cod_amount", "events", "ref", "status", "stops_before"]);
  expect(Object.keys(body.events[0]).sort()).toEqual(["at", "type"]);
  expect((await w.call(null, "GET", "/track/RD-00001")).status).toBe(404);
});

test("tracking counts the stops left before the customer", async () => {
  const near = await w.parcel(0, 35.573, -5.361);
  const far = await w.parcel(0, 35.6, -5.3);
  const round = await w.round("adil", [far, near]);
  await w.call("adil", "POST", `/rounds/${round.id}/start`);
  const last = round.stop_list[1]!.parcel_id;
  const { tracking_token } = (await w.call("lina", "GET", `/parcels/${last}`)).body;
  const before = async () => (await w.call(null, "GET", `/track/${tracking_token}`)).body.stops_before;
  expect(await before()).toBe(1);
  await w.deliver("adil", round.id, round.stop_list[0]!.parcel_id, 0);
  expect(await before()).toBe(0);
});

test("wrong sign-ins look the same, and are cut off after ten", async () => {
  const attempt = (email: string, password: string) =>
    w.app.inject({ method: "POST", url: "/api/login", payload: { email, password } });
  const unknown = await attempt("nobody@rondo.test", "x");
  const wrong = await attempt("adil@rondo.test", "x");
  expect([unknown.statusCode, unknown.body]).toEqual([wrong.statusCode, wrong.body]);
  for (let i = 0; i < 9; i++) await attempt("adil@rondo.test", "x");
  expect((await attempt("adil@rondo.test", "correct horse")).statusCode).toBe(429);
  expect((await attempt("lina@rondo.test", "correct horse")).statusCode).toBe(200);
});

test("the attempt limit lifts once the window has passed", () => {
  let now = 0;
  const limiter = attemptLimiter(2, 1000, () => now);
  limiter.fail("a");
  limiter.fail("a");
  expect(limiter.blocked("a")).toBe(true);
  now = 1001;
  expect(limiter.blocked("a")).toBe(false);
});

test("signing out ends the session on the server, and expired sessions stop working", async () => {
  const res = await w.app.inject({ method: "POST", url: "/api/login", payload: { email: "lina@rondo.test", password: "correct horse" } });
  expect(res.cookies[0]).toMatchObject({ httpOnly: true, sameSite: "Lax" });
  const cookie = `rondo_session=${res.cookies[0]!.value}`;
  const me = async (c: string) => (await w.app.inject({ url: "/api/me", headers: { cookie: c } })).statusCode;
  expect(await me(cookie)).toBe(200);
  await w.app.inject({ method: "POST", url: "/api/logout", headers: { cookie } });
  expect(await me(cookie)).toBe(401);

  await w.db.query("update sessions set expires_at = now() - interval '1 minute' where user_id = $1", [w.ids.adil]);
  expect(await me(w.cookies.adil!)).toBe(401);
});

test("requests from another site are refused", async () => {
  const send = (origin: string) =>
    w.app.inject({ method: "POST", url: "/api/logout", headers: { origin, host: "rondo.test" } });
  expect((await send("https://evil.test")).statusCode).toBe(403);
  expect((await send("null")).statusCode).toBe(403);
  expect((await send("https://rondo.test")).statusCode).toBe(200);
});

test("behind a proxy, the public address is the one that counts", async () => {
  const headers = { origin: "https://rondo.test", host: "10.0.0.7:8080", "x-forwarded-host": "rondo.test" };
  const app = await buildApp(w.db, { depot: DEPOT, trustProxy: true });
  expect((await app.inject({ method: "POST", url: "/api/logout", headers })).statusCode).toBe(200);
  expect((await w.app.inject({ method: "POST", url: "/api/logout", headers })).statusCode).toBe(403);
  await app.close();
});

test("bad input is refused before it reaches the database", async () => {
  const good = { customer: "Salma", phone: "0600000000", address: "Centre", lat: 35.5, lng: -5.3, cod_amount: 100 };
  const send = async (change: object) => (await w.call("lina", "POST", "/parcels", { ...good, ...change })).status;
  expect(await send({})).toBe(201);
  for (const change of [{ cod_amount: -1 }, { cod_amount: 1.5 }, { cod_amount: "100" }, { lat: 91 }, { customer: "   " }, { phone: "call me" }, { status: "delivered" }])
    expect(await send(change), JSON.stringify(change)).toBe(400);
  expect((await w.call("lina", "GET", "/parcels/99999999999")).status).toBe(404);
  expect((await w.call("lina", "GET", "/parcels/abc")).status).toBe(404);
});

test("migrations are split without cutting function bodies", () => {
  expect(splitSql("-- a; b\nselect 1;\ncreate function f() as $$ begin; end $$ language x;\n")).toEqual([
    "select 1",
    "create function f() as $$ begin; end $$ language x",
  ]);
});
