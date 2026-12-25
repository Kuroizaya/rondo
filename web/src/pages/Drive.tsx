import { useEffect, useReducer, useState } from "react";
import { FAILURE_REASONS, type Round, type RoundDetail, type Stop, type StopInput, type User } from "../../../shared/types.ts";
import { formatMoney } from "../../../shared/money.ts";
import { api, ApiError, messageOf, useData } from "../api.ts";
import { Outbox, type Report } from "../outbox.ts";
import { count, km, Problem, StopLine } from "../ui.tsx";

async function send({ round, parcel, input }: Report) {
  try {
    await api(`/rounds/${round}/stops/${parcel}`, input);
    return "sent" as const;
  } catch (err) {
    // Only a clear "no" from the server takes a report out of the line.
    const final = err instanceof ApiError && [400, 403, 404, 409].includes(err.status);
    return final ? { refused: err.message } : ("retry" as const);
  }
}

export function Drive({ user, signOut }: { user: User; signOut: () => void }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  // Reports the server has accepted, kept so a stop does not reopen while the round is being reloaded.
  const [accepted] = useState(() => new Map<string, StopInput>());
  const [outbox] = useState(
    () =>
      new Outbox(`rondo-outbox-${user.id}`, localStorage, async (report) => {
        const outcome = await send(report);
        if (outcome === "sent") accepted.set(`${report.round}-${report.parcel}`, report.input);
        return outcome;
      }, redraw),
  );
  const rounds = useData<Round[]>("/rounds", 20_000);
  const current = rounds.data?.find((r) => r.status === "active");
  const detail = useData<RoundDetail>(current ? `/rounds/${current.id}` : null, 20_000);
  const [error, setError] = useState<string>();

  useEffect(() => {
    const retry = () => void outbox.flush();
    retry();
    const timer = setInterval(retry, 8_000);
    window.addEventListener("online", retry);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", retry);
    };
  }, [outbox]);

  const refresh = () => (rounds.reload(), detail.reload());
  const report = (parcel: number, input: StopInput) => void outbox.add({ round: current!.id, parcel, input }).then(refresh);
  const start = (id: number) => api(`/rounds/${id}/start`, {}).then(() => (setError(undefined), refresh()), (err) => setError(messageOf(err)));
  const leave = () => {
    if (!outbox.waiting.length || confirm("Some stops are not sent yet. They stay on this phone and are sent the next time you sign in here. Sign out?")) signOut();
  };

  // What the phone knows, on top of what the server has confirmed.
  const waiting = new Map(outbox.waiting.filter((r) => r.round === current?.id).map((r) => [r.parcel, r.input]));
  const stops = (detail.data?.stop_list ?? []).map((s): Stop => {
    const input = s.result ? undefined : (waiting.get(s.parcel_id) ?? accepted.get(`${current?.id}-${s.parcel_id}`));
    if (!input) return s;
    return input.result === "delivered" ? { ...s, result: "delivered", cash: input.cash } : { ...s, result: "failed", reason: input.reason };
  });
  const next = stops.find((s) => !s.result);
  const cash = stops.reduce((sum, s) => sum + s.cash, 0);
  const planned = rounds.data?.filter((r) => r.status === "planned") ?? [];
  const toHandOver = rounds.data?.filter((r) => r.status === "done").reduce((sum, r) => sum + r.cash_expected, 0) ?? 0;

  return (
    <main className="drive">
      <header className="bar">
        <span className="logo">Rondo</span>
        <span className="who">{user.name}</span>
        <button className="btn btn-dark" onClick={leave}>Sign out</button>
      </header>

      {outbox.waiting.length > 0 && (
        <p className="offline" role="status">{count(outbox.waiting.length, "stop")} saved on this phone, sent when the signal is back.</p>
      )}
      {outbox.refused.map((r) => (
        <div key={`${r.round}-${r.parcel}`} className="problem" role="alert">
          A stop in round {r.round} was not accepted: {r.why}. Tell your dispatcher. <button className="btn" onClick={() => outbox.dismissRefused()}>Got it</button>
        </div>
      ))}
      <Problem>{error ?? (rounds.data ? undefined : rounds.error)}</Problem>

      {current && next && <NextStop key={next.parcel_id} stop={next} total={stops.length} onReport={report} />}
      {current && detail.data && (
        <section className="drive-list">
          <h2>{next ? "The round" : "Last stop done"}</h2>
          <p>{formatMoney(cash)} collected, {stops.filter((s) => s.result).length} of {count(stops.length, "stop")} done</p>
          <StopLine stops={stops} note={(s) => (waiting.has(s.parcel_id) ? "Waiting to be sent" : null)} />
        </section>
      )}

      {rounds.data && !current && (
        <>
          {toHandOver > 0 && (
            <section className="handover">
              <p>Hand over to your dispatcher</p>
              <strong className="cash-sum">{formatMoney(toHandOver)}</strong>
            </section>
          )}
          {planned.map((r) => (
            <section key={r.id} className="start">
              <h1>{count(r.stops, "stop")}, {km(r.km)}</h1>
              <p>Round {r.id}, planned for {r.day}</p>
              <button className="btn btn-vis" onClick={() => start(r.id)}>Start round</button>
            </section>
          ))}
          {!planned.length && <p className="empty">No round waiting for you. It shows up here once your dispatcher plans one.</p>}
        </>
      )}
    </main>
  );
}

/** Two steps to report, so a double tap can never record the wrong stop. */
function NextStop({ stop, total, onReport }: { stop: Stop; total: number; onReport: (parcel: number, input: StopInput) => void }) {
  const [step, setStep] = useState<"choose" | "delivered" | "failed">("choose");
  const due = stop.cod_amount ? formatMoney(stop.cod_amount) : null;
  return (
    <section className="next">
      <p className="next-no">Stop {stop.position} of {total}</p>
      <h1>{stop.customer}</h1>
      <p className="next-address">{stop.address}</p>
      <div className="next-links">
        <a className="btn btn-dark" href={`https://www.google.com/maps/dir/?api=1&destination=${stop.lat},${stop.lng}`} target="_blank" rel="noreferrer">Directions</a>
        <a className="btn btn-dark" href={`tel:${stop.phone.replaceAll(" ", "")}`}>Call</a>
      </div>
      <div className="collect">
        <span>{due ? "Collect" : "Nothing to collect"}</span>
        <strong>{due ?? "Already paid"}</strong>
      </div>
      {step === "choose" && (
        <div className="next-actions">
          <button className="btn btn-vis" onClick={() => setStep("delivered")}>Delivered</button>
          <button className="btn btn-dark" onClick={() => setStep("failed")}>Not delivered</button>
        </div>
      )}
      {step === "delivered" && (
        <div className="next-actions">
          <button className="btn btn-dark" onClick={() => setStep("choose")}>Back</button>
          <button className="btn btn-vis" onClick={() => onReport(stop.parcel_id, { result: "delivered", cash: stop.cod_amount })}>
            {due ? `Yes, I have the ${due}` : "Yes, handed over"}
          </button>
        </div>
      )}
      {step === "failed" && (
        <div className="next-actions">
          <button className="btn btn-dark" onClick={() => setStep("choose")}>Back</button>
          {FAILURE_REASONS.map((reason) => (
            <button key={reason} className="btn btn-reason" onClick={() => onReport(stop.parcel_id, { result: "failed", reason })}>{reason}</button>
          ))}
        </div>
      )}
    </section>
  );
}
