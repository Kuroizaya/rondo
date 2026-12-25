import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import type { Parcel, Point, RoundDetail, RoutePreview, Summary } from "../../../shared/types.ts";
import { formatMoney } from "../../../shared/money.ts";
import { api, messageOf, useData } from "../api.ts";
import { RouteMap, type Pin } from "../Map.tsx";
import { count, km, Problem } from "../ui.tsx";

const NONE: Parcel[] = [];

export function Plan({ depot }: { depot: Point }) {
  const navigate = useNavigate();
  const ready = useData<Parcel[]>("/parcels?status=ready", 10_000);
  const totals = useData<Summary>("/summary", 10_000);
  const drivers = useData<{ id: number; name: string }[]>("/drivers");
  const [ticked, setTicked] = useState<number[]>([]);
  const [route, setRoute] = useState<RoutePreview>();
  const [driver, setDriver] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const parcels = ready.data ?? NONE;
  const byId = useMemo(() => new Map(parcels.map((p) => [p.id, p])), [parcels]);
  // A colleague may have planned one of the ticked parcels in the meantime.
  const picked = ticked.filter((id) => byId.has(id));
  const pickedKey = picked.join();

  useEffect(() => {
    if (!pickedKey) return setRoute(undefined);
    const abort = new AbortController();
    const wait = setTimeout(() => {
      api<RoutePreview>("/rounds/preview", { parcel_ids: pickedKey.split(",").map(Number) }, abort.signal).then(
        (preview) => (setRoute(preview), setError(undefined)),
        (err) => abort.signal.aborted || setError(messageOf(err)),
      );
    }, 150);
    return () => {
      clearTimeout(wait);
      abort.abort();
    };
  }, [pickedKey]);

  const toggle = (id: number) => setTicked((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  const order = picked.length ? (route?.order.filter((id) => picked.includes(id)) ?? []) : [];
  const upToDate = order.length === picked.length && route?.order.length === picked.length;
  const pins = parcels.map((p): Pin => {
    const place = order.indexOf(p.id);
    return { id: p.id, lat: p.lat, lng: p.lng, title: `${p.customer}, ${p.address}`, label: place < 0 ? "" : String(place + 1), look: picked.includes(p.id) ? "picked" : "idle" };
  });
  const cash = picked.reduce((sum, id) => sum + byId.get(id)!.cod_amount, 0);
  const saved = route && upToDate ? route.km_unplanned - route.km : 0;

  async function create() {
    setBusy(true);
    setError(undefined);
    try {
      const round = await api<RoundDetail>("/rounds", { driver_id: Number(driver), parcel_ids: picked });
      navigate(`/rounds/${round.id}`);
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
      ready.reload();
    }
  }

  return (
    <main className="split">
      <section className="panel">
        {totals.data && (
          <dl className="figures">
            <div><dt>On the road</dt><dd>{totals.data.out}</dd></div>
            <div><dt>Delivered today</dt><dd>{totals.data.delivered_today}</dd></div>
            <div><dt>Cash with drivers</dt><dd>{formatMoney(totals.data.cash_with_drivers)}</dd></div>
          </dl>
        )}
        <div className="panel-head">
          <h1>{ready.data ? count(parcels.length, "parcel") : "Parcels"} ready to go</h1>
          {parcels.length > 0 && (
            <button className="btn btn-quiet" onClick={() => setTicked(picked.length ? [] : parcels.slice(0, 60).map((p) => p.id))}>
              {picked.length ? "Clear" : "Pick all"}
            </button>
          )}
        </div>
        <Problem>{ready.error}</Problem>
        {ready.data && !parcels.length && <p className="empty">Everything is planned. New parcels show up here as soon as they are added.</p>}
        <ul className="picklist">
          {parcels.map((p) => (
            <li key={p.id}>
              <label>
                <input type="checkbox" checked={picked.includes(p.id)} onChange={() => toggle(p.id)} />
                <span className="pick-body">
                  <strong>{p.customer}</strong>
                  <span>{p.address}</span>
                  {p.attempts > 0 && <span className="stop-reason">{count(p.attempts, "failed attempt")}</span>}
                </span>
                <span className="stop-cash">{p.cod_amount ? formatMoney(p.cod_amount) : "Paid"}</span>
              </label>
            </li>
          ))}
        </ul>
        <div className="dock">
          <Problem>{error}</Problem>
          {picked.length === 0 ? (
            <p>Tick parcels, or tap them on the map, to plan a round.</p>
          ) : (
            <>
              <p className="route-facts" aria-live="polite">
                <strong>{upToDate ? km(route!.km) : "…"}</strong>
                <span>
                  {count(picked.length, "stop")}, {formatMoney(cash)} to collect
                  {saved >= 0.1 && <em>{km(saved)} shorter than in the order picked</em>}
                </span>
              </p>
              <div className="dock-row">
                <select aria-label="Driver" value={driver} onChange={(e) => setDriver(e.target.value)}>
                  <option value="">Choose a driver</option>
                  {drivers.data?.map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </select>
                <button className="btn btn-main" disabled={!driver || busy} onClick={create}>
                  Create round
                </button>
              </div>
            </>
          )}
        </div>
      </section>
      <RouteMap depot={depot} pins={pins} route={order.map((id) => byId.get(id)!)} onPin={toggle} label="Map of the parcels ready to go" />
    </main>
  );
}
