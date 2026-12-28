/**
 * Whether a page's text names the asked place, across alphabets: a Russian request names «Стамбул», booking.com
 * writes "Istanbul" (12-28 phone demo: hotels under 100 euros, every condition confirmed, scored 54 instead of 60 for
 * want of the place and were reported as «Ни один не подтверждает все условия»).
 */

const CYR: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm',
  н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch',
  ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya', і: 'i', ї: 'yi', є: 'ye', ў: 'u',
}

/** Lower case, Cyrillic written in Latin letters, accents dropped. */
export function latin(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[а-яёіїєў]/g, (c) => CYR[c] ?? c)
}

// places whose English name is not their Russian name written in Latin letters (keys: latin() of the Russian name)
const EXONYMS: Record<string, string[]> = {
  moskva: ['moscow'],
  'sankt-peterburg': ['petersburg'],
  peterburg: ['petersburg'],
  piter: ['petersburg'],
  kiev: ['kyiv'],
  kiyev: ['kyiv'],
  rim: ['rome', 'roma'],
  afiny: ['athens'],
  vena: ['vienna', 'wien'],
  praga: ['prague', 'praha'],
  varshava: ['warsaw'],
  myunhen: ['munich', 'munchen'],
  keln: ['cologne', 'koln'],
  veneciya: ['venice', 'venezia'],
  venetsiya: ['venice', 'venezia'],
  florentsiya: ['florence', 'firenze'],
  neapol: ['naples', 'napoli'],
  turin: ['torino'],
  genuya: ['genoa'],
  belgrad: ['belgrade', 'beograd'],
  buharest: ['bucharest'],
  sofiya: ['sofia'],
  lissabon: ['lisbon', 'lisboa'],
  zheneva: ['geneva'],
  tsyurih: ['zurich'],
  kopengagen: ['copenhagen'],
  gaaga: ['hague'],
  bryussel: ['brussels'],
  stambul: ['istanbul'],
  izmir: ['izmir'],
  erevan: ['yerevan'],
  yerevan: ['yerevan'],
  tbilisi: ['tbilisi'],
  baku: ['baku'],
  pekin: ['beijing'],
  tokio: ['tokyo'],
  deli: ['delhi'],
  'nyu-york': ['new york'],
  'los-andzheles': ['los angeles'],
  // countries
  horvatiya: ['croatia', 'hrvatska'],
  chernogoriya: ['montenegro'],
  serbiya: ['serbia'],
  turtsiya: ['turkey', 'turkiye'],
  gretsiya: ['greece'],
  italiya: ['italy'],
  ispaniya: ['spain'],
  germaniya: ['germany'],
  frantsiya: ['france'],
  angliya: ['england'],
  velikobritaniya: ['united kingdom', 'britain'],
  ssha: ['usa', 'united states'],
  gruziya: ['georgia'],
  armeniya: ['armenia'],
  kipr: ['cyprus'],
  egipet: ['egypt'],
  tailand: ['thailand'],
  oae: ['uae', 'emirates'],
  rossiya: ['russia'],
  belarus: ['belarus'],
}

// words of a place name that name no place by themselves
const GENERIC = new Set(['oblast', 'region', 'rayon', 'gorod', 'city', 'county', 'state', 'na', 'on', 'del', 'de', 'la', 'le', 'the', 'and', 'respublika'])

function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[b.length]
}

/**
 * The text names the place: as written, written in the other alphabet, by its English name, or as a near spelling
 * of a long name («Стамбул» "stambul" ~ "istanbul", «Петербург» ~ "Petersburg").
 */
export function namesPlace(area: string, text: string): boolean {
  const name = area.toLowerCase().split(',')[0].trim()
  if (name.length <= 2) return false
  const low = text.toLowerCase()
  if (low.includes(name)) return true
  const a = latin(name)
  const t = latin(text)
  if (a.length > 2 && t.includes(a)) return true
  if ((EXONYMS[a] ?? []).some((x) => t.includes(x))) return true
  // near spellings only across alphabets: a Russian name against the page's Latin words and the other way round
  // ("Rostov" is not "Rostock")
  const cyr = /[а-яёіїєў]/.test(name)
  const other = cyr ? text.toLowerCase().split(/[^a-z]+/) : text.toLowerCase().split(/[^а-яёіїєў]+/).map(latin)
  const words = new Set(other.filter((w) => w.length >= 5))
  const keys = a.split(/[^a-z]+/).filter((w) => w.length >= 5 && !GENERIC.has(w))
  return keys.some((k) => (EXONYMS[k] ?? []).some((x) => t.includes(x)) || [...words].some((w) => distance(k, w) <= (k.length >= 6 ? 2 : 1)))
}
