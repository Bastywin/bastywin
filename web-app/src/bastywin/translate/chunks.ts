/** Where a long recording is cut into pieces the speech model reads one at a time (at most 300 s each). */

export const SR = 16_000
/** A piece is at most this long; the cut is made at the quietest moment of its last 25 seconds. */
export const PIECE = 285 * SR
const LOOK_BACK = 25 * SR
const WINDOW = Math.round(0.2 * SR)

/** The middle of the quietest 0.2 s window in `pcm`. */
export function quietestPoint(pcm: Float32Array): number {
  if (pcm.length <= WINDOW) return Math.floor(pcm.length / 2)
  let sum = 0
  for (let i = 0; i < WINDOW; i++) sum += pcm[i] * pcm[i]
  let best = sum
  let at = 0
  for (let i = WINDOW; i < pcm.length; i++) {
    sum += pcm[i] * pcm[i] - pcm[i - WINDOW] * pcm[i - WINDOW]
    if (sum < best) {
      best = sum
      at = i - WINDOW + 1
    }
  }
  return at + Math.floor(WINDOW / 2)
}

/** The pieces of a recording of `total` samples; `read` gives the sound between two sample positions. */
export async function planChunks(total: number, read: (start: number, count: number) => Promise<Float32Array>): Promise<Array<{ start: number; end: number; done: boolean }>> {
  const out: Array<{ start: number; end: number; done: boolean }> = []
  let start = 0
  while (start < total) {
    if (total - start <= PIECE) {
      out.push({ start, end: total, done: false })
      break
    }
    const from = start + PIECE - LOOK_BACK
    const cut = from + quietestPoint(await read(from, LOOK_BACK))
    out.push({ start, end: cut, done: false })
    start = cut
  }
  return out
}
