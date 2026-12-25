import { useParams } from "react-router";
import type { Tracking } from "../../../shared/types.ts";
import { formatMoney } from "../../../shared/money.ts";
import { useData } from "../api.ts";
import { count, EVENT, time } from "../ui.tsx";

function headline(t: Tracking): [title: string, text: string] {
  switch (t.status) {
    case "out":
      return t.stops_before === 0
        ? ["You are next", "The driver is on the way to you."]
        : ["On the road", `${count(t.stops_before ?? 0, "stop")} before yours.`];
    case "delivered":
      return ["Delivered", "Thank you for your order."];
    case "to_return":
    case "returned":
      return ["Going back to the shop", "We could not deliver it. Contact the shop to arrange it again."];
    default:
      return t.events.some((e) => e.type === "failed")
        ? ["We will try again", "The last visit did not work out. Your parcel goes out with a later round."]
        : ["Getting ready", "Your parcel is at the shop and leaves with the next round."];
  }
}

export function Track() {
  const { token } = useParams();
  const { data, error } = useData<Tracking>(`/track/${encodeURIComponent(token!)}`, 20_000);
  const [title, text] = data ? headline(data) : ["", ""];
  const open = data && ["ready", "planned", "out"].includes(data.status);
  return (
    <main className="track">
      <span className="logo">Rondo</span>
      {!data && error && <><h1>Parcel not found</h1><p>{error}. Check the link the shop sent you.</p></>}
      {data && (
        <>
          <p className="track-ref">{data.ref}</p>
          <h1>{title}</h1>
          <p>{text}</p>
          {open && data.cod_amount > 0 && (
            <div className="collect"><span>Have ready in cash</span><strong>{formatMoney(data.cod_amount)}</strong></div>
          )}
          <ol className="history">
            {data.events.toReversed().map((e, i) => (
              <li key={i}><strong>{EVENT[e.type]}</strong><span>{time(e.at)}</span></li>
            ))}
          </ol>
        </>
      )}
    </main>
  );
}
