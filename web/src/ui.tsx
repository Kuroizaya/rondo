import { useState, type ReactNode } from "react";
import type { ParcelEvent, ParcelStatus, Round, RoundStatus, Stop } from "../../shared/types.ts";
import { formatMoney } from "../../shared/money.ts";

export const PARCEL_STATUS: Record<ParcelStatus, string> = {
  ready: "Ready",
  planned: "Planned",
  out: "On the road",
  delivered: "Delivered",
  to_return: "To return",
  returned: "Returned",
};
export const ROUND_STATUS: Record<RoundStatus, string> = {
  planned: "Not started",
  active: "On the road",
  done: "Cash to count",
  settled: "Settled",
  cancelled: "Cancelled",
};
export const EVENT: Record<ParcelEvent["type"], string> = {
  created: "Parcel registered",
  planned: "Added to a round",
  unplanned: "Round cancelled",
  out: "Left the shop",
  delivered: "Delivered",
  failed: "Not delivered",
  returned: "Back at the shop",
};

export const Tag = ({ of, children }: { of: string; children: ReactNode }) => <span className={`tag tag-${of}`}>{children}</span>;

export const time = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export const km = (value: number) => `${value.toFixed(1)} km`;

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const Problem = ({ children }: { children?: ReactNode }) =>
  children ? (
    <p className="problem" role="alert">
      {children}
    </p>
  ) : null;

export function CopyButton({ text, children }: { text: string; children: ReactNode }) {
  const [state, setState] = useState<"" | "Copied" | "Could not copy">("");
  return (
    <button
      type="button"
      className="btn btn-quiet"
      onClick={() => {
        navigator.clipboard.writeText(text).then(() => setState("Copied"), () => setState("Could not copy"));
        setTimeout(() => setState(""), 2000);
      }}
    >
      <span aria-live="polite">{state || children}</span>
    </button>
  );
}

/** The stops of a round on the dashed line that also draws the route on the map. */
export function StopLine({ stops, note }: { stops: Stop[]; note?: (stop: Stop) => string | null }) {
  return (
    <ol className="stopline">
      {stops.map((s) => (
        <li key={s.parcel_id} className={s.result ?? "open"}>
          <span className="stop-no">{s.position}</span>
          <div className="stop-body">
            <strong>{s.customer}</strong>
            <span>{s.address}</span>
            {s.reason && <span className="stop-reason">{s.reason}</span>}
            {note?.(s) && <span className="stop-reason">{note(s)}</span>}
          </div>
          <span className="stop-cash">{s.cod_amount ? formatMoney(s.cod_amount) : "Paid"}</span>
        </li>
      ))}
    </ol>
  );
}

export function Progress({ round }: { round: Round }) {
  const part = (n: number) => ({ width: `${(100 * n) / Math.max(1, round.stops)}%` });
  return (
    <div className="progress" role="img" aria-label={`${round.delivered} delivered, ${round.failed} not delivered, out of ${round.stops}`}>
      <i className="ok" style={part(round.delivered)} />
      <i className="bad" style={part(round.failed)} />
    </div>
  );
}
