/**
 * The invite store (WT-21a §3): one JSON file per invite in `data/invites/`.
 *
 * This is the only publisher file allowed to touch `data/`. The server reads
 * through here for GET/DELETE and writes through here after a successful
 * publish, so the on-disk layout can change without touching the routes.
 * `data/invites/<slug>.json` is also the only copy of a client's content —
 * WT-29 rebuilds live sites from these files alone.
 */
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

/** A store bound to one invites directory (tests point it at a temp folder). */
export function createStore(dataDir = DEFAULT_DATA_DIR) {
  const dir = invitesDirOf(dataDir);
  const pathFor = (slug) => join(dir, `${slug}.json`);

  return {
    dir,

    exists(slug) {
      return SAFE_SLUG.test(slug) && existsSync(pathFor(slug));
    },

    /** The full stored document, or null when there is no invite with that slug. */
    read(slug) {
      if (!SAFE_SLUG.test(slug) || !existsSync(pathFor(slug))) return null;
      return JSON.parse(readFileSync(pathFor(slug), "utf8"));
    },

    /** Write (or overwrite) one invite record. Atomic via a temp file + rename. */
    write(record) {
      assertSafeSlug(record?.slug);
      mkdirSync(dir, { recursive: true });
      const target = pathFor(record.slug);
      const tmp = `${target}.tmp-${process.pid}`;
      writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`);
      renameSync(tmp, target);
      return record;
    },

    /** Remove one record. Returns true when a record was actually there. */
    remove(slug) {
      if (!SAFE_SLUG.test(slug)) return false;
      const existed = existsSync(pathFor(slug));
      rmSync(pathFor(slug), { force: true });
      return existed;
    },

    /** [{ slug, template, url, publishedAt }] for every readable record, by slug. */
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
            return []; // a corrupt file must not take the whole list down
          }
        });
    },
  };
}
