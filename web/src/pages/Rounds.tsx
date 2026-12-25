import { useState, type FormEvent } from "react";
import { NavLink, Outlet, useMatch, useNavigate, useOutletContext, useParams } from "react-router";
import type { Round, RoundDetail } from "../../../shared/types.ts";
import { formatMoney, parseMoney } from "../../../shared/money.ts";
import { api, messageOf, useData } from "../api.ts";
import { RouteMap } from "../Map.tsx";
import { count, km, Problem, Progress, ROUND_STATUS, StopLine, Tag } from "../ui.tsx";

export function Rounds() {
  const { data, error, reload } = useData<Round[]>("/rounds", 10_000);
  const open = useMatch("/rounds/:id");
  return (
    <main className={open ? "rounds rounds-open" : "rounds"}>
      <section className="panel rounds-list">
        <div className="panel-head">
          <h1>Rounds</h1>
        </div>
        <Problem>{error}</Problem>
        {data && !data.length && <p className="empty">No rounds yet. Plan the first one from the Plan page.</p>}
        <ul className="cards">
          {data?.map((r) => (
            <li key={r.id}>
              <NavLink to={`/rounds/${r.id}`}>
                <span className="card-top">
                  <strong>{r.driver}</strong>
                  <Tag of={r.status}>{ROUND_STATUS[r.status]}</Tag>
                </span>
                <Progress round={r} />
                <span className="card-facts">
                  Round {r.id}, {r.delivered + r.failed} of {count(r.stops, "stop")}, {km(r.km)}
                </span>
              </NavLink>
            </li>
          ))}
        </ul>
      </section>
      {open ? <Outlet context={reload} /> : <p className="empty rounds-hint">Choose a round to see its stops and its cash.</p>}
    </main>
  );
}

export function RoundPage() {
  const { id } = useParams();
  const { data: round, error, reload } = useData<RoundDetail>(`/rounds/${id}`, 5_000);
  const reloadList = useOutletContext<() => void>();
  const navigate = useNavigate();
  const [problem, setProblem] = useState<string>();

  if (!round) return <div className="round"><Problem>{error}</Problem></div>;

  async function cancel() {
    if (!confirm("Cancel this round? Its parcels go back to the ready list.")) return;
    try {
      await api(`/rounds/${id}/cancel`, {});
      reloadList();
      navigate("/");
    } catch (err) {
      setProblem(messageOf(err));
      reload();
    }
  }

  return (
    <div className="round" key={round.id}>
      <section className="round-side">
        <NavLink to="/rounds" end className="back">All rounds</NavLink>
        <header className="round-head">
          <h2>{round.driver}</h2>
          <Tag of={round.status}>{ROUND_STATUS[round.status]}</Tag>
        </header>
        <p className="round-facts">
          Round {round.id}, {round.day}. {count(round.stops, "stop")} over {km(round.km)}.
        </p>
        <Problem>{problem ?? error}</Problem>
        {round.status === "planned" && <button className="btn" onClick={cancel}>Cancel round</button>}
        {(round.status === "active" || round.status === "done" || round.status === "settled") && (
          <Cash round={round} onSettled={() => (reload(), reloadList())} />
        )}
        <StopLine stops={round.stop_list} />
      </section>
      <RouteMap
        depot={round.depot}
        route={round.stop_list}
        pins={round.stop_list.map((s) => ({ id: s.parcel_id, lat: s.lat, lng: s.lng, label: String(s.position), title: `${s.customer}, ${s.address}`, look: s.result ?? "picked" }))}
        label="Map of the round"
      />
    </div>
  );
}

function Cash({ round, onSettled }: { round: RoundDetail; onSettled: () => void }) {
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  if (round.status === "active")
    return <div className="cash"><p>Collected so far</p><strong className="cash-sum">{formatMoney(round.cash_expected)}</strong></div>;

  if (round.status === "settled") {
    const difference = round.cash_counted! - round.cash_expected;
    return (
      <div className="cash">
        <p>Cash handed over</p>
        <strong className="cash-sum">{formatMoney(round.cash_counted!)}</strong>
        <p>{difference === 0 ? "Matches what was collected." : <Difference value={difference} />}</p>
        {round.cash_note && <p className="stop-reason">{round.cash_note}</p>}
      </div>
    );
  }

  const amount = parseMoney(counted);
  const difference = amount === null ? 0 : amount - round.cash_expected;

  async function settle(e: FormEvent) {
    e.preventDefault();
    if (amount === null) return setError("Enter the amount counted, for example 744 or 744.50");
    setBusy(true);
    try {
      await api(`/rounds/${round.id}/settle`, { counted: amount, note });
      onSettled();
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  }

  return (
    <form className="cash" onSubmit={settle}>
      <p>{round.driver} should hand over</p>
      <strong className="cash-sum">{formatMoney(round.cash_expected)}</strong>
      <label>
        Cash counted
        <input inputMode="decimal" value={counted} onChange={(e) => (setCounted(e.target.value), setError(undefined))} placeholder="0.00" required />
      </label>
      {difference !== 0 && (
        <label>
          <Difference value={difference} />
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="What explains it?" maxLength={300} required />
        </label>
      )}
      <Problem>{error}</Problem>
      <button className="btn btn-main" disabled={busy}>Settle round</button>
    </form>
  );
}

const Difference = ({ value }: { value: number }) => (
  <span className="difference">{formatMoney(Math.abs(value))} {value < 0 ? "missing" : "too much"}</span>
);
