/**
 * Plain static server for one assembled invite folder (WT-20).
 *
 *   node publisher/serve.mjs <slug> [--watch] [--template <templateSlug>] [--port <port>] [--host <host>]
 *
 * Serves only .build/<slug>/ at http://localhost:8090/<slug>/. No templating, no
 * rewriting, no directory listing. --watch rebuilds the folder on request from
 * the template's snapshot defaults whenever the template or snapshot changed.
 */
import http from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";

import {
  assembleTemplateDefaults,
  createRebuilder,
  sourceStamp,
  templateSource,
} from "./assemble.mjs";

const HERE = import.meta.dirname;
const DEFAULT_BUILD_ROOT = resolve(HERE, "../.build");
const DEFAULT_PORT = 8090;
const DEFAULT_HOST = "127.0.0.1";

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".avif": "image/avif",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".mp4": "video/mp4",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".pdf": "application/pdf",
  ".wasm": "application/wasm",
};

export function contentType(path) {
  return CONTENT_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream";
}

const BASE_HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

function sendText(req, res, status, text, headers = {}) {
  res.writeHead(status, {
    ...BASE_HEADERS,
    "content-type": "text/plain; charset=utf-8",
    ...headers,
  });
  res.end(req.method === "HEAD" ? undefined : text);
}

function sendFile(req, res, path) {
  let stat;
  try {
    stat = statSync(path);
  } catch {
    return sendText(req, res, 404, "Not Found\n");
  }
  if (stat.isDirectory()) return sendFile(req, res, join(path, "index.html"));
  if (!stat.isFile()) return sendText(req, res, 404, "Not Found\n");

  const body = req.method === "HEAD" ? null : readFileSync(path);
  res.writeHead(200, {
    ...BASE_HEADERS,
    "content-type": contentType(path),
    "content-length": stat.size,
  });
  res.end(body ?? undefined);
}

/**
 * Create (but do not start) the server. rebuild, when given, is awaited on every
 * request before the file is read --watch uses it to refresh the folder.
 */
export function createStaticServer({ slug, buildRoot = DEFAULT_BUILD_ROOT, rebuild = null } = {}) {
  if (typeof slug !== "string" || slug === "") throw new Error("A slug is required");
  const root = resolve(buildRoot, slug);

  async function handle(req, res) {
    if (rebuild) await rebuild();

    if (req.method !== "GET" && req.method !== "HEAD") {
      return sendText(req, res, 405, "Method Not Allowed\n", { allow: "GET, HEAD" });
    }

    const rawUrl = req.url ?? "/";
    const question = rawUrl.indexOf("?");
    const rawPath = question >= 0 ? rawUrl.slice(0, question) : rawUrl;
    const search = question >= 0 ? rawUrl.slice(question) : "";

    let pathname;
    try {
      pathname = decodeURIComponent(rawPath);
    } catch {
      return sendText(req, res, 400, "Bad Request\n");
    }
    if (pathname.includes("\0") || pathname.includes("\\")) {
      return sendText(req, res, 403, "Forbidden\n");
    }

    const segments = pathname.split("/").filter(Boolean);
    if (segments.some((segment) => segment === "..")) {
      return sendText(req, res, 403, "Forbidden\n");
    }
    if (segments[0] !== slug) return sendText(req, res, 404, "Not Found\n");
    if (segments.length === 1 && !pathname.endsWith("/")) {
      res.writeHead(302, {
        ...BASE_HEADERS,
        location: `/${slug}/${search}`,
        "content-type": "text/plain; charset=utf-8",
      });
      return res.end(req.method === "HEAD" ? undefined : `Redirecting to /${slug}/\n`);
    }

    const relative = segments.slice(1).join("/") || "index.html";
    const filePath = resolve(root, relative);
    if (filePath !== root && !filePath.startsWith(root + sep)) {
      return sendText(req, res, 403, "Forbidden\n");
    }
    return sendFile(req, res, filePath);
  }

  return http.createServer((req, res) => {
    handle(req, res).catch((error) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      sendText(req, res, 500, `Build failed: ${message}\n`);
    });
  });
}

function parseArgs(argv) {
  const options = {
    watch: false,
    template: undefined,
    port: undefined,
    host: undefined,
    slug: undefined,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--watch") {
      options.watch = true;
    } else if (arg === "--template" || arg.startsWith("--template=")) {
      options.template = arg.includes("=") ? arg.slice("--template=".length) : argv[++index];
    } else if (arg === "--port" || arg.startsWith("--port=")) {
      options.port = arg.includes("=") ? arg.slice("--port=".length) : argv[++index];
    } else if (arg === "--host" || arg.startsWith("--host=")) {
      options.host = arg.includes("=") ? arg.slice("--host=".length) : argv[++index];
    } else if (arg.startsWith("--")) {
      throw new Error(`Unknown option "${arg}"`);
    } else if (options.slug === undefined) {
      options.slug = arg;
    } else {
      throw new Error(`Unexpected argument "${arg}"`);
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
  const { slug, watch } = options;
  if (!slug) {
    console.error(
      "Usage: node publisher/serve.mjs <slug> [--watch] [--template <templateSlug>] [--port <port>] [--host <host>]",
    );
    process.exit(1);
  }
  const port =
    options.port === undefined ? Number(process.env.PORT ?? DEFAULT_PORT) : Number(options.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`Invalid port "${options.port}"`);
    process.exit(1);
  }
  const host = options.host ?? DEFAULT_HOST;

  let rebuild = null;
  if (watch) {
    const template = options.template ?? slug;
    try {
      const { info, snapshotPath } = templateSource(template);
      if (!existsSync(snapshotPath)) {
        throw new Error(`No snapshot for "${info.slug}" — run "npm run sync:templates" first.`);
      }
      rebuild = createRebuilder({
        stamp: () => sourceStamp([info.dir, snapshotPath]),
        build: () =>
          assembleTemplateDefaults(info.slug, {
            slug,
            url: `http://${host}:${port}/${slug}/`,
          }),
      });
      console.log(`Watching ${info.slug} — rebuilds on request when its files change.`);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    }
  } else if (!existsSync(join(DEFAULT_BUILD_ROOT, slug, "index.html"))) {
    console.error(
      `No build at ${join(DEFAULT_BUILD_ROOT, slug)} — run "node publisher/assemble.mjs <templateSlug> ${slug}" first.`,
    );
    process.exit(1);
  }

  const server = createStaticServer({ slug, rebuild });
  server.on("error", (error) => {
    if (error.code === "EADDRINUSE") {
      console.error(`Port ${port} is already in use.`);
    } else {
      console.error(error.message);
    }
    process.exit(1);
  });
  server.listen(port, host, () => {
    const address = server.address();
    const actualPort = typeof address === "object" && address ? address.port : port;
    console.log(`Serving ${slug} at http://${host}:${actualPort}/${slug}/`);
  });
}
