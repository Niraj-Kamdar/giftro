declare module 'gif.js' {
  interface GIFOptions {
    workers?: number
    quality?: number
    width?: number
    height?: number
    workerScript?: string
    repeat?: number
    background?: string
    transparent?: string | null
    dither?: boolean | string
    /**
     * `true` quantises the first frame and reuses its palette for the rest;
     * an array supplies one outright. Off, every frame carries a local colour
     * table of its own.
     */
    globalPalette?: boolean | number[]
  }

  interface AddFrameOptions {
    delay?: number
    copy?: boolean
    dispose?: number
  }

  class GIF {
    constructor(options: GIFOptions)
    /**
     * Live options. `globalPalette: true` is replaced by the colour table
     * itself once the first frame has been encoded, which is the only way to
     * get a palette back out for reuse in a second render.
     */
    options: GIFOptions
    addFrame(
      element: HTMLCanvasElement | CanvasRenderingContext2D | ImageData,
      options?: AddFrameOptions
    ): void
    on(event: 'start', callback: () => void): void
    on(event: 'progress', callback: (progress: number) => void): void
    on(event: 'finished', callback: (blob: Blob) => void): void
    on(event: 'error', callback: (error: Error) => void): void
    on(event: 'abort', callback: () => void): void
    render(): void
    abort(): void
  }

  export default GIF
}
