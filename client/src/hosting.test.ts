// @vitest-environment node
// The site's hosting (wrangler.jsonc, worker.js, client/public/_headers) and analytics against
// what the site is, so the two cannot drift: production answers on the site's one address, every
// page carries the one analytics beacon, and nothing of the previous host is left.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, test } from "vitest";
// @ts-expect-error: plain JavaScript, typed in JSDoc, with no declaration file.
import worker from "../../worker.js";

const ROOT = resolve(import.meta.dirname, "..", "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

/** The site's one address. */
const SITE = "https://stripdown.rovira.sh";
/** The token of the site's own Web Analytics (the Cloudflare dashboard, site stripdown.rovira.sh). */
const ANALYTICS_TOKEN = "154cf8277e46408fabc88cddbf48ddb7";

/** JSON with comments and trailing commas, as wrangler reads it. Strings are kept as they are. */
function jsonc(text: string) {
  // A string, a comment of either kind, or one other character.
  const parts = [
    ...text.matchAll(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\/|[\s\S]/g),
  ]
    .map(([part]) => part)
    .filter(part => !part.startsWith("//") && !part.startsWith("/*"));
  // A comma whose next part, past white space, closes an object or an array is a trailing one.
  const kept = parts.filter((part, at) => {
    if (part !== ",") return true;
    const next = parts.slice(at + 1).find(after => !/^\s$/.test(after));
    return next !== "}" && next !== "]";
  });
  return JSON.parse(kept.join(""));
}

const config = jsonc(read("wrangler.jsonc"));
const host = new URL(SITE).host;

describe("hosting", () => {
  test("production answers on the site's one address, and nowhere else", () => {
    expect(config.routes).toEqual([
      { pattern: `${host}/*`, zone_name: "rovira.sh" },
    ]);
    expect(config.workers_dev).toBe(false);
    expect(read("README.md")).toContain(SITE);
  });

  test("the build Vite writes is what the Worker serves, as a single-page app", () => {
    expect(read("vite.config.ts")).toMatch(
      /outDir: path\.resolve\(import\.meta\.dirname, "dist"\)/
    );
    expect(config.assets.directory).toBe("./dist");
    expect(config.assets.binding).toBe("ASSETS");
    expect(config.assets.run_worker_first).toBe(true);
    expect(config.assets.not_found_handling).toBe("single-page-application");
  });

  test("the script sends plain HTTP to HTTPS, and serves pages as the build has them", async () => {
    const served: string[] = [];
    const answers: Record<string, () => Response> = {
      "/some/page": () =>
        new Response("page", {
          headers: {
            "content-type": "text/html",
            "cache-control": "public, max-age=0",
          },
        }),
      // A page whose answer names no cache rule.
      "/bare": () =>
        new Response("page", { headers: { "content-type": "text/html" } }),
      // A built file that does not exist: the single-page fallback answers with the app.
      "/assets/gone.js": () =>
        new Response("app", {
          headers: {
            "content-type": "text/html",
            "cache-control": "public, max-age=0",
          },
        }),
      "/assets/app.js": () =>
        new Response("js", {
          headers: {
            "content-type": "text/javascript",
            "cache-control": "public, max-age=0",
          },
        }),
    };
    const env = {
      ASSETS: {
        fetch: async (request: Request) => {
          served.push(request.url);
          return answers[new URL(request.url).pathname]!();
        },
      },
    };

    const redirect = await worker.fetch(
      new Request(`http://${host}/some/page?x=1`),
      env
    );
    expect(redirect.status).toBe(308);
    expect(redirect.headers.get("location")).toBe(
      `https://${host}/some/page?x=1`
    );
    expect(served).toEqual([]);

    const page = await worker.fetch(
      new Request(`https://${host}/some/page?x=1`),
      env
    );
    expect(await page.text()).toBe("page");
    expect(served).toEqual([`https://${host}/some/page?x=1`]);
    // As the build has it: nothing marks a page no-transform, which would stop Cloudflare
    // compressing it.
    expect(page.headers.get("cache-control")).toBe("public, max-age=0");

    const script = await worker.fetch(
      new Request(`https://${host}/assets/app.js`),
      env
    );
    expect(script.headers.get("cache-control")).toBe("public, max-age=0");

    const bare = await worker.fetch(new Request(`https://${host}/bare`), env);
    expect(bare.headers.get("cache-control")).toBeNull();

    // A missing built file is a 404, not the app, and is not given /assets/*'s year-long cache.
    const gone = await worker.fetch(
      new Request(`https://${host}/assets/gone.js`),
      env
    );
    expect(gone.status).toBe(404);
    expect(gone.headers.get("cache-control")).toBeNull();
    expect(gone.headers.get("strict-transport-security")).toBe(
      "max-age=63072000"
    );
    expect(gone.headers.get("x-content-type-options")).toBe("nosniff");
  });

  test("an address that is not a page is a 404, with the app's own not-found page in it", async () => {
    // What Workers assets answer: robots.txt is a file, and all else falls back to the app.
    const env = {
      ASSETS: {
        fetch: async (request: Request) => {
          const file = new URL(request.url).pathname === "/robots.txt";
          return new Response(file ? "User-agent: *" : "app", {
            headers: {
              "content-type": file ? "text/plain" : "text/html",
              "x-content-type-options": "nosniff",
            },
          });
        },
      },
    };
    const get = (path: string): Promise<Response> =>
      worker.fetch(new Request(`https://${host}${path}`), env);

    expect((await get("/")).status).toBe(200);
    expect((await get("/?utm_source=x")).status).toBe(200);
    expect((await get("/robots.txt")).status).toBe(200);

    for (const path of ["/some/page", "/sitemap.xml", "/404"]) {
      const missing = await get(path);
      expect(missing.status, path).toBe(404);
      expect(await missing.text()).toBe("app");
      expect(missing.headers.get("content-type")).toBe("text/html");
      expect(missing.headers.get("x-content-type-options")).toBe("nosniff");
    }

    // The app's one page is "/": a new one has to be let through in worker.js too.
    const paths = [
      ...read("client/src/App.tsx").matchAll(/<Route path="([^"]*)"/g),
    ].map(([, path]) => path);
    expect(paths).toEqual(["/", "/404"]);
  });

  test("robots.txt is a real file that lets every crawler in", () => {
    const robots = join(ROOT, "client", "public", "robots.txt");
    expect(existsSync(robots)).toBe(true);
    expect(readFileSync(robots, "utf8")).toBe("User-agent: *\nAllow: /\n");
  });

  test("every answer carries the security headers, and built assets are cached for good", () => {
    const headers = read("client/public/_headers");
    // A page marked no-transform would not be compressed (README.md, "Deploy").
    expect(headers).not.toMatch(/no-transform/i);
    expect(headers).toMatch(
      /^\/\*\n {2}Strict-Transport-Security: max-age=63072000\n {2}X-Content-Type-Options: nosniff$/m
    );
    expect(headers).toMatch(
      /^\/assets\/\*\n {2}Cache-Control: public, max-age=31536000, immutable$/m
    );
  });
});

describe("analytics", () => {
  test("the page carries the one Cloudflare Web Analytics beacon, with the site's token", () => {
    const html = read("client/index.html");
    const beacons = [
      ...html.matchAll(
        /<script\b[^>]*\bsrc="https:\/\/static\.cloudflareinsights\.com\/beacon\.min\.js"[^>]*>/g
      ),
    ];
    expect(beacons).toHaveLength(1);
    const attribute =
      /\bdata-cf-beacon='([^']*)'/.exec(beacons[0]![0])?.[1] ?? "";
    expect(JSON.parse(attribute)).toEqual({ token: ANALYTICS_TOKEN });
  });

  test("nothing of the previous host is left", () => {
    expect(existsSync(join(ROOT, "vercel.json"))).toBe(false);
    const pkg = JSON.parse(read("package.json"));
    const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(names.filter(name => name.startsWith("@vercel/"))).toEqual([]);
    const sources = readdirSync(join(ROOT, "client", "src"), {
      recursive: true,
    })
      .map(String)
      .filter(file => /\.(ts|tsx)$/.test(file));
    // An import of a package of the previous host, in any form: `from "…"` or `import("…")`.
    const imports = /(?:from\s*|import\s*\(\s*)["']@vercel\//;
    for (const file of sources)
      expect(read(join("client", "src", file)), file).not.toMatch(imports);
  });
});
