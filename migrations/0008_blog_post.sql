CREATE TABLE blog_post (
  slug TEXT PRIMARY KEY,
  published INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

INSERT INTO blog_post (slug, published, updated_at) VALUES
  ('1-gif-intro-generator-architecture', 1, '2026-08-25T00:00:00.000Z'),
  ('2-astro-cloudflare-seo-performance', 0, '2026-08-25T00:00:00.000Z'),
  ('3-astro-performance-wallet-provider-incident', 0, '2026-08-25T00:00:00.000Z'),
  ('4-web3-minting-soulbound-tokens', 0, '2026-08-25T00:00:00.000Z');
