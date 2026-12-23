import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { TEMPLATE_SNAPSHOTS } from "@/data/templates";
import {
  assertLoopbackHost,
  createPublisherServer,
  startPublisherServer,
} from "../../publisher/server.mjs";
import { slugError } from "../../publisher/validate.mjs";

const snapshot = TEMPLATE_SNAPSHOTS["template5-premium"]!;

const tempDirs: string[] = [];
const servers: http.Server[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop()!;
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

interface ApiResponse {
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
}

/** A fully valid publish body: snapshot defaults/translations with a future date. */
function validBody(overrides: Record<string, unknown> = {}) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const config = structuredClone(snapshot.defaults) as Record<string, any>;
  const translations = structuredClone(snapshot.translations);
  // A date safely ahead of the frozen test clock below (and of any real run).
  config["weddingDateTime"] = "2030-02-12T18:00:00+06:00";
  config["events"][0]["calDate"] = "2030-02-12";
  config["events"][0]["calStart"] = "18:00";
  return {
    slug: "ayesha-imran",
    template: "template5-premium",
    config,
    translations,
    ...overrides,
  };
}

async function startTestServer(now: () => Date = () => new Date("2027-01-01T00:00:00Z")) {
  const dataDir = tempDir("publisher-data-");
  const buildRoot = tempDir("publisher-build-");
  const server = createPublisherServer({ dataDir, buildRoot, now });
  servers.push(server);
  await startPublisherServer(server, { port: 0, host: "127.0.0.1" });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  const request = (method: string, path: string, rawBody?: string): Promise<ApiResponse> =>
    new Promise((resolveReq, reject) => {
      const req = http.request(
        { host: "127.0.0.1", port, method, path, headers: { "content-type": "application/json" } },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            try {
              resolveReq({ status: res.statusCode ?? 0, body: text ? JSON.parse(text) : null });
            } catch {
              resolveReq({ status: res.statusCode ?? 0, body: text });
            }
          });
        },
      );
      req.on("error", reject);
      if (rawBody !== undefined) req.write(rawBody);
      req.end();
    });

  return { dataDir, buildRoot, request };
}

describe("slug rules", () => {
  it.each([
    ["ab", true], // too short (the pattern needs 3+ chars)
    ["Ayesha", true], // uppercase
    ["-ayesha", true], // leading dash
    ["a".repeat(59), true], // 59 chars: over the Pages limit and the pattern
    ["www", true], // reserved
    ["api", true], // reserved
    ["refund-policy", true], // reserved
    ["ayesha-imran", false], // valid
    ["a1-b2", false], // valid
  ])("slugError(%j) rejects=%s", (slug, rejects) => {
    expect(Boolean(slugError(slug))).toBe(rejects);
  });
});

describe("loopback binding", () => {
  it("refuses 0.0.0.0 and a Tailscale address, allows only 127.0.0.1", async () => {
    expect(() => assertLoopbackHost("127.0.0.1")).not.toThrow();
    expect(() => assertLoopbackHost("0.0.0.0")).toThrow(/127\.0\.0\.1/);
    expect(() => assertLoopbackHost("100.64.222.0")).toThrow(/127\.0\.0\.1/);

    const server = createPublisherServer({ dataDir: tempDir("d-"), buildRoot: tempDir("b-") });
    expect(() => startPublisherServer(server, { port: 0, host: "0.0.0.0" })).toThrow(
      /Refusing to bind/,
    );
  });
});

describe("publisher API", () => {
  it("health reports ok with cloudflare/wrangler status", async () => {
    const { request } = await startTestServer();
    const { status, body } = await request("GET", "/health");
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
    expect(["configured", "missing"]).toContain(body.cloudflare);
    expect(["found", "missing"]).toContain(body.wrangler);
  });

  it("POST writes the record, returns a URL, and GET/list read it back", async () => {
    const { dataDir, buildRoot, request } = await startTestServer();
    const { status, body } = await request("POST", "/api/invite", JSON.stringify(validBody()));
    expect(status).toBe(200);
    expect(body).toEqual({
      url: "https://ayesha-imran.pages.dev",
      replaced: false,
      publishedAt: "2027-01-01T00:00:00.000Z",
    });

    const recordFile = join(dataDir, "invites", "ayesha-imran.json");
    expect(existsSync(recordFile)).toBe(true);
    const record = JSON.parse(readFileSync(recordFile, "utf8"));
    expect(record.slug).toBe("ayesha-imran");
    expect(record.template).toBe("template5-premium");
    expect(record.templateHash).toMatch(/^[0-9a-f]{64}$/);
    expect(record.config.couple.name1).toBe("Ayesha Rahman");
    expect(existsSync(join(buildRoot, "ayesha-imran", "index.html"))).toBe(true);

    const got = await request("GET", "/api/invite/ayesha-imran");
    expect(got.status).toBe(200);
    expect(got.body.url).toBe("https://ayesha-imran.pages.dev");

    const list = await request("GET", "/api/invites");
    expect(list.status).toBe(200);
    expect(list.body).toEqual([
      {
        slug: "ayesha-imran",
        template: "template5-premium",
        url: "https://ayesha-imran.pages.dev",
        publishedAt: "2027-01-01T00:00:00.000Z",
      },
    ]);
  });

  it("re-publishing returns replaced: true and updates publishedAt", async () => {
    let clock = new Date("2027-01-01T00:00:00Z");
    const { request } = await startTestServer(() => clock);
    const first = await request("POST", "/api/invite", JSON.stringify(validBody()));
    expect(first.body.replaced).toBe(false);

    clock = new Date("2027-01-02T00:00:00Z");
    const second = await request("POST", "/api/invite", JSON.stringify(validBody()));
    expect(second.body.replaced).toBe(true);
    expect(second.body.publishedAt).toBe("2027-01-02T00:00:00.000Z");
  });

  it("DELETE removes the record and the assembled folder; GET then 404s", async () => {
    const { buildRoot, request } = await startTestServer();
    await request("POST", "/api/invite", JSON.stringify(validBody()));
    expect(existsSync(join(buildRoot, "ayesha-imran"))).toBe(true);

    const deleted = await request("DELETE", "/api/invite/ayesha-imran");
    expect(deleted.status).toBe(200);
    expect(deleted.body.deleted).toBe(true);
    expect(existsSync(join(buildRoot, "ayesha-imran"))).toBe(false);

    expect((await request("GET", "/api/invite/ayesha-imran")).status).toBe(404);
    expect((await request("DELETE", "/api/invite/ayesha-imran")).status).toBe(404);
    expect((await request("GET", "/api/invites")).body).toEqual([]);
  });

  it("requires Bangla fields when localization is on, ignores them when off", async () => {
    const { request } = await startTestServer();
    const payload = validBody();
    payload.translations.bn.couple.name1 = "   "; // blank Bangla partner name

    const rejected = await request("POST", "/api/invite", JSON.stringify(payload));
    expect(rejected.status).toBe(422);
    expect(rejected.body.error).toContain("১ম সাথীর নাম is required");

    // Same payload, toggle off: Bangla checks drop away and the stored tree is { bn: {} }.
    payload.config.localization.enabled = false;
    const accepted = await request("POST", "/api/invite", JSON.stringify(payload));
    expect(accepted.status).toBe(200);

    const got = await request("GET", "/api/invite/ayesha-imran");
    expect(got.body.translations).toEqual({ bn: {} });
  });

  it("recomputes required English fields server-side, rsvpEmail aside", async () => {
    const { request } = await startTestServer();
    const payload = validBody();
    payload.config.couple.name2 = "";
    delete payload.config.rsvp.email; // optional: must not be demanded

    const rejected = await request("POST", "/api/invite", JSON.stringify(payload));
    expect(rejected.status).toBe(422);
    expect(rejected.body.error).toContain("Partner 2 name is required");
    expect(rejected.body.error).not.toContain("Fallback email");
  });

  it("a past wedding gets 422 and nothing is written", async () => {
    const { dataDir, request } = await startTestServer();
    const payload = validBody();
    payload.config.weddingDateTime = "2026-12-11T16:00:00+06:00";
    payload.config.events[0].calDate = "2026-12-11";
    payload.config.events[0].calStart = "16:00";

    const { status, body } = await request("POST", "/api/invite", JSON.stringify(payload));
    expect(status).toBe(422);
    expect(body.error).toContain("already in the past");
    expect(existsSync(join(dataDir, "invites", "ayesha-imran.json"))).toBe(false);
    expect((await request("GET", "/api/invite/ayesha-imran")).status).toBe(404);
  });

  it("rejects unknown top-level keys (.strict)", async () => {
    const { request } = await startTestServer();
    const { status } = await request(
      "POST",
      "/api/invite",
      JSON.stringify({ ...validBody(), surprise: true }),
    );
    expect(status).toBe(400);
  });

  it("rejects a reserved or malformed slug over HTTP", async () => {
    const { request } = await startTestServer();
    for (const slug of ["www", "Bad Slug", "ab"]) {
      const { status } = await request("POST", "/api/invite", JSON.stringify(validBody({ slug })));
      expect(status).toBe(400);
    }
  });

  it("strips __proto__ from the body instead of merging it", async () => {
    const { request } = await startTestServer();
    const raw =
      `{"slug":"ayesha-imran","template":"template5-premium",` +
      `"__proto__":{"polluted":"top"},"config":${JSON.stringify(validBody().config)},` +
      `"translations":${JSON.stringify(validBody().translations)}}`;
    // Also smuggle one inside the config document.
    const payload = JSON.parse(raw);
    payload.config.couple = JSON.parse(
      `{"__proto__":{"polluted":"nested"},"name1":"Ayesha Rahman","name2":"Imran Karim","initials":"A · I","hashtag":""}`,
    );

    const { status } = await request("POST", "/api/invite", JSON.stringify(payload));
    expect(status).toBe(200);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>)["polluted"]).toBeUndefined();

    const got = await request("GET", "/api/invite/ayesha-imran");
    expect(Object.keys(got.body)).not.toContain("__proto__");
    expect(Object.keys(got.body.config.couple)).not.toContain("__proto__");
  });

  it("unknown template surfaces the upstream message verbatim", async () => {
    const { request } = await startTestServer();
    const { status, body } = await request(
      "POST",
      "/api/invite",
      JSON.stringify(validBody({ template: "template9-nope" })),
    );
    expect(status).toBe(400);
    expect(body.error).toContain('Unknown template "template9-nope"');
  });
});
