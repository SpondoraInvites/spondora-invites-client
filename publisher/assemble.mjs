import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";

import { buildHead, renderInvite } from "../src/lib/render-invite.ts";

const HERE = import.meta.dirname;
const DEFAULT_TEMPLATES_ROOT = resolve(HERE, "../..");
const DEFAULT_BUILD_ROOT = resolve(HERE, "../.build");
const SNAPSHOT_DIR = resolve(HERE, "../src/data/templates");

export const EXCLUDED = new Set([
  ".git",
  ".github",
  "node_modules",
  "tests",
  "test",
  "tools",
  "screenshots",
  "template.json",
  "README.md",
  "package.json",
  "package-lock.json",
  ".zcodeignore",
  ".assetsignore",
  ".gitignore",
  ".published",
  ".build",
]);

export const HOOK_V2 = `/* ── Invite platform hook v2 — identical in every template ─────────────────
   Publish:  the platform writes window.__INVITE_CONFIG__ and
             window.__INVITE_TRANSLATIONS__ before this file runs.
   Preview:  the editor passes #cfg=<url-encoded {config, translations}>.
   Editing config.js by hand still works; this only replaces what it is given. */
(function (target, translations) {
  if (typeof window === "undefined") return;
  var patch = window.__INVITE_CONFIG__;
  var tr = window.__INVITE_TRANSLATIONS__;
  if (!patch) {
    var m = /#cfg=(.*)$/.exec(location.hash);
    try {
      var payload = m ? JSON.parse(decodeURIComponent(m[1])) : null;
      if (payload) { patch = payload.config; tr = payload.translations; }
    } catch (e) { patch = null; }
  }
  function replace(dst, src) {
    if (!dst || !src) return;
    Object.keys(dst).forEach(function (k) { delete dst[k]; });
    Object.keys(src).forEach(function (k) { dst[k] = src[k]; });
  }
  replace(target, patch);
  replace(translations, tr);
})(typeof INVITE_CONFIG !== "undefined" ? INVITE_CONFIG :
   typeof config !== "undefined" ? config : null,
   typeof INVITE_TRANSLATIONS !== "undefined" ? INVITE_TRANSLATIONS : null);`;

export function configStub(style = "classic") {
  if (style !== "classic" && style !== "module") {
    throw new Error(`Unknown template style "${style}"`);
  }
  const lines = [
    "/* Published by the invite platform. Real values are injected into index.html. */",
    "const INVITE_CONFIG = {};",
    "const INVITE_TRANSLATIONS = {};",
  ];
  if (style === "module") {
    lines.push("", "export { INVITE_CONFIG, INVITE_TRANSLATIONS };");
  }
  lines.push("", HOOK_V2, "");
  return lines.join("\n");
}

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,57}$/;

function assertSlug(slug) {
  if (typeof slug !== "string" || !SLUG_PATTERN.test(slug)) {
    throw new Error(
      `Invalid slug "${slug}" — use lowercase letters, digits and dashes (max 58 chars).`,
    );
  }
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function inferStyle(folder) {
  const configPath = join(folder, "config.js");
  if (!existsSync(configPath)) return "classic";
  return /(^|\n)\s*export\s+(const|let|var|\{|\()/.test(readFileSync(configPath, "utf8"))
    ? "module"
    : "classic";
}

export function findTemplate(template, { templatesRoot = DEFAULT_TEMPLATES_ROOT } = {}) {
  if (typeof template !== "string" || template.trim() === "") {
    throw new Error("A template slug or directory is required");
  }
  const directories = existsSync(templatesRoot)
    ? readdirSync(templatesRoot)
        .filter((name) => name.startsWith("template"))
        .sort()
    : [];

  let dir = null;
  let manifest = null;
  for (const name of directories) {
    const path = join(templatesRoot, name);
    if (!statSync(path).isDirectory()) continue;
    const manifestPath = join(path, "template.json");
    if (!existsSync(manifestPath)) continue;
    const candidate = readJson(manifestPath);
    if (candidate.slug === template || candidate.directory === template || name === template) {
      dir = path;
      manifest = candidate;
      break;
    }
  }
  if (!dir && directories.includes(template)) {
    dir = join(templatesRoot, template);
    const manifestPath = join(dir, "template.json");
    if (existsSync(manifestPath)) manifest = readJson(manifestPath);
  }
  if (!dir) throw new Error(`Unknown template "${template}"`);

  if (!manifest) {
    manifest = {
      slug: template,
      directory: template,
      name: template,
      tier: "standard",
      style: inferStyle(dir),
      origin: `https://${template}.pages.dev/`,
      languages: ["en"],
      copyRendered: false,
    };
  }

  return {
    dir,
    slug: manifest.slug,
    directory: manifest.directory,
    name: manifest.name,
    style: manifest.style ?? inferStyle(dir),
    origin: manifest.origin,
    manifest,
  };
}

export function templateSource(
  template,
  { templatesRoot = DEFAULT_TEMPLATES_ROOT, snapshotDir = SNAPSHOT_DIR } = {},
) {
  const info = findTemplate(template, { templatesRoot });
  return { info, snapshotPath: join(snapshotDir, `${info.slug}.json`) };
}

export function loadSnapshot(templateSlug, { snapshotDir = SNAPSHOT_DIR } = {}) {
  const path = join(snapshotDir, `${templateSlug}.json`);
  if (!existsSync(path)) {
    throw new Error(`No snapshot for "${templateSlug}" — run "npm run sync:templates" first.`);
  }
  return readJson(path);
}

function shouldCopy(src) {
  return !EXCLUDED.has(basename(src));
}

export function assembleSite({
  slug,
  template,
  config,
  translations,
  url,
  publishedAt = new Date().toISOString(),
  buildRoot = DEFAULT_BUILD_ROOT,
  templatesRoot = DEFAULT_TEMPLATES_ROOT,
}) {
  assertSlug(slug);
  if (config === undefined || config === null || typeof config !== "object") {
    throw new TypeError("assembleSite: config object is required");
  }
  const info = findTemplate(template, { templatesRoot });
  const outDir = join(buildRoot, slug);

  mkdirSync(buildRoot, { recursive: true });
  rmSync(outDir, { recursive: true, force: true });
  cpSync(info.dir, outDir, { recursive: true, filter: shouldCopy });

  const html = readFileSync(join(info.dir, "index.html"), "utf8");
  const siteUrl = url ?? `http://localhost:8090/${slug}/`;
  const head = buildHead(config, {
    url: siteUrl,
    templateName: info.name,
    publishedAt,
  });
  const rendered = renderInvite({ html, config, translations, head });

  writeFileSync(join(outDir, "index.html"), rendered);
  writeFileSync(join(outDir, "config.js"), configStub(info.style));

  return {
    slug,
    template: info.slug,
    style: info.style,
    outDir,
    url: siteUrl,
    publishedAt,
  };
}

export function assembleTemplateDefaults(
  templateSlug,
  {
    slug = templateSlug,
    url,
    publishedAt = new Date().toISOString(),
    buildRoot = DEFAULT_BUILD_ROOT,
    templatesRoot = DEFAULT_TEMPLATES_ROOT,
    snapshotDir = SNAPSHOT_DIR,
  } = {},
) {
  const { info, snapshotPath } = templateSource(templateSlug, { templatesRoot, snapshotDir });
  const snapshot = loadSnapshot(info.slug, { snapshotDir });
  return assembleSite({
    slug,
    template: info.slug,
    config: snapshot.defaults,
    translations: snapshot.translations,
    url,
    publishedAt,
    buildRoot,
    templatesRoot,
  });
}

export function sourceStamp(paths) {
  const entries = [];
  const walk = (path, rel) => {
    if (!existsSync(path)) return;
    const stat = statSync(path);
    if (stat.isDirectory()) {
      for (const name of readdirSync(path).sort()) {
        if (EXCLUDED.has(name)) continue;
        walk(join(path, name), rel ? `${rel}/${name}` : name);
      }
      return;
    }
    if (stat.isFile()) entries.push(`${rel}:${stat.size}:${stat.mtimeMs}`);
  };
  for (const path of paths) walk(path, basename(path));
  return entries.join("|");
}

export function createRebuilder({ stamp, build }) {
  let last = null;
  return async function rebuildIfChanged() {
    const current = stamp();
    if (current === last) return false;
    await build();
    last = current;
    return true;
  };
}

function isMain() {
  const entry = process.argv[1];
  return Boolean(entry) && resolve(entry) === import.meta.filename;
}

if (isMain()) {
  const args = process.argv.slice(2);
  const positional = args.filter((arg) => !arg.startsWith("--"));
  const [templateSlug, slugArg] = positional;
  if (!templateSlug) {
    console.error("Usage: node publisher/assemble.mjs <templateSlug> [slug]");
    process.exit(1);
  }
  try {
    const result = assembleTemplateDefaults(templateSlug, {
      ...(slugArg ? { slug: slugArg } : {}),
    });
    console.log(`Built ${result.outDir}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
