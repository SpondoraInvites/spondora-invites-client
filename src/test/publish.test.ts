import { afterEach, describe, expect, it, vi } from "vitest";

import {
  normaliseSlugInput,
  publishInvite,
  slugify,
  slugProblem,
  PublishError,
} from "@/lib/publish";

const payload = {
  slug: "sumaiya-zayan",
  template: "template5-premium",
  config: { couple: { name1: "Sumaiya", name2: "Zayan" } },
  translations: { bn: {} },
};

function jsonResponse(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("slugify", () => {
  it("turns a couple's names into a lowercase dashed slug", () => {
    expect(slugify("Sumaiya & Zayan")).toBe("sumaiya-zayan");
  });

  it("falls back to a usable slug for a Bangla-only name", () => {
    const slug = slugify("সুমাইয়া ও জায়ান");

    expect(slug).not.toBe("");
    expect(slug).toMatch(/^[a-z0-9][a-z0-9-]{2,39}$/);
  });

  it("caps long names to the slug limit", () => {
    expect(slugify("a".repeat(100)).length).toBeLessThanOrEqual(40);
  });
});

describe("the site address rules", () => {
  it("lowercases typed addresses and turns spaces into dashes", () => {
    expect(normaliseSlugInput("Ashik-weds-israt")).toBe("ashik-weds-israt");
    expect(normaliseSlugInput("Ashik weds israt")).toBe("ashik-weds-israt");
    expect(normaliseSlugInput("  Ashik  weds ")).toBe("ashik-weds-");
  });

  it("explains how a bad address should be formatted", () => {
    expect(slugProblem("ashik-weds-israt")).toBeUndefined();
    expect(slugProblem("Ashik_weds")).toMatch(/lowercase letters, numbers and dashes/i);
    expect(slugProblem("ab")).toMatch(/at least 3/i);
    expect(slugProblem("admin")).toMatch(/reserved/i);
  });
});

describe("publishInvite", () => {
  it("posts the invite to the publisher and returns the result", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        jsonResponse({ url: "https://sumaiya-zayan.pages.dev", replaced: true }, 200),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(publishInvite(payload)).resolves.toEqual({
      url: "https://sumaiya-zayan.pages.dev",
      replaced: true,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:8788/api/invite",
      expect.objectContaining({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      }),
    );
  });

  it("says the publisher is not running when fetch rejects", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))),
    );

    await expect(publishInvite(payload)).rejects.toThrow(
      "Publisher not running — start it with `bun publisher/server.ts`",
    );
  });

  it("passes a 400 message through verbatim", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(jsonResponse({ error: 'Slug "admin" is reserved.' }, 400))),
    );

    await expect(publishInvite(payload)).rejects.toMatchObject({
      message: 'Slug "admin" is reserved.',
      status: 400,
    });
  });

  it("keeps the first stack line of a 5xx response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          jsonResponse(
            {
              error: "Deploy failed",
              stack: "Error: deploy exploded\n    at deploy (server.mjs:1:1)",
            },
            500,
          ),
        ),
      ),
    );

    await expect(publishInvite(payload)).rejects.toThrow(
      /Deploy failed[\s\S]*Error: deploy exploded/,
    );
    let message = "";
    await publishInvite(payload).catch((caught: Error) => {
      message = caught.message;
    });
    expect(message).not.toMatch(/at deploy/);
  });

  it("marks failures as PublishError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(jsonResponse({ error: "Nope" }, 422))),
    );

    await expect(publishInvite(payload)).rejects.toBeInstanceOf(PublishError);
  });
});
