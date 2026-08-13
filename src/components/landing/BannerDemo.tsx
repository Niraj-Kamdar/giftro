// The banner, running, on the landing page. It is the one part of the product
// that has to be seen moving to be understood — a screenshot of a typing
// animation is just text.

import { useMemo } from 'react'
import { useBannerCanvas } from '../../hooks/useBannerCanvas'
import { getDefaultConfig } from '../../lib/animationEngine'
import type { AnimationConfig } from '../../lib/types'
import { Brackets } from '../sheet/ui'

export function BannerDemo() {
  // Module-stable identity matters: useAnimationFrames restarts whenever the
  // config object changes, so an inline literal would reboot every render.
  const config = useMemo<AnimationConfig>(
    () => ({
      ...getDefaultConfig(),
      introText: 'Hey there! I am',
      name: 'Your Name',
      role: 'What You Do',
      socials: [{ type: 'github', handle: 'your-handle', enabled: true }],
      background: { type: 'particle', color: '#9b5de5', width: 800, height: 200 },
    }),
    [],
  )

  const { canvasRef, width, height } = useBannerCanvas(config)

  return (
    <div className="cut well relative w-full p-2">
      <Brackets accent="lavender" />
      <canvas
        ref={canvasRef}
        width={width}
        height={height}
        className="w-full"
        style={{ aspectRatio: `${width}/${height}` }}
      />
    </div>
  )
}
