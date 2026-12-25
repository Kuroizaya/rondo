import type { Point } from "../shared/types.ts";

const EARTH_KM = 6371;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Straight-line distance between two points, in km. */
export function distance(a: Point, b: Point): number {
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Length of depot -> every stop in order -> depot. */
export function tourLength(depot: Point, stops: Point[]): number {
  let km = 0;
  let here = depot;
  for (const stop of stops) {
    km += distance(here, stop);
    here = stop;
  }
  return km + distance(here, depot);
}

/** Always drive to the closest stop left. Quick, but it tends to leave a long way home. */
function nearestNeighbour<T extends Point>(depot: Point, stops: T[]): T[] {
  const left = [...stops];
  const tour: T[] = [];
  let here = depot;
  while (left.length) {
    let best = 0;
    for (let i = 1; i < left.length; i++) {
      if (distance(here, left[i]!) < distance(here, left[best]!)) best = i;
    }
    const next = left.splice(best, 1)[0]!;
    tour.push(next);
    here = next;
  }
  return tour;
}

/** Reverses stretches of the tour for as long as that makes it shorter, which removes crossings. */
function twoOpt<T extends Point>(depot: Point, stops: T[]): T[] {
  const tour = [...stops];
  const at = (i: number): Point => tour[i] ?? depot; // -1 and length are the depot
  let improved = true;
  while (improved) {
    improved = false;
    for (let i = 0; i < tour.length - 1; i++) {
      for (let j = i + 1; j < tour.length; j++) {
        const before = distance(at(i - 1), at(i)) + distance(at(j), at(j + 1));
        const after = distance(at(i - 1), at(j)) + distance(at(i), at(j + 1));
        if (after < before - 1e-9) {
          tour.splice(i, j - i + 1, ...tour.slice(i, j + 1).reverse());
          improved = true;
        }
      }
    }
  }
  return tour;
}

/** The better of two improved tours, so the result is never longer than the order it was given. */
export function planRoute<T extends Point>(depot: Point, stops: T[]): { stops: T[]; km: number; kmUnplanned: number } {
  const tours = [twoOpt(depot, nearestNeighbour(depot, stops)), twoOpt(depot, stops)];
  const [best] = tours.sort((a, b) => tourLength(depot, a) - tourLength(depot, b));
  return { stops: best!, km: tourLength(depot, best!), kmUnplanned: tourLength(depot, stops) };
}
