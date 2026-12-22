import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { TEMPLATE_SNAPSHOTS } from "@/data/templates/index";
import { buildHead, renderInvite, type RenderHead } from "@/lib/render-invite";

// Vitest runs from the repo root, so `..` is the folder holding the template repos.
const TEMPLATE_HTML = resolve(process.cwd(), "..", "template5-premium", "index.html");
const hasTemplate = existsSync(TEMPLATE_HTML);

if (!hasTemplate) {
  console.log("render-invite: template5-premium not found — fixture tests skipped.");
}

const snapshot = TEMPLATE_SNAPSHOTS["template5-premium"]!;
const config = snapshot.defaults;
const translations = snapshot.translations;
const templateOrigin = "https://template5-premium.pages.dev/";

const head: RenderHead = {
  title: "Ayesha and Imran — Test Title",
  description: "Test description for the happy couple.",
  url: "https://invites.example/ayesha-imran/",
  image: "https://cdn.example/og.jpg",
  publishedAt: "2026-12-11T10:00:00Z",
  themeColor: "#0B1D3A",
  favicon: "https://cdn.example/favicon.svg",
};

function injectedScript(output: string): string {
  const start = output.indexOf("<script>window.__INVITE_CONFIG__ = ");
  expect(start).toBeGreaterThan(-1);
  const end = output.indexOf("</script>", start);
  expect(end).toBeGreaterThan(start);
  return output.slice(start + "<script>".length, end);
}

function extractGlobal(output: string, name: "INVITE_CONFIG__" | "INVITE_TRANSLATIONS__"): unknown {
  const body = injectedScript(output);
  const marker = `window.__${name} = `;
  const start = body.indexOf(marker);
  expect(start).toBeGreaterThan(-1);
  const rest = body.slice(start + marker.length);
  const nextGlobal = rest.indexOf(";window.");
  const end = nextGlobal >= 0 ? nextGlobal : rest.lastIndexOf(";");
  expect(end).toBeGreaterThan(0);
  return JSON.parse(rest.slice(0, end));
}

function metaContent(
  output: string,
  attribute: "name" | "property",
  key: string,
): string | undefined {
  const tag = new RegExp(`<meta\\b[^>]*\\b${attribute}="${key}"[^>]*>`, "i").exec(output)?.[0];
  return tag ? /\bcontent="([^"]*)"/i.exec(tag)?.[1] : undefined;
}

function metaTags(output: string, attribute: "name" | "property", key: string): string[] {
  return output.match(new RegExp(`<meta\\b[^>]*\\b${attribute}="${key}"[^>]*>`, "gi")) ?? [];
}

describe.skipIf(!hasTemplate)("renderInvite", () => {
  const html = hasTemplate ? readFileSync(TEMPLATE_HTML, "utf8") : "";
  const render = (overrides: Partial<Parameters<typeof renderInvite>[0]> = {}) =>
    renderInvite({ html, config, translations, head, templateOrigin, ...overrides });

  it("injects both globals and each JSON tree round-trips unchanged", () => {
    const output = render();
    expect(output).toContain("window.__INVITE_CONFIG__ = ");
    expect(output).toContain("window.__INVITE_TRANSLATIONS__ = ");
    expect(extractGlobal(output, "INVITE_CONFIG__")).toEqual(config);
    expect(extractGlobal(output, "INVITE_TRANSLATIONS__")).toEqual(translations);
  });

  it("escapes </script> and line separators in both trees", () => {
    const customConfig = {
      ...config,
      couple: { ...(config["couple"] as Record<string, unknown>), name1: "A </script> B" },
    };
    const customTranslations = {
      ...translations,
      bn: {
        ...translations["bn"],
        couple: { name1: "ক </script> খ\u2028গ", name2: "ইমরান করিম" },
      },
    };
    const before = (html.match(/<\/script>/g) ?? []).length;
    const output = render({ config: customConfig, translations: customTranslations });
    const body = injectedScript(output);

    // The serialised trees never close the tag early, so both globals survive intact.
    expect(body).not.toContain("</script>");
    expect(body).toContain("window.__INVITE_TRANSLATIONS__ = ");
    expect(body).toContain("\\u003c/script>");
    expect(body).not.toContain("\u2028");
    expect((output.match(/<\/script>/g) ?? []).length).toBe(before + 1);
    expect(extractGlobal(output, "INVITE_CONFIG__")).toEqual(customConfig);
    expect(extractGlobal(output, "INVITE_TRANSLATIONS__")).toEqual(customTranslations);
  });

  it("rewrites title and the existing meta tags once each", () => {
    const output = render();

    expect(output.match(/<title\b[^>]*>[\s\S]*?<\/title>/i)?.[0]).toBe(
      `<title>${head.title}</title>`,
    );
    expect(metaTags(output, "name", "description")).toHaveLength(1);
    expect(metaTags(output, "property", "og:title")).toHaveLength(1);
    expect(metaTags(output, "property", "og:description")).toHaveLength(1);
    expect(metaTags(output, "name", "theme-color")).toHaveLength(1);

    expect(metaContent(output, "name", "description")).toBe(head.description);
    expect(metaContent(output, "property", "og:title")).toBe(head.title);
    expect(metaContent(output, "property", "og:description")).toBe(head.description);
    expect(metaContent(output, "name", "theme-color")).toBe(head.themeColor);
    expect(output).toContain(`<link rel="icon" href="${head.favicon}">`);
  });

  it("cache-busts og:image with ?v=<publishedAt>", () => {
    const output = render();
    expect(metaContent(output, "property", "og:image")).toMatch(/\?v=2026-12-11T10:00:00Z$/);
  });

  it("leaves relative anchors alone and adds no <base> tag", () => {
    const withAnchor = html.replace("<body>", `<body>\n  <a href="#top">Top</a>`);
    const output = render({ html: withAnchor });
    expect(output).toContain(`<a href="#top">Top</a>`);
    expect(output.match(/href="#/g) ?? []).toHaveLength(
      (withAnchor.match(/href="#/g) ?? []).length,
    );
    expect(output).not.toMatch(/<base\b/i);
    // Relative asset links stay untouched so the published folder loads them as-is.
    expect(output).toContain('<link rel="stylesheet" href="styles.css">');
    expect(output).toContain('<script type="module" src="js/main.js"></script>');
  });

  it("is idempotent when run twice on its own output", () => {
    const once = render();
    const twice = render({ html: once });
    expect(twice).toBe(once);
    expect(twice.match(/window\.__INVITE_CONFIG__ = /g) ?? []).toHaveLength(1);
    expect(twice.match(/window\.__INVITE_TRANSLATIONS__ = /g) ?? []).toHaveLength(1);
  });
});

describe("buildHead", () => {
  it("builds title, description, url and absolute image from the config", () => {
    const built = buildHead(config, {
      url: "https://invites.example/ayesha-imran/",
      templateName: "Navy Blossom",
      publishedAt: "2026-12-11T10:00:00Z",
      templateOrigin,
    });
    expect(built.title).toBe("Ayesha Rahman & Imran Karim — Wedding Invitation");
    expect(built.description.length).toBeLessThanOrEqual(155);
    expect(built.description).toContain("In the name of Allah");
    expect(built.url).toBe("https://invites.example/ayesha-imran/");
    expect(built.image).toBe("https://template5-premium.pages.dev/assets/gallery/gallery-1.jpg");
    expect(built.publishedAt).toBe("2026-12-11T10:00:00Z");
  });

  it("falls back to the template name and strips the Qur'an quotation", () => {
    const built = buildHead(
      {
        couple: { name1: "", name2: "Imran" },
        blessing: "",
        welcome: {
          inviteLine:
            "“And among His signs is that He created for you spouses…” — Qur’an 30:21\n\nPlease join us.",
        },
      },
      {
        url: "https://invites.example/x/",
        templateName: "Navy Blossom",
        templateOrigin: "https://template5-premium.pages.dev/",
      },
    );
    expect(built.title).toBe("Navy Blossom — Wedding Invitation");
    expect(built.description).toBe("Please join us.");
    expect(built.image).toBe("https://template5-premium.pages.dev/assets/og-image.jpg");
  });
});
