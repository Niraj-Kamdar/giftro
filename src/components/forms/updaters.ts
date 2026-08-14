// Setters for one field of a nested config, without the spread-of-a-spread at
// every call site. `updateCompression('lossy', 40)` rather than rebuilding
// `gif` and `compression` around it by hand.
//
// These came from the v1 generator's form sections, which are gone; this is the
// half that was worth keeping.

import type { AnimationConfig, CompressionSettings, GifSettings } from '../../lib/types'

type OnChange = (config: AnimationConfig) => void

export function createUpdateConfig(config: AnimationConfig, onChange: OnChange) {
  return <K extends keyof AnimationConfig>(key: K, value: AnimationConfig[K]) => {
    onChange({ ...config, [key]: value })
  }
}

export function createUpdateFont(config: AnimationConfig, onChange: OnChange) {
  return <K extends keyof AnimationConfig['font']>(
    key: K,
    value: AnimationConfig['font'][K],
  ) => {
    onChange({ ...config, font: { ...config.font, [key]: value } })
  }
}

export function createUpdateBackground(config: AnimationConfig, onChange: OnChange) {
  return <K extends keyof AnimationConfig['background']>(
    key: K,
    value: AnimationConfig['background'][K],
  ) => {
    onChange({ ...config, background: { ...config.background, [key]: value } })
  }
}

export function createUpdateGif(config: AnimationConfig, onChange: OnChange) {
  return <K extends keyof GifSettings>(key: K, value: GifSettings[K]) => {
    onChange({ ...config, gif: { ...config.gif, [key]: value } })
  }
}

export function createUpdateCompression(config: AnimationConfig, onChange: OnChange) {
  return <K extends keyof CompressionSettings>(key: K, value: CompressionSettings[K]) => {
    onChange({
      ...config,
      gif: { ...config.gif, compression: { ...config.gif.compression, [key]: value } },
    })
  }
}
