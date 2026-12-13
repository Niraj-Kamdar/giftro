---
title: "I Built a GIF Generator That Renders 60 Frames Without a Single setTimeout — Here's How"
description: A three-stage architecture that separates what an animation does from when it happens, so the pipeline is testable, previewable, and exportable without a timer in sight.
date: 2026-08-25
author: Niraj Kamdar
tags: [animation, canvas, gif, architecture]
---

# I Built a GIF Generator That Renders 60 Frames Without a Single setTimeout — Here's How

When I first saw GitHub README banners with animated typing effects, I was mesmerized. Someone figured out how to turn static text into a little story. But the real question wasn't how to *make* GIFs—it was how to make them *correctly*. No timers, no frame-rate dependencies, no dropped frames.

This is the story of Giftro's animated banner pipeline: a three-stage architecture that separates "what happens" from "when it happens," making the system testable, previewable, and exportable without ever calling a single `setTimeout`.

## The Problem: Decoupling Animation from Time

Before diving into the code, understand the core challenge. When you build animations, you usually think in terms of events happening *over time*. A character types out. A pause. Delete. Type again. But if your rendering logic depends directly on timestamps, you run into problems:

- Tests become flaky (timing-dependent)
- Previews and exports render at different speeds
- Background motion gets tied to frame rate instead of wall-clock time
- You can't jump to an arbitrary frame without replaying the whole timeline

The solution: decouple the animation steps (the *what*) from time interpolation (the *when*). This is the core insight that drives Giftro's architecture.

## Stage 1: Step Generation

The first stage converts an `AnimationConfig` into a sequence of `AnimationStep` objects. Each step is pure data describing a single atomic operation:

```typescript
type AnimationStep =
  | { type: 'type'; text: string; mark?: string }
  | { type: 'delete'; count: number }
  | { type: 'append'; text: string }
  | { type: 'prepend'; text: string }
  | { type: 'pause'; duration: number; mark?: string }
```

The `generateAnimationSteps()` function builds this sequence by reading the config's intro text, name, role, and enabled social handles, then orchestrating the sequence:

1. Type the intro ("Hey there! I am")
2. Type the name, pause
3. Delete the name, type the role, pause
4. For each enabled social: delete, type the handle with a brand mark, pause
5. Final pause before the loop repeats

Each social handle gets paired with a `mark`—the brand glyph (X, GitHub, Discord, etc.) that appears beside it. This is baked into the step so the renderer can look up the geometry later; the step just carries the name.

This separation is crucial: **the steps are deterministic and testable**. You can generate them, inspect them, and verify they're correct before a single pixel is drawn.

## Stage 2: Frame Interpolation

Here's where the magic happens. Given a time in milliseconds, `interpolateFrameAtTime()` walks through the step sequence and returns a `FrameState`:

```typescript
export interface FrameState {
  text: string
  cursorVisible: boolean
  backgroundFrame: number
  mark: string | null
  markAt: number
}
```

The function treats timing as pure math. Every operation has a duration:
- `type`: `text.length * 80` ms (80ms per character)
- `delete`: `count * 40` ms (40ms per character, faster than typing)
- `pause`: `duration * 800` ms (800ms base pause unit)
- `append`/`prepend`: same as type

As it walks the steps, the function accumulates time. When it finds the step containing the requested moment, it calculates *how far through that step you are* and returns the partial state. For a "type" step halfway through, it returns the text typed so far plus a cursor.

The cursor blinks independently: `cursorVisible = Math.floor(timeMs / 300) % 2 === 0` gives you a 300ms blink cycle that's independent of typing speed.

**Why this matters:** You can now jump to any point in the animation. No replaying. `interpolateFrameAtTime(steps, 5000)` gives you the state at exactly 5 seconds, whether you're rendering frame 50 or frame 1000. Tests can verify the state at specific moments without waiting for real time to pass.

## Stage 3: Canvas Rendering

`renderFrame()` takes a `FrameState` and a `Painter` (the background renderer) and draws the complete frame to a canvas:

1. **Background**: The painter draws its current state (particles drifting, matrix rain, etc.)
2. **Text**: Draw the accumulated text with a glow effect, centered vertically
3. **Brand mark**: If there's a mark for the current segment, draw the SVG glyph to the left of the handle
4. **Cursor**: If it should be visible this frame, draw a thin vertical line with a subtle glow
5. **Backdrop**: A frosted glass rounded rectangle behind the text for readability on busy backgrounds

The text rendering uses a pre-filled backdrop and antialiased font rendering. The glyph uses `Path2D` objects cached at startup (since the same marks are drawn 20+ times per second during preview and once per frame during export).

```typescript
export function renderFrame(
  ctx: CanvasRenderingContext2D,
  frameState: FrameState,
  background: Painter | null,
  options: RenderOptions
) {
  // Background paints first
  if (background) {
    background.paint(ctx)
  }
  
  // Then text, mark, cursor on top
  // ...
}
```

Notice: **the renderer is pure and stateless**. You hand it a FrameState and a canvas. It draws. Done. No hidden state, no side effects. This is why you can render any frame in any order.

## The Dual-Purpose Background System

Here's where Giftro gets clever about backgrounds. Every background style is **two things at once**: a React component for live preview, and an imperative `Painter` for export.

The `Painter` interface is minimal:

```typescript
export interface Painter {
  step(): void      // Advance one internal step
  paint(ctx: CanvasRenderingContext2D): void  // Draw to canvas
}
```

Each style (particles, matrix, Game of Life, etc.) implements this interface by returning a closure over its internal state. The particles background maintains a field of `Particle` objects. The matrix background maintains a grid of falling columns. The Game of Life background maintains a cellular automaton board.

When you call `step()`, the background advances. When you call `paint()`, it renders. The key insight: **backgrounds step at a fixed rate independent of frame rate**:

```typescript
export const BACKGROUND_HZ = 15  // 15 steps per second, always

export function stepsBy(timeMs: number): number {
  return Math.round((timeMs / 1000) * BACKGROUND_HZ)
}
```

This decoupling is critical. A 5 fps export and a 20 fps export both show the same motion at the same speed—one is just sampled more finely. The preview in the editor runs at 60 fps and steps up to the same count as each frame is drawn, so the animation plays identically in both places.

The `particles` style is a great example:

```typescript
const field: Particle[] = Array.from({ length: count }, (_, i) => ({
  x: Math.random() * width,
  y: Math.random() * height,
  vx: (Math.random() - 0.5) * drift,
  vy: (Math.random() - 0.5) * drift,
  radius: Math.random() * size + size * 0.4,
  opacity: Math.random() * 0.5 + 0.2,
  color: pick(colors, i),
}))

return {
  step() {
    for (const p of field) {
      p.x += p.vx
      p.y += p.vy
      if (p.x < 0) p.x = width  // Wrap around
      // ...
    }
  },
  paint(ctx) {
    ctx.fillStyle = backdrop
    ctx.fillRect(0, 0, width, height)
    // Draw each particle and linking lines
    for (const p of field) {
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2)
      ctx.fillStyle = fade(p.color, p.opacity)
      ctx.fill()
    }
  }
}
```

State is closed over. Each style gets the same four knobs (colors, backdrop, density, speed, scale) and maps them into its own units. Particle count comes from density. Drift velocity from speed. Particle size from scale. A style can be swapped without the controls changing, so the values you dialed in for particles work for matrix too—they just mean different things.

## Stage 3.5: GIF Encoding

When it's time to export, `generateGif()` orchestrates the entire pipeline:

1. **Generate steps** from the config
2. **Create an offscreen canvas** the same size as the banner
3. **Find the best frame to harvest the color palette from** (the one with the most typed text, which covers the most of the palette)
4. **Quantize that frame** to build a single global color table that every frame will be indexed into
5. **Loop through every frame**: step the background the right number of times, interpolate the animation at that time, render to canvas, add to encoder
6. **Let gif.js encode** in Web Workers (up to 8 workers on an 8-core machine)
7. **Apply compression** using gifsicle in wasm

The compression step is sophisticated. If you set a file-size budget, it walks a ladder:

```
Lossless, 256 colors → 
Lossless, 128 colors → 
Lossless, 64 colors → 
Lossy (30), 64 colors → 
Lossy (55), 64 colors → 
Lossy (80), 32 colors
```

It tries each rung in order and stops as soon as one fits the budget. Each rung is a fresh gifsicle pass, so stopping early is the whole point. If the gap between frames is hopeless (over 1.4x larger than the budget, which is the max a palette reduction can win), it skips the remaining lossless rungs and jumps straight to lossy.

## Why This Architecture Wins

Three reasons this design is worth copying:

1. **Testability**: Steps are data. Frame states are data. You can test that animation sequences are correct without rendering anything. You can verify that a given time produces the expected text, without timers.

2. **Preview fidelity**: Because background stepping is decoupled from frame rate, the preview in the editor at 60 fps is pixel-perfect identical to an export at any frame rate. No surprises.

3. **Extensibility**: Add a new background? Implement the Painter interface (two methods). Add a new animation operation? Add a step type and handle it in `interpolateFrameAtTime()`. The pipeline doesn't care.

The GIF generator started as a standalone app, and it evolved into the banner renderer for Giftro's profile sheets. But the architecture is the same, and it works because it was built on the principle that time is an input, not a side effect.

No `setTimeout`. No frame-rate dependencies. Just pure functions walking through an immutable timeline.
