import { thread, transferResult } from '@threadlyjs/core'

type Pixels = Uint8ClampedArray<ArrayBuffer>

export const brighten = thread((pixels: Pixels, gain: number) => {
  // Adjust RGB, keep the alpha channel intact.
  for (let i = 0; i < pixels.length; i++) {
    if (i % 4 !== 3) pixels[i] = pixels[i]! * gain
  }

  transferResult(pixels.buffer)
  return pixels
})
