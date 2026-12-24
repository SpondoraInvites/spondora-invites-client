export interface RenderHead {
  title: string;
  description: string;
  url?: string;
  image?: string;
  publishedAt?: string;
  themeColor?: string;
  favicon?: string;
}

export interface RenderInviteInput {
  html: string;
  config: unknown;
  translations?: unknown;
  head: RenderHead;
  templateOrigin?: string;
}

export interface BuildHeadOptions {
  url: string;
  templateName: string;
  publishedAt?: string;
  templateOrigin?: string;
}

const INJECTED_SCRIPT = /<script\b[^>]*>window\.__INVITE_CONFIG__ = [\s\S]*?<\/script>/i;

const serialise = (value: unknown) =>
  JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function replaceMeta(
  html: string,
  attribute: "name" | "property",
  key: string,
  value: string | undefined,
): string {
  if (value === undefined) return html;
  const tagPattern = new RegExp(
    `<meta\\b[^>]*\\b${attribute}\\s*=\\s*"${escapeRegExp(key)}"[^>]*>`,
    "i",
  );
  return html.replace(tagPattern, (tag: string) => {
    const content = `content="${escapeAttribute(value)}"`;
    if (/\bcontent\s*=\s*"[^"]*"/i.test(tag)) {
      return tag.replace(/\bcontent\s*=\s*"[^"]*"/i, content);
    }
    return tag.replace(/\s*\/?>$/, (end: string) => ` ${content}${end}`);
  });
}

function replaceTitle(html: string, title: string): string {
  return html.replace(
    /(<title\b[^>]*>)[\s\S]*?(<\/title>)/i,
    (_match: string, open: string, close: string) => `${open}${escapeText(title)}${close}`,
  );
}

function replaceFavicon(html: string, href: string | undefined): string {
  if (href === undefined) return html;
  const tagPattern = /<link\b[^>]*\brel\s*=\s*"icon"[^>]*>/i;
  return html.replace(tagPattern, (tag: string) => {
    const attribute = `href="${escapeAttribute(href)}"`;
    if (/\bhref\s*=\s*"[^"]*"/i.test(tag)) {
      return tag.replace(/\bhref\s*=\s*"[^"]*"/i, attribute);
    }
    return tag.replace(/\s*\/?>$/, (end: string) => ` ${attribute}${end}`);
  });
}

function resolveImage(
  image: string | undefined,
  templateOrigin: string | undefined,
): string | undefined {
  if (!image) return undefined;
  if (!templateOrigin) return image;
  try {
    return new URL(image, templateOrigin).toString();
  } catch {
    return image;
  }
}

function withCacheBuster(image: string, publishedAt: string | undefined): string {
  if (!publishedAt || /[?&]v=/.test(image)) return image;
  return `${image}${image.includes("?") ? "&" : "?"}v=${publishedAt}`;
}

export function renderInvite(input: RenderInviteInput): string {
  const { config, translations, head, templateOrigin } = input;
  let html = input.html;

  html = html.replace(INJECTED_SCRIPT, "");

  const image = resolveImage(head.image, templateOrigin);
  const imageUrl = image ? withCacheBuster(image, head.publishedAt) : undefined;

  html = replaceTitle(html, head.title);
  html = replaceMeta(html, "name", "description", head.description);
  html = replaceMeta(html, "property", "og:title", head.title);
  html = replaceMeta(html, "property", "og:description", head.description);
  html = replaceMeta(html, "property", "og:url", head.url);
  html = replaceMeta(html, "property", "og:image", imageUrl);
  html = replaceMeta(html, "name", "twitter:title", head.title);
  html = replaceMeta(html, "name", "twitter:description", head.description);
  html = replaceMeta(html, "name", "twitter:image", imageUrl);
  html = replaceMeta(html, "name", "theme-color", head.themeColor);
  html = replaceFavicon(html, head.favicon);

  const script =
    `<script>window.__INVITE_CONFIG__ = ${serialise(config)};` +
    (translations ? `window.__INVITE_TRANSLATIONS__ = ${serialise(translations)};` : "") +
    `</script>`;

  return html.replace(/<\/head\s*>/i, (match: string) => `${script}${match}`);
}

function stringAt(root: unknown, path: string[]): string {
  let node: unknown = root;
  for (const key of path) {
    if (node === null || typeof node !== "object") return "";
    node = (node as Record<string, unknown>)[key];
  }
  return typeof node === "string" ? node.trim() : "";
}

function stripQuranQuotation(text: string): string {
  const kept = text
    .split(/\n\s*\n/)
    .filter((paragraph) => !/(?:Qur[’']?an|Quran|কুরআন|কোরআন)/i.test(paragraph));
  return kept.length > 0 ? kept.join(" ") : text;
}

function absoluteUrl(value: string, base: string): string {
  try {
    return new URL(value, base).toString();
  } catch {
    return value;
  }
}

export function buildHead(config: unknown, options: BuildHeadOptions): RenderHead {
  const name1 = stringAt(config, ["couple", "name1"]);
  const name2 = stringAt(config, ["couple", "name2"]);
  const title =
    name1 && name2
      ? `${name1} & ${name2} — Wedding Invitation`
      : `${options.templateName} — Wedding Invitation`;

  const source = stringAt(config, ["blessing"]) || stringAt(config, ["welcome", "inviteLine"]);
  const description = stripQuranQuotation(source).replace(/\s+/g, " ").trim().slice(0, 155).trim();

  const ogImage = stringAt(config, ["ogImage"]);
  const base = options.templateOrigin ?? options.url;
  const image = absoluteUrl(ogImage || "assets/og-image.jpg", base);

  return {
    title,
    description,
    url: options.url,
    image,
    ...(options.publishedAt ? { publishedAt: options.publishedAt } : {}),
  };
}
