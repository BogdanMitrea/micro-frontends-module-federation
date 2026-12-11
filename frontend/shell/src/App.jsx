import { Component, Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { createApi, loadSession, saveSession } from './api.js';
import { useNotifications } from './useNotifications.js';
import AuthDialog from './AuthDialog.jsx';

// Remote micro frontends, loaded at runtime via Module Federation.
const BrowseApp = lazy(() => import('browse/App'));
const AdoptionApp = lazy(() => import('adoption/App'));
const ShelterApp = lazy(() => import('shelter/App'));

const ROUTES = {
  browse: { label: 'Find a cat', component: BrowseApp, owner: 'browse-mfe' },
  applications: { label: 'My applications', component: AdoptionApp, owner: 'adoption-mfe', role: 'adopter' },
  shelter: { label: 'Shelter dashboard', component: ShelterApp, owner: 'shelter-mfe', role: 'staff' },
};

const currentRoute = () => location.hash.replace(/^#\/?/, '') || 'browse';

/** Isolates failures: if one micro frontend is down, the rest of the app keeps working. */
class RemoteBoundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="remote-error">
          <h2>This section is currently unavailable</h2>
          <p>The <code>{this.props.name}</code> micro frontend could not be loaded. The rest of the application is unaffected.</p>
          <button className="btn" onClick={() => location.reload()}>Try again</button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [session, setSession] = useState(loadSession);
  const [route, setRoute] = useState(currentRoute);
  const [authOpen, setAuthOpen] = useState(false);
  const [toasts, setToasts] = useState([]);
  const [bellOpen, setBellOpen] = useState(false);

  const user = session?.user ?? null;

  const toast = useCallback((title, body, kind = 'info') => {
    const id = crypto.randomUUID();
    setToasts((t) => [...t, { id, title, body, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);

  const logout = useCallback(() => {
    saveSession(null);
    setSession(null);
    location.hash = '#/browse';
  }, []);

  const api = useMemo(() => createApi(session?.token, () => {
    logout();
    toast('Session expired', 'Please log in again.', 'warn');
  }), [session?.token, logout, toast]);

  const notifications = useNotifications(session?.token, (n) => toast(n.title, n.body, 'live'));

  // Router + the shell <-> micro frontend contract (DOM events).
  useEffect(() => {
    const onHash = () => setRoute(currentRoute());
    const onToast = (e) => toast(e.detail.title, e.detail.body, e.detail.kind);
    const onLoginRequired = () => setAuthOpen(true);
    const onNavigate = (e) => { location.hash = `#/${e.detail.route}`; };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('cat:toast', onToast);
    window.addEventListener('cat:login-required', onLoginRequired);
    window.addEventListener('cat:navigate', onNavigate);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('cat:toast', onToast);
      window.removeEventListener('cat:login-required', onLoginRequired);
      window.removeEventListener('cat:navigate', onNavigate);
    };
  }, [toast]);

  const visibleRoutes = Object.entries(ROUTES).filter(([, r]) => !r.role || r.role === user?.role);
  const active = ROUTES[route] && (!ROUTES[route].role || ROUTES[route].role === user?.role) ? route : 'browse';
  const Active = ROUTES[active].component;

  const onAuthenticated = (s) => {
    saveSession(s);
    setSession(s);
    setAuthOpen(false);
    toast(`Signed in as ${s.user.name}`, s.user.role === 'staff' ? 'Staff account' : 'Adopter account', 'success');
    if (s.user.role === 'staff') location.hash = '#/shelter';
  };

  return (
    <div className="shell">
      <header className="topbar">
        <a className="brand" href="#/browse">
          <span className="brand__mark">CA</span>
          <span>Cat Adoption <b>Platform</b></span>
        </a>

        <nav className="nav">
          {visibleRoutes.map(([key, r]) => (
            <a key={key} href={`#/${key}`} className={key === active ? 'nav__link nav__link--active' : 'nav__link'}>
              {r.label}
            </a>
          ))}
        </nav>

        <div className="topbar__right">
          <span className={`live live--${notifications.status}`} title="Server-side notifications (WebSocket)">
            <span className="live__dot" />
            {notifications.status === 'live' ? `Live · ${notifications.instance?.slice(0, 8) ?? ''}` : 'Reconnecting…'}
          </span>

          <div className="bell">
            <button
              className="icon-btn"
              aria-label="Notifications"
              onClick={() => { setBellOpen((o) => !o); notifications.markRead(); }}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
                <path d="M13.73 21a2 2 0 0 1-3.46 0" />
              </svg>
              {notifications.unread > 0 && <span className="badge">{notifications.unread}</span>}
            </button>
            {bellOpen && (
              <div className="bell__panel" onMouseLeave={() => setBellOpen(false)}>
                <div className="bell__title">Notifications</div>
                {notifications.items.length === 0 && <div className="bell__empty">No notifications yet.</div>}
                {notifications.items.map((n) => (
                  <div key={n.id} className="bell__item">
                    <div className="bell__item-title">{n.title}</div>
                    <div className="bell__item-body">{n.body}</div>
                    <div className="bell__item-time">{new Date(n.createdAt).toLocaleString()}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {user ? (
            <div className="user">
              <span className="user__avatar">{user.name[0]?.toUpperCase()}</span>
              <span className="user__name">
                {user.name}
                <small>{user.role}</small>
              </span>
              <button className="btn btn--ghost" onClick={logout}>Log out</button>
            </div>
          ) : (
            <button className="btn" onClick={() => setAuthOpen(true)}>Log in</button>
          )}
        </div>
      </header>

      <main className="content">
        <RemoteBoundary key={active} name={ROUTES[active].owner}>
          <Suspense fallback={<div className="loading">Loading {ROUTES[active].owner}…</div>}>
            <Active api={api} user={user} />
          </Suspense>
        </RemoteBoundary>
      </main>

      <footer className="footer">
        Shell + 3 micro frontends · REST through nginx · live updates via WebSocket + Redis
      </footer>

      {authOpen && <AuthDialog onClose={() => setAuthOpen(false)} onAuthenticated={onAuthenticated} />}

      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast--${t.kind}`}>
            <b>{t.title}</b>
            {t.body && <span>{t.body}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}
