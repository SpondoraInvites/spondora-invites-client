import { z } from "zod";
import type { Field, FieldType } from "@/lib/canonical-fields";

const MESSAGES = {
  required: "This is required.",
  tel: "Enter 8–15 digits, including the country code.",
  email: "Enter a valid email address.",
  monogram: "Use Latin letters, & · . ' - and spaces, 1–8 characters.",
} as const;

export const MONOGRAM_MAX = 8;

const MONOGRAM_PATTERN = new RegExp(`^[\\p{Script=Latin}&·.'\\- ]{1,${MONOGRAM_MAX}}$`, "u");

const FORMAT: Partial<Record<FieldType, z.ZodTypeAny>> = {
  tel: z.string().refine((value) => /^\d{8,15}$/.test(normaliseTel(value)), MESSAGES.tel),
  email: z.string().email(MESSAGES.email),
};

const MONOGRAM = z
  .string()
  .trim()
  .refine((value) => MONOGRAM_PATTERN.test(value), MESSAGES.monogram);

export function normaliseTel(value: string): string {
  return value.replace(/\D/g, "");
}

export function normaliseMonogram(value: string): string {
  return value.trim();
}

export function normaliseHashtag(value: string): string {
  const words = value.replace(/^#+/, "");
  return words === "" ? "" : `#${words}`;
}

export function normaliseValue(field: Field, raw: string): string {
  if (field.type === "tel") return normaliseTel(raw);
  if (field.derived === "hashtag") return normaliseHashtag(raw);
  return raw;
}

export function validateField(field: Field, raw: string): string | undefined {
  if (raw.trim() === "") return field.required ? MESSAGES.required : undefined;

  const format = field.derived === "initials" ? MONOGRAM : FORMAT[field.type];
  if (!format) return undefined;

  const result = format.safeParse(raw);
  return result.success ? undefined : result.error.issues[0]?.message;
}
