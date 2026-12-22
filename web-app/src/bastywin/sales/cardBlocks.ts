/** A chat answer split into markdown and Sales cards (```bastywin-leads <id>``` / ```bastywin-drafts <id>```). */
export type CardSegment = { type: 'md'; content: string } | { type: 'card'; kind: 'leads' | 'drafts'; id: string }

const CARD = /```bastywin-(leads|drafts)\s*\n\s*([A-Za-z0-9_-]{4,64})\s*\n?```/g

export function splitBastywinCards(content: string): CardSegment[] {
  const out: CardSegment[] = []
  let last = 0
  for (const m of content.matchAll(CARD)) {
    const at = m.index ?? 0
    const before = content.slice(last, at)
    if (before.trim()) out.push({ type: 'md', content: before })
    out.push({ type: 'card', kind: m[1] as 'leads' | 'drafts', id: m[2] })
    last = at + m[0].length
  }
  const rest = content.slice(last)
  if (rest.trim()) out.push({ type: 'md', content: rest })
  return out
}
