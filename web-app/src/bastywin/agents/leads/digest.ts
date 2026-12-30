import { shortName } from '../../sales/taskMessages'
import { districtOf, partnerNote } from './clients'
import { asksGroupsOnly, peopleSegment, servesPrivatePeople } from './places'
import { boardsLine } from './boards'
import type { Lead, Run } from './types'

/** The site a lead is on, as people call it: Telegram, ВКонтакте, or its host. */
export function siteOf(url: string, ru: boolean): string {
  const host = (/^https?:\/\/([^/?#]+)/i.exec(url)?.[1] ?? '').toLowerCase().replace(/^(?:www|m)\./, '')
  if (/^(?:t\.me|telegram\.me)$/.test(host)) return 'Telegram'
  if (/^vk\.(?:com|ru)$/.test(host)) return ru ? 'ВКонтакте' : 'VK'
  if (/^ok\.ru$/.test(host)) return ru ? 'Одноклассники' : 'OK.ru'
  if (/facebook\.com$/.test(host)) return 'Facebook'
  if (/instagram\.com$/.test(host)) return 'Instagram'
  if (/max\.ru$/.test(host)) return 'MAX'
  return host
}

/**
 * The short answer a leads search ends with, written by code from what was kept (it6 12-24: a run ended with a bare
 * table, no word on what it found or what it could not): how many of each kind, the best few by name and place, the
 * messages written, and what was looked for and not found.
 */
export function leadsDigest(run: Run, leads: Lead[], ru: boolean): string {
  const partner = (l: Lead) => l.why.startsWith(partnerNote(true)) || l.why.startsWith(partnerNote(false))
  // as the messages are written (sales/writer.ts leadsToWrite): «напиши первому из найденных» is the first named here
  // (12-30 phone run 8: the summary named @mama_permi first, the message went to «Подслушано Пермь», same fit)
  const byFit = [...leads].sort((a, b) => b.fit - a.fit || a.foundAt - b.foundAt)
  const groups = byFit.filter((l) => l.kind === 'group')
  const partners = byFit.filter((l) => l.kind !== 'group' && partner(l))
  // one who asks for it was found for a segment of people ("people looking for …", «клиенты, ищущие …»); one found by
  // a job title (it15 12-30 en-handyman-messages: LinkedIn property managers and a furniture store were "Looking") is
  // a person at a firm to write to
  const asking = (l: Lead) => !l.why.trim() || peopleSegment(l.why.split(' · ')[0])
  const people = byFit.filter((l) => l.kind === 'person' && !partner(l) && asking(l))
  const staff = byFit.filter((l) => l.kind === 'person' && !partner(l) && !asking(l))
  const firms = byFit.filter((l) => l.kind === 'business' && !partner(l))
  // two shown under one name are told apart by their site (12-30 phone run 10: «ПОДСЛУШАНО ПЕРМЬ (Пермь); Подслушано
  // Пермь (Пермь)» were a Telegram channel and a VK group)
  const names = (list: Lead[]) => {
    const shown = list.slice(0, 3)
    const twice = (l: Lead) => shown.filter((o) => shortName(o.name).toLowerCase() === shortName(l.name).toLowerCase()).length > 1
    return (
      shown
        .map((l) => {
          const where = [l.location, twice(l) ? siteOf(l.url, ru) : ''].filter(Boolean).join(', ')
          return `${shortName(l.name)}${where ? ` (${where})` : ''}`
        })
        .join('; ') + (list.length > 3 ? (ru ? ` и ещё ${list.length - 3}` : ` and ${list.length - 3} more`) : '')
    )
  }
  const lines: string[] = []
  const counts = [
    groups.length ? (ru ? `сообществ для поста: ${groups.length}` : `groups to post in: ${groups.length}`) : '',
    people.length ? (ru ? `людей, которые ищут: ${people.length}` : `people looking: ${people.length}`) : '',
    firms.length ? (ru ? `компаний: ${firms.length}` : `businesses: ${firms.length}`) : '',
    staff.length ? (ru ? `людей в компаниях, кому написать: ${staff.length}` : `people at firms to write to: ${staff.length}`) : '',
    partners.length ? (ru ? `партнёров, которые могут присылать клиентов: ${partners.length}` : `partners who can send clients: ${partners.length}`) : '',
  ].filter(Boolean)
  if (!counts.length) return ru ? 'Ничего подходящего не нашлось.' : 'Nothing that fits was found.'
  lines.push(`${ru ? 'Найдено' : 'Found'}: ${counts.join(', ')}.`)
  if (people.length) lines.push(`${ru ? 'Ищут' : 'Looking'}: ${names(people)}.`)
  // a district's request names the district's own groups first: a logged-out VK group is held at the unopened cap (44)
  // under the whole town's Telegram chats (it11 12-25 ru-nails-clients: four «Кировский район» groups after psamara)
  const district = run.profile ? districtOf(run.brief.description, run.profile.areas[0] ?? '') : undefined
  const ownPart = (l: Lead) => Boolean(district) && l.location.includes(district!) && !/не публикуют|not allowed/.test(l.why)
  const shownGroups = district ? [...groups.filter(ownPart), ...groups.filter((l) => !ownPart(l))] : groups
  if (groups.length) lines.push(`${ru ? 'Сообщества' : 'Groups'}: ${names(shownGroups)}.`)
  if (firms.length) lines.push(`${ru ? 'Компании' : 'Businesses'}: ${names(firms)}.`)
  if (staff.length) lines.push(`${ru ? 'В компаниях' : 'At firms'}: ${names(staff)}.`)
  if (partners.length) lines.push(`${ru ? 'Партнёры' : 'Partners'}: ${names(partners)}.`)
  const posts = leads.filter((l) => l.message && l.message.channel === 'post').length
  const letters = leads.filter((l) => l.message && l.message.channel !== 'post').length
  if (posts || letters) {
    const parts = [posts ? (ru ? `постов: ${posts}` : `posts: ${posts}`) : '', letters ? (ru ? `сообщений: ${letters}` : `messages: ${letters}`) : ''].filter(Boolean)
    lines.push(ru ? `Написано ${parts.join(', ')}; текст — в карточке каждого результата.` : `Written ${parts.join(', ')}; each is on its result's card.`)
  }
  // what a local service's search looks for first and did not find
  const forPeople = run.profile ? servesPrivatePeople(run.profile) || run.profile.buyerKind === 'person' : false
  const missing = [
    forPeople && !people.length ? (ru ? 'людей, которые сами ищут такую услугу' : 'people asking for this themselves') : '',
    forPeople && !groups.length ? (ru ? 'местных сообществ для поста' : 'local groups to post in') : '',
  ].filter(Boolean)
  if (missing.length) lines.push(`${ru ? 'Не нашлось' : 'Not found'}: ${missing.join(ru ? ' и ' : ' or ')}.`)
  // where they ask instead: inside the chats and groups, which only members read (t.me/s previews and searches show a
  // channel's news, not its chat's questions: tried on Krasnodar's channels 12-24)
  if (forPeople && !people.length && groups.length)
    lines.push(ru ? 'Люди спрашивают внутри этих чатов и групп: вступите в них и отвечайте на вопросы.' : 'People ask inside these groups and chats: join them and answer the questions.')
  // the order boards of the trade, named from what the app knows (not when only groups were asked for)
  const boards = forPeople && run.profile && !asksGroupsOnly(run.brief.description) ? boardsLine(run.brief.description, run.profile.areas, ru) : ''
  if (boards) lines.push(boards)
  return lines.join('\n')
}
