# Rondo

Delivery rounds for small shops that sell cash on delivery. A dispatcher picks parcels and gets a short route,
a driver runs it from a phone, the customer follows a private link, and the cash is counted at the end of the day.

**[Try the live demo](https://rondo-haytame.vercel.app)**: one click signs you in as the dispatcher or as a driver.

![Planning a round: seven parcels ticked, with the route drawn on the map](docs/plan.jpg)

**Backend:** TypeScript on Node 22, Fastify, PostgreSQL, plain SQL.
**Frontend:** React, TypeScript, Vite, Leaflet with OpenStreetMap.
**Tests:** 37, run on every push against both an embedded database and a PostgreSQL server.

The people, parcels and amounts in the demo are invented.

## What it does

- **Plans the route.** Nearest neighbour, then 2-opt, which undoes crossings. The result is never longer than the order the parcels were picked in. On random seven-stop rounds the tests check that it stays within 5% of the best possible route on average.
- **Keeps going without signal.** Each stop report is saved on the phone first and sent after. If the connection drops, the driver carries on, and the reports go out in order when it is back.
- **Counts the cash.** The app knows what each driver collected. If the amount handed over is different, the round cannot be settled without a note.
- **Handles failed deliveries.** The parcel goes back to the ready list, and after three attempts it goes back to the shop.
- **Tells the customer where they are in line.** The tracking page shows the stops left and the cash to have ready. It never shows a name, phone number or address, because links get forwarded.

<p>
  <img src="docs/drive.jpg" width="250" alt="The driver's phone: next stop, amount to collect, and two large buttons">
  <img src="docs/offline.jpg" width="250" alt="The driver's phone without signal: two stops saved, waiting to be sent">
</p>

## Run it

You need Node 22.18 or newer. There is no database to install: without `DATABASE_URL` it runs on
[PGlite](https://pglite.dev), PostgreSQL compiled to WebAssembly, in memory.

```sh
npm install
npm run build
npm start        # http://127.0.0.1:8095
```

The sign-in page has a button for each demo role. To work on the web app, run `npm run dev` and `npm run dev:web` side by side.

With Docker, on a real PostgreSQL server:

```sh
docker compose up --build    # http://localhost:8080
```

### Settings

| Variable | Default | |
|---|---|---|
| `DATABASE_URL` | none | PostgreSQL server. Required in production unless `DEMO=1` |
| `DEMO` | on, off in production | Fills an empty database and shows the demo sign-in buttons |
| `PORT`, `HOST` | `8095`, `127.0.0.1` | |
| `DEPOT_LAT`, `DEPOT_LNG` | Tétouan | Where every round starts and ends |
| `DEMO_RESET` | off | Set to `1` to start the demo over at a sign-in, once the last visitors have left or it is a day old |
| `TRUST_PROXY` | off | Set to `1` behind a reverse proxy, so the app sees the real host and client address |

### Hosting the demo

The live demo runs on Vercel, with PostgreSQL on Neon. The web app is static, and `api/index.ts` runs the same Fastify app as one
function. `vercel.json` holds the settings; the only variable to set is `DATABASE_URL`. The migrations run during the build.

It also fits in one container. `docker build .` makes a single container with the app and its own small PostgreSQL, sized for free hosts: CI runs it with 256 MB of
memory and a quarter of a CPU. Its data starts over with the container.

### Real use

Build the `app` stage of the Dockerfile and give it a `DATABASE_URL`. Leave `DEMO` off, serve it over HTTPS, and create the first accounts:

```sh
DATABASE_URL=... RONDO_PASSWORD=... npm run create-user -- dispatcher lina@example.com "Lina"
```

## Design decisions

**The rules that matter live in the database.** A parcel can be waiting in one round only, a driver has one active round, and a
parcel's history cannot be edited. The code checks these too, to give a useful message, but partial unique indexes and a trigger
are what guarantee them. One test has eight dispatchers plan the same parcels at once and checks that a single round comes out.

**Sending twice is safe.** A phone on a weak signal cannot know whether its last request arrived, so it sends it again. The server
locks the round, sees the stop is already recorded with the same result, and changes nothing. A different result is refused.

**Reporting a stop takes two taps.** The next stop appears where the last one was, so a double tap on a single button would mark
the wrong parcel as delivered.

**Money is in centimes, as integers.** Amounts typed in are read digit by digit and never pass through a float.

**Sessions, not tokens in the browser.** The cookie is `HttpOnly` and the database keeps only a hash of it. Signing out ends the
session on the server. A driver who asks for someone else's round gets the same 404 as for one that does not exist.

## Limits

- Distances are straight lines, not streets. A road-aware planner would take its distances from a routing service such as OSRM.
- The driver's page has to be open already when the signal drops. Opening it offline would need a service worker.
- One shop per installation.
- The sign-in limit is kept in memory, so it is per server process.

## Layout

```
api/          the API as a Vercel function
server/       API: app.ts (routes), service.ts (rules), route.ts (planner), auth.ts, db.ts
  migrations/ SQL, applied once at start
shared/       types and money, used by both sides
web/src/      React app: pages/, Map.tsx, outbox.ts (stop reports kept on the phone)
test/         API, planner and phone outbox
```
