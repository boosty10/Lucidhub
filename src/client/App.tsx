import { useEffect, useState } from "react";
import type { AdminInfo } from "../shared/protocol.ts";
import { AwardsPage } from "./Awards.tsx";
import { EventPage, EventsPage, NewEventPage } from "./Events.tsx";
import { GamesPage } from "./Games.tsx";
import { OverviewPage } from "./Overview.tsx";
import { PrizesPage } from "./Prizes.tsx";
import { type Page, useRoute } from "./router.ts";
import { SettingsPage } from "./Settings.tsx";
import { HubProvider, useHub } from "./ui.tsx";

const LOGIN_ERRORS: Record<string, string> = {
  not_admin: "That Discord account isn't a Jflo Hub admin. Add its ID to ADMIN_DISCORD_IDS in the hub's .env and restart.",
  cancelled: "Discord login was cancelled.",
  login_failed: "Something went wrong signing in with Discord. Please try again.",
  not_configured: "Discord login isn't set up yet — fill in DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET (see SETUP.md).",
};

type MeState = { status: "loading" } | { status: "signedOut" } | { status: "player"; name: string } | { status: "signedIn"; admin: AdminInfo };

export function App() {
  const [me, setMe] = useState<MeState>({ status: "loading" });
  const [error] = useState(() => {
    const code = new URLSearchParams(location.search).get("error");
    if (code) history.replaceState(null, "", location.pathname + location.hash);
    return code ? (LOGIN_ERRORS[code] ?? LOGIN_ERRORS.login_failed!) : null;
  });

  useEffect(() => {
    fetch("/api/me")
      .then(async (r) => {
        if (r.ok) {
          setMe({ status: "signedIn", admin: await r.json() });
          return;
        }
        const play = await fetch("/api/play/me");
        if (play.ok) {
          const body = (await play.json()) as { displayName?: string };
          setMe({ status: "player", name: body.displayName || "Player" });
          return;
        }
        setMe({ status: "signedOut" });
      })
      .catch(() => setMe({ status: "signedOut" }));
  }, []);

  if (me.status === "loading") return <div className="center muted">Loading…</div>;
  if (me.status === "player") return <PlayerRedirect />;
  if (me.status === "signedOut") return <Login error={error} />;
  return (
    <HubProvider>
      <Shell admin={me.admin} onLogout={() => setMe({ status: "signedOut" })} />
    </HubProvider>
  );
}

function PlayerRedirect() {
  useEffect(() => {
    location.href = "/play";
  }, []);
  return <div className="center muted">Opening the hub…</div>;
}

function Login({ error }: { error: string | null }) {
  return (
    <main className="center login-page">
      <div className="card login">
        <div className="logo" aria-hidden="true"><BrandMark /></div>
        <h1>
          JFLO <b>GAMES</b>
        </h1>
        <p className="muted">Play. Compete. Win together. One Discord login covers the lobby and the admin desk.</p>
        {error && <p className="error">{error}</p>}
        <a className="btn discord" href="/auth/discord">
          Sign in with Discord
        </a>
        <p className="fine">Admins land on the dashboard. Everyone else goes to the games.</p>
      </div>
    </main>
  );
}

const NAV: { page: Page | "ducks"; href: string; label: string; icon: string }[] = [
  { page: "overview", href: "#/", label: "Overview", icon: "overview" },
  { page: "events", href: "#/events", label: "Events", icon: "events" },
  { page: "prizes", href: "#/prizes", label: "Prizes", icon: "prizes" },
  { page: "awards", href: "#/awards", label: "Deliveries", icon: "deliveries" },
  { page: "games", href: "#/games", label: "Games", icon: "games" },
  { page: "ducks", href: "/ducks", label: "Duck Race", icon: "ducks" },
  { page: "settings", href: "#/settings", label: "Settings", icon: "settings" },
];

function BrandMark() {
  return <svg className="orb" viewBox="0 0 64 48" aria-hidden="true"><path d="M8 38 14 16l12 12L32 8l6 20 12-12 6 22H8z" /><rect x="10" y="38" width="44" height="6" rx="2" /></svg>;
}

function NavIcon({ name }: { name: string }) {
  const paths: Record<string, string> = {
    "home": "M4 11 12 4l8 7M6 10v9h12v-9",
    "overview": "M4 5h16v14H4zM4 10h16M10 10v9",
    "events": "M4 6h16v14H4zM8 3v5M16 3v5M4 11h16",
    "prizes": "M4 9h16v11H4zM3 6h18v4H3zM12 6v14M12 6C7 6 6 2 9 2c2 0 3 4 3 4Zm0 0c5 0 6-4 3-4-2 0-3 4-3 4Z",
    "deliveries": "M3 5h18v14H3zM3 6l9 7 9-7",
    "games": "M3 8h18v10H3zM8 11v4M6 13h4M15 12h.1M17 14h.1",
    "ducks": "M4 17c0-4 3-7 7-7h2V6a3 3 0 0 1 6 0v4l2 2h-5v3c0 4-3 6-7 6-3 0-5-2-5-4ZM17 6h.1",
    "settings": "M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1 1-3ZM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z",
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name] ?? paths["overview"]} /></svg>;
}

function Shell({ admin, onLogout }: { admin: AdminInfo; onLogout: () => void }) {
  const route = useRoute();
  const { bot } = useHub();
  const active: Page = route.page === "event" || route.page === "new-event" ? "events" : route.page;

  const logout = async () => {
    await fetch("/auth/logout", { method: "POST" });
    onLogout();
  };

  return (
    <div className="shell">
      <aside className="sidebar">
        <a className="brand" href="#/">
          <BrandMark />
          <span className="wordmark">
            <span className="wm-name">JFLO</span><span className="wm-sub">GAMES</span>
          </span>
        </a>
        <nav>
          <a href="/play">
            <span className="icon"><NavIcon name="home" /></span>
            <span>Player hub</span>
          </a>
          {NAV.map((n) => (
            <a key={n.page} href={n.href} className={active === n.page ? "active" : ""} aria-current={active === n.page ? "page" : undefined}>
              <span className="icon"><NavIcon name={n.icon} /></span>
              <span>{n.label}</span>
            </a>
          ))}
        </nav>
        <div className="sidebar-foot">
          <span className={`pill ${bot?.online ? "ok" : "bad"}`} title={bot?.tag ?? ""}>
            Bot {bot?.online ? "online" : "offline"}
          </span>
          <div className="me">
            <img src={admin.avatarUrl} alt="" width={26} height={26} />
            <span>{admin.username}</span>
            <button className="link" onClick={logout}>
              Sign out
            </button>
          </div>
        </div>
      </aside>
      <main className="content">
        {route.page === "overview" && <OverviewPage />}
        {route.page === "events" && <EventsPage />}
        {route.page === "new-event" && <NewEventPage />}
        {route.page === "event" && route.id !== null && <EventPage id={route.id} />}
        {route.page === "prizes" && <PrizesPage />}
        {route.page === "awards" && <AwardsPage />}
        {route.page === "games" && <GamesPage />}
        {route.page === "settings" && <SettingsPage />}
      </main>
    </div>
  );
}
