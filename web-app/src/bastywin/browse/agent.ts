import { Blocked, blockedLines, type BrowseDeps } from './engine'
import type { BrowseIntent, Llm } from './intent'
import { contactsAnswer, siteContacts } from './navigator'
import { flightAnswer, searchFlights } from './recipes/kiwi'
import { searchTutors, tutorAnswer } from './recipes/tutors'
import { buyAnswer, searchShops } from './recipes/shops'
import { didBlock, saveDid, type Trace } from './trace'

/**
 * Runs one browsing request to its answer: the recipe visits the sites (inside, through their search forms and
 * result pages), and the answer is written by code from what was read, so every item carries its price or contact
 * and its exact page link. Under it, collapsed, "What I did" (the trace recorded while working).
 */

export type BrowseAnswer = { text: string; didId: string; summary: string }

function summaryOf(trace: Trace, lang: 'en' | 'ru'): string {
  const c = trace.counts()
  const blocked = trace.blocked().length
  return lang === 'ru'
    ? `Сайтов: ${c.sites}, запросов на сайтах: ${c.typed}, проверено страниц: ${c.checked}, отсеяно вариантов: ${c.rejected}${blocked ? `, не открылись: ${blocked}` : ''}.`
    : `Sites: ${c.sites}, searches typed into sites: ${c.typed}, pages checked: ${c.checked}, options rejected: ${c.rejected}${blocked ? `, sites that did not open: ${blocked}` : ''}.`
}

export async function runBrowse(intent: BrowseIntent, deps: BrowseDeps & { trace: Trace }, llm?: Llm): Promise<BrowseAnswer> {
  const lang = intent.lang
  let text: string
  if (intent.kind === 'ask') text = intent.question
  else if (intent.kind === 'site') {
    try {
      text = contactsAnswer(await siteContacts(deps, intent.url, llm), lang)
    } catch (e) {
      if (!(e instanceof Blocked)) throw e
      text = blockedLines([{ site: e.site, why: e.why, url: e.url ?? intent.url }], lang).join('\n')
    }
  }
  else if (intent.kind === 'flights') text = flightAnswer(await searchFlights(deps, intent.trip, lang, 2), lang)
  else if (intent.kind === 'buy') text = buyAnswer(await searchShops(deps, intent.query, 2), lang)
  else text = tutorAnswer(await searchTutors(deps, intent.query, { top: 4 }), lang)
  const summary = summaryOf(deps.trace, lang)
  const didId = intent.kind === 'ask' ? '' : saveDid(deps.trace, lang, summary)
  return { text: didId ? text + didBlock(didId) : text, didId, summary }
}
