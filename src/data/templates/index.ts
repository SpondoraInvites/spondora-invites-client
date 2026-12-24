import type { TemplateSnapshot } from "@/lib/fields";

import template5Premium from "./template5-premium.json";

export const TEMPLATE_SNAPSHOTS: Record<string, TemplateSnapshot> = {
  "template5-premium": template5Premium as unknown as TemplateSnapshot,
};

export const TEMPLATE_SLUGS: string[] = ["template5-premium"];
