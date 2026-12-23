/**
 * The publisher HTTP API (WT-21a) — the local server the editor publishes
 * through. Started with `node publisher/server.mjs` (or the `publish:serve`
 * script, or `bun publisher/server.mjs`); port 8788 by default.
 *
 *   POST   /api/invite        { slug, template, config, translations } → publish / re-publish
 *   GET    /api/invite/:slug  → the stored document
 *   GET    /api/invites       → [ { slug, template, url, publishedAt } ]
 *   DELETE /api/invite/:slug  → take the site down (record + assembled folder)
 *   GET    /health            → { ok, cloudflare, wrangler }
 *
 * Loopback only, asserted at startup: this process deploys websites and has
 * no auth, so it must never listen on 0.0.0.0 or a LAN/Tailscale address.
 * To reach it from a phone, tunnel it instead (`ssh -L 8788:127.0.0.1:8788
 * laptop`) — see README. The WT-22 deploy step is stubbed here: the folder is
 * assembled and a fake pages.dev URL returned until WT-22 lands.
 */
import { createHash } from "node:crypto";
import { accessSync, constants, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import http from "node:http";
import { join, relative, resolve } from "node:path";

import { assembleSite, loadSnapshot, templateSource } from "./assemble.mjs";
import { createStore } from "./store.mjs";
import {
  isPastWedding,
  lastEventInstant,
  publishBodySchema,
  requiredFieldErrors,
  slugError,
  stripDangerousKeys,
} from "./validate.mjs";

const HERE = import.meta.dirname;
export const DEFAULT_PORT = 8788;
export const DEFAULT_HOST = "127.0.0.1";
const MAX_BODY_BYTES = 5 * 1024 * 1024;

/** The one address this process may bind. Anything else refuses to start. */
export function assertLoopbackHost(host) {
  if (host !== DEFAULT_HOST) {
    throw new Error(
      `Refusing to bind "${host}" — the publisher deploys websites and has no auth, ` +
        `so it only ever listens on ${DEFAULT_HOST}. ` +
        `Reach it from another device with an SSH tunnel: ssh -L ${DEFAULT_PORT}:${DEFAULT_HOST}:${DEFAULT_PORT} <machine>.`,
    );
  }
}

/**
 * sha256 over the copied template files (WT-29 §3): sorted
 * `${relativePath}:${sha256(content)}` lines for everything in the assembled
 * folder except the per-client `index.html` and `config.js`. Same template +
 * same files ⇒ same hash, whatever couple it was assembled for.
 */
export function templateHashForDir(outDir) {
  const lines = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        walk(path);
        continue;
      }
      const rel = relative(outDir, path);
      if (rel === "index.html" || rel === "config.js") continue;
      const fileHash = createHash("sha256").update(readFileSync(path)).digest("hex");
      lines.push(`${rel}:${fileHash}`);
    }
  };
  walk(outDir);
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}

/** The WT-22 hook, stubbed (WT-21a §2.5): the folder is already written by
 *  assembleSite; pretending the deploy happened returns the future URL. */
export function stubDeploy({ slug }) {
  return { url: `https://${slug}.pages.dev` };
}

function cloudflareStatus(env = process.env) {
  return env.CLOUDFLARE_API_TOKEN && env.CLOUDFLARE_ACCOUNT_ID ? "configured" : "missing";
}

function wranglerStatus() {
  const candidates = [resolve(HERE, "../node_modules/.bin/wrangler")];
  for (const dir of (process.env.PATH ?? "").split(":")) {
    if (dir) candidates.push(join(dir, "wrangler"));
  }
  for (const candidate of candidates) {
    try {
      accessSync(candidate, constants.X_OK);
      return "found";
    } catch {
      // keep looking
    }
  }
  return "missing";
}

function sendJson(res, status, body) {
  const text = `${JSON.stringify(body)}\n`;
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(text),
  });
  res.end(text);
}

function readBody(req) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("Request body is too large."), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

const LOOPBACK_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

/**
 * Create (but do not start) the publisher server. `deploySite`, `now`,
 * `dataDir`, `buildRoot`, `templatesRoot` and `snapshotDir` are injectable so
 * tests run against temp folders with a frozen clock and a stub deploy.
 */
export function createPublisherServer({
  dataDir,
  buildRoot,
  templatesRoot,
  snapshotDir,
  deploySite = stubDeploy,
  now = () => new Date(),
} = {}) {
  const store = createStore(dataDir);

  async function publish(req, res) {
    let parsed;
    try {
      parsed = JSON.parse(await readBody(req));
    } catch (error) {
      return sendJson(res, error.status ?? 400, { error: "Body is not valid JSON." });
    }

    // Strip first: `__proto__` & friends are simply gone, never merged.
    const body = stripDangerousKeys(parsed);
    const checked = publishBodySchema.safeParse(body);
    if (!checked.success) {
      const first = checked.error.issues[0];
      return sendJson(res, 400, {
        error: first ? first.message : "Invalid body.",
        issues: checked.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      });
    }
    const { slug, template } = checked.data;
    const slugProblem = slugError(slug);
    if (slugProblem) return sendJson(res, 400, { error: slugProblem });

    let info;
    let snapshot;
    try {
      info = templateSource(template, { templatesRoot, snapshotDir }).info;
      snapshot = loadSnapshot(info.slug, { snapshotDir });
    } catch (error) {
      return sendJson(res, 400, { error: error instanceof Error ? error.message : String(error) });
    }

    const config = checked.data.config;
    // Localization off ⇒ no Bangla checks, and the stored tree is the empty one.
    const translations =
      config?.["localization"]?.["enabled"] === false
        ? { bn: {} }
        : (checked.data.translations ?? { bn: {} });

    const missing = requiredFieldErrors({ fields: snapshot.fields, config, translations });
    if (missing.length > 0) {
      return sendJson(res, 422, {
        error: `Missing required fields: ${missing.join("; ")}`,
        errors: missing,
      });
    }

    const nowDate = now();
    if (lastEventInstant(config) === undefined) {
      return sendJson(res, 422, { error: "The wedding date is not a valid date." });
    }
    if (isPastWedding(config, nowDate.getTime())) {
      return sendJson(res, 422, {
        error:
          "This wedding is already in the past — a site published now would be retired immediately.",
      });
    }

    const replaced = store.exists(slug);
    const publishedAt = nowDate.toISOString();

    let assembled;
    try {
      assembled = assembleSite({
        slug,
        template: info.slug,
        config,
        translations,
        url: `https://${slug}.pages.dev`,
        publishedAt,
        buildRoot,
        templatesRoot,
      });
    } catch (error) {
      return sendJson(res, 400, { error: error instanceof Error ? error.message : String(error) });
    }

    let deployment;
    try {
      deployment = await deploySite({ slug, outDir: assembled.outDir });
    } catch (error) {
      // Upstream errors pass through verbatim — the editor shows them as-is.
      return sendJson(res, 502, { error: error instanceof Error ? error.message : String(error) });
    }

    const record = {
      slug,
      template: info.slug,
      config,
      translations,
      url: deployment.url,
      publishedAt,
      templateHash: templateHashForDir(assembled.outDir),
    };
    store.write(record);
    return sendJson(res, 200, { url: deployment.url, replaced, publishedAt });
  }

  async function handle(req, res) {
    // The editor (another localhost port) is the one legitimate cross-origin
    // caller; any other origin gets no CORS grant.
    const origin = req.headers.origin;
    if (origin && LOOPBACK_ORIGIN.test(origin)) {
      res.setHeader("access-control-allow-origin", origin);
      res.setHeader("vary", "Origin");
      res.setHeader("access-control-allow-methods", "GET, POST, DELETE, OPTIONS");
      res.setHeader("access-control-allow-headers", "content-type");
    }
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      return res.end();
    }

    const url = new URL(req.url ?? "/", `http://${DEFAULT_HOST}`);
    const path = url.pathname;

    if (path === "/health") {
      if (req.method !== "GET") return sendJson(res, 405, { error: "Method Not Allowed" });
      return sendJson(res, 200, {
        ok: true,
        cloudflare: cloudflareStatus(),
        wrangler: wranglerStatus(),
      });
    }

    if (path === "/api/invites") {
      if (req.method !== "GET") return sendJson(res, 405, { error: "Method Not Allowed" });
      return sendJson(res, 200, store.list());
    }

    if (path === "/api/invite") {
      if (req.method !== "POST") return sendJson(res, 405, { error: "Method Not Allowed" });
      return publish(req, res);
    }

    const inviteMatch = /^\/api\/invite\/([^/]+)\/?$/.exec(path);
    if (inviteMatch) {
      const slug = decodeURIComponent(inviteMatch[1]);
      if (req.method === "GET") {
        const record = store.read(slug);
        if (!record) return sendJson(res, 404, { error: `No invite "${slug}".` });
        return sendJson(res, 200, record);
      }
      if (req.method === "DELETE") {
        if (!store.remove(slug)) return sendJson(res, 404, { error: `No invite "${slug}".` });
        // Stub "take down" (WT-22 will also remove the deployed project):
        // the assembled folder goes, so the local preview stops serving it.
        rmSync(join(buildRoot ?? resolve(HERE, "../.build"), slug), {
          recursive: true,
          force: true,
        });
        return sendJson(res, 200, { ok: true, slug, deleted: true });
      }
      return sendJson(res, 405, { error: "Method Not Allowed" });
    }

    return sendJson(res, 404, { error: "Not Found" });
  }

  return http.createServer((req, res) => {
    handle(req, res).catch((error) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
    });
  });
}

/** Listen, after the loopback assertion. Rejects instead of binding elsewhere. */
export function startPublisherServer(server, { port = DEFAULT_PORT, host = DEFAULT_HOST } = {}) {
  assertLoopbackHost(host);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    return Promise.reject(new Error(`Invalid port "${port}"`));
  }
  return new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.removeListener("error", reject);
      resolveListen(server);
    });
  });
}

function parseArgs(argv) {
  const options = { port: undefined, host: undefined };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--port" || arg.startsWith("--port=")) {
      options.port = arg.includes("=") ? arg.slice("--port=".length) : argv[++index];
    } else if (arg === "--host" || arg.startsWith("--host=")) {
      options.host = arg.includes("=") ? arg.slice("--host=".length) : argv[++index];
    } else {
      throw new Error(`Unknown argument "${arg}"`);
    }
  }
  return options;
}

function isMain() {
  const entry = process.argv[1];
  return Boolean(entry) && resolve(entry) === import.meta.filename;
}

if (isMain()) {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  const port =
    options.port === undefined ? Number(process.env.PORT ?? DEFAULT_PORT) : Number(options.port);
  const host = options.host ?? process.env.PUBLISH_HOST ?? DEFAULT_HOST;
  try {
    assertLoopbackHost(host);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }

  const server = createPublisherServer();
  startPublisherServer(server, { port, host })
    .then(() => {
      const address = server.address();
      const actualPort = typeof address === "object" && address ? address.port : port;
      console.log(`Publisher API at http://${host}:${actualPort} (loopback only)`);
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    });
}
