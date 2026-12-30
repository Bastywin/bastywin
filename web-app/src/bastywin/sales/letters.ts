import { ADVICE, GENDERED, GENDER_GIVEN, OFFER_STOP, REPLY_WORDS, WE, foreignWords, offerTwice, wrongPerson } from './posts'

/**
 * What a letter gets wrong beyond the sales writer's checks: the task writer's letters and the Sales chat's e-mails
 * both are held to these (it13 12-27 ru-cleaning-messages: the chat's e-mails from a team of three said «я видела»,
 * «Я сама занимаюсь», «Видел, что…», and no check of the chat's writer saw it).
 */

export const I_SAID = /(?<![\p{L}])(?:я\s+(?:сам[аи]?|\p{L}+л[аи]?|занимаюсь|работаю|предлагаю|могу)|мо[яй]\s+компани\p{L}*)(?![\p{L}])/iu
export const I_PAST = /(?<![\p{L}])я\s+(?:\p{L}{2,}л[а]?|сам[а]?)(?![\p{L}])/iu
// the same with «я» left out, as a sentence opens ("Обратила внимание…", "Видел, что вы…"; it8 12-25 bakery: neither was
// flagged), and «рад/рада»: verbs only the sender does, so a following noun is never their subject
export const I_BARE =
  /(?:^|[.!?…]\s+|\n\s*)(?:[\p{Lu}][\p{L}-]+,\s+)?(?:у?видел|заметил|обратил|наш[её]л|нашла|прочитал|прочёл|прочла|посмотрел|узнал|решил|хотел|подумал|изучил|заш[её]л|зашла|наткнул)(?:а|ся|ась)?(?![\p{L}])|(?<![\p{L}])(?:буду|был[аи]?(?:\s+бы)?|очень|я)\s+рад[а]?(?![\p{L}])|(?:^|[.!?…]\s+)рад[а]?\s/iu
export const ASK = /рекоменд|посовет|передав|переда[тд]|оставить|визитк|партн[её]р|сотруднич|пробн|попробова|recommend|refer|pass (?:on|along)|partner|a trial|try (?:us|it)/i

/**
 * What a task letter gets wrong beyond the sales writer's checks (it6 12-24, Kazan cleaning): a team that wrote «у нас»
 * speaking as «я увидел», «я сам»; a sender of unknown gender in the past tense; "вы упомянули" as if answering; a
 * partner letter ending on "как вы обычно работаете" with no ask.
 */

/**
 * The letter says what the sender sells: one of the offer's own words is in it (it9 12-25 bakery: a letter to a
 * wedding agency offered "чек-листы для подготовки" and never named a cake).
 */
export function namesOffer(body: string, offer: string): boolean {
  const stems = (offer.toLowerCase().replace(/ё/g, 'е').match(/\p{L}{4,}/gu) ?? []).filter((w) => !OFFER_STOP.test(w)).map((w) => w.slice(0, 4))
  if (!stems.length) return true
  const text = body.toLowerCase().replace(/ё/g, 'е')
  return stems.some((s) => text.includes(s))
}

/**
 * A team's post in one person's voice (it10 12-25 Kazan cleaning, three people: «Я представляю небольшую клининговую
 * компанию», «С удовольствием помогу»): letters were held to «мы», posts were not.
 */
export function teamVoice(body: string, sender: string): string[] {
  if (!WE.test(sender)) return []
  return I_SAID.test(body) || I_BARE.test(body) || /(?<![\p{L}])(?:я\s+представляю|помогу|сделаю|приеду|отвечу|подскажу)(?![\p{L}])/iu.test(body)
    ? ['the sender is a team («у нас», «мы»): write «мы» and «поможем», never «я», «помогу» or «моя компания»']
    : []
}

export function checkLetter(body: string, sender: string, partner: boolean, ru: boolean, offer = ''): string[] {
  const problems: string[] = []
  const text = body.replace(/\{\{signature\}\}/g, '')
  if (offer && !namesOffer(text, offer)) problems.push(`it never says what the sender offers (${offer.replace(/[.。]+$/, '').slice(0, 60)}): say it in one plain sentence`)
  const twice = offer ? offerTwice(text, offer) : undefined
  if (twice) problems.push(`it says what the sender offers twice («${twice.slice(0, 80)}»): say it once, in one sentence`)
  if (/политик\p{L}*\s+конфиденциальност|cookies?|privacy\s+policy|пользовательск\p{L}*\s+соглашени/iu.test(text)) problems.push('it is about their privacy policy or cookies: say what you saw about their work, services or news')
  const person = ru ? wrongPerson(text) : undefined
  if (person) problems.push(`«${person}» is not Russian: to «вы» write «порекомендуете ли вы», «попробуете»`)
  if (WE.test(sender) && (I_SAID.test(text) || (ru && I_BARE.test(text)))) problems.push('the sender is a team («у нас», «мы»): write «мы», never «я» or «моя компания»')
  else if (ru && !WE.test(sender) && (I_PAST.test(text) || I_BARE.test(text))) {
    // the words it used, quoted: told «я увидел» as an example, the writer kept «Обратил внимание» three rounds (it11
    // 12-25 bakery: 5 of 10 letters)
    const used = (text.match(I_PAST) ?? text.match(I_BARE))![0]
      .replace(/^[\s.!?…]+/, '')
      .replace(/^[\p{Lu}][\p{L}-]+,\s+/u, '')
      .trim()
    problems.push(`it shows the sender's gender («${used}»), which is not known: change these words to the present tense without «я» («вижу», «обращаю внимание», «нахожу»)`)
  }
  if (REPLY_WORDS.test(text)) problems.push('it reads like a reply: they wrote nothing to the sender, never "вы упомянули", "you mentioned"')
  const latin = ru ? foreignWords(text, sender) : []
  if (latin.length) problems.push(`English words in a Russian letter (${latin.join(', ')}): write them in Russian`)
  // «я готов помочь», «буду рад» for a sender of unknown gender (it10 12-25 bakery: «я готов помочь»; posts were held
  // to it, letters were not)
  if (ru && !WE.test(sender) && !GENDER_GIVEN.test(sender) && GENDERED.test(text) && !problems.some((x) => /gender/.test(x)))
    problems.push("it shows the sender's gender («я готов», «буду рад»), which is not known: write «с удовольствием помогу», «пишите»")
  if (partner) {
    const end = text.trim().split(/\n\s*\n/).filter((x) => x.trim().length > 25).pop() ?? ''
    if (!ASK.test(end)) problems.push('it ends without the ask: close with one plain question, whether they would recommend the sender to their clients or try it once')
    else if (BACKWARD_ASK.test(text)) problems.push('the ask is the wrong way round: ask whether they would recommend the sender to their clients, not whether the sender should recommend them')
    if (ADVICE.test(text)) problems.push('it advises them how to run their own business: say what the sender offers and why it helps their clients, then ask')
  }
  return problems
}

// «чтобы я порекомендовал Квесторию своим знакомым», «рекомендуете мне свои услуги» (it10 12-25 bakery): the partner's
// ask turned around
const BACKWARD_ASK =
  /(?<![\p{L}])(?:чтобы\s+я\s+(?:\p{L}+\s+){0,2}?(?:по)?рекомендовал\p{L}*|(?:по)?рекомендуете\s+мне\s+свои|me\s+to\s+recommend\s+you|I\s+(?:could|can|will)\s+recommend\s+you)(?![\p{L}])/iu

/**
 * A Russian letter's sender of unknown gender, still shown after two rewrites (12-30 phone run 11: «я заметила, что вы
 * организуете свадьбы», «я подумала о том, что», «быть полезной» kept by both rounds): the usual phrases put in the
 * present tense by code, as the check asks («вижу», «обращаю внимание», «нахожу»). Words it does not know stay.
 */
const UNGENDER: Array<[RegExp, string]> = [
  [/(?:я\s+)?(?:у)?видел[аи]?,?\s+(?=что|как)/giu, 'вижу, '],
  [/(?:я\s+)?заметил[аи]?,?\s+(?=что|как)/giu, 'вижу, '],
  [/(?:я\s+)?обратил[аи]?\s+внимание/giu, 'обращаю внимание'],
  [/(?:я\s+)?подумал[аи]?(?:\s+о\s+том)?,?\s+(?=что)/giu, 'думаю, '],
  [/(?:я\s+)?(?:нашла|наш[её]л)(?=[\s,])/giu, 'нахожу'],
  [/(?:я\s+)?(?:прочитал[аи]?|прочла|прочёл)(?=[\s,])/giu, 'читаю'],
  [/(?:я\s+)?решил[аи]?\s+написать/giu, 'пишу'],
  [/(?:я\s+)?решил[аи]?\s+предложить/giu, 'предлагаю'],
  [/(?:я\s+)?хотел[аи]?\s+бы/giu, 'хочу'],
  [/(?:я\s+)?(?:буду|был[аи]?\s+бы)\s+рад[аи]?\s+помочь/giu, 'с удовольствием помогу'],
  [/(?:я\s+)?готов[аи]?\s+помочь/giu, 'могу помочь'],
  [/быть\s+полезн(?:ой|ым)/giu, 'помочь'],
]
export function ungendered(body: string): string {
  let out = body
  for (const [re, to] of UNGENDER)
    out = out.replace(new RegExp(`(?<![\\p{L}])${re.source}`, re.flags), (m, ...rest) => {
      const at = rest[rest.length - 2] as number
      const whole = rest[rest.length - 1] as string
      // a sentence's first word keeps its capital
      const head = /(?:^|[.!?…]\s+|\n\s*)$/u.test(whole.slice(0, at)) || /^\p{Lu}/u.test(m)
      return head ? to[0].toUpperCase() + to.slice(1) : to
    })
  return out
}

export const NO_QUESTION = 'it does not end with a question: end with one easy, low-pressure question'

/**
 * The one easy question a letter ends with, put in by code when two rewrites did not (it14 12-30: 5 of 8 letters
 * still ended without one, as in it12). A partner gets the partner ask; anyone else a short offer to say more.
 */
export function askLine(ru: boolean, partner: boolean, team: boolean): string {
  if (partner)
    return ru
      ? `Порекомендуете ли вы ${team ? 'нас' : 'меня'} своим клиентам или попробуете один раз сами?`
      : `Would you recommend ${team ? 'us' : 'me'} to your clients, or try ${team ? 'us' : 'me'} once yourselves?`
  return ru ? 'Рассказать подробнее?' : 'Shall I tell you more?'
}

/** The letter with the ask as its last paragraph, before the signature; unchanged when it ends with a question. */
export function withAsk(body: string, ask: string): string {
  const sig = /\n*\{\{signature\}\}\s*$/.exec(body)
  const text = sig ? body.slice(0, sig.index) : body
  const end = text.trim().split(/\n\s*\n/).filter((p) => p.trim().length > 25).pop() ?? ''
  if (/[?？]/.test(end)) return body
  return `${text.trim()}\n\n${ask}${sig ? '\n\n{{signature}}' : ''}`
}
