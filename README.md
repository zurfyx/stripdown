# Stripdown

Convert Markdown to **unstyled** rich text and copy it to your clipboard. The output preserves structure (headings, lists, tables, code, links) but carries no opinionated fonts, colors, or sizes — paste it anywhere and it inherits the destination's styling.

Live: https://stripdown.rovira.sh/

## Stack

- React 19 + TypeScript + Vite
- Tailwind CSS v4 + shadcn/ui (Radix primitives)
- `marked` for Markdown parsing
- Vitest for tests

## Develop

```bash
pnpm install
pnpm dev          # http://localhost:3000
pnpm test         # run unit tests
pnpm typecheck    # tsc --noEmit
pnpm lint         # prettier --check
pnpm build        # static site → dist/
```

## Deploy

Hosted on Cloudflare Workers: Workers Builds deploys `main` to production and every other branch to a preview address. The hosting lives in `wrangler.jsonc` and `worker.js`, and analytics is Cloudflare Web Analytics, its beacon in `client/index.html`. It is the only one: the rovira.sh zone's Web Analytics is set to JS Snippet installation, so Cloudflare injects nothing, and nothing marks a page `no-transform`, so pages are served compressed. The build can't see the zone, so `.github/workflows/live-site.yml` checks the served site every day and after every push to `main`: one beacon, HTML compressed, and a 404 for an address that is not a page. CI on every push and PR runs lint, typecheck, test, build, and a dry run of the deploy (`wrangler deploy --dry-run`, which reads `wrangler.jsonc` as Workers Builds will) via `.github/workflows/ci.yml`.

## License

MIT
