import { questionLanguage } from '../answerLang'

/**
 * The target language of a plain text sent to the Translation specialist, decided here and not by the model
 * (12-28 demo recording: "Привет, Мария! Встречу перенесли..." in an English app came back unchanged: the prompt
 * said "translate into the language the person writes in, or ask", and Gemma E2B repeated the text instead of asking).
 * A language the person names ("into Spanish", "на английский") always wins: then there is no line.
 * Otherwise: text in another language -> the app's language; text already in the app's language -> the other of the
 * app's two languages (Russian <-> English).
 */
const NAMED_EN =
  /\b(?:in|into|to)\s+(?:english|russian|german|spanish|french|italian|portuguese|chinese|japanese|korean|arabic|turkish|ukrainian|polish|dutch|hebrew|hindi|serbian|croatian|czech|greek|romanian|bulgarian|swedish|finnish|norwegian|danish|hungarian|vietnamese|thai|indonesian|persian|georgian|armenian|kazakh|uzbek|belarusian|latvian|lithuanian|estonian)\b/i
const NAMED_RU =
  /(?:на|в)\s+(?:английск|русск|немецк|испанск|французск|итальянск|португальск|китайск|японск|корейск|арабск|турецк|украинск|польск|голландск|нидерландск|иврит|хинди|сербск|хорватск|чешск|греческ|румынск|болгарск|шведск|финск|норвежск|датск|венгерск|вьетнамск|тайск|индонезийск|персидск|грузинск|армянск|казахск|узбекск|белорусск|латышск|литовск|эстонск)|по-(?:английски|русски|немецки|испански|французски|итальянски|португальски|китайски|японски|корейски|арабски|турецки|украински|польски|сербски|хорватски|чешски|гречески)/i

export function namesTarget(text: string): boolean {
  return NAMED_EN.test(text) || NAMED_RU.test(text)
}

export function translateTarget(text: string, appLang: 'en' | 'ru'): 'Russian' | 'English' | undefined {
  if (!text.trim() || namesTarget(text)) return undefined
  const app = appLang === 'ru' ? 'Russian' : 'English'
  const lang = questionLanguage(text)
  if (lang === app) return app === 'Russian' ? 'English' : 'Russian'
  return app
}

export function translateTargetLine(text: string, appLang: 'en' | 'ru'): string {
  const target = translateTarget(text, appLang)
  if (!target) return ''
  return `TRANSLATION TARGET (from the app): the person named no language, so translate the text of their message into ${target}. Never answer with the text unchanged.`
}
