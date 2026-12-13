import { defineCollection } from 'astro:content'
import { glob } from 'astro/loaders'
import { z } from 'astro/zod'

// Reading time is deliberately not frontmatter: it is derived from each post's
// body in `src/lib/blog/posts.ts`, so the schema only validates what a person
// writes by hand.
const blog = defineCollection({
  loader: glob({ pattern: '*.md', base: './blogs' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    // A stored date is a date, not an instant: `2026-08-25` parses as UTC
    // midnight and must be formatted in UTC or it renders a day early west of
    // Greenwich.
    date: z.coerce.date(),
    author: z.string().default('Niraj Kamdar'),
    tags: z.array(z.string()).default([]),
  }),
})

export const collections = { blog }
