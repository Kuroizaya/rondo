import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import cookie from "@fastify/cookie";
import serveStatic from "@fastify/static";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import type { Config, NewParcel, Point, Role, StopInput, User } from "../shared/types.ts";
import { FAILURE_REASONS } from "../shared/types.ts";
import * as auth from "./auth.ts";
import type { Db } from "./db.ts";
import * as service from "./service.ts";
import { HttpError } from "./service.ts";

export interface Options {
  depot: Point;
  demo?: boolean;
  secureCookies?: boolean;
  trustProxy?: boolean;
  logger?: boolean;
  /** Called for each API request, health checks aside. */
  onActivity?: () => void;
}

const COOKIE = "rondo_session";
const MAX_CENTIMES = 100_000_00;
const MAX_DEMO_PARCELS = 200;

const id = { type: "integer", minimum: 1, maximum: 2147483647 };
const text = (maxLength: number) => ({ type: "string", minLength: 1, maxLength, pattern: "\\S" });
const cents = { type: "integer", minimum: 0, maximum: MAX_CENTIMES };
const object = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const parcelIds = { type: "array", items: id, minItems: 1, maxItems: 60, uniqueItems: true };

const CSP = [
  "default-src 'self'",
  "img-src 'self' data: https://tile.openstreetmap.org",
  "style-src 'self' 'unsafe-inline'", // Leaflet positions its layers with inline styles
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join("; ");

export async function buildApp(db: Db, options: Options): Promise<FastifyInstance> {
  const { depot, demo = false, secureCookies = false } = options;
  const app = Fastify({
    logger: options.logger ?? false,
    trustProxy: options.trustProxy ?? false,
    bodyLimit: 32 * 1024,
    // Bodies are checked as sent: "12" is not a number, and unknown fields are an error.
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
  });
  await app.register(cookie);
  const limiter = auth.attemptLimiter(10, 5 * 60_000);

  app.setErrorHandler((err: Error & { statusCode?: number; validation?: unknown }, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.message });
    if (err.validation) return reply.code(400).send({ error: err.message });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: err.message });
    req.log.error(err);
    if (!options.logger) console.error(err);
    return reply.code(500).send({ error: "Something went wrong on the server" });
  });

  app.addHook("onRequest", async (req, reply) => {
    reply.headers({
      "Content-Security-Policy": CSP,
      "X-Content-Type-Options": "nosniff",
      // Tracking links are secrets, so other sites only ever learn the origin.
      "Referrer-Policy": "strict-origin-when-cross-origin",
    });
    if (req.url.startsWith("/api/")) {
      reply.header("Cache-Control", "no-store");
      if (req.url !== "/api/health") options.onActivity?.();
    }
    // With the SameSite cookie, this stops other sites from acting for a signed-in user.
    const { origin } = req.headers;
    if (req.method !== "GET" && req.method !== "HEAD" && origin && URL.parse(origin)?.host !== req.host)
      throw new HttpError(403, "Request from another site refused");
  });

  async function requireUser(req: FastifyRequest, role?: Role): Promise<User> {
    const user = await auth.userForToken(db, req.cookies[COOKIE]);
    if (!user) throw new HttpError(401, "Sign in first");
    if (role && user.role !== role) throw new HttpError(403, `Only a ${role} can do this`);
    return user;
  }
  const paramId = (value: string | undefined) => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > id.maximum) throw new HttpError(404, "Not found");
    return n;
  };
  type Params = { Params: { id: string; parcelId: string; token: string } };

  // ---- open to everyone
  app.get("/api/health", async () => {
    await db.query("select 1");
    return { ok: true };
  });
  app.get("/api/config", async (): Promise<Config> => ({ demo, depot }));
  app.get<Params>("/api/track/:token", (req) => service.track(db, req.params.token));

  app.post<{ Body: { email: string; password: string } }>(
    "/api/login",
    { schema: { body: object({ email: text(200), password: text(200) }) } },
    async (req, reply) => {
      const key = `${req.ip} ${req.body.email.trim().toLowerCase()}`;
      if (limiter.blocked(key)) throw new HttpError(429, "Too many attempts. Wait five minutes and try again.");
      const session = await auth.login(db, req.body.email, req.body.password);
      if (!session) {
        limiter.fail(key);
        throw new HttpError(401, "Wrong email or password");
      }
      limiter.clear(key);
      reply.setCookie(COOKIE, session.token, {
        path: "/",
        httpOnly: true,
        sameSite: "lax",
        secure: secureCookies,
        maxAge: auth.SESSION_DAYS * 86_400,
      });
      return session.user;
    },
  );
  app.post("/api/logout", async (req, reply) => {
    await auth.logout(db, req.cookies[COOKIE]);
    reply.clearCookie(COOKIE, { path: "/" });
    return { ok: true };
  });
  app.get("/api/me", (req) => requireUser(req));

  // ---- dispatcher
  app.get("/api/summary", async (req) => {
    await requireUser(req, "dispatcher");
    return service.summary(db);
  });
  app.get("/api/drivers", async (req) => {
    await requireUser(req, "dispatcher");
    return db.query("select id, name from users where role = 'driver' order by name");
  });
  app.get<{ Querystring: { status?: string; q?: string } }>(
    "/api/parcels",
    { schema: { querystring: object({ status: { type: "string", maxLength: 20 }, q: { type: "string", maxLength: 100 } }, []) } },
    async (req) => {
      await requireUser(req, "dispatcher");
      return service.listParcels(db, req.query);
    },
  );
  app.post<{ Body: NewParcel }>(
    "/api/parcels",
    {
      schema: {
        body: object({
          customer: text(100),
          phone: { type: "string", pattern: "^\\+?[0-9][0-9 ]{7,18}$" },
          address: text(200),
          lat: { type: "number", minimum: -90, maximum: 90 },
          lng: { type: "number", minimum: -180, maximum: 180 },
          cod_amount: cents,
        }),
      },
    },
    async (req, reply) => {
      const user = await requireUser(req, "dispatcher");
      if (demo) {
        const [row] = await db.query<{ n: number }>("select count(*)::int as n from parcels");
        if (row!.n >= MAX_DEMO_PARCELS) throw new HttpError(409, "The demo is full. It starts over once a day.");
      }
      return reply.code(201).send(await service.createParcel(db, user, req.body));
    },
  );
  app.get<Params>("/api/parcels/:id", async (req) => {
    await requireUser(req, "dispatcher");
    return service.getParcel(db, paramId(req.params.id));
  });
  app.post<Params>("/api/parcels/:id/return", async (req) => {
    const user = await requireUser(req, "dispatcher");
    await service.returnParcel(db, user, paramId(req.params.id));
    return { ok: true };
  });
  app.post<{ Body: { parcel_ids: number[] } }>(
    "/api/rounds/preview",
    { schema: { body: object({ parcel_ids: parcelIds }) } },
    async (req) => {
      await requireUser(req, "dispatcher");
      return service.previewRoute(db, depot, req.body.parcel_ids);
    },
  );
  app.post<{ Body: { driver_id: number; parcel_ids: number[] } }>(
    "/api/rounds",
    { schema: { body: object({ driver_id: id, parcel_ids: parcelIds }) } },
    async (req, reply) => {
      const user = await requireUser(req, "dispatcher");
      const roundId = await service.createRound(db, user, depot, req.body.driver_id, req.body.parcel_ids);
      return reply.code(201).send(await service.getRound(db, user, roundId, depot));
    },
  );
  app.post<Params>("/api/rounds/:id/cancel", async (req) => {
    const user = await requireUser(req, "dispatcher");
    await service.cancelRound(db, user, paramId(req.params.id));
    return { ok: true };
  });
  app.post<Params & { Body: { counted: number; note: string } }>(
    "/api/rounds/:id/settle",
    { schema: { body: object({ counted: { ...cents, maximum: 60 * MAX_CENTIMES }, note: { type: "string", maxLength: 300 } }) } },
    async (req) => {
      const user = await requireUser(req, "dispatcher");
      return service.settleRound(db, user, paramId(req.params.id), req.body.counted, req.body.note);
    },
  );

  // ---- both roles; a driver only ever sees their own rounds
  app.get("/api/rounds", async (req) => {
    const user = await requireUser(req);
    return service.listRounds(db, user.role === "driver" ? user.id : undefined);
  });
  app.get<Params>("/api/rounds/:id", async (req) => {
    const user = await requireUser(req);
    return service.getRound(db, user, paramId(req.params.id), depot);
  });

  // ---- driver
  app.post<Params>("/api/rounds/:id/start", async (req) => {
    const user = await requireUser(req, "driver");
    await service.startRound(db, user, paramId(req.params.id));
    return { ok: true };
  });
  app.post<Params & { Body: StopInput }>(
    "/api/rounds/:id/stops/:parcelId",
    {
      schema: {
        body: {
          type: "object",
          oneOf: [
            object({ result: { const: "delivered" }, cash: cents }),
            object({ result: { const: "failed" }, reason: { enum: [...FAILURE_REASONS] } }),
          ],
        },
      },
    },
    async (req) => {
      const user = await requireUser(req, "driver");
      return service.recordStop(db, user, paramId(req.params.id), paramId(req.params.parcelId), req.body);
    },
  );

  // ---- the built web app
  const dist = fileURLToPath(new URL("../dist/", import.meta.url));
  if (existsSync(dist)) await app.register(serveStatic, { root: dist });
  app.setNotFoundHandler((req, reply) => {
    if (req.method === "GET" && !req.url.startsWith("/api/") && existsSync(dist)) return reply.sendFile("index.html");
    return reply.code(404).send({ error: "Not found" });
  });
  return app;
}
