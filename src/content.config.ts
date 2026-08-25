import { defineCollection, z } from 'astro:content'
import { glob } from 'astro/loaders'

const blog = defineCollection({
  loader: glob({ pattern: '*.md', base: './blogs' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
  }),
})

export const collections = { blog }
