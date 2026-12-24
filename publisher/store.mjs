import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

const HERE = import.meta.dirname;
export const DEFAULT_DATA_DIR = resolve(HERE, "../data");
export const invitesDirOf = (dataDir = DEFAULT_DATA_DIR) => join(dataDir, "invites");

const SAFE_SLUG = /^[a-z0-9][a-z0-9-]{0,57}$/;

function assertSafeSlug(slug) {
  if (typeof slug !== "string" || !SAFE_SLUG.test(slug)) {
    throw new Error(`Invalid slug "${slug}"`);
  }
}

export function createStore(dataDir = DEFAULT_DATA_DIR) {
  const dir = invitesDirOf(dataDir);
  const pathFor = (slug) => join(dir, `${slug}.json`);

  return {
    dir,

    exists(slug) {
      return SAFE_SLUG.test(slug) && existsSync(pathFor(slug));
    },

    read(slug) {
      if (!SAFE_SLUG.test(slug) || !existsSync(pathFor(slug))) return null;
      return JSON.parse(readFileSync(pathFor(slug), "utf8"));
    },

    write(record) {
      assertSafeSlug(record?.slug);
      mkdirSync(dir, { recursive: true });
      const target = pathFor(record.slug);
      const tmp = `${target}.tmp-${process.pid}`;
      writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`);
      renameSync(tmp, target);
      return record;
    },

    remove(slug) {
      if (!SAFE_SLUG.test(slug)) return false;
      const existed = existsSync(pathFor(slug));
      rmSync(pathFor(slug), { force: true });
      return existed;
    },

    list() {
      if (!existsSync(dir)) return [];
      return readdirSync(dir)
        .filter((name) => name.endsWith(".json"))
        .sort()
        .flatMap((name) => {
          try {
            const record = JSON.parse(readFileSync(join(dir, name), "utf8"));
            return [
              {
                slug: record.slug,
                template: record.template,
                url: record.url,
                publishedAt: record.publishedAt,
              },
            ];
          } catch {
            return [];
          }
        });
    },
  };
}
