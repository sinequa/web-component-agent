# `@sinequa/agent` web components

Angular Elements build that publishes the [`@sinequa/agent`](../agent) library as browser
**custom elements**, so the new agent UI can be embedded in non-Angular hosts (a CMS, a React
app, a plain HTML page). It is the agent-library counterpart of [`sba/web-component`](../web-component),
which does the same for the legacy `@sinequa/assistant` library.

## Elements

| Element | Wraps | Key properties | Notes |
| --- | --- | --- | --- |
| `<sq-agent>` | `AgentInjector` | `instanceId` (required), `chatId`, `activeAgent`, `staticFilters`, `preappliedFilters`, `staticWorkspaces`, `preappliedWorkspaces`, `userPrompt`, `enabled` | The main, self-contained chat (input, messages, tool cards, toolbars). `activeAgent` boots (or switches to) that agent; `staticFilters` is an invisible Enterprise Search scope; `preappliedFilters` seeds the Enterprise Search selection on every fresh session and agent change; `staticWorkspaces` imposes workspace ids on every message (locked in the Workspaces panel, replacing the agent's own, `[]` meaning none); `preappliedWorkspaces` seeds the workspace selection on every fresh session and agent change; `userPrompt` prefills the composer on fresh sessions. The two filter properties take a filter object or an array of filters, the two workspace properties an array of workspace ids; all four must be set as properties (an attribute string is ignored). The `agent-lifecycle` event reports the moments that re-time them. |
| `<sq-saved-chats>` | `SavedChatComponent` | `instanceId`, `activeChatId`, `searchText`, `readonly` | Saved-conversations list. Emits `sq-chat-selected`. |
| `<sq-saved-chats-dialog>` | `SavedChatsDialogComponent` | `instanceId`, `open` | Searchable modal. Set `open = true` to show; the element resets `open` to `false` on every close (Escape, outside click, close button, chat selection) and emits `sq-dialog-closed`. |
| `<sq-settings>` | `SettingsComponent` | `debug` | Appearance / language / debug / logout menu. Instance-agnostic. The logout entry dispatches `agent-logout` (see Events). |
| `<sq-agent-preview>` | The demo's preview components (`PreviewContent`, `PreviewActions`) | `instanceId` (required) | Document preview for the `<sq-agent>` with the same `instanceId`: a reference or document-card click in that agent opens the document here, with the cited passage highlighted (when the Preview web service allows custom highlights), the page navigator and the zoom and highlight actions. Hidden while closed; the host owns the layout. Emits `sq-preview-open` (cancelable), `sq-preview-closed` and `sq-preview-unavailable` (see [Document preview](#document-preview)). |

All properties are set imperatively on the DOM element (e.g. `el.instanceId = 'chatSearchInstance'`),
which is how Angular Elements maps component inputs. Boolean inputs (`enabled`, `readonly`, `open`,
`debug`) also work as HTML attributes with the native convention: presence means `true`
(`<sq-saved-chats readonly>`), the string `"false"` means `false`.

## Build

```bash
npm ci --legacy-peer-deps
npm run build
```

Output lands in `dist/agent-element/browser/`. The relevant artifacts for a host page are:

- `main.js`: registers the custom elements (loaded as an ES module)
- `polyfills.js`: Angular polyfills (if emitted)
- `styles.css`: the compiled Tailwind + theme stylesheet (required for correct rendering)
- `atomic.js`: the `@sinequa/atomic` runtime SDK, copied by the `postbuild` step. Optional: the
  demo host does not use it (config/auth go through the bootstrap options); it is available for
  hosts that want to drive atomic directly (note: separate instance from the elements bundle)
- `assets/`: fonts, logos, the Transloco translation files (`assets/i18n/…`), and the script and
  stylesheet of the preview frame (`assets/preview.js`, `assets/preview.css`, see [Document preview](#document-preview))
- `preview/preview.js` and `preview.css`: the same preview frame files, where the platform's default Preview web
  service looks for them

`outputHashing` is disabled so filenames are stable and can be referenced directly by a host page.

### Serve locally

Before serving, configure the demo for your backend:

1. In [`vite/vite.config.ts`](vite/vite.config.ts), set **`API_URL`** to your Sinequa backend (the proxy target for `/api`, `/endpoints`, `/xdownload`, `/auth/redirect`).
2. In [`src/index.html`](src/index.html), set the demo constants:
   - **`APP_NAME`**: the Sinequa application name (must match the backend app).
   - **`INSTANCE_ID`**: the agent instance id (a key in the app-customization "agents" JSON).
   - **`STATIC_BEARER_TOKEN`**: a bearer token for local dev (exchanged for a CSRF web token). Leave empty to use the interactive `login()` / OAuth flow instead.

```bash
cd vite && npm install && cd ..   # one-time: install the Vite harness deps
npm start
```

This builds and then serves `dist/agent-element/browser/` with Vite over HTTPS on
`https://localhost:4200`, proxying `/api`, `/endpoints` (SignalR websocket), `/xdownload`, and
`/auth/redirect` to the backend configured in [`vite/vite.config.ts`](vite/vite.config.ts)
(defaults to `http://localhost`).

## Host integration

The agent library reads its runtime config from `@sinequa/atomic`'s global config, and its
per-instance configuration from the Sinequa server's app-customization JSON.

**Important: one atomic instance.** The elements bundle (`main.js`) contains its own bundled copy
of `@sinequa/atomic`. It is a *different* module instance from the standalone `atomic.js`, with
independent global-config and token state. So the host must **not** call `setGlobalConfig` / `login`
on `atomic.js` and expect the elements to see it. Instead, the host passes its config to the
bootstrap, and the bundle configures + authenticates on its own instance.

`main.ts` does not auto-bootstrap; it exposes `window.__bootstrapSinequaAgentElements(options)` and
dispatches a `sq-agent-elements-loaded` event once ready. The bootstrap performs, in order:
`setGlobalConfig` → authenticate → `createApplication` → register elements.

The bootstrap is **memoized**: the first call wins and every later call returns the same promise
(its options are ignored), so re-entrant hosts cannot re-authenticate or create a second Angular
application. A **rejected** bootstrap clears the memo, so the host can retry after, e.g., a bad
token. Loading two copies of the bundle on one page fails fast with a descriptive error.

`bootstrapAgentElements(options)` options:

| Option | Required | Purpose |
| --- | --- | --- |
| `app` | yes | Sinequa application name (must match the backend app). |
| `token` | no | Static bearer token for local dev; exchanged for a CSRF web token. |
| `backendUrl` | no | Backend URL. Omit for same-origin (dev-server proxy) setups. |
| `oauthProvider` / `samlProvider` | no | Provider for the interactive `login()` flow (used when no `token`). |
| `useCredentials` | no | Send credentials with requests. |
| `trustedImageOrigins` | no | Origins (`https://images.example.com`) whose images an answer shows at once, besides the host page's and the backend's; `['*']` shows every image at once, but one on the REST API path (`/api/vN/`) of the host page or the backend, which never loads. Any other image in an answer shows a button that loads it (see Notes). |

Minimal host flow (see [`src/index.html`](src/index.html) for a complete example):

```html
<script type="module">
  // Wait for main.js to register the bootstrap, then run it.
  if (!window.__bootstrapSinequaAgentElements) {
    await new Promise(r => document.addEventListener('sq-agent-elements-loaded', r, { once: true }));
  }
  await window.__bootstrapSinequaAgentElements({ app: 'agent', token: '<bearer-token>' });

  const agent = document.createElement('sq-agent');
  agent.instanceId = 'chatSearchInstance';
  document.body.appendChild(agent);
</script>
```

`app` and `instanceId` must match the backend app and an entry in its app-customization "agents"
JSON, respectively. The host does not need to import `atomic.js` (the copied SDK bundle remains
available for hosts that want to drive atomic directly, but it is a separate instance from the
elements).

### Events

The Agent communicates with the host via bubbling DOM `CustomEvent`s (there are no Angular
`@Output`s). The demo host page re-implements the toast/clipboard UX that the Angular demo gets from
host directives by listening for these:

| Event | Direction | Detail |
| --- | --- | --- |
| `agent-new-chat` | host → agent | `{ instanceId }`: resets the conversation. Dispatch on `document`. |
| `agent-retry-connection` | host → agent | `{ instanceId }`: soft reconnect. |
| `sq-chat-selected` | `<sq-saved-chats>` → host | the selected `SavedChat`. Typically sets `chatId` on `<sq-agent>`. |
| `sq-dialog-closed` | `<sq-saved-chats-dialog>` → host | no detail. Fired on every close; the element has already reset its own `open` property. |
| `agent-logout` | `<sq-settings>` → host | no detail. The bundle clears the Sinequa session itself in response (not cancelable; best-effort server-side cookie deletion when `useCredentials` is true, so avoid hard-navigating synchronously); the host handles post-logout UX (redirect, messaging). |
| `agent-connection-lost` / `agent-reconnecting` / `agent-reconnected` | agent → host | `{ instanceId, … }` connection lifecycle. |
| `agent-error` | agent → host | `{ id, instanceId, error?, errorMessage? }`. |
| `agent-saved-chat` | agent / `<sq-saved-chats>` → host | `{ id, instanceId, chatId?, error?, errorMessage? }`. |
| `agent-lifecycle` | agent → host | `{ id, instanceId, … }` session moments: `NEW_CHAT_STARTED` (`chatId`; the library has consumed `preappliedFilters`, `preappliedWorkspaces` and `userPrompt`, clear `userPrompt` here for the next session), `SAVED_CHAT_LOADING` (`chatId`), `AGENT_SWITCHED` (`agentName`, `previousAgentName?`, `requestedAgentName?`, `reason`). The counterpart of the `agent-new-chat` / `agent-switch-agent` commands and of the `activeAgent` property. |
| `agent-switch-agent` | host → agent | `{ instanceId, agentName }`: requests a switch (confirmed by `agent-lifecycle` `AGENT_SWITCHED`; a failed details fetch is reported on `agent-error`; dropped without an event while the switch is unavailable: generating, a pending approval, ...). Dispatch on `document`. |
| `agent-model-selection` | agent → host | `{ id, instanceId, reason, agentName, model, reasoningEffort, previousModel, previousReasoningEffort }`: the model or the reasoning effort of the next requests changed (`MODEL_CHANGED` / `REASONING_EFFORT_CHANGED`; reason `select`, `new-chat`, `agent-switch` or `saved-chat`). Not fired for the initial selection at boot, so an element-only host cannot read it before the first change (a saved chat opened at boot reports its recorded selection when it differs from the defaults). Needs a bundle built on a library version with the model selector. |
| `sq-agent-elements-loaded` | bundle → host | no detail. Fired once at script load, when the bootstrap global is available. |
| `sinequa-set-language` | host → elements | `{ lang }`: switches the UI language at runtime. |
| `sinequa-language-changed` | elements → host | `{ lang }`: confirmation, fired on `document` after the active language actually changed (via the event above or the `<sq-settings>` language dialog). |
| `sq-preview-open` | `<sq-agent-preview>` → host | `{ instanceId, id, title?, url? }`: a reference or document card was clicked in that agent, before the document loads. **Cancelable**: `preventDefault()` leaves the element as it is (closed, or on its current document), for example to open `detail.url` in a new tab instead. |
| `sq-preview-closed` | `<sq-agent-preview>` → host | `{ instanceId }`: the preview closed (its close buttons, a new or loaded chat in that instance, `agent-logout`, `sq-preview-close`, an `instanceId` change, which reports the previous id). Not fired when the element is removed. |
| `sq-preview-unavailable` | `<sq-agent-preview>` → host | `{ instanceId, id, title?, url? }`: the document cannot be shown (no cached preview, failed request, or a frame the backend refused); the element shows its "Preview unavailable" state. |
| `sq-preview-close` | host → `<sq-agent-preview>` | `{ instanceId }`: closes the preview of that instance. Dispatch on `document`. |

### Document preview

`<sq-agent-preview>` shows the documents cited by the `<sq-agent>` that has the same `instanceId`.
Place it where the preview belongs (a side column, a drawer) and show that area on `sq-preview-open`:

```html
<main><sq-agent id="agent"></sq-agent></main>
<aside id="preview-column" hidden>
  <sq-agent-preview id="preview"></sq-agent-preview>
</aside>

<script type="module">
  // After the bootstrap (see above).
  const preview = document.getElementById('preview');
  const column = document.getElementById('preview-column');
  document.getElementById('agent').instanceId = preview.instanceId = 'chatSearchInstance';
  // On document: runs after any listener on the element, so a cancel made there is honored.
  document.addEventListener('sq-preview-open', e => {
    if (e.target === preview && !e.defaultPrevented) column.hidden = false;
  });
  document.addEventListener('sq-preview-closed', e => {
    if (e.target === preview) column.hidden = true;
  });
</script>
```

- **One element per instance.** On a page with several agents, give each its own `<sq-agent-preview>`: a click in
  one agent never opens another agent's preview. Without an element for an instance, reference clicks behave as before.
- **Hide, never remove.** The element hides itself while closed and takes no space. Hide its container rather than
  removing the element: Angular Elements destroys a detached element and never revives it, so create a new one if
  you must remove it. Removing an open element dispatches no `sq-preview-closed`.
- **Your own handling.** Cancel `sq-preview-open` to handle a document yourself, for example always in a new tab:
  see [Customizing the preview](#customizing-the-preview).
- **Closing.** The element closes on its close buttons, on a new or loaded chat in its instance, on `agent-logout`,
  on the `sq-preview-close` command, and when its `instanceId` changes (the event then carries the previous id). Like
  a removal, a close records a `Preview_Close` audit for the document shown, as the demo's preview does.

#### Customizing the preview

Every open is announced by `sq-preview-open` before anything loads, from inside the user's click. Listen on the
element and call `preventDefault()` to take over: the element stays as it is and loads nothing.

Always open documents in a new tab, keeping the in-page preview only for documents without a browser URL:

```js
const preview = document.querySelector('sq-agent-preview');
preview.addEventListener('sq-preview-open', event => {
  const { url } = event.detail;
  if (!/^https?:\/\//i.test(url ?? '')) return; // no browser URL (missing, file share...): keep the preview
  event.preventDefault();
  window.open(url, '_blank', 'noopener,noreferrer');
});
```

- Keep `<sq-agent-preview>` on the page even if it is never shown: it is the element that dispatches the event, and
  it takes no space while closed. Without it, reference clicks behave as before and nothing opens.
- Call `window.open` synchronously in the listener. The event runs inside the user's click, so popup blockers allow
  it; after an `await` they may not.
- `detail.url` is the source document URL and `detail.title` its title, both filled when the agent knows them. Open
  only `http(s)` URLs.
- To take over only when the preview cannot be shown, listen to `sq-preview-unavailable` instead (same `detail`). It
  arrives after loading, outside the click, so offer a link rather than calling `window.open`.
- Any other handling works the same way: cancel, then use `detail.id` (the Sinequa document id) in your own viewer.
  Close an open preview from the host with
  `document.dispatchEvent(new CustomEvent('sq-preview-close', { detail: { instanceId } }))`.

The frame loads the document from the backend (`/xdownload/…`), and the Sinequa server injects the frame's script
and stylesheet from the app's Preview web service (`DocResultJs`, `DocResultCss`). This bundle ships them where both
of the platform's preview web services look for them: `preview/preview.js` and `preview.css` (the default `_preview`)
and `assets/preview.js` and `assets/preview.css` (`assistant_preview`). A relative value is resolved against the host
page's URL (origin and path), so unless the host page is served from this bundle's folder, use absolute URLs to
where this bundle is served. The cited passage is highlighted only when that web service allows custom highlights (`AllowCustomHighlights`,
set in `assistant_preview`; the default `_preview` leaves it off). Without the script the passage highlight, the zoom,
the extracts and the page navigator do not work, and
after 5 seconds the element shows "Preview unavailable" and dispatches `sq-preview-unavailable` (a console warning
names the cause). The same happens when the backend refuses to be framed.

#### Cross-origin deployment

When the host page and the backend are on different origins (`backendUrl`), the preview needs, on top of the CORS
setup the elements already need (the host origin in the WebApp's CORS allowed origins):

- HTTPS on both sides.
- `WebAppAdvanced/CspPolicyInPreview` with an explicit `frame-ancestors 'self' <host origin>`. By default the backend
  sends `X-Frame-Options: SAMEORIGIN` and a CSP with `frame-ancestors 'self'`, which refuse the frame, and only an
  explicit `frame-ancestors` supersedes `X-Frame-Options`. List only origins that are already CORS allowed origins,
  never a wildcard: every listed origin can read the previewed document through `preview.js`.
- A `script-src` in that policy that allows the origin serving `preview.js`, or `preview.js` served from the backend
  origin itself.
- For a cross-site host (not on the backend's site): a session cookie sent in a third-party context, that is
  `SameSite=None; Secure`.

| Topology | Preview |
| --- | --- |
| Same origin (a reverse proxy, or the Vite dev harness) | Works with no configuration. |
| Same site, different origin (for example `portal.example.com` and `search.example.com`) | Works with the configuration above. |
| Cross site | Same configuration, and only in browsers that send third-party cookies: Chrome and Edge on desktop and Android by default (not in Incognito, not when the user blocks third-party cookies); Firefox only when the session was created through this bundle (`token`), not after a top-level OAuth or SAML redirect, which breaks the elements' own cookie-based calls too; never Safari or any iOS browser. Elsewhere the element shows "Preview unavailable". |

The two cross-origin rows derive from the platform's default headers and the browsers' documented cookie policies;
validate them on your deployment.

#### Maintenance

`<sq-agent-preview>` relies on internals of `@sinequa/agent` 5 (the version `postinstall` installs): the
click-driven writers of the root `SelectionStore` (the references a citation chip lists in its Galactik dropdown,
rendered in place, `inline-reference` in an answer and `inline-image` under an image, which write it through
`PreviewNavigationService`; and the document cards), the chips' highlight categories and the `<category>_<index>`
highlight ids selected in the frame, the page a page-screenshot chip cites (`data-kind` and `data-locator` on
`inline-image`), and `data-agent-instance-id` on the agent host. It also relies on `@sinequa/atomic-angular` 2.19
(pinned in `package.json`), whose `PreviewService` it extends in `ScopedPreviewService`: the window listener bound to
`receiveMessage` in the constructor, `sendMessage` as the only way frame messages are posted (the subclass keeps its
`selectedHighlightId` update), `gotoPage`, and the protected `iframe` field. After any upgrade of these packages,
re-test a reference click, an image-caption click and a document-card click with two agents on one page, and zoom
one of two open previews. The element warns once in the console (`[sq-agent-preview] …`) when a selection no
longer matches these paths.

## Translations

Translation files ship as build assets under `assets/i18n/`. The base language files
(`en/fr/de/ja.json`) are committed and hold the demo host page's own labels and the labels of
`<sq-agent-preview>` (`close`, `previewUnavailable`, `preview.*`); the scoped
translations from `@sinequa/agent` and `@sinequa/atomic-angular` are extracted by the
`prebuild` / `prewatch` steps (`transloco-scoped-libs`, configured in
[`transloco.config.ts`](transloco.config.ts)) and are git-ignored.

## Notes

- **Zoneless.** The build has no `zone.js` polyfill and uses `provideZonelessChangeDetection()`, matching
  the library's signal-based design. If custom elements fail to re-render, add `zone.js` to
  `polyfills` in `angular.json` and drop `provideZonelessChangeDetection()` from `src/main.ts`.
- **Light DOM.** The elements render in the light DOM (no Shadow DOM); the emitted `styles.css`
  provides the Tailwind utilities and theme variables the library templates rely on.
- **Images on a host from another site.** Requests authenticate with the Sinequa session cookie, and
  the search-context images (page screenshots, document-cache images) are plain `<img>` requests to the
  server's `xdownload` page, which cannot carry a header. On a host served from another site than the
  Sinequa server, the browser sends the cookie with them only when it is `SameSite=None`: serve Sinequa
  over HTTPS with the host's origin in the Web App's stateless CORS origins (which makes it the default),
  or set the Web App's user-interface cookie SameSite policy to `None`. Otherwise those images fall back
  to the bytes the model was given, when the history carries them, or show as unavailable.
- **Answers are sanitized.** The HTML of an answer is cleaned before it is shown: formatting stays, script, event handlers, script links, frames, forms, styles and the page's CSS classes go. An image from another site than the host page or the backend shows a button that loads it once the user clicks (its URL could carry what the answer knows to a third party); list the origins to show at once in `trustedImageOrigins`. Images a search tool returned load at once. An image on the REST API path (`/api/vN/`) of the host page or the backend never loads: its request would carry the user's cookies. Every link of an answer opens a new tab.
- **Trusted Types.** The elements run in the host page, under its CSP. The library inserts HTML only through its own policy, so a host page with a Trusted Types policy list names it next to Angular's: `trusted-types angular angular#unsafe-bypass sinequa-agent`. Enforcing Trusted Types (`require-trusted-types-for 'script'`) is not possible yet: the MessageFormat transpiler the elements use (`provideTranslocoMessageformat`) compiles translations with `new Function`, which an enforcing page refuses.
- **Document clicks.** `<sq-agent>` ships no preview of its own, and no DOM event reports a document click: a
  click on a search card's result, a citation chip's document or an image caption only writes the
  library's `SelectionStore`. A `<sq-agent-preview>` with the same `instanceId` shows that document (see
  [Document preview](#document-preview)); without one, the click has no visible effect. A thumbnail or a cited
  image still opens the library's own full-screen viewer.
- **Theme.** The host owns the light/dark theme: the elements follow the `dark` class on `<html>`
  and never apply the user's saved theme at startup. A pick made in `sq-settings` is saved and
  applied immediately, but it is only restored on reload if the host applies it itself.
- **Preview element name.** The element is not called `sq-preview`: legacy `@sinequa/components` apps render an
  Angular `<sq-preview>` component, which a custom element of that name would take over and empty.
