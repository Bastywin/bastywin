/**
 * A chat answer split into markdown and job cards (```bastywin-leads|drafts|media <id>```), and the browsing
 * agent's collapsed "What I did" (```bastywin-did <id>```), and a task chat's "Update the task with this"
 * (```bastywin-amend <id>```).
 */
export type CardKind = 'leads' | 'drafts' | 'media' | 'did' | 'amend'
export type CardSegment = { type: 'md'; content: string } | { type: 'card'; kind: CardKind; id: string }

const CARD = /```bastywin-(leads|drafts|media|did|amend)\s*\n\s*([A-Za-z0-9_-]{4,64})\s*\n?```/g

export function splitBastywinCards(content: string): CardSegment[] {
  const out: CardSegment[] = []
  let last = 0
  for (const m of content.matchAll(CARD)) {
    const at = m.index ?? 0
    const before = content.slice(last, at)
    if (before.trim()) out.push({ type: 'md', content: before })
    out.push({ type: 'card', kind: m[1] as CardKind, id: m[2] })
    last = at + m[0].length
  }
  const rest = content.slice(last)
  if (rest.trim()) out.push({ type: 'md', content: rest })
  return out
}
