import type { Segment } from './types'

/**
 * Subtitles and transcripts from the segments: SRT and VTT (at most two lines of 42 characters per cue, as players
 * and broadcasters expect), bilingual SRT, plain text and Markdown.
 */

export type Which = 'source' | 'translation' | 'both'

export function clock(ms: number, sep = ','): string {
  const t = Math.max(0, Math.round(ms))
  const h = Math.floor(t / 3_600_000)
  const m = Math.floor((t % 3_600_000) / 60_000)
  const s = Math.floor((t % 60_000) / 1000)
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${pad(h)}:${pad(m)}:${pad(s)}${sep}${pad(t % 1000, 3)}`
}

/** "02:15" or "1:02:15", for transcripts. */
export function stamp(ms: number): string {
  const t = Math.floor(ms / 1000)
  const h = Math.floor(t / 3600)
  const mm = String(Math.floor((t % 3600) / 60)).padStart(2, '0')
  const ss = String(t % 60).padStart(2, '0')
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

/** Words wrapped into lines of at most `max` characters (a longer word stays whole). */
export function wrap(text: string, max = 42): string[] {
  const lines: string[] = []
  let line = ''
  for (const w of text.replace(/\s+/g, ' ').trim().split(' ')) {
    if (!w) continue
    if (line && line.length + 1 + w.length > max) {
      lines.push(line)
      line = w
    } else line = line ? `${line} ${w}` : w
  }
  if (line) lines.push(line)
  return lines
}

export type Cue = { t0: number; t1: number; lines: string[] }

/** One segment as cues of at most two lines; a long one is split, its time shared by length. */
export function cuesOf(t0: number, t1: number, text: string, max = 42): Cue[] {
  const lines = wrap(text, max)
  if (lines.length <= 2) return lines.length ? [{ t0, t1, lines }] : []
  const groups: string[][] = []
  for (let i = 0; i < lines.length; i += 2) groups.push(lines.slice(i, i + 2))
  const total = lines.join(' ').length
  const out: Cue[] = []
  let at = t0
  for (const g of groups) {
    const share = ((t1 - t0) * g.join(' ').length) / total
    out.push({ t0: Math.round(at), t1: Math.round(at + share), lines: g })
    at += share
  }
  out[out.length - 1].t1 = t1
  return out
}

function textOf(s: Segment, which: Which): string {
  if (which === 'source') return s.text
  if (which === 'translation') return s.translation ?? ''
  return s.translation ? `${s.translation}\n${s.text}` : s.text
}

export function toSrt(segs: Segment[], which: Which): string {
  const blocks: string[] = []
  for (const s of segs) {
    if (which === 'both') {
      // bilingual: one cue per segment, translation over the original
      const t = s.translation ? [...wrap(s.translation, 42).slice(0, 2)] : []
      const o = wrap(s.text, 42).slice(0, 2)
      blocks.push(`${blocks.length + 1}\n${clock(s.t0)} --> ${clock(s.t1)}\n${[...t, ...o].join('\n')}`)
      continue
    }
    for (const c of cuesOf(s.t0, s.t1, textOf(s, which))) blocks.push(`${blocks.length + 1}\n${clock(c.t0)} --> ${clock(c.t1)}\n${c.lines.join('\n')}`)
  }
  return blocks.join('\n\n') + '\n'
}

export function toVtt(segs: Segment[], which: Which): string {
  const out = ['WEBVTT', '']
  for (const s of segs) {
    for (const c of cuesOf(s.t0, s.t1, textOf(s, which === 'both' ? 'translation' : which))) {
      out.push(`${clock(c.t0, '.')} --> ${clock(c.t1, '.')}`, ...c.lines, '')
    }
  }
  return out.join('\n')
}

export function toTxt(segs: Segment[], which: Which, stamps = true): string {
  return (
    segs
      .map((s) => {
        const t = which === 'both' ? `${s.text}\n${s.translation ?? ''}` : textOf(s, which)
        return stamps ? `[${stamp(s.t0)}] ${t}` : t
      })
      .join(stamps ? '\n' : ' ')
      .trim() + '\n'
  )
}

export function toMd(segs: Segment[], title: string, which: Which): string {
  const rows = segs.map((s) =>
    which === 'both' ? `**[${stamp(s.t0)}]** ${s.text}  \n_${s.translation ?? ''}_` : `**[${stamp(s.t0)}]** ${textOf(s, which)}`
  )
  return `# ${title}\n\n${rows.join('\n\n')}\n`
}
