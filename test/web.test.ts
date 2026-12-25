import { expect, test } from "vitest";
import { formatMoney, parseMoney } from "../shared/money.ts";
import { Outbox, type Report } from "../web/src/outbox.ts";

function phone() {
  const saved = new Map<string, string>();
  return { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v) };
}
const report = (parcel: number): Report => ({ round: 1, parcel, input: { result: "delivered", cash: 100 } });

test("reports made without signal are kept and sent in order once it is back", async () => {
  let online = false;
  const sent: number[] = [];
  const outbox = new Outbox("k", phone(), async (r) => (online ? (sent.push(r.parcel), "sent") : "retry"), () => {});
  await outbox.add(report(1));
  await outbox.add(report(2));
  await outbox.add(report(3));
  expect(outbox.waiting).toHaveLength(3);
  online = true;
  await outbox.flush();
  expect(sent).toEqual([1, 2, 3]);
  expect(outbox.waiting).toHaveLength(0);
});

test("reports survive the page being closed", async () => {
  const store = phone();
  await new Outbox("k", store, async () => "retry", () => {}).add(report(7));
  const sent: number[] = [];
  const reopened = new Outbox("k", store, async (r) => (sent.push(r.parcel), "sent"), () => {});
  await reopened.flush();
  expect(sent).toEqual([7]);
});

test("a refused report is set aside and does not hold up the others", async () => {
  const outbox = new Outbox("k", phone(), async (r) => (r.parcel === 1 ? { refused: "Already recorded" } : "sent"), () => {});
  await Promise.all([outbox.add(report(1)), outbox.add(report(2))]);
  expect(outbox.waiting).toHaveLength(0);
  expect(outbox.refused).toMatchObject([{ parcel: 1, why: "Already recorded" }]);
});

test("one stop is only queued once, and a report added while sending still goes out", async () => {
  const sent: number[] = [];
  const outbox = new Outbox("k", phone(), async (r) => (await new Promise((ok) => setTimeout(ok, 5)), sent.push(r.parcel), "sent"), () => {});
  const first = outbox.add(report(1));
  outbox.add(report(1));
  outbox.add(report(2));
  await first;
  expect(sent).toEqual([1, 2]);
});

test("unreadable saved data does not break the driver's page", () => {
  const store = phone();
  store.setItem("k", "{oops");
  expect(new Outbox("k", store, async () => "sent", () => {}).waiting).toEqual([]);
});

test("money is read and written without rounding", () => {
  expect(["349", "349.5", "1 249,50", "0", "1.10"].map(parseMoney)).toEqual([34900, 34950, 124950, 0, 110]);
  expect(["", "-5", "1.234", "12a", "."].map(parseMoney)).toEqual([null, null, null, null, null]);
  expect([34900, 34950, 124900, 0, 5].map(formatMoney)).toEqual(["349 DH", "349.50 DH", "1,249 DH", "0 DH", "0.05 DH"]);
});
