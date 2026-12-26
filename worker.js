/**
 * stripdown.rovira.sh's Worker (wrangler.jsonc): the static build, served as Workers assets, over
 * HTTPS only. It runs first on every request, so a page asked for over plain HTTP is redirected
 * to the same address over HTTPS before anything is served: the rovira.sh zone does not do it for
 * its hosts. Everything else is the build, with the headers of client/public/_headers. The app has
 * one page, "/". Any other address the build has no file for is a 404: it still gets index.html,
 * and the app shows its own not-found page, but a crawler is told there is nothing there. One
 * under /assets/, Vite's built files, gets plain text: a missing script or style is not the app,
 * and the year-long cache of /assets/* must not keep it.
 *
 * Nothing marks a page `no-transform`, so Cloudflare compresses its body on the way out; the zone
 * adds no analytics of its own (README.md, "Deploy"), and .github/workflows/live-site.yml checks
 * both on the served site.
 *
 * Plain JavaScript, typed in JSDoc, so client/src/hosting.test.ts runs it as it is.
 */

/**
 * @typedef {object} Env
 * @property {{ fetch(request: Request): Promise<Response> }} ASSETS The static build (dist/), as
 *   wrangler.jsonc's assets binding.
 */

export default {
  /**
   * @param {Request} request
   * @param {Env} env
   * @returns {Promise<Response>}
   */
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.protocol === "http:") {
      url.protocol = "https:";
      // 308: permanent, and the method is kept.
      return Response.redirect(url.href, 308);
    }
    const answer = await env.ASSETS.fetch(request);
    // The build's one HTML file is the app, so HTML anywhere but at "/" is the fallback.
    const missing =
      url.pathname !== "/" &&
      answer.headers.get("content-type")?.startsWith("text/html");
    if (missing && url.pathname.startsWith("/assets/")) {
      // Built here, so it carries client/public/_headers' headers for every answer by hand.
      return new Response("Not found", {
        status: 404,
        headers: {
          "content-type": "text/plain",
          "strict-transport-security": "max-age=63072000",
          "x-content-type-options": "nosniff",
        },
      });
    }
    if (missing) {
      return new Response(answer.body, {
        status: 404,
        headers: answer.headers,
      });
    }
    return answer;
  },
};
