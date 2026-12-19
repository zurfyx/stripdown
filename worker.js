/**
 * stripdown.rovira.sh's Worker (wrangler.jsonc): the static build, served as Workers assets, over
 * HTTPS only. It runs first on every request, so a page asked for over plain HTTP is redirected
 * to the same address over HTTPS before anything is served: the rovira.sh zone does not do it for
 * its hosts. Everything else is the build, with the headers of client/public/_headers. An address
 * the build has no file for gets index.html, and the app's router decides what it shows; but one
 * under /assets/, Vite's built files, is a 404: a missing script or style is not the app, and the
 * year-long cache of /assets/* must not keep it.
 *
 * A page (HTML) is also marked `no-transform`. The rovira.sh zone's Web Analytics injects its own
 * beacon into the pages it serves, and the site already carries its own, with its own token
 * (client/index.html): Cloudflare injects nothing into an answer marked `no-transform`, so each
 * page is counted once, on the site's own Web Analytics. Rules that leave one host out are not
 * available on the zone's plan.
 *
 * Plain JavaScript, typed in JSDoc, so client/src/hosting.test.ts runs it as it is.
 */

/**
 * @typedef {object} Env
 * @property {{ fetch(request: Request): Promise<Response> }} ASSETS The static build (dist/), as
 *   wrangler.jsonc's assets binding.
 */

/**
 * A page's answer with `no-transform` added to its Cache-Control, so Cloudflare injects nothing
 * into it; any other answer as it is.
 * @param {Response} answer
 * @returns {Response}
 */
function withoutInjection(answer) {
  if (!answer.headers.get("content-type")?.startsWith("text/html"))
    return answer;
  const page = new Response(answer.body, answer);
  const cache = page.headers.get("cache-control");
  page.headers.set(
    "cache-control",
    cache ? `${cache}, no-transform` : "no-transform"
  );
  return page;
}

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
    if (
      url.pathname.startsWith("/assets/") &&
      answer.headers.get("content-type")?.startsWith("text/html")
    ) {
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
    return withoutInjection(answer);
  },
};
