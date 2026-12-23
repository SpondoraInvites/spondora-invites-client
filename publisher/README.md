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
