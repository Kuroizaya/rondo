import { expect, test } from "vitest";
import type { Point } from "../shared/types.ts";
import { distance, planRoute, tourLength } from "../server/route.ts";

const depot = { lat: 35.5722, lng: -5.3611 };

function random(seed: number) {
  return () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
}
function scatter(count: number, seed: number): Point[] {
  const next = random(seed);
  return Array.from({ length: count }, () => ({ lat: depot.lat + (next() - 0.5) / 20, lng: depot.lng + (next() - 0.5) / 20 }));
}
function* permutations<T>(items: T[]): Generator<T[]> {
  if (items.length < 2) return yield items;
  for (const [i, item] of items.entries()) for (const rest of permutations(items.toSpliced(i, 1))) yield [item, ...rest];
}

test("distance matches a known one: Tétouan to Tangier is about 47 km", () => {
  expect(distance({ lat: 35.5785, lng: -5.3684 }, { lat: 35.7595, lng: -5.834 })).toBeCloseTo(46.7, 0);
});

test("a route visits every stop exactly once and is never longer than the order given", () => {
  for (let seed = 1; seed <= 40; seed++) {
    const stops = scatter(1 + (seed % 25), seed);
    const route = planRoute(depot, stops);
    expect(new Set(route.stops)).toEqual(new Set(stops));
    expect(route.stops).toHaveLength(stops.length);
    expect(route.km).toBeLessThanOrEqual(route.kmUnplanned + 1e-9);
  }
});

test("on small rounds the route is within 5% of the best one on average", () => {
  let total = 0;
  const cases = 20;
  for (let seed = 1; seed <= cases; seed++) {
    const stops = scatter(7, seed * 97);
    let best = Infinity;
    for (const order of permutations(stops)) best = Math.min(best, tourLength(depot, order));
    total += planRoute(depot, stops).km / best;
  }
  expect(total / cases).toBeLessThan(1.05);
});

test("stops at the same address do not trip the planner", () => {
  const same = Array.from({ length: 5 }, () => ({ lat: 35.58, lng: -5.35 }));
  expect(planRoute(depot, same).stops).toHaveLength(5);
});
