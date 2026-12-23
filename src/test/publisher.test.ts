import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it } from "vitest";

import { TEMPLATE_SNAPSHOTS } from "@/data/templates";
import {
  HOOK_V2,
  assembleSite,
  assembleTemplateDefaults,
  configStub,
  createRebuilder,
  sourceStamp,
} from "../../publisher/assemble.mjs";
import { contentType, createStaticServer } from "../../publisher/serve.mjs";

const REPO = resolve(process.cwd());
const TEMPLATE5 = resolve(REPO, "..", "template5-premium");
const hasTemplate5 = existsSync(join(TEMPLATE5, "template.json"));
const snapshot = TEMPLATE_SNAPSHOTS["template5-premium"]!;

const tempDirs: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function customConfig(): Record<string, unknown> {
  const config = structuredClone(snapshot.defaults);
  const couple = config["couple"] as Record<string, unknown>;
  couple["name1"] = "Nusrat Jahan";
  couple["name2"] = "Tanvir Ahmed";
  return config;
}

function runModule(file: string, globals: Record<string, unknown>, expression: string): unknown {
  // Spawn Node so the built browser modules run as real ESM, not through Vite.
  const script = [
    `globalThis.window = ${JSON.stringify(globals)};`,
    `const mod = await import(${JSON.stringify(pathToFileURL(file).href)});`,
    `process.stdout.write(JSON.stringify(${expression}));`,
  ].join("\n");
  const output = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
  });
  return JSON.parse(output);
}

function customTranslations(): Record<string, Record<string, unknown>> {
  const translations = structuredClone(snapshot.translations);
  const couple = translations["bn"]!["couple"] as Record<string, unknown>;
  couple["name1"] = "নুসরাত জাহান";
  couple["name2"] = "তানভীর আহমেদ";
  return translations;
}

describe("configStub", () => {
  it("classic stub declares empty globals and the hook verbatim", () => {
    const stub = configStub("classic");
    expect(stub).toContain(
      "/* Published by the invite platform. Real values are injected into index.html. */",
    );
    expect(stub).toContain("const INVITE_CONFIG = {};");
    expect(stub).toContain("const INVITE_TRANSLATIONS = {};");
    expect(stub).toContain(HOOK_V2);
    expect(stub).not.toContain("export {");
    expect(stub).not.toMatch(/Ayesha|Imran|Rahman/);
  });

  it("module stub exports both globals before the hook", () => {
    const stub = configStub("module");
    expect(stub).toContain("export { INVITE_CONFIG, INVITE_TRANSLATIONS };");
    expect(stub.indexOf("export {")).toBeLessThan(stub.indexOf(HOOK_V2));
    expect(stub).toContain(HOOK_V2);
    expect(stub).not.toMatch(/Ayesha|Imran|Rahman/);
  });

  it("classic stub fills both empty globals from window", () => {
    const patch = { couple: { name1: "Aisha" }, rsvp: { enabled: true } };
    const tr = { bn: { couple: { name1: "আয়েশা" }, ui: { nameJoin: "ও" } } };
    const sandbox = {
      window: { __INVITE_CONFIG__: patch, __INVITE_TRANSLATIONS__: tr },
    };
    const result = runInNewContext(
      `${configStub("classic")}\n;({ config: INVITE_CONFIG, translations: INVITE_TRANSLATIONS })`,
      sandbox,
    ) as { config: unknown; translations: unknown };
    expect(result.config).toEqual(patch);
    expect(result.translations).toEqual(tr);
  });

  it("module stub exports the globals after the hook filled them", () => {
    const dir = tempDir("stub-module-");
    const file = join(dir, "config.js");
    writeFileSync(file, configStub("module"));
    const patch = { couple: { name1: "Aisha" }, events: [{ name: "Nikah" }] };
    const tr = { bn: { couple: { name1: "আয়েশা" } } };
    const mod = runModule(
      file,
      { __INVITE_CONFIG__: patch, __INVITE_TRANSLATIONS__: tr },
      "{ config: mod.INVITE_CONFIG, translations: mod.INVITE_TRANSLATIONS }",
    ) as { config: unknown; translations: unknown };
    expect(mod.config).toEqual(patch);
    expect(mod.translations).toEqual(tr);
  });
});

describe("assembleSite", () => {
  it("rejects a slug that could escape the build folder", () => {
    expect(() =>
      assembleSite({
        slug: "../escape",
        template: "template5-premium",
        config: customConfig(),
      }),
    ).toThrow(/Invalid slug/);
  });

  it("requires a config object", () => {
    expect(() =>
      assembleSite({
        slug: "no-config",
        template: "template5-premium",
        config: undefined as unknown as Record<string, unknown>,
      }),
    ).toThrow(/config object is required/);
  });

  it("copies a classic template, excludes non-site files and uses the classic stub", () => {
    const templatesRoot = tempDir("templates-");
    const buildRoot = tempDir("build-");
    const templateDir = join(templatesRoot, "template9-classic");
    mkdirSync(join(templateDir, "assets"), { recursive: true });
    mkdirSync(join(templateDir, "tests"), { recursive: true });
    mkdirSync(join(templateDir, "tools"), { recursive: true });
    mkdirSync(join(templateDir, ".git"), { recursive: true });
    mkdirSync(join(templateDir, ".github"), { recursive: true });
    mkdirSync(join(templateDir, "node_modules", "pkg"), { recursive: true });
    mkdirSync(join(templateDir, "screenshots"), { recursive: true });
    mkdirSync(join(templateDir, "test"), { recursive: true });

    writeFileSync(
      join(templateDir, "template.json"),
      JSON.stringify({
        slug: "template9-classic",
        directory: "template9-classic",
        name: "Classic Test",
        tier: "standard",
        style: "classic",
        origin: "https://template9-classic.pages.dev/",
        languages: ["en"],
        copyRendered: true,
      }),
    );
    writeFileSync(
      join(templateDir, "index.html"),
      [
        "<!doctype html><html><head>",
        '<meta name="description" content="sample">',
        '<meta property="og:title" content="sample">',
        '<meta property="og:description" content="sample">',
        '<meta property="og:url" content="sample">',
        '<meta property="og:image" content="sample">',
        "<title>Sample</title>",
        "</head><body>",
        '<script src="config.js"></script><script src="script.js"></script>',
        "</body></html>",
      ].join("\n"),
    );
    writeFileSync(join(templateDir, "config.js"), "const INVITE_CONFIG = { sample: true };\n");
    writeFileSync(join(templateDir, "styles.css"), "body{}\n");
    writeFileSync(join(templateDir, "script.js"), "console.log(1);\n");
    writeFileSync(join(templateDir, "assets", "logo.svg"), "<svg/>\n");
    for (const excluded of [
      "README.md",
      "package.json",
      "package-lock.json",
      ".zcodeignore",
      ".assetsignore",
      ".gitignore",
      ".published",
    ]) {
      writeFileSync(join(templateDir, excluded), "excluded\n");
    }
    writeFileSync(join(templateDir, "tests", "a.txt"), "excluded\n");
    writeFileSync(join(templateDir, "test", "a.txt"), "excluded\n");
    writeFileSync(join(templateDir, "tools", "a.txt"), "excluded\n");
    writeFileSync(join(templateDir, "screenshots", "a.png"), "excluded\n");
    writeFileSync(join(templateDir, ".git", "HEAD"), "excluded\n");
    writeFileSync(join(templateDir, ".github", "ci.yml"), "excluded\n");
    writeFileSync(join(templateDir, "node_modules", "pkg", "index.js"), "excluded\n");

    const outDir = join(buildRoot, "classic-slug");
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "stale.html"), "old build\n");

    const config = { couple: { name1: "Ayesha", name2: "Imran" } };
    const result = assembleSite({
      slug: "classic-slug",
      template: "template9-classic",
      config,
      url: "https://classic.example/",
      publishedAt: "2027-01-01T00:00:00Z",
      buildRoot,
      templatesRoot,
    });

    expect(result.outDir).toBe(outDir);
    expect(result.style).toBe("classic");
    expect(existsSync(join(outDir, "stale.html"))).toBe(false);
    expect(existsSync(join(outDir, "index.html"))).toBe(true);
    expect(existsSync(join(outDir, "config.js"))).toBe(true);
    expect(existsSync(join(outDir, "styles.css"))).toBe(true);
    expect(existsSync(join(outDir, "script.js"))).toBe(true);
    expect(existsSync(join(outDir, "assets", "logo.svg"))).toBe(true);
    for (const excluded of [
      "README.md",
      "template.json",
      "package.json",
      "package-lock.json",
      ".zcodeignore",
      ".assetsignore",
      ".gitignore",
      ".published",
      "tests",
      "test",
      "tools",
      "screenshots",
      ".git",
      ".github",
      "node_modules",
    ]) {
      expect(existsSync(join(outDir, excluded))).toBe(false);
    }

    expect(readFileSync(join(outDir, "config.js"), "utf8")).toBe(configStub("classic"));
    const html = readFileSync(join(outDir, "index.html"), "utf8");
    expect(html).toContain("window.__INVITE_CONFIG__ = ");
    expect(html).toContain("Ayesha");
    expect(html).not.toMatch(/<base\b/i);
  });

  it.skipIf(!hasTemplate5)("assembles template5-premium into a self-contained module site", () => {
    const buildRoot = tempDir("build-t5-");
    const slug = `t5-${Math.random().toString(16).slice(2, 10)}`;
    const config = customConfig();
    const translations = customTranslations();
    const url = "https://nusrat-tanvir.example/";

    const result = assembleSite({
      slug,
      template: "template5-premium",
      config,
      translations,
      url,
      publishedAt: "2027-02-12T10:00:00Z",
      buildRoot,
    });
    const outDir = result.outDir;

    expect(result.style).toBe("module");
    for (const file of [
      "index.html",
      "config.js",
      "styles.css",
      "js/main.js",
      "js/i18n.js",
      "vendor/gsap/gsap.min.js",
      "assets/gallery/gallery-1.jpg",
    ]) {
      expect(existsSync(join(outDir, file))).toBe(true);
    }
    for (const excluded of [".git", "test", "package.json", "template.json"]) {
      expect(existsSync(join(outDir, excluded))).toBe(false);
    }

    const stub = readFileSync(join(outDir, "config.js"), "utf8");
    expect(stub).toBe(configStub("module"));
    expect(stub).not.toMatch(/Ayesha|Imran|Rahman/);

    const html = readFileSync(join(outDir, "index.html"), "utf8");
    expect(html).toContain("Nusrat Jahan");
    expect(html).toContain("নুসরাত জাহান");
    expect(html).toContain("<title>Nusrat Jahan &amp; Tanvir Ahmed — Wedding Invitation</title>");
    expect(html).toContain('href="styles.css"');
    expect(html).toContain('src="js/main.js"');
    expect(html).toContain(`content="${url}assets/gallery/gallery-1.jpg?v=2027-02-12T10:00:00Z"`);
    expect(html).toContain(
      `property="og:title" content="Nusrat Jahan &amp; Tanvir Ahmed — Wedding Invitation"`,
    );
    expect(html).not.toMatch(/<base\b/i);

    // The hook fills the stub before i18n.js derives its dictionaries at load.
    const i18n = runModule(
      join(outDir, "js", "i18n.js"),
      { __INVITE_CONFIG__: config, __INVITE_TRANSLATIONS__: translations },
      '{ locales: mod.LOCALES, en: mod.translate("cover.name1", "en"), bn: mod.translate("cover.name1", "bn") }',
    ) as { locales: string[]; en: string; bn: string };
    expect(i18n.locales).toEqual(["en", "bn"]);
    expect(i18n.en).toBe("Nusrat Jahan");
    expect(i18n.bn).toBe("নুসরাত জাহান");
  });

  it.skipIf(!hasTemplate5)("assembles from snapshot defaults for the CLI", () => {
    const buildRoot = tempDir("build-defaults-");
    const result = assembleTemplateDefaults("template5-premium", {
      slug: "sample-invite",
      buildRoot,
      publishedAt: "2027-02-12T10:00:00Z",
      url: "http://localhost:8090/sample-invite/",
    });
    expect(result.template).toBe("template5-premium");
    expect(existsSync(join(buildRoot, "sample-invite", "index.html"))).toBe(true);
    const html = readFileSync(join(buildRoot, "sample-invite", "index.html"), "utf8");
    expect(html).toContain("Ayesha Rahman");
    expect(html).toContain('href="styles.css"');
  });
});

describe("sourceStamp and createRebuilder", () => {
  it("changes when a source file changes and ignores excluded directories", () => {
    const dir = tempDir("stamp-");
    mkdirSync(join(dir, ".git"), { recursive: true });
    writeFileSync(join(dir, "index.html"), "one");
    writeFileSync(join(dir, ".git", "HEAD"), "first");
    const extra = join(dir, "..", `${Math.random()}.json`);
    writeFileSync(extra, "{}");
    tempDirs.push(extra);

    const first = sourceStamp([dir, extra]);
    writeFileSync(join(dir, ".git", "HEAD"), "second-longer");
    expect(sourceStamp([dir, extra])).toBe(first);
    writeFileSync(join(dir, "index.html"), "two");
    const second = sourceStamp([dir, extra]);
    expect(second).not.toBe(first);
    writeFileSync(extra, '{"changed":true}');
    expect(sourceStamp([dir, extra])).not.toBe(second);
  });

  it("rebuilds only when the stamp changes", async () => {
    let current = "a";
    let builds = 0;
    const rebuild = createRebuilder({
      stamp: () => current,
      build: async () => {
        builds += 1;
      },
    });
    expect(await rebuild()).toBe(true);
    expect(builds).toBe(1);
    expect(await rebuild()).toBe(false);
    expect(builds).toBe(1);
    current = "b";
    expect(await rebuild()).toBe(true);
    expect(builds).toBe(2);
  });
});

type TestResponse = { status: number; headers: http.IncomingHttpHeaders; body: string };

function request(port: number, path: string, method = "GET"): Promise<TestResponse> {
  return new Promise((resolveResponse, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path, method }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () =>
        resolveResponse({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        }),
      );
    });
    req.on("error", reject);
    req.end();
  });
}

async function startServer(server: http.Server): Promise<number> {
  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolveListen());
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return address.port;
}

describe("createStaticServer", () => {
  it("serves static files with correct types, no-store and no traversal", async () => {
    const buildRoot = tempDir("serve-build-");
    const slug = "demo";
    const root = join(buildRoot, slug);
    mkdirSync(join(root, "js"), { recursive: true });
    mkdirSync(join(root, "assets"), { recursive: true });
    writeFileSync(join(root, "index.html"), "<h1>Hello</h1>");
    writeFileSync(join(root, "styles.css"), "body{}");
    writeFileSync(join(root, "js", "main.js"), "console.log('ok')");
    writeFileSync(join(root, "data.json"), '{"ok":true}');
    writeFileSync(join(root, "assets", "pic.png"), "PNG");
    writeFileSync(join(root, "assets", "pic.svg"), "<svg/>");
    writeFileSync(join(root, "audio.mp3"), "MP3");
    writeFileSync(join(root, "font.woff2"), "WOFF");
    writeFileSync(join(root, "blob.bin"), "BIN");
    writeFileSync(join(buildRoot, "secret.txt"), "TOP SECRET");

    const server = createStaticServer({ slug, buildRoot });
    const port = await startServer(server);
    try {
      expect(contentType("a.png")).toBe("image/png");
      expect(contentType("a.unknown")).toBe("application/octet-stream");

      const index = await request(port, `/${slug}/`);
      expect(index.status).toBe(200);
      expect(index.headers["content-type"]).toBe("text/html; charset=utf-8");
      expect(index.headers["cache-control"]).toBe("no-store");
      expect(index.body).toBe("<h1>Hello</h1>");

      const cases: [string, string, string][] = [
        ["/styles.css", "text/css; charset=utf-8", "body{}"],
        ["/js/main.js", "text/javascript; charset=utf-8", "console.log('ok')"],
        ["/data.json", "application/json; charset=utf-8", '{"ok":true}'],
        ["/assets/pic.png", "image/png", "PNG"],
        ["/assets/pic.svg", "image/svg+xml", "<svg/>"],
        ["/audio.mp3", "audio/mpeg", "MP3"],
        ["/font.woff2", "font/woff2", "WOFF"],
        ["/blob.bin", "application/octet-stream", "BIN"],
      ];
      for (const [path, type, body] of cases) {
        const res = await request(port, `/${slug}${path}`);
        expect(res.status).toBe(200);
        expect(res.headers["content-type"]).toBe(type);
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.body).toBe(body);
      }

      const redirect = await request(port, `/${slug}`);
      expect(redirect.status).toBe(302);
      expect(redirect.headers["location"]).toBe(`/${slug}/`);

      const missing = await request(port, `/${slug}/nope.html`);
      expect(missing.status).toBe(404);
      expect(missing.headers["cache-control"]).toBe("no-store");

      const wrongSlug = await request(port, "/other/");
      expect(wrongSlug.status).toBe(404);

      for (const path of [
        `/${slug}/../secret.txt`,
        `/${slug}/%2e%2e/secret.txt`,
        `/${slug}/..%2fsecret.txt`,
        "/../secret.txt",
        `/${slug}/%2e%2e%2fsecret.txt`,
      ]) {
        const res = await request(port, path);
        expect(res.status).toBe(403);
        expect(res.body).not.toContain("TOP SECRET");
      }

      const post = await request(port, `/${slug}/`, "POST");
      expect(post.status).toBe(405);
      expect(post.headers["allow"]).toBe("GET, HEAD");

      const head = await request(port, `/${slug}/`, "HEAD");
      expect(head.status).toBe(200);
      expect(head.headers["content-length"]).toBe("14");
      expect(head.body).toBe("");
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    }
  });

  it("awaits the rebuild hook before serving each request", async () => {
    const buildRoot = tempDir("serve-watch-");
    const slug = "watched";
    const root = join(buildRoot, slug);
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "index.html"), "first");

    let rebuilds = 0;
    const server = createStaticServer({
      slug,
      buildRoot,
      rebuild: async () => {
        rebuilds += 1;
        if (rebuilds === 1) writeFileSync(join(root, "index.html"), "second");
      },
    });
    const port = await startServer(server);
    try {
      const res = await request(port, `/${slug}/`);
      expect(res.status).toBe(200);
      expect(res.body).toBe("second");
      expect(rebuilds).toBe(1);
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    }
  });
});
