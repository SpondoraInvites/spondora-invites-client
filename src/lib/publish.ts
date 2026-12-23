/**
 * The editor's client for the local publisher API (WT-21b).
 *
 * Base URL comes from `VITE_PUBLISH_API` and defaults to the publisher's loopback
 * address. A rejected `fetch` is the one reliable signal that the server is not
 * running (browsers only expose a generic TypeError there), so that case gets its
 * own message instead of a generic failure.
 */

const DEFAULT_BASE_URL = "http://localhost:8788";

export const PUBLISHER_NOT_RUNNING =
  "Publisher not running — start it with `bun publisher/server.ts`";

export const SLUG_MAX_CHARS = 40;

export const SLUG_HINT = "Lowercase letters, numbers and dashes only — e.g. ashik-weds-israt.";

/** Same rules as the publisher (publisher/validate.mjs), mirrored for instant feedback. */
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{2,39}$/;
const RESERVED_SLUGS = new Set([
  "www",
  "api",
  "admin",
  "app",
  "mail",
  "preview",
  "create",
  "publish",
  "test",
  "demo",
  "invite",
  "invites",
  "media",
  "assets",
  "static",
  "status",
  "help",
  "support",
  "terms",
  "privacy",
  "refund-policy",
]);

/** The fallback keeps a Bangla-only name from producing an empty (invalid) slug. */
const FALLBACK_SLUG = "wedding";

export interface PublishInput {
  slug: string;
  template: string;
  config: Record<string, unknown>;
  translations?: Record<string, unknown>;
}

export interface PublishResult {
  url: string;
  replaced: boolean;
}

export class PublishError extends Error {
  status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "PublishError";
    this.status = status;
  }
}

function baseUrl(): string {
  const configured = import.meta.env["VITE_PUBLISH_API"] as string | undefined;
  return (configured?.trim() ? configured.trim() : DEFAULT_BASE_URL).replace(/\/+$/, "");
}

/** What the address box shows while typing: lowercase, spaces become dashes. */
export function normaliseSlugInput(raw: string): string {
  return raw.replace(/^\s+/, "").toLowerCase().replace(/\s+/g, "-");
}

/** Why a slug cannot be published, or undefined when it is valid. */
export function slugProblem(slug: string): string | undefined {
  const value = slug.trim();
  if (value === "") return "Enter a site address.";
  if (value.length < 3) return "Use at least 3 characters.";
  if (value.length > SLUG_MAX_CHARS) return `Use at most ${SLUG_MAX_CHARS} characters.`;
  if (!SLUG_PATTERN.test(value)) return SLUG_HINT;
  if (RESERVED_SLUGS.has(value)) return `"${value}" is reserved — choose another address.`;
  return undefined;
}

/** Lowercase, ASCII, dashed, 3–40 characters; a non-Latin name gets the fallback. */
export function slugify(input: string): string {
  const slug = input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX_CHARS)
    .replace(/-+$/g, "");

  return slug.length >= 3 ? slug : FALLBACK_SLUG;
}

function jsonBody(text: string): Record<string, unknown> | undefined {
  if (!text) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function errorMessage(text: string, body: Record<string, unknown> | undefined, status: number) {
  const fromBody = body?.["error"];
  const message =
    typeof fromBody === "string" && fromBody.trim() !== ""
      ? fromBody
      : text.trim() !== ""
        ? text.trim()
        : `Publish failed (${status}).`;

  if (status < 500) return message;

  const stack = body?.["stack"];
  const firstLine = typeof stack === "string" ? (stack.split(/\r?\n/)[0]?.trim() ?? "") : "";
  return firstLine ? `${message}\n${firstLine}` : message;
}

export async function publishInvite(input: PublishInput): Promise<PublishResult> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl()}/api/invite`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
  } catch {
    throw new PublishError(PUBLISHER_NOT_RUNNING);
  }

  const text = await response.text().catch(() => "");
  const body = jsonBody(text);

  if (!response.ok) {
    throw new PublishError(errorMessage(text, body, response.status), response.status);
  }

  const url = body?.["url"];
  if (typeof url !== "string" || url === "") {
    throw new PublishError("The publisher returned no site URL.");
  }
  return { url, replaced: body?.["replaced"] === true };
}
