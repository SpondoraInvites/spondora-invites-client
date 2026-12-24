import { z } from "zod";

import { validateField } from "../src/lib/field-schema.ts";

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

export const publishBodySchema = z
  .object({
    slug: z.string(),
    template: z.string().min(1),
    config: z.record(z.unknown()),
    translations: z.record(z.unknown()).optional(),
  })
  .strict();

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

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

function valueError(field, value, label) {
  const text = asText(value);
  const formatError = validateField(field, text);
  if (!formatError) return undefined;
  return text.trim() === "" ? `${label} is required.` : `${label}: ${formatError}`;
}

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

export function isPastWedding(config, nowMs = Date.now()) {
  const last = lastEventInstant(config);
  return last !== undefined && last < nowMs;
}
