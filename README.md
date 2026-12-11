# Tutorial: Micro Frontends with Module Federation: One Page, Four Independently Deployed Apps

> Working example: the **Cat Adoption Platform**, `frontend/` (a `shell` host and three remotes)
>
> Repository: https://github.com/BogdanMitrea/micro-frontends-module-federation
>
> System overview, API and requirements coverage: [docs/system-overview.md](docs/system-overview.md) · C4/UML: [docs/architecture.md](docs/architecture.md)

## 1. The problem

The backend of the Cat Adoption Platform is split into microservices. Each service has its own
code, database and container, and can be deployed on its own. If the web app is one big
single-page application, that independence stops at the browser. A change to the shelter
dashboard means rebuilding and redeploying the whole UI, and a bug in one screen can break the
whole page.

**Micro frontends** apply the microservice idea to the UI. The page is split along business
features, and each part is built and deployed by its own team:

| Part | Feature | Who uses it |
|---|---|---|
| `shell` (host) | layout, login, navigation, WebSocket notifications, toasts | everyone |
| `browse-mfe` | cat gallery, filters, adoption form | visitors and adopters |
| `adoption-mfe` | "My applications" | adopters |
| `shelter-mfe` | cats, applications and insights for staff | shelter staff |

There are several ways to put micro frontends on one page:

| Approach | How it works | Downside |
|---|---|---|
| iframes | Each part is a separate page in a frame | Poor layout, routing and accessibility; heavy |
| Build-time packages | Each part is an npm package, the host bundles them | Not independent: every change needs a host rebuild |
| Web Components | Each part is a custom element | Framework interop and shared dependencies are manual |
| **Module Federation** | The host imports code from other apps **at runtime** | Needs a bundler plugin and a clear contract |

This tutorial uses **Module Federation**, with Vite and `@originjs/vite-plugin-federation`.

## 2. Architecture

```
 Browser ──▶ nginx gateway :8080
              │  /               ──▶ shell container        (index.html + host bundle)
              │  /mfe/browse/    ──▶ browse-mfe container   (remoteEntry.js + chunks)
              │  /mfe/adoption/  ──▶ adoption-mfe container
              │  /mfe/shelter/   ──▶ shelter-mfe container
              │  /api/*, /ws     ──▶ microservices

 shell (in the browser)
   import('browse/App')  ──▶ GET /mfe/browse/assets/remoteEntry.js ──▶ GET __federation_expose_App-<hash>.js
   React, ReactDOM       ──▶ shared: loaded once, used by the shell and every remote
```

Each remote publishes a small file, `remoteEntry.js`. It is the remote's **contract**: it lists the
modules the remote exposes and the dependencies it wants to share. The shell knows only the URL of
each `remoteEntry.js`. It does not know which version is deployed there. Redeploying a remote
changes what the shell loads the next time the page opens, with no shell rebuild.

## 3. Step by step

### 3.1 Expose a module from a remote

[`frontend/browse-mfe/vite.config.js`](frontend/browse-mfe/vite.config.js):

```js
export default defineConfig({
  base: '/mfe/browse/', // served by the gateway under this prefix
  plugins: [
    react(),
    federation({
      name: 'browse',
      filename: 'remoteEntry.js',
      exposes: { './App': './src/App.jsx' },
      shared: ['react', 'react-dom'],
    }),
  ],
  build: { target: 'esnext', modulePreload: false, cssCodeSplit: false },
});
```

- `exposes` is the public API of the remote. Only `./App` is exposed. Everything else in the
  remote is private.
- `base` must match the path the gateway serves the remote under. The chunks are loaded relative
  to `remoteEntry.js`, so a wrong `base` gives 404s for every chunk.
- `shared` lists libraries that must exist only once on the page. Two copies of React break
  hooks and context, so React and ReactDOM are shared.

`npm run build` produces this (sizes from a real build):

```
dist/assets/remoteEntry.js                               1.22 kB
dist/assets/__federation_fn_import-CQO5wiuc.js           4.96 kB
dist/assets/__federation_shared_react-VHpF-8Ix.js        6.85 kB
dist/assets/__federation_expose_App-DjFq01be.js         13.24 kB
dist/assets/__federation_shared_react-dom-BEtsUZLn.js  133.97 kB
```

The remote's own code is only about 13 kB. The shared React chunks are not downloaded twice,
because the shell already provides them.

### 3.2 Consume the remotes in the host

[`frontend/shell/vite.config.js`](frontend/shell/vite.config.js) maps a name to a URL:

```js
federation({
  name: 'shell',
  remotes: {
    browse: '/mfe/browse/assets/remoteEntry.js',
    adoption: '/mfe/adoption/assets/remoteEntry.js',
    shelter: '/mfe/shelter/assets/remoteEntry.js',
  },
  shared: ['react', 'react-dom'],
}),
```

[`frontend/shell/src/App.jsx`](frontend/shell/src/App.jsx) then imports them like any other
module. `React.lazy` makes the import happen only when the route is opened:

```js
const BrowseApp = lazy(() => import('browse/App'));
const AdoptionApp = lazy(() => import('adoption/App'));
const ShelterApp = lazy(() => import('shelter/App'));

const ROUTES = {
  browse: { label: 'Find a cat', component: BrowseApp, owner: 'browse-mfe' },
  applications: { label: 'My applications', component: AdoptionApp, owner: 'adoption-mfe', role: 'adopter' },
  shelter: { label: 'Shelter dashboard', component: ShelterApp, owner: 'shelter-mfe', role: 'staff' },
};
```

`import('browse/App')` is not resolved at build time. At runtime the plugin downloads
`remoteEntry.js`, then the exposed chunk. A visitor never downloads the staff dashboard,
because the `shelter` route is only shown to staff.

### 3.3 Isolate failures with an error boundary

A remote is a separate deployment, so it can be down. Without protection, a failed `import()`
throws during render and React unmounts the whole page. The shell wraps every remote in an error
boundary:

```jsx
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
          <p>The <code>{this.props.name}</code> micro frontend could not be loaded. ...</p>
          <button className="btn" onClick={() => location.reload()}>Try again</button>
        </div>
      );
    }
    return this.props.children;
  }
}

<RemoteBoundary key={active} name={ROUTES[active].owner}>
  <Suspense fallback={<div className="loading">Loading {ROUTES[active].owner}…</div>}>
    <Active api={api} user={user} />
  </Suspense>
</RemoteBoundary>
```

`Suspense` shows a loading state while the chunk downloads. `RemoteBoundary` catches a failed
load or a crash inside the remote. `key={active}` resets the boundary on navigation, so a broken
dashboard does not keep the gallery broken. The header, login and notifications belong to the
shell, so they keep working.

### 3.4 Define a small contract between shell and remotes

Micro frontends must not import each other's internals. Otherwise they are no longer independent.
The platform uses two channels only:

**Down (shell to remote): props.** Every remote's `App` receives the same two props: `api` (a
`fetch` wrapper that adds the JWT and handles `401`) and `user`. Remotes never read the token
themselves.

**Up and sideways: DOM `CustomEvent`s on `window`.** They are framework-agnostic and need no
shared library:

| Event | Sent by | Handled by | Purpose |
|---|---|---|---|
| `cat:toast` | any remote | shell | show a toast |
| `cat:navigate` | any remote | shell | change route, e.g. to `applications` after applying |
| `cat:login-required` | `browse-mfe` | shell | open the login dialog |
| `cat:notification` | shell | remotes | a server-side notification arrived |

A remote sends an event with one line:

```js
const emit = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }));
emit('cat:navigate', { route: 'applications' });
```

Only the shell holds the WebSocket. It forwards each notification as a DOM event
([`useNotifications.js`](frontend/shell/src/useNotifications.js)):

```js
window.dispatchEvent(new CustomEvent('cat:notification', { detail: msg.notification }));
```

and `adoption-mfe` refreshes when an adoption event arrives, without knowing about WebSockets:

```js
const onNotification = (e) => {
  if (!e.detail.type.startsWith('adoption.')) return;
  load();
};
window.addEventListener('cat:notification', onNotification);
```

### 3.5 Keep styles from colliding

All parts share one document, so CSS leaks. Each remote injects its own stylesheet once, with
class names that start with a prefix (`br-` for browse):

```js
if (!document.getElementById('browse-mfe-styles')) {
  const el = document.createElement('style');
  el.id = 'browse-mfe-styles';
  el.textContent = CSS;
  document.head.appendChild(el);
}
```

The shell defines **design tokens** as CSS variables (`--pm-primary`, `--pm-surface`, ...).
Remotes use them with a fallback (`var(--pm-surface, #fff)`), so the app looks like one product
inside the shell and still renders on its own.

### 3.6 Build and deploy each part on its own

One [`frontend/Dockerfile`](frontend/Dockerfile) builds any part; Compose passes the name:

```yaml
browse-mfe:
  build: { context: ./frontend, args: { APP: browse-mfe } }
```

Each part becomes its own nginx container. The gateway routes a path prefix to each one
([`gateway/nginx.conf`](gateway/nginx.conf)), so the browser sees a single origin and needs no
CORS:

```nginx
location /mfe/browse/ { proxy_pass http://browse_mfe/; }
location /mfe/shelter/ { proxy_pass http://shelter_mfe/; }
location / { proxy_pass http://shell_mfe; }
```

Caching makes runtime updates work. Inside each container
([`frontend/nginx.static.conf`](frontend/nginx.static.conf)):

```nginx
# The remote entry is the MFE's "contract": never cache it, so a redeployed MFE is picked up immediately.
location = /assets/remoteEntry.js { add_header Cache-Control "no-cache"; }
# Hashed bundles can be cached forever.
location /assets/ { add_header Cache-Control "public, max-age=31536000, immutable"; }
```

`remoteEntry.js` keeps the same name in every release, so the browser must revalidate it. The
chunks it points to have content hashes in their names, so they can be cached forever. A new
deploy changes `remoteEntry.js`, which points to new hashed chunks.

### 3.7 Develop a remote in isolation

Each remote also has a standalone entry ([`browse-mfe/src/main.jsx`](frontend/browse-mfe/src/main.jsx))
that renders `App` with a simple `api` and `user={null}`. A team can work on its part without
running the shell:

```bash
cd frontend/browse-mfe && npm install && npm run dev   # http://localhost:5001/mfe/browse/
```

The dev server proxies `/api` to the running gateway, so the remote works against the real backend.

## 4. Try it

```bash
docker compose up -d --build
```

Open http://localhost:8080 and the browser DevTools **Network** tab. Opening the page loads
`/mfe/browse/assets/remoteEntry.js`. Log in as staff (`staff@shelter.cat` / `whiskers123`): only
then are the `/mfe/shelter/...` files downloaded.

**Failure isolation.** Stop one micro frontend and reload the shelter dashboard:

```bash
docker compose stop shelter-mfe
```

The dashboard shows "This section is currently unavailable. The shelter-mfe micro frontend could
not be loaded." Navigation, login, the notification bell and **Find a cat** still work. Start it
again and click **Try again**:

```bash
docker compose start shelter-mfe
```

**Independent deployment.** Change a heading in `frontend/browse-mfe/src/App.jsx`, then rebuild only
that container:

```bash
docker compose up -d --build browse-mfe
```

Reload the page. The new heading appears, but the shell image was not rebuilt or restarted.

## 5. Limits and next steps

- **Shared dependency versions.** Every part must use compatible React versions. Here they are all
  pinned to `18.3.1`. Upgrading React means a coordinated change; that is the price of sharing.
- **No type checking across the contract.** If a remote renames a prop or an event, nothing fails
  at build time. Document the contract and test it, for example with a browser test that loads the composed app.
- **Runtime URLs are fixed at build time.** The remote URLs are in the shell's Vite config. For
  per-environment URLs or canary releases, load a small manifest at startup and register the
  remotes dynamically.
- **Too many remotes hurt performance.** Each one adds requests. Split by business feature, not
  by component.

## 6. Summary

Module Federation lets the browser assemble one page from separately built and deployed apps. A
remote exposes a module through `remoteEntry.js`. The host imports it at runtime with
`lazy(() => import('browse/App'))`, and React is shared so it loads once. To stay independent and
resilient, wrap every remote in an error boundary, keep the contract small (props down, DOM events
up), prefix styles, and never cache `remoteEntry.js`. Each part then ships in its own container,
and the frontend becomes as independently deployable as the microservices behind it.
