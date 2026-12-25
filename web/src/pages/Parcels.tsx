import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { Parcel, ParcelDetail, Point } from "../../../shared/types.ts";
import { formatMoney, parseMoney } from "../../../shared/money.ts";
import { api, messageOf, useData } from "../api.ts";
import { RouteMap } from "../Map.tsx";
import { count, CopyButton, EVENT, PARCEL_STATUS, Problem, Tag, time } from "../ui.tsx";

export function Parcels({ depot }: { depot: Point }) {
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState<number | "new">();
  const { data, error, reload } = useData<Parcel[]>(`/parcels?${new URLSearchParams({ q, status })}`, 15_000);

  useEffect(() => {
    const wait = setTimeout(() => setQ(search), 250);
    return () => clearTimeout(wait);
  }, [search]);

  return (
    <main className="page">
      <div className="panel-head">
        <h1>Parcels</h1>
        <button className="btn btn-main" onClick={() => setOpen("new")}>New parcel</button>
      </div>
      <div className="filters">
        <input type="search" aria-label="Search parcels" placeholder="Name, phone, address or RD number" maxLength={100} value={search} onChange={(e) => setSearch(e.target.value)} />
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Every status</option>
          {Object.entries(PARCEL_STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      <Problem>{error}</Problem>
      {data && !data.length && <p className="empty">{q || status ? "No parcel matches this search." : "No parcels yet."}</p>}
      {data && data.length > 0 && (
        <table>
          <thead>
            <tr><th>Parcel</th><th>Customer</th><th>Address</th><th>Status</th><th className="num">To collect</th></tr>
          </thead>
          <tbody>
            {data.map((p) => (
              <tr key={p.id}>
                <td><button className="ref" onClick={() => setOpen(p.id)}>{p.ref}</button></td>
                <td>{p.customer}</td>
                <td>{p.address}</td>
                <td><Tag of={p.status}>{PARCEL_STATUS[p.status]}</Tag></td>
                <td className="num">{p.cod_amount ? formatMoney(p.cod_amount) : "Paid"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {open === "new" && <NewParcel depot={depot} onClose={() => setOpen(undefined)} onCreated={(p) => (reload(), setOpen(p.id))} />}
      {typeof open === "number" && <ParcelCard key={open} id={open} onClose={() => setOpen(undefined)} onChanged={reload} />}
    </main>
  );
}

function Dialog({ title, wide, onClose, children }: { title: string; wide?: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} className={wide ? "wide" : ""} aria-label={title} onCancel={(e) => (e.preventDefault(), onClose())}>
      <header>
        <h2>{title}</h2>
        <button type="button" className="btn btn-quiet" onClick={onClose}>Close</button>
      </header>
      {children}
    </dialog>
  );
}

function ParcelCard({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const { data: p, error, reload } = useData<ParcelDetail>(`/parcels/${id}`);
  const [problem, setProblem] = useState<string>();
  const markReturned = () =>
    api(`/parcels/${id}/return`, {}).then(() => (reload(), onChanged()), (err) => setProblem(messageOf(err)));

  return (
    <Dialog title={p?.ref ?? "Parcel"} onClose={onClose}>
      <Problem>{problem ?? error}</Problem>
      {p && (
        <>
          <p className="parcel-who">
            <strong>{p.customer}</strong>
            <a href={`tel:${p.phone.replaceAll(" ", "")}`}>{p.phone}</a>
            <span>{p.address}</span>
          </p>
          <p className="parcel-state">
            <Tag of={p.status}>{PARCEL_STATUS[p.status]}</Tag>
            <span>{p.cod_amount ? `${formatMoney(p.cod_amount)} on delivery` : "Already paid"}</span>
            {p.attempts > 0 && <span>{count(p.attempts, "failed attempt")}</span>}
          </p>
          <ol className="history">
            {p.events.map((e, i) => (
              <li key={i}>
                <strong>{EVENT[e.type]}</strong>
                <span>{time(e.at)}{e.by && `, ${e.by}`}{e.round_id && `, round ${e.round_id}`}</span>
                {e.detail && <span className="stop-reason">{e.detail}</span>}
              </li>
            ))}
          </ol>
          <footer>
            {p.status === "to_return" && <button className="btn btn-main" onClick={markReturned}>Mark as returned</button>}
            <CopyButton text={`${location.origin}/track/${p.tracking_token}`}>Copy tracking link</CopyButton>
            <a className="btn btn-quiet" href={`/track/${p.tracking_token}`} target="_blank" rel="noreferrer">Open tracking page</a>
          </footer>
        </>
      )}
    </Dialog>
  );
}

function NewParcel({ depot, onClose, onCreated }: { depot: Point; onClose: () => void; onCreated: (p: Parcel) => void }) {
  const [at, setAt] = useState<Point>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const field = (name: string) => String(form.get(name)).trim();
    const cod_amount = parseMoney(field("amount"));
    if (cod_amount === null) return setError("Enter the amount to collect, for example 349 or 349.50. Use 0 if it is already paid.");
    if (!at) return setError("Tap the map to place the address.");
    setBusy(true);
    try {
      onCreated(await api<Parcel>("/parcels", { customer: field("customer"), phone: field("phone"), address: field("address"), cod_amount, ...at }));
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  }

  return (
    <Dialog title="New parcel" wide onClose={onClose}>
      <form className="new-parcel" onSubmit={submit}>
        <div className="fields">
          <label>Customer<input name="customer" maxLength={100} required autoFocus /></label>
          <label>Phone<input name="phone" type="tel" pattern="\+?[0-9][0-9 ]{7,18}" title="Digits and spaces, with an optional + in front" required /></label>
          <label>Address<input name="address" maxLength={200} required /></label>
          <label>To collect, in DH<input name="amount" inputMode="decimal" placeholder="0 if already paid" required /></label>
          <Problem>{error}</Problem>
          <button className="btn btn-main" disabled={busy}>Add parcel</button>
        </div>
        <div className="place">
          <p aria-live="polite">{at ? "Address placed. Tap again to move it." : "Tap the map to place the address."}</p>
          <RouteMap depot={depot} pins={at ? [{ ...at, id: 0, label: "", title: "New parcel", look: "picked" }] : []} onPlace={(p) => (setAt(p), setError(undefined))} label="Map to place the address" />
        </div>
      </form>
    </Dialog>
  );
}
