// Shapes that travel between the API and the web app.

export type Role = "dispatcher" | "driver";
export type ParcelStatus = "ready" | "planned" | "out" | "delivered" | "to_return" | "returned";
export type RoundStatus = "planned" | "active" | "done" | "settled" | "cancelled";
export type StopResult = "delivered" | "failed";

export interface User {
  id: number;
  name: string;
  email: string;
  role: Role;
}

export interface Point {
  lat: number;
  lng: number;
}

export interface Parcel extends Point {
  id: number;
  ref: string;
  tracking_token: string;
  customer: string;
  phone: string;
  address: string;
  cod_amount: number;
  status: ParcelStatus;
  attempts: number;
  created_at: string;
}

export interface ParcelEvent {
  type: "created" | "planned" | "unplanned" | "out" | "delivered" | "failed" | "returned";
  detail: string | null;
  at: string;
  by: string | null;
  round_id: number | null;
}

export interface ParcelDetail extends Parcel {
  events: ParcelEvent[];
}

export interface NewParcel extends Point {
  customer: string;
  phone: string;
  address: string;
  cod_amount: number;
}

export interface Stop extends Point {
  parcel_id: number;
  position: number;
  ref: string;
  customer: string;
  phone: string;
  address: string;
  cod_amount: number;
  result: StopResult | null;
  reason: string | null;
  cash: number;
  done_at: string | null;
}

export interface Round {
  id: number;
  driver_id: number;
  driver: string;
  day: string;
  status: RoundStatus;
  km: number;
  km_unplanned: number;
  stops: number;
  delivered: number;
  failed: number;
  cash_expected: number;
  cash_counted: number | null;
  cash_note: string | null;
}

export interface RoundDetail extends Round {
  depot: Point;
  stop_list: Stop[];
}

export interface RoutePreview {
  order: number[];
  km: number;
  km_unplanned: number;
}

export type StopInput = { result: "delivered"; cash: number } | { result: "failed"; reason: string };

export interface Summary {
  ready: number;
  out: number;
  delivered_today: number;
  to_return: number;
  cash_with_drivers: number;
}

export interface Config {
  demo: boolean;
  depot: Point;
}

export interface Tracking {
  ref: string;
  status: ParcelStatus;
  cod_amount: number;
  stops_before: number | null;
  events: { type: ParcelEvent["type"]; at: string }[];
}

export const FAILURE_REASONS = ["No answer", "Asked for another day", "Refused the parcel", "Wrong address"] as const;
export const MAX_ATTEMPTS = 3;
