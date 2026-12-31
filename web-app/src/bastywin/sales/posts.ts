import type { Prompt } from '../agents/leads/prompts'
import type { Lead } from '../agents/leads/types'

/**
 * A post for a local group (a VK group, a Telegram chat), to all its members: the task writer's posts and the Sales
 * chat's drafts both write them here (it7 12-25: the chat's drafts answered one post on the group page, "Вы
 * упомянули, что волонтеры обнаружили молодого фламинго", instead of writing to the members).
 */

export const REPLY_WORDS = /вы упомянули|вы писали|вы обсуждали|вы спрашивали|мне запомнилось|как вы (?:сказали|написали)|в вашем (?:тексте|посте|сообщении)|you mentioned|you wrote|you asked|as you said|in your post/i
const CAP = String.raw`[A-ZА-ЯЁ][\p{L}-]{2,}`
const stemOf = (w: string) => w.toLowerCase().replace(/ё/g, 'е').slice(0, Math.max(4, Math.min(5, w.length - 1)))

/**
 * Names a draft gives that nothing it was written from gives: a «quoted» business name, "Я Ольга" / "меня зовут",
 * a signature line, a greeting to a name their page does not name (it4 12-24: «ателье «Иголка»», «Наталья», «Я Ольга»,
 * «Алина / Чистый дом Казань», «Здравствуйте, Алина» to an estate agency). The small model fills a missing name with
 * an invented one; a placeholder ([имя]) is what it should write.
 */
export function inventedNames(text: string, known: string, theirs = ''): string[] {
  const k = known.toLowerCase().replace(/ё/g, 'е')
  const t = `${known}\n${theirs}`.toLowerCase().replace(/ё/g, 'е')
  const given = (name: string, where = k) =>
    name
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length >= 3)
      .every((w) => where.includes(stemOf(w)))
  const out = new Set<string>()
  for (const m of text.matchAll(new RegExp(`[«"„“](${CAP}[^»"“”]{0,40})[»"“”]`, 'gu'))) if (!given(m[1], t)) out.add(`«${m[1].trim()}»`)
  // case matters: "Я Ольга" is a name, "Я помогаю" is not
  for (const m of text.matchAll(new RegExp(`(?:^|[.!?\\n,]\\s*)(?:[Яя]|[Мм]еня зовут|[Ээ]то|I'?m|I am|[Mm]y name is|[Tt]his is)\\s+(${CAP})(?=[\\s,.!—-]|$)`, 'gu'))) {
    if (!/^(?:репетитор|мастер|швея|тренер|учитель|няня|сантехник|электрик|фотограф|tutor|teacher)/i.test(m[1]) && !given(m[1])) out.add(m[1])
  }
  // a signature: the lines after a sign-off ("С уважением,"), or a last line that is one or two capitalised words
  const lines = text.replace(/\{\{signature\}\}/g, '').trim().split('\n').map((x) => x.trim()).filter(Boolean)
  const off = lines.findIndex((x) => /^(?:с уважением|с наилучшими|всего доброго|спасибо|best|regards|kind regards|thanks|cheers|sincerely)(?![\p{L}])/iu.test(x))
  const sig = off >= 0 ? lines.slice(off + 1, off + 3) : lines.slice(-1).filter((x) => new RegExp(`^${CAP}(?:\\s+${CAP})?$`, 'u').test(x))
  for (const line of sig) {
    if (line.length > 40 || /\[/.test(line) || /[?:!]$/.test(line) || /@|\d{3}/.test(line)) continue
    if (new RegExp(`^${CAP}`, 'u').test(line) && !given(line)) out.add(line)
  }
  const greet = new RegExp(`^\\s*(?:[Зз]дравствуйте|[Дд]обрый (?:день|вечер)|[Пп]ривет|[Hh]ello|[Hh]i|[Dd]ear|[Gg]ood (?:morning|afternoon))[,!]?\\s+(${CAP})`, 'u').exec(text)
  if (greet && !given(greet[1], theirs.toLowerCase().replace(/ё/g, 'е')) && !/^(?:коллеги|соседи|друзья|все|team|everyone|there)$/i.test(greet[1])) out.add(greet[1])
  return [...out]
}

/**
 * How to reach the sender, written by code at the end of a post: the model wrote "связаться со мной по адресу [имя]"
 * (it6 12-24). A phone only when the card has one: a post is ready to send as it is (12-30 phone run 13: «@prm301»
 * got «Пишите в личные сообщения или звоните: [телефон].», read out on the phone like that).
 */
export function contactLine(sender: string, ru: boolean): string {
  const phone = sender.match(/(?:\+?\d[\d\s()-]{8,}\d)/)?.[0]
  return ru ? `Пишите в личные сообщения${phone ? ` или звоните: ${phone}` : ''}.` : `Message me directly${phone ? ` or call ${phone}` : ''}.`
}

/** The trade words of the sender's own text: its content words, places (capitalised) and the agent ask aside. */
function tradeWords(sender: string): string[] {
  return [...new Set(tradeTerms(sender).map(tradeStem))]
}
const tradeStem = (w: string) => w.toLowerCase().replace(/ё/g, 'е').slice(0, 5)

/**
 * The trade words as the sender wrote them, one per stem, for the model to read: told «The tip is about: маник,
 * салон…», a tip on clean nails before a coating said neither and was left flagged (12-30 phone run 15).
 */
function tradeTerms(sender: string): string[] {
  // a capital opening a sentence is no place or name: «Английский для детей…», «Ателье по ремонту…» (it14 12-30)
  const opening = new Set((sender.match(/(?:^|[.!?:;]\s+)([\p{L}-]{4,})/gu) ?? []).map((m) => m.replace(/^[.!?:;\s]+/u, '')))
  const seen = new Set<string>()
  return (sender.match(/[\p{L}-]{4,}/gu) ?? [])
    .filter((w) => !/^[A-ZА-ЯЁ]/.test(w) || /^[A-ZА-ЯЁ]{2,}$/.test(w) || opening.has(w))
    .map((w) => (/^[A-ZА-ЯЁ]{2,}$/.test(w) ? w : w.toLowerCase()))
    .filter((w) => !TRADE_STOP.has(tradeStem(w)) && !seen.has(tradeStem(w)) && (seen.add(tradeStem(w)), true))
}
// words about the business, not its trade: "небольшая клининговая компания, три человека" asked a post to open with
// "небол, клини, компа, челов" (it8 12-25)
const TRADE_STOP = new Set(['котор', 'чтобы', 'хочу', 'нужно', 'очень', 'всего', 'можно', 'через', 'местн', 'групп', 'клиен', 'наход', 'which', 'would', 'their', 'there', 'about', 'local', 'group', 'clien', 'find', 'with', 'from', 'that', 'this', 'для', 'мене', 'меня', 'небол', 'больш', 'компа', 'челов', 'фирма', 'фирмы', 'коман', 'работ', 'своих', 'своей', 'свою', 'наша', 'нашей', 'заказ', 'small', 'compa', 'peopl', 'three', 'busin', 'team',
  // where, not what (12-30 phone run 15: «маникюрный салон, Пермь, район Мотовилиха» gave «район» as a trade word)
  'район', 'город', 'улица', 'улице', 'микро', 'облас', 'посел', 'distr', 'area', 'city', 'town',
  // any trade's word («Услуги по маникюру», a lead search's offer)
  'услуг', 'servi'])

const GREETING_TITLE = /^(?:добро пожаловать|привет|здравствуйте|всем привет|welcome|hello|hi\b|greetings)/i
// a sender who writes as a team ("у нас небольшая компания", "we")
export const WE = /(?<![\p{L}])(?:у нас|мы|наша|наш|нашей|our|we)(?![\p{L}])/iu
// «Я сам занимаюсь ремонтом одежды» (it11 12-25 ru-atelier-district-posts): a man's word for a sender not known to be one
// (plural «готовы», «рады», «сами» says no gender: it12 12-27 Kazan cleaning, «Наши специалисты готовы помочь» flagged)
export const GENDERED = /(?<![\p{L}])(?:буду\s+рада?|рада?\s+(?:помочь|познаком)|я\s+(?:готова?|рада?|сама?)|готова?\s+помочь)(?![\p{L}])/iu
/**
 * «Порекомендуют ли вы…»: a verb of «они» asked of «вы» (it12 12-27 ru-cleaning-messages: «Порекомендуют ли вы нас
 * своим клиентам или попробуют один раз сами?» in two letters). Returned as written.
 */
export function wrongPerson(body: string): string | undefined {
  return /(?<![\p{L}])(\p{L}{3,}(?:ют|ут|ят|ат)\s+ли\s+вы)(?![\p{L}])/iu.exec(body)?.[1]
}

/**
 * An English word left in a Russian text, one the sender and the group never wrote: «услуги по ремонту и alterations
 * одежды» (it11 12-25 ru-atelier-district-posts). A name written with a capital (YouTube) and the messengers stay.
 */
export function foreignWords(body: string, context: string): string[] {
  const cyr = (body.match(/[а-яё]/giu) ?? []).length
  const lat = (body.match(/[a-z]/gi) ?? []).length
  if (cyr < 3 * lat || cyr < 40) return []
  const known = new Set((context.toLowerCase().match(/[a-z][a-z'-]{3,}/g) ?? []))
  const free = /^(?:whatsapp|telegram|viber|instagram|e-?mail|online|wi-?fi|max)$/
  const out = (body.match(/(?<![\p{L}])[a-z][a-z'-]{3,}(?![\p{L}])/gu) ?? []).filter((w) => !known.has(w) && !free.test(w))
  return [...new Set(out)].slice(0, 3)
}
export const GENDER_GIVEN = /(?<![\p{L}])(?:рад|рада|готов|готова|работал[а]?|сделал[а]?|сама|сам|мастерица|швея|няня|мама|папа)(?![\p{L}])/iu

/** A post's first sentence, a greeting aside: its tip. */
export function postOpening(body: string): string {
  return body
    .replace(/^\s*(?:всем привет|привет(?:ствую)?(?: всем)?|здравствуйте|добрый (?:день|вечер)|hello everyone|hi (?:all|everyone)|hello)[^.\n]*[.\n]\s*/i, '')
    .split(/(?<=[.?])\s+/)[0]
    .trim()
}

/**
 * The sender's own name: «Я Ольга», «меня зовут Ольга», "I'm Olga", or a part of their text that is only one or two
 * capitalised words (the card's "Наталья" beside «Ателье «Иголка»»). A business's name and the places are not it.
 */
export function senderNames(sender: string): string[] {
  const out = new Set<string>()
  for (const m of sender.matchAll(new RegExp(`(?:^|[\\s,.!])(?:[Яя]|[Мм]еня зовут|I'?m|I am|[Mm]y name is)\\s+(${CAP})`, 'gu'))) out.add(m[1])
  // a sentence's first part ("Наталья, Ателье «Иголка»"), never a place after a comma ("в Мотовилихе, Пермь:")
  for (const part of sender.split(/[.;\n]\s*/)) {
    const t = part.split(/[,:]/)[0].trim()
    if (new RegExp(`^${CAP}(?:\\s+${CAP})?$`, 'u').test(t)) for (const w of t.split(/\s+/)) out.add(w)
  }
  return [...out].filter((n) => !/^(?:Ателье|Студия|Салон|Пекарня|Кондитерская|Компания|Школа|Центр|Клуб|Мастерская|Студии|Атель|Studio|Salon|Bakery|Company|School|Centre|Center|Club|Telegram|WhatsApp|Viber|Instagram|ВКонтакте)/u.test(n))
}

/**
 * The sender written of by name, as someone else (it12 12-27 ru-tutor-parent-posts: «Ольга занимается онлайн…» and
 * «Ольга занимается обучением английскому…» in one post, «Я занимаюсь… Ольга занимается преподаванием…» in another;
 * ru-atelier-district-posts: «Наталья работает в ателье», «Наталья говорит, что мы можем…»): the sender writes the
 * post, so their name followed by a verb about them, or said twice, is returned.
 */
export function senderAsOther(body: string, sender: string): string | undefined {
  for (const n of senderNames(sender)) {
    const st = stemOf(n)
    const said = (body.match(new RegExp(`(?<![\\p{L}])${st}\\p{L}{0,3}(?![\\p{L}])`, 'giu')) ?? []).filter((w) => /^[A-ZА-ЯЁ]/u.test(w))
    if (said.length >= 2) return `${n} … ${n}`
    const third = new RegExp(
      `(?:^|[.!?\\n,;—-]\\s*)(${n}\\s+(?:из\\s+\\p{L}+\\s+)?(?:\\p{L}+\\s+)?(?:\\p{L}+(?:ется|ится|ает|яет|ует|ит|ет|ёт)|[a-z]+s))(?![\\p{L}])`,
      'u'
    ).exec(body)
    if (third) return third[1]
  }
  return undefined
}

/** A post for a local group, to its members: one useful line from the trade, who the sender is; facts from the request only. */
export function postPrompt(sender: string, group: Lead, language: string, earlier: string[] = []): Prompt {
  const ru = language === 'Russian' || language === 'Ukrainian'
  const about = (group.excerpt || group.what || '').replace(/\s+/g, ' ').slice(0, 400)
  const trade = tradeTerms(sender).slice(0, 6)
  // it12 12-27 ru-tutor-parent-posts: three groups got the same game tip in other words ("not the same text as for
  // another group")
  const tips = earlier.map((b) => postOpening(b).slice(0, 140)).filter(Boolean).slice(-4)
  return {
    system:
      "You write one post for a local online group (a VK group, a Telegram chat), from the person in ABOUT THE SENDER " +
      "to the group's members (neighbours, parents, residents of the area). It must be welcome there, not an ad.\n" +
      "- Start with one practical tip these members can use, about the sender's own trade (what ABOUT THE SENDER does), " +
      'never about weather, heating, colds or holidays.\n' +
      '- Then who the sender is and what they offer, in one or two sentences, said once, only from ABOUT THE SENDER.\n' +
      '- The sender writes it: «я»/"I" (or «мы»/"we"), never their own name with "занимается", "проводит", "teaches".\n' +
      '- Do not write how to reach the sender: the app adds that line.\n' +
      '- Never invent a name, a business name, an address, a price or an offer that ABOUT THE SENDER does not give.\n' +
      '- It is a post to everyone, not a reply: never "you mentioned", "вы упомянули", "вы писали"; never address one person.\n' +
      // a team speaks as «мы» (it10 12-25 Kazan cleaning, three people: «Я представляю…», «помогу»)
      (WE.test(sender)
        ? ru
          ? '- The sender is a team: write «мы», «поможем», «пишите нам», never «я» or «помогу».\n'
          : '- The sender is a team: write "we", never "I".\n'
        : ru
          ? "- The sender's gender is not known: never «рад/рада», «готов/готова»; write «с удовольствием помогу», «пишите».\n"
          : '') +
      `- 50-110 words, plain and friendly, no exclamation marks, no hashtags. Write in ${language}.\n` +
      '- title: 3-8 words naming the tip or the offer, never a greeting or "welcome".',
    user:
      `ABOUT THE SENDER: ${sender.slice(0, 600)}\n\nTHE GROUP: ${group.name}${group.location ? ` (${group.location})` : ''}${group.members ? `, ${group.members}` : ''}${about ? `\nWhat it is: ${about}` : ''}` +
      (trade.length ? `\n\nThe tip is about: ${trade.join(', ')}. Say one of these words in it.` : '') +
      (tips.length ? `\n\nPosts for other groups already open with these tips; give a different one, about another side of the trade, in other words:\n${tips.map((t) => `- ${t}`).join('\n')}` : ''),
    schema: { type: 'object', properties: { title: { type: 'string' }, body: { type: 'string' } }, required: ['title', 'body'], additionalProperties: false },
    maxTokens: 450,
    temperature: 0.6,
  }
}

/**
 * Posts in two parts (it14 12-30, the third round in a row with the posts failing: a sentence about the sender said
 * twice, «я» turning into «мы», the same tip in every group, the person's wish «без навязчивой рекламы» written into
 * the post as «Мы занимаемся без навязчивой рекламы»). The model writes only the useful part, a tip for the members;
 * who the sender is comes from the person's own words (the card or their request), put together by code, so it is
 * said once, in their voice, with nothing invented.
 */
export type SenderParts = { description?: string; difference?: string; sender?: string; company?: string; area?: string }

/** Who the sender is, from their own words: "Меня зовут Наталья, Ателье «Иголка». Ателье по ремонту… Мелкий ремонт…". */
export function aboutSender(parts: SenderParts, ru: boolean): string {
  const sentence = (x?: string) => {
    const t = (x ?? '').replace(/\s+/g, ' ').trim().replace(/[\s.;,:—-]+$/u, '')
    return t ? `${t.charAt(0).toUpperCase()}${t.slice(1)}.` : ''
  }
  const name = parts.sender?.trim()
  const company = parts.company?.trim()
  const desc = (parts.description ?? '').trim()
  // the description may name them already ("Я Ольга, репетитор…", "Ателье «Иголка» в Мотовилихе")
  const named = (w?: string) => !!w && desc.toLowerCase().includes(w.toLowerCase())
  const who = name && !named(name) ? (ru ? `Меня зовут ${name}` : `I'm ${name}`) + (company && !named(company) ? `, ${company}` : '') : company && !named(company) ? company : ''
  // where, when the description does not say it: a city group's members look for someone near them (12-30 phone run
  // 14: «Маникюрный салон.», the card's «Пермь, район Мотовилиха» left out)
  const area = (parts.area ?? '').replace(/\s+/g, ' ').trim().replace(/[\s.;,:—-]+$/u, '')
  const places = area.match(/\p{Lu}[\p{L}-]{3,}/gu) ?? []
  const said = `${desc} ${who}`.toLowerCase().replace(/ё/g, 'е')
  const where = area && places.length && !places.some((p) => said.includes(p.toLowerCase().replace(/ё/g, 'е').slice(0, 5))) ? area : ''
  const what = desc && where ? `${desc.replace(/[\s.;,:—-]+$/u, '')}, ${where}` : desc
  return [sentence(who), sentence(what), sentence(parts.difference)].filter(Boolean).join(' ')
}

/**
 * One angle per post, in turn: told only "give a different tip", the small model gave three groups the same "choose
 * games by age" tip in other words (12-30 probe on Gemma E2B).
 */
export const TIP_ANGLES = [
  'a common mistake people make with it, and how to avoid it',
  'how to prepare before they need it',
  'how to notice early that they need it',
  'how to look after it so it lasts or keeps working',
  'how to save time or money on it',
  'how to tell who does it well',
]

/** The useful part of a group post: one tip for the members from the sender's trade; nothing about the sender. */
export function tipPrompt(sender: string, group: Lead, language: string, earlier: string[] = [], wish = ''): Prompt {
  const about = (group.excerpt || group.what || '').replace(/\s+/g, ' ').slice(0, 400)
  const trade = tradeTerms(sender).slice(0, 6)
  const tips = earlier.map((b) => postOpening(b).slice(0, 140)).filter(Boolean).slice(-4)
  return {
    system:
      'You write the useful part of a post for a local online group (a VK group, a Telegram chat): one practical tip ' +
      "for the group's members (neighbours, parents, residents of the area), from the trade of the person in ABOUT THE " +
      'SENDER. The app puts who the sender is and how to reach them after your tip, so:\n' +
      '- The tip is for the members to use: how to choose, prepare for, notice, look after or save on something in ' +
      "this trade. Never tell them to do the trade's job themselves.\n" +
      '- Nothing about the sender: no «я», «мы», «наш», "I", "we", "our", no offer, no prices, no contacts, no names.\n' +
      '- Never about weather, heating, colds or holidays.\n' +
      `- 35-70 words, 2-4 sentences, plain and friendly, no greeting, no exclamation marks, no hashtags. Write in ${language}.\n` +
      '- title: 3-8 words naming the tip, never a greeting or "welcome".',
    user:
      `ABOUT THE SENDER: ${sender.slice(0, 600)}\n\nTHE GROUP: ${group.name}${group.location ? ` (${group.location})` : ''}${group.members ? `, ${group.members}` : ''}${about ? `\nWhat it is: ${about}` : ''}` +
      (trade.length ? `\n\nThe tip is about: ${trade.join(', ')}. Say one of these words in it.` : '') +
      `\nThe tip's angle: ${TIP_ANGLES[earlier.length % TIP_ANGLES.length]}.` +
      (wish.trim() ? `\n\nThe person's wish about the post: ${wish.trim()}` : '') +
      (tips.length ? `\n\nPosts for other groups already give these tips; give a different one, about another side of the trade, in other words:\n${tips.map((t) => `- ${t}`).join('\n')}` : ''),
    schema: { type: 'object', properties: { title: { type: 'string' }, body: { type: 'string' } }, required: ['title', 'body'], additionalProperties: false },
    maxTokens: 300,
    temperature: 0.6,
  }
}

const SELF_RU = /(?<![\p{L}])(?:я|мы|меня|мне|нас|нам|наш\p{L}*|мо[йяеи]|мою|моих|моим)(?![\p{L}])/iu
const SELF_EN = /\b(?:I|I'm|I've|I'll|[Ww]e|[Ww]e're|[Ww]e've|[Oo]ur|[Oo]urs|[Mm]y)\b/

/** What is wrong with a tip (tipPrompt's body), in words the model can act on. */
/**
 * `tradeAlso`: more words of the trade, the lead search's own (what it sells, its kind of seller). 12-31 phone run 17:
 * a tip on choosing a nail coating «…подходит для ваших ногтей…» for «маникюрный салон» was flagged "not about the
 * trade" for saying neither word; the search had «дизайнер ногтей» among its sellers' words.
 */
export function checkTip(d: { title: string; body: string }, sender: string, group: Lead, earlier: string[] = [], tradeAlso = ''): string[] {
  const problems: string[] = []
  const words = d.body.split(/\s+/).filter(Boolean).length
  if (words < 25) problems.push(`too short (${words} words): 35-70 words`)
  if (words > 95) problems.push(`too long (${words} words): 35-70 words`)
  if (REPLY_WORDS.test(d.body)) problems.push('it reads like a reply to someone: write a tip for all the members')
  if (/!/.test(d.body + d.title)) problems.push('has exclamation marks')
  const again = repeated(d.body)
  if (again) problems.push(`says the same thing twice («${again.slice(0, 80)}»): say it once`)
  const twice = !again && twicePhrase(d.body)
  if (twice) problems.push(`says «${twice}» in two sentences: say it once, the second sentence in other words`)
  const self = SELF_RU.exec(d.body) ?? SELF_EN.exec(d.body)
  if (self) problems.push(`it speaks of the sender («${self[0]}»): the tip is for the members only; the app adds who the sender is`)
  const names = inventedNames(`${d.title}\n${d.body}`, `${sender}\n${group.name}\n${group.location ?? ''}`)
  if (names.length) problems.push(`invents names (${names.join(', ')}): leave every name out`)
  const trade = [...new Set([...tradeWords(sender), ...tradeWords(tradeAlso)])]
  const opening = postOpening(d.body)
  const openStems = new Set((`${d.title}\n${d.body}`.match(/[\p{L}-]{4,}/gu) ?? []).map(tradeStem))
  if (trade.length && !trade.some((w) => openStems.has(w))) problems.push(`the tip is not about the sender's trade: give a practical tip about ${tradeTerms(sender).slice(0, 4).join(', ')}, and say one of these words in it`)
  const same = earlier.find((b) => repeated(`${postOpening(b)}\n${opening}`) !== undefined)
  if (same) problems.push(`gives the tip the post for another group gave («${postOpening(same).slice(0, 80)}»): give a different tip`)
  if (GREETING_TITLE.test(d.title.trim())) problems.push('the title is a greeting: name the tip')
  if (/\[(?:имя|телефон|адрес|name|phone|address)\]|\+?\d[\d\s()-]{8,}\d/i.test(d.body)) problems.push('it writes contact details: leave them out, the app adds them')
  const latin = foreignWords(`${d.title}\n${d.body}`, `${sender}\n${group.name}`)
  if (latin.length) problems.push(`English words in a Russian post (${latin.join(', ')}): write them in Russian`)
  if (otherTongue(d.body, sender)) problems.push(`it is not written in the sender's language: write it in ${/[а-яё]/i.test(sender) ? 'Russian' : 'English'}`)
  const diy = doItYourself(opening)
  if (diy) problems.push(`the tip tells the members to do the sender's work themselves («${diy}»): give a tip on choosing, preparing for or looking after it instead`)
  return problems
}

/** The whole post: the tip, who the sender is (their own words), how to reach them. */
export function assemblePost(tip: string, about: string, sender: string, ru: boolean): string {
  return [tip.trim(), about.trim(), contactLine(sender, ru)].filter(Boolean).join('\n\n')
}

/** What is wrong with a group post, in words the model can act on. */
export function checkPost(d: { title: string; body: string }, sender: string, group: Lead, offer = '', earlier: string[] = []): string[] {
  const problems: string[] = []
  const words = d.body.split(/\s+/).filter(Boolean).length
  if (words < 40) problems.push(`too short (${words} words): 50-110 words`)
  if (words > 140) problems.push(`too long (${words} words): 50-110 words`)
  if (REPLY_WORDS.test(d.body)) problems.push('it reads like a reply to someone: write a post to all the members, never "you mentioned"')
  if (/!/.test(d.body + d.title)) problems.push('has exclamation marks')
  // it9 12-25 ru-tutor-parent-posts: «Я помогаю детям осваивать английский в игровой и понятной форме.» twice in one post
  const again = repeated(d.body)
  if (again) problems.push(`says the same thing twice («${again.slice(0, 80)}»): say it once`)
  const twice = again ? undefined : offerTwice(d.body, offer)
  if (twice) problems.push(`says what the sender offers twice («${twice.slice(0, 80)}»): say it once, in one sentence`)
  const names = inventedNames(`${d.title}\n${d.body}`, `${sender}\n${group.name}\n${group.location ?? ''}`)
  if (names.length) problems.push(`invents names the sender did not give (${names.join(', ')}): leave every name out`)
  // it6 12-24: every post opened with a heating, colds or holiday tip
  const trade = tradeWords(sender)
  const opening = postOpening(d.body)
  const openStems = new Set((opening.match(/[\p{L}-]{4,}/gu) ?? []).map((w) => w.toLowerCase().replace(/ё/g, 'е').slice(0, 5)))
  if (trade.length && !trade.some((w) => openStems.has(w))) problems.push(`the first lines are not about the sender's trade: open with a practical tip about ${tradeTerms(sender).slice(0, 4).join(', ')}, and say one of these words in it`)
  const same = earlier.find((b) => repeated(`${postOpening(b)}\n${opening}`) !== undefined)
  if (same) problems.push(`opens with the tip the post for another group gave («${postOpening(same).slice(0, 80)}»): give a different tip`)
  const other = senderAsOther(d.body, sender)
  if (other) problems.push(`writes of the sender as someone else («${other.slice(0, 60)}»): the sender writes the post, so write «я» (or «мы»), and their name once at most`)
  if (GREETING_TITLE.test(d.title.trim())) problems.push('the title is a greeting: name the tip or the offer')
  // it9 12-25 ru-atelier-district-posts: «Буду с удовольствием помочь»
  if (/(?<![\p{L}])буду\s+(?:[\p{L}]+\s+){0,2}?помочь(?![\p{L}])/iu.test(d.body)) problems.push('«буду … помочь» is not Russian: write «с удовольствием помогу»')
  if (GENDERED.test(d.body) && !GENDER_GIVEN.test(sender)) problems.push("it says the sender's gender («рад», «готов»), which is not known: write «с удовольствием помогу», «пишите»")
  if (/\[(?:имя|телефон|адрес|name|phone|address)\]/i.test(d.body)) problems.push('it writes contact details: leave them out, the app adds them')
  const latin = foreignWords(`${d.title}\n${d.body}`, `${sender}\n${group.name}`)
  if (latin.length) problems.push(`English words in a Russian post (${latin.join(', ')}): write them in Russian`)
  if (otherTongue(d.body, sender)) problems.push(`it is not written in the sender's language: write the whole post in ${/[а-яё]/i.test(sender) ? 'Russian' : 'English'}`)
  const they = theyForSender(d.body, sender)
  if (they) problems.push(`writes of the sender as someone else («${they.slice(0, 60)}»): the sender writes the post, so write «я» (or «мы»)`)
  const diy = doItYourself(opening)
  if (diy) problems.push(`the tip tells the members to do the sender's work themselves («${diy}»): give a tip on choosing, preparing for or looking after it instead`)
  return problems
}

/**
 * The post is in another language than the sender writes (it13 12-27 ru-bakery-messages: an English post for a Tula
 * group, the language guessed from Telegram's own English page words).
 */
export function otherTongue(body: string, sender: string): boolean {
  const cyr = (s: string) => (s.match(/[а-яё]/giu) ?? []).length
  const lat = (s: string) => (s.match(/[a-z]/gi) ?? []).length
  const ruSender = cyr(sender) > lat(sender)
  return ruSender ? lat(body) > cyr(body) : cyr(body) > lat(body) && cyr(body) > 40
}

/**
 * «Они пекут домашние торты…», «Мастер печёт…» (it13 12-27 ru-bakery-messages): a sentence that opens with «они»,
 * «мастер», «она», «он» and says what the sender does (one of the sender's trade words), for a sender who writes alone.
 */
export function theyForSender(body: string, sender: string): string | undefined {
  if (WE.test(sender)) return undefined
  const trade = new Set(tradeWords(sender))
  for (const m of body.matchAll(/(?:^|[.!?…\n]\s*)((?:Они|Мастер|Она|Он)\s+[^.!?…\n]{3,120})/gu)) {
    const stems = (m[1].toLowerCase().replace(/ё/g, 'е').match(/[\p{L}-]{4,}/gu) ?? []).map((w) => w.slice(0, 5))
    if (stems.some((w) => trade.has(w))) return m[1]
  }
  return undefined
}

/** A tip that tells the members to do the job themselves (it13 12-27 atelier: «можно попробовать сшить или подшить брюки самостоятельно»). */
export function doItYourself(opening: string): string | undefined {
  return /(?<![\p{L}])(?:самостоятельн\p{L}*|своими\s+руками|сами|сам|yourself|DIY|on your own)(?![\p{L}])/iu.exec(opening)?.[0]
}

/**
 * A post as the members read it, after the writer's last round: a sentence that says what an earlier one said is left
 * out, and an opening tip another group's post already gave goes when enough is left (it13 12-27: after three rewrite
 * rounds «Я помогаю детям осваивать английский через непринужденное общение.» stood three times in one post, and
 * «Если нужна помощь с одеждой, можно попробовать…» opened two posts). The writer is told of both first.
 */
export function tidyPost(body: string, earlier: string[] = []): string {
  const kept: string[] = []
  const paras = body
    .split(/\n\s*\n/)
    .map((para) =>
      para
        .split(/(?<=[.!?…])\s+|\n+/)
        .map((x) => x.trim())
        .filter(Boolean)
        .filter((x) => {
          if (kept.some((k) => repeated(`${k}\n${x}`) !== undefined)) return false
          kept.push(x)
          return true
        })
    )
    .filter((para) => para.length)
  if (paras.length && earlier.some((b) => repeated(`${postOpening(b)}\n${paras[0][0]}`) !== undefined)) {
    const rest = paras.flat().slice(1).join(' ').split(/\s+/).length
    if (rest >= 25) {
      paras[0].shift()
      if (!paras[0].length) paras.shift()
    }
  }
  return paras.map((para) => para.join(' ')).join('\n\n')
}

/**
 * What a group's page says of itself, without Telegram's own page words ("Telegram: View @x", "1 369 subscribers",
 * "VIEW IN TELEGRAM"): the post's language is the group's, and these English words made a Tula group's post English
 * (it13 12-27).
 */
export function groupText(lead: Lead): string {
  return `${lead.excerpt ?? ''} ${lead.what ?? ''}`
    .replace(/Telegram:\s*(?:View|Contact)\s*@\S+|VIEW IN TELEGRAM|Preview channel|\bDownload\b|If you have Telegram[^.]*\.|[\d\s.,]+K?\s*(?:subscribers|members|online|photos|videos|links|files)\b|@\w+|https?:\/\/\S+|t\.me\/\S+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Two sentences that say one thing: the shorter's words (two at least, 4+ letters, by their first five letters) are
 * two thirds in the other ("Моя работа — это выпечка на заказ." after "Я занимаюсь выпечкой на заказ."; it8 12-25).
 */
// words of an offer that say nothing of what is sold ("услуги", "на заказ", "small … services")
export const OFFER_STOP = /^(?:услуг|servi|заказ|профе|small|local|indiv|качес|оказа|предо|provi|offer|предл|компа|compa|част|private)/i

/**
 * The offer said twice: two sentences that each name most of what the sender sells, in other words each time (it10
 * 12-25: «Мы занимаемся генеральной … уборкой квартир, а также мойкой окон» and «…специализируются на генеральной
 * уборке, уборке после ремонта и мойке окон» in one post; "I help … with flat-pack furniture and small home repairs"
 * and "I do small home repairs and assembly services" in one letter). The second is returned.
 */
export function offerTwice(body: string, offer: string): string | undefined {
  const stems = [...new Set((offer.toLowerCase().replace(/ё/g, 'е').match(/\p{L}{4,}/gu) ?? []).filter((w) => !OFFER_STOP.test(w)).map((w) => w.slice(0, 4)))]
  if (stems.length < 3) return undefined
  // more than half: a tip about the trade names some of its words too («уборка после ремонта»)
  const need = Math.max(2, Math.ceil(stems.length * 0.6))
  const naming = body
    .split(/(?<=[.!?…])\s+|\n+/)
    .map((x) => x.trim())
    .filter((s) => {
      const words = (s.toLowerCase().replace(/ё/g, 'е').match(/\p{L}{4,}/gu) ?? []).map((w) => w.slice(0, 4))
      return stems.filter((x) => words.includes(x)).length >= need
    })
  return naming.length >= 2 ? naming[1] : undefined
}

/**
 * Two long words said together in two sentences: a post that reads padded. 12-31 phone run 23, the «ПОДСЛУШАНО ПЕРМЬ»
 * tip: «При выборе покрытия для ногтей обращайте внимание на состав. Обращайте внимание на то, что материал…».
 */
export function twicePhrase(body: string): string | undefined {
  const sentences = body.split(/(?<=[.!?…])\s+|\n+/).filter((x) => x.trim())
  const first = new Map<string, number>()
  for (let i = 0; i < sentences.length; i++) {
    const w = sentences[i].toLowerCase().replace(/ё/g, 'е').match(/\p{L}+/gu) ?? []
    for (let k = 0; k + 1 < w.length; k++) {
      if (w[k].length < 5 || w[k + 1].length < 5) continue
      // word starts, so a verb's other form counts («обращайте внимание» … «Обратите внимание», phone run 24)
      const key = `${w[k].slice(0, 4)} ${w[k + 1].slice(0, 4)}`
      const at = first.get(key)
      if (at === undefined) first.set(key, i)
      else if (at !== i) return `${w[k]} ${w[k + 1]}`
    }
  }
  return undefined
}

export function repeated(body: string): string | undefined {
  const stems = (x: string) => new Set((x.toLowerCase().replace(/ё/g, 'е').match(/\p{L}{4,}/gu) ?? []).filter((w) => !SAME_STOP.has(w.slice(0, 5))).map((w) => w.slice(0, 5)))
  const sentences = body.split(/(?<=[.!?…])\s+|\n+/).map((x) => x.trim()).filter(Boolean)
  for (let i = 0; i < sentences.length; i++)
    for (let j = i + 1; j < sentences.length; j++) {
      const [a, b] = [stems(sentences[i]), stems(sentences[j])]
      const [s, l] = a.size <= b.size ? [a, b] : [b, a]
      if (s.size < 2) continue
      const shared = [...s].filter((w) => l.has(w)).length
      if (shared >= 2 && shared * 3 >= s.size * 2) return sentences[j]
    }
  return undefined
}
const SAME_STOP = new Set(['здрав', 'добры', 'этот', 'этом', 'этой', 'если', 'когда', 'также', 'тоже', 'может', 'могу', 'можем', 'будет', 'буду', 'очень', 'which', 'would', 'could', 'there', 'their', 'about', 'hello', 'thank', 'thanks', 'with', 'from', 'that', 'this', 'have', 'your', 'вами', 'ваши', 'ваших', 'вашим', 'вашей', 'вашег', 'быть', 'было', 'были', 'есть', 'будут', 'нужно', 'more', 'just', 'also', 'like', 'what', 'when', 'will', 'been', 'they', 'them'])

// «возможно, стоит подумать о том, чтобы предложить…», «если вы сможете показать, как ваша работа помогает…» (it10
// 12-25 bakery): advice to a partner about its own trade, no offer; "I can suggest that … you might want to review the
// specific requirements of that scheme to ensure compliance" (it12 12-27 handyman, a card letter to a letting agent)
export const ADVICE =
  /(?<![\p{L}])(?:(?:вам\s+)?стоит\s+подумать|советую\s+вам|рекомендую\s+вам|если\s+вы\s+сможете\s+показать|вы\s+могли\s+бы\s+предложить\s+(?:им|своим|вашим)|you\s+(?:should|might\s+want\s+to)\s+(?:consider|review|check|make\s+sure)|you\s+could\s+offer\s+your|i\s+(?:can\s+|would\s+)?suggest\s+that|to\s+ensure\s+compliance)(?![\p{L}])/iu
