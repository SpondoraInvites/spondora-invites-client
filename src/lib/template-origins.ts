export const LOCAL_TEMPLATE_ORIGINS: Record<string, string> = {};

export function templateOrigin(slug: string, deployed: string) {
  return LOCAL_TEMPLATE_ORIGINS[slug] ?? deployed;
}
