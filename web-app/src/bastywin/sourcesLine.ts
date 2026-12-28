/**
 * A library answer's closing "Sources:" line in the answer's own language: the prompt asks for "Sources:" and a small
 * model keeps the English word under a Russian answer (12-28 demo, Survival: «…на солнце на 6 часов. Sources: …»).
 */
export function localSourcesLine(text: string): string {
  if (!/(^|\n)[ \t>*_]*Sources:/.test(text)) return text
  const body = text.replace(/^[ \t>*_]*Sources:.*$/gm, '')
  const cyr = (body.match(/[а-яё]/gi) ?? []).length
  const lat = (body.match(/[a-z]/gi) ?? []).length
  if (cyr <= lat) return text
  return text.replace(/(^|\n)([ \t>*_]*)Sources:/g, '$1$2Источники:')
}
