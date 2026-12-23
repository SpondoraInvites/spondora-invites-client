# Publisher (local)

WT-20's assembler and local static server. A published invite is one complete
folder: the template's own files plus a rendered `index.html` and an empty
`config.js` stub. Nothing here is imported by `src/routes`, so it never enters
the marketing Worker bundle.

Needs Node 22.18+ (it imports `src/lib/render-invite.ts` directly). Run from the
client repo root.

## Build a sample folder

```sh
node publisher/assemble.mjs template5-premium [slug]
```

Copies `../template5-premium/` to `.build/<slug>/` (slug defaults to the
template slug), skipping `.git`, tests, tools, READMEs, manifests and package
files, then overwrites `index.html` with `renderInvite` output and `config.js`
with the hook-v2 stub. The sample uses the template's snapshot defaults and
translations.

## Serve it locally

```sh
node publisher/serve.mjs <slug>
# http://localhost:8090/<slug>/
```

Serves `.build/<slug>/` only: correct `Content-Type`, `Cache-Control: no-store`,
no directory listing, no templating, path traversal refused. Options:

- `--watch` rebuilds on request whenever the template folder or its snapshot
  changed. In WT-20 the rebuild uses snapshot defaults; pass
  `--template <templateSlug>` when the invite slug differs from the template.
- `--port <port>` defaults to 8090. `--host <host>` defaults to `127.0.0.1`;
  pass `--host 0.0.0.0` (or a Tailscale IP like `--host 100.64.222.0`) to open
  the preview from another device on your tailnet.

## Publish API (WT-21a)

```sh
npm run publish:serve   # node publisher/server.mjs — http://127.0.0.1:8788
```

| Route | What it does |
|---|---|
| `POST /api/invite` | `{ slug, template, config, translations }` → publish or re-publish; responds `{ url, replaced, publishedAt }` |
| `GET /api/invite/:slug` | the stored document |
| `GET /api/invites` | `[ { slug, template, url, publishedAt } ]` |
| `DELETE /api/invite/:slug` | removes the record and the assembled folder |
| `GET /health` | `{ ok, cloudflare: "configured" \| "missing", wrangler: "found" \| "missing" }` |

Records live one-per-file in `data/invites/<slug>.json` (only `publisher/store.mjs`
touches `data/`; the folder is gitignored). Publish validates the slug and reserved
names, recomputes required fields server-side from the template's snapshot fields
(Bangla checks drop out when `config.localization.enabled === false`), rejects a
wedding whose last event is already past with 422, assembles `.build/<slug>/`
(WT-20) and stores a `templateHash` over the copied template files.

The deploy step is still a stub: WT-22 will swap `stubDeploy` in `server.mjs` for
the real Cloudflare Pages upload, so the returned `https://<slug>.pages.dev` URL
is a placeholder for now. Preview a published invite locally with `serve.mjs`.

**Loopback only.** The server refuses to bind anything but `127.0.0.1` — it deploys
websites and has no auth. That means a phone browser cannot call it directly over
Tailscale (and should not): tunnel the port instead, then talk to localhost:

```sh
ssh -L 8788:127.0.0.1:8788 laptop   # on the phone/Termux side
curl http://127.0.0.1:8788/health
```

To look at the assembled *site* on a phone, `serve.mjs` is separate and may bind
the Tailscale address (`--host 100.64.222.0`, WT-20). Options: `--port` (default
8788).
