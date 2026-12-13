# Deferred: R2-backed blog content + admin markdown editor

The publish/draft toggle (this task) keeps post content in `blogs/*.md`,
rendered through Astro's content-collection pipeline, and only makes
*publish state* runtime-toggleable via D1. Letting an admin actually write or
edit post content at runtime — not just flip visibility — is a materially
bigger change, deferred here.

## Why this is bigger than the toggle

- **No R2 bucket exists yet.** `wrangler.jsonc` has no `r2_buckets` binding.
  The only R2 mention anywhere in this project is the unrelated, unbuilt
  GIF-export path (`banner_url`/`og_url` upload, also not wired up).
- **Astro's markdown renderer is not reachable per-request.** It only runs at
  build/sync time, inside a content-collection `Loader.load()` via
  `context.renderMarkdown()`. That's wired through a private, unexported
  config field (`config.markdown.processor`), not public API. A page that
  needs to render markdown fetched from R2 at request time can't call into
  Astro's own pipeline — it needs its own.

## What standing this up would take

1. **R2 bucket + binding** — add `r2_buckets` to `wrangler.jsonc`, provision
   the bucket, regenerate `worker-configuration.d.ts` via `bun run cf-typegen`.
2. **Admin markdown editor UI** — a new tab (or view) in `AdminDashboard.tsx`
   with a textarea/editor for title, description, and body, saving to R2
   keyed by slug (or profile id equivalent — needs its own key scheme, since
   blog posts don't have the "handle can be renamed" problem profiles do).
3. **Runtime rendering pipeline** — install `remark`/`rehype`/`shiki` (or
   equivalent) directly, since Astro's own processor isn't reachable outside
   build-time content-collection loaders. This is a second markdown pipeline
   living alongside the build-time one used for `blogs/*.md`, not a
   replacement for it — unless/until all posts migrate to R2.

## Why nothing here blocks it later

`blog_post` (this task's migration) is already keyed by `slug` with its own
row per post. Moving a given post's body into R2 down the line is an
additive column on that existing table (e.g. a `source: 'file' | 'r2'` flag
and an R2 object key), not a rewrite of the publish-state feature.
