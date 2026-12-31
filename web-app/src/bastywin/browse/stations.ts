/**
 * Railway stations named after another place, as the city they are in (12-30 phone run 14: tutu.ru's Saturday page,
 * «130Х … 00:20 … 13:27 Казанский вокзал Казань Пасс … Казанский вокзал Москва»: «Казанский» was read as Kazan
 * before Moscow, and all 10 trains were left out as other places). «Московский вокзал» is in Saint Petersburg or
 * Nizhny Novgorod: never Moscow.
 */
const STATION_CITY: Array<[RegExp, string]> = [
  [/(?<!\p{L})(?:казанск|ленинградск|ярославск|курск|павелецк|белорусск|киевск|рижск|савёловск|савеловск)\p{L}*\s+вокзал\p{L}*/giu, 'Москва вокзал'],
  [/(?<!\p{L})(?:ладожск|финляндск|витебск|балтийск)\p{L}*\s+вокзал\p{L}*/giu, 'Санкт-Петербург вокзал'],
  [/(?<!\p{L})московск\p{L}*\s+вокзал\p{L}*/giu, 'вокзал'],
]
export function stationCities(text: string): string {
  return STATION_CITY.reduce((t, [re, city]) => t.replace(re, city), text)
}
