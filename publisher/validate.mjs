/**
 * Server-side validation for the publish route (WT-21a §2).
 *
 * Nothing the editor sends is trusted: the slug rules, the reserved names and
 * the required-field list are all recomputed here from `canonical-fields.ts`
 * (via the template's snapshot `fields`, which are the canonical fields the
 * template actually carries). `rsvpEmail` stays optional because the canonical
 * field says so; a field the template does not have is never checked.
 */
import { z } from "zod";

import { validateField } from "../src/lib/field-schema.ts";

/** Slugs that must never become a client's subdomain. */
export const RESERVED_SLUGS = new Set([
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

export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{2,39}$/;

/** Cloudflare Pages project names cap at 58 chars; the pattern above caps at
 *  40, so this is belt-and-braces with the Pages wording for the error. */
export const SLUG_MAX_CHARS = 58;

export function slugError(slug) {
  if (typeof slug !== "string" || slug === "") return "A slug is required.";
  if (slug.length > SLUG_MAX_CHARS) {
    return `Slug "${slug}" is too long — Cloudflare Pages names max out at ${SLUG_MAX_CHARS} characters.`;
  }
  if (!SLUG_PATTERN.test(slug)) {
    return `Invalid slug "${slug}" — use 3–40 lowercase letters, digits and dashes, starting with a letter or digit.`;
  }
  if (RESERVED_SLUGS.has(slug)) return `Slug "${slug}" is reserved.`;
  return undefined;
}

/**
 * The publish body shape. `.strict()` rejects unknown top-level keys.
 * `config`/`translations` stay free-form records: the document inside them is
 * template-shaped, and the required-field check below is what constrains it.
 */
export const publishBodySchema = z
  .object({
    slug: z.string(),
    template: z.string().min(1),
    config: z.record(z.unknown()),
    translations: z.record(z.unknown()).optional(),
  })
  .strict();

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Deep-clone JSON data dropping `__proto__`/`constructor`/`prototype` keys at
 * any depth, so a hostile body can never merge into a prototype. Runs before
 * zod, so the stripped keys are simply gone rather than rejected.
 */
export function stripDangerousKeys(value) {
  if (Array.isArray(value)) return value.map(stripDangerousKeys);
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, entry] of Object.entries(value)) {
      if (DANGEROUS_KEYS.has(key)) continue;
      out[key] = stripDangerousKeys(entry);
    }
    return out;
  }
  return value;
}

function readAtPath(root, path) {
  let node = root;
  for (const key of path) {
    if (!node || typeof node !== "object") return undefined;
    node = node[key];
  }
  return node;
}

const asText = (value) => (typeof value === "string" ? value : "");

/**
 * One value's problems: empty when required, or the field-schema format error
 * (tel/email/monogram) when present. Returns at most one error.
 */
function valueError(field, value, label) {
  const text = asText(value);
  const formatError = validateField(field, text);
  if (!formatError) return undefined;
  return text.trim() === "" ? `${label} is required.` : `${label}: ${formatError}`;
}

/**
 * Every required field that is missing or malformed, recomputed from the
 * template's field list against the resolved config + translations.
 *
 * `bilingual` follows the toggle (`config.localization.enabled !== false`):
 * with it off, no Bangla checks run at all and the caller stores
 * `translations = { bn: {} }`. Group items inherit the editor's rule in
 * spirit: only fields the canonical list marks required are demanded (the
 * inherited date/venue item fields are not required, so inheritance cannot
 * make a publish fail here).
 */
export function requiredFieldErrors({ fields, config, translations }) {
  const bilingual = readAtPath(config, ["localization", "enabled"]) !== false;
  const bn = bilingual ? readAtPath(translations, ["bn"]) : undefined;
  const errors = [];

  const check = (field, value, label) => {
    const error = valueError(field, value, label);
    if (error) errors.push(error);
  };

  for (const field of fields) {
    if (field.type === "toggle") continue;

    if (field.type === "group") {
      const items = readAtPath(config, field.path);
      const label = field.label ?? field.id;
      if (!Array.isArray(items) || items.length === 0) {
        if ((field.min ?? 0) >= 1) errors.push(`${label} needs at least one item.`);
        continue;
      }
      const bnItems = Array.isArray(readAtPath(bn, field.path)) ? readAtPath(bn, field.path) : [];
      items.forEach((item, index) => {
        for (const itemField of field.itemFields ?? []) {
          const itemLabel = `${label} ${index + 1}: ${itemField.label ?? itemField.id}`;
          check(itemField, readAtPath(item, itemField.path), itemLabel);
          if (bilingual && itemField.bilingual) {
            const bnLabel = `${label} ${index + 1}: ${itemField.labelBn ?? itemField.label ?? itemField.id}`;
            check(itemField, readAtPath(bnItems[index], itemField.path), bnLabel);
          }
        }
      });
      continue;
    }

    check(field, readAtPath(config, field.path), field.label ?? field.id);
    if (bilingual && field.bilingual) {
      check(field, readAtPath(bn, field.path), field.labelBn ?? field.label ?? field.id);
    }
  }

  return errors;
}

function parseInstant(text) {
  if (typeof text !== "string") return undefined;
  const ms = Date.parse(text);
  return Number.isNaN(ms) ? undefined : ms;
}

/**
 * The last event's instant in epoch ms, or undefined when no date parses.
 * Events carry wall-clock `calDate`/`calStart` plus a template timezone; the
 * offset suffix of `weddingDateTime` is the same offset the editor derived
 * the calendar fields with, so it is reused here instead of guessing a zone.
 * Falls back to `weddingDateTime` itself for templates with no event dates.
 */
export function lastEventInstant(config) {
  const wedding = asText(readAtPath(config, ["weddingDateTime"]));
  const offset = /[+-]\d{2}:\d{2}$/.test(wedding) ? wedding.slice(-6) : "+06:00";

  const instants = [];
  const events = readAtPath(config, ["events"]);
  if (Array.isArray(events)) {
    for (const event of events) {
      if (!event || typeof event !== "object") continue;
      const direct =
        parseInstant(event["dateTime"]) ??
        parseInstant(event["weddingDateTime"]) ??
        parseInstant(event["iso"]);
      if (direct !== undefined) {
        instants.push(direct);
        continue;
      }
      const calDate = asText(event["calDate"]);
      const calStart = asText(event["calStart"]).slice(0, 5);
      if (/^\d{4}-\d{2}-\d{2}$/.test(calDate) && /^\d{2}:\d{2}$/.test(calStart)) {
        const ms = parseInstant(`${calDate}T${calStart}:00${offset}`);
        if (ms !== undefined) instants.push(ms);
      }
    }
  }
  if (instants.length === 0) {
    const fallback = parseInstant(wedding);
    if (fallback !== undefined) instants.push(fallback);
  }
  return instants.length ? Math.max(...instants) : undefined;
}

/** True when the last event is already over at `nowMs` (WT-30's five-day rule is separate). */
export function isPastWedding(config, nowMs = Date.now()) {
  const last = lastEventInstant(config);
  return last !== undefined && last < nowMs;
}
