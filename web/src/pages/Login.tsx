import { useState, type FormEvent } from "react";
import type { User } from "../../../shared/types.ts";
import { api, messageOf } from "../api.ts";
import { Problem } from "../ui.tsx";

const DEMO = [
  { email: "dispatch@rondo.test", title: "Lina, dispatcher", text: "Plan rounds, follow them, count the cash" },
  { email: "youssef@rondo.test", title: "Youssef, driver", text: "Two stops done, four to go. Made for a phone" },
];

export function Login({ demo, onUser }: { demo: boolean; onUser: (user: User) => void }) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function signIn(email: string, password: string) {
    setBusy(true);
    setError(undefined);
    try {
      onUser(await api<User>("/login", { email, password }));
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    signIn(String(form.get("email")), String(form.get("password")));
  }

  return (
    <main className="login">
      <section className="login-side">
        <span className="logo">Rondo</span>
        <h1>Every parcel delivered, every dirham counted.</h1>
        <ol className="login-road">
          <li>Pick the parcels, get the shortest route</li>
          <li>Drive it from a phone, signal or not</li>
          <li>Count the cash against what was due</li>
        </ol>
      </section>
      <section className="login-form">
        {demo && (
          <>
            <h2>Try the demo</h2>
            <div className="demo">
              {DEMO.map((d) => (
                <button key={d.email} disabled={busy} onClick={() => signIn(d.email, "rondo-demo")}>
                  <strong>{d.title}</strong>
                  <span>{d.text}</span>
                </button>
              ))}
            </div>
          </>
        )}
        <h2>Sign in</h2>
        <form onSubmit={submit}>
          <label>
            Email
            <input name="email" type="email" autoComplete="username" required />
          </label>
          <label>
            Password
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
          <Problem>{error}</Problem>
          <button className="btn btn-main" disabled={busy}>
            Sign in
          </button>
        </form>
      </section>
    </main>
  );
}
