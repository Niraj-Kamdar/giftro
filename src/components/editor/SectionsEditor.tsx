// Editor for the free-form profile sections (F-007). Everything is display-only
// JSON on the profile, saved through the same PATCH as the identity -- so this
// form is a controlled list, and the parent owns the save button.

import { ImagePlus, Plus, Trash2, X } from '../icons'
import {
  MAX_SECTION_BODY,
  MAX_SECTION_LINKS,
  MAX_SECTION_LINK_LABEL,
  MAX_SECTION_TITLE,
  MAX_SECTION_URL,
  MAX_SECTIONS,
  type ProfileSection,
} from '../../lib/validation/profile'
import { Field, TextArea, TextInput } from '../forms/controls'

const EMPTY: ProfileSection = { title: '', body: null, links: [], mediaUrl: null }

export function SectionsEditor({
  sections,
  onChange,
  errors = {},
}: {
  sections: ProfileSection[]
  onChange: (sections: ProfileSection[]) => void
  errors?: Record<string, string>
}) {
  const update = (index: number, patch: Partial<ProfileSection>) =>
    onChange(sections.map((section, i) => (i === index ? { ...section, ...patch } : section)))

  const remove = (index: number) =>
    onChange(sections.filter((_, i) => i !== index))

  const addLink = (index: number) => {
    const section = sections[index]
    if (section.links.length >= MAX_SECTION_LINKS) return
    update(index, { links: [...section.links, { label: '', url: '' }] })
  }

  const updateLink = (index: number, linkIndex: number, patch: { label?: string; url?: string }) => {
    const section = sections[index]
    update(index, {
      links: section.links.map((link, i) => (i === linkIndex ? { ...link, ...patch } : link)),
    })
  }

  const removeLink = (index: number, linkIndex: number) => {
    const section = sections[index]
    update(index, { links: section.links.filter((_, i) => i !== linkIndex) })
  }

  return (
    <div className="space-y-4">
      {errors.sections && (
        <p className="font-data text-[10px] text-pink-500">{errors.sections}</p>
      )}

      {sections.length === 0 && (
        <div className="slab cut-sm px-4 py-8 text-center font-data text-[11px] text-white/55">
          No extra sections. Quest log and comms are already on your sheet; a
          section is for anything else worth saying.
        </div>
      )}

      {sections.map((section, index) => (
        <div key={index} className="slab cut-sm space-y-4 p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="font-display text-[10px] tracking-[0.2em] text-white/55">
              SECTION {index + 1}
            </span>
            <button
              type="button"
              onClick={() => remove(index)}
              aria-label={`Remove section ${index + 1}`}
              className="flex h-11 w-11 items-center justify-center text-white/55 transition hover:text-pink-500"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>

          <Field label="TITLE" error={errors[`sections[${index}].title`]}>
            <TextInput
              value={section.title}
              onChange={(title) => update(index, { title })}
              placeholder="WHAT I AM WORKING ON"
              maxLength={MAX_SECTION_TITLE}
            />
          </Field>

          <Field label="BODY" hint={`optional · markdown-ish · ${MAX_SECTION_BODY} chars max`}>
            <TextArea
              value={section.body ?? ''}
              onChange={(value) => update(index, { body: value || null })}
              placeholder={'Prose, **bold**, `code`, - lists and [links](https://…).'}
              maxLength={MAX_SECTION_BODY}
              rows={4}
            />
          </Field>

          <Field label="IMAGE URL" hint="optional · /media/… or https://…">
            <TextInput
              value={section.mediaUrl ?? ''}
              onChange={(value) => update(index, { mediaUrl: value || null })}
              placeholder="/media/profiles/you/quest-….png"
              maxLength={MAX_SECTION_URL}
            />
          </Field>

          <div>
            <div className="mb-1.5 flex items-baseline justify-between font-display text-[10px] tracking-[0.2em] text-white/55">
              LINKS
              <span className="font-data tracking-normal text-white/55">
                {section.links.length}/{MAX_SECTION_LINKS}
              </span>
            </div>
            <div className="space-y-1.5">
              {section.links.map((link, linkIndex) => (
                <div key={linkIndex} className="flex items-center gap-1.5">
                  <TextInput
                    value={link.label}
                    onChange={(label) => updateLink(index, linkIndex, { label })}
                    placeholder="LABEL"
                    maxLength={MAX_SECTION_LINK_LABEL}
                  />
                  <TextInput
                    value={link.url}
                    onChange={(url) => updateLink(index, linkIndex, { url })}
                    placeholder="https://…"
                    maxLength={MAX_SECTION_URL}
                  />
                  <button
                    type="button"
                    onClick={() => removeLink(index, linkIndex)}
                    aria-label="Remove link"
                    className="flex h-11 w-11 shrink-0 items-center justify-center text-white/55 transition hover:text-pink-500"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => addLink(index)}
              disabled={section.links.length >= MAX_SECTION_LINKS}
              className="cut-sm mt-1.5 flex items-center gap-1.5 border border-lavender-500/35 bg-lavender-500/8 px-2.5 py-1.5 font-display text-[9px] tracking-[0.18em] text-lavender-500 transition enabled:hover:bg-lavender-500/15 disabled:opacity-30"
            >
              <Plus className="h-3 w-3" /> ADD LINK
            </button>
          </div>
        </div>
      ))}

      <button
        type="button"
        onClick={() => onChange([...sections, { ...EMPTY }])}
        disabled={sections.length >= MAX_SECTIONS}
        className="cut-sm flex items-center gap-1.5 border border-aqua-500/35 bg-aqua-500/8 px-3 py-2 font-display text-[10px] tracking-[0.18em] text-aqua-500 transition enabled:hover:bg-aqua-500/15 disabled:opacity-30"
      >
        <ImagePlus className="h-3 w-3" /> ADD SECTION ({sections.length}/{MAX_SECTIONS})
      </button>
    </div>
  )
}
