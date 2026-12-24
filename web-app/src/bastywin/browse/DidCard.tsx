import { useMemo } from 'react'
import { openAnswerLink } from '@/bastywin/reader'
import { loadDid, stepLine } from './trace'
import type { Step } from './types'

/**
 * "What I did / Что я сделал" under a browsing answer (owner 12-24): the sites opened, the words typed into them,
 * the options checked and rejected with why, and a short summary. Collapsed until the person opens it.
 */
export function DidCard({ id }: { id: string }) {
  const rec = useMemo(() => loadDid(id), [id])
  if (!rec) return null
  const ru = rec.lang === 'ru'
  const icon: Record<Step['kind'], string> = { open: '↗', typed: '⌨', search: '⌕', checked: '✓', rejected: '✕', blocked: '⚠', found: '★', note: '·' }
  return (
    <details className="not-prose my-3 rounded-lg border bg-card/50 px-3 py-2 text-sm" data-testid="bw-card-did">
      <summary className="cursor-pointer select-none text-muted-foreground">
        {ru ? 'Что я сделал' : 'What I did'} — {rec.summary}
      </summary>
      <ol className="mt-2 space-y-1">
        {rec.steps.map((s, i) => (
          <li key={i} className={s.kind === 'rejected' || s.kind === 'blocked' ? 'text-muted-foreground' : undefined}>
            <span className="mr-2 inline-block w-4 text-center">{icon[s.kind]}</span>
            {s.url ? (
              <a
                href={s.url}
                onClick={(e) => {
                  e.preventDefault()
                  void openAnswerLink(s.url!)
                }}
                className="underline decoration-dotted underline-offset-2"
              >
                {stepLine(s, rec.lang)}
              </a>
            ) : (
              stepLine(s, rec.lang)
            )}
          </li>
        ))}
      </ol>
    </details>
  )
}
