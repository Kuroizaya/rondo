import { useEffect, useState } from "react";
import { Navigate, NavLink, Outlet, Route, Routes } from "react-router";
import type { Config, User } from "../../shared/types.ts";
import { api, ApiError, messageOf } from "./api.ts";
import { Drive } from "./pages/Drive.tsx";
import { Login } from "./pages/Login.tsx";
import { Parcels } from "./pages/Parcels.tsx";
import { Plan } from "./pages/Plan.tsx";
import { RoundPage, Rounds } from "./pages/Rounds.tsx";
import { Track } from "./pages/Track.tsx";

export function App() {
  return (
    <Routes>
      <Route path="/track/:token" element={<Track />} />
      <Route path="*" element={<Staff />} />
    </Routes>
  );
}

type Session = { config: Config; user: User | null };

function Staff() {
  const [session, setSession] = useState<Session>();
  const [error, setError] = useState<string>();
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    const me = api<User>("/me").catch((err) => {
      if (err instanceof ApiError && err.status === 401) return null;
      throw err;
    });
    Promise.all([api<Config>("/config"), me]).then(
      ([config, user]) => (setSession({ config, user }), setError(undefined)),
      (err) => setError(messageOf(err)),
    );
  }, [turn]);

  useEffect(() => {
    const signedOut = () => setSession((s) => s && { ...s, user: null });
    window.addEventListener("signed-out", signedOut);
    return () => window.removeEventListener("signed-out", signedOut);
  }, []);

  if (error)
    return (
      <main className="blank">
        <p>{error}</p>
        <button className="btn" onClick={() => setTurn((n) => n + 1)}>
          Try again
        </button>
      </main>
    );
  if (!session) return <main className="blank" aria-busy="true" />;

  const { config, user } = session;
  if (!user) return <Login demo={config.demo} onUser={(u) => setSession({ config, user: u })} />;

  const signOut = () => api("/logout", {}).then(() => setSession({ config, user: null }), (err) => alert(messageOf(err)));

  if (user.role === "driver") return <Drive key={user.id} user={user} signOut={signOut} />;
  return (
    <Routes>
      <Route element={<Office user={user} signOut={signOut} />}>
        <Route index element={<Plan depot={config.depot} />} />
        <Route path="rounds" element={<Rounds />}>
          <Route path=":id" element={<RoundPage />} />
        </Route>
        <Route path="parcels" element={<Parcels depot={config.depot} />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

function Office({ user, signOut }: { user: User; signOut: () => void }) {
  return (
    <div className="office">
      <header className="bar">
        <span className="logo">Rondo</span>
        <nav aria-label="Main">
          <NavLink to="/" end>
            Plan
          </NavLink>
          <NavLink to="/rounds">Rounds</NavLink>
          <NavLink to="/parcels">Parcels</NavLink>
        </nav>
        <span className="who">{user.name}</span>
        <button className="btn btn-dark" onClick={signOut}>
          Sign out
        </button>
      </header>
      <Outlet />
    </div>
  );
}
