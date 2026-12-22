import type { Contact, Lead } from './types'

/** Leads as rows for CSV and Excel, best fit first. One row per lead; the first row names the columns. */
export function leadRows(leads: Lead[]): string[][] {
  const join = (cs: Contact[], type: Contact['type']) =>
    cs
      .filter((c) => c.type === type)
      .map((c) => (c.confidence === 'page' ? c.value : `${c.value} (${c.confidence})`))
      .join('; ')
  const header = [
    'Fit', 'Name', 'Kind', 'What', 'Location', 'Why', 'Why now', 'Link', 'Emails', 'Phones', 'LinkedIn', 'Other profiles',
    'People', 'Members', 'Their words', 'Sources', 'Found by search', 'Engine', 'Found at',
  ]
  const rows = [...leads]
    .sort((a, b) => b.fit - a.fit)
    .map((l) => [
      String(l.fit),
      l.name,
      l.kind,
      l.what,
      l.location,
      l.why,
      l.whyNow ?? '',
      l.url,
      join(l.contacts, 'email'),
      join(l.contacts, 'phone'),
      join(l.contacts, 'linkedin'),
      l.contacts
        .filter((c) => !['email', 'phone', 'linkedin'].includes(c.type))
        .map((c) => c.value)
        .join('; '),
      l.people.map((p) => (p.role ? `${p.name} (${p.role})` : p.name)).join('; '),
      l.members ?? '',
      (l.excerpt ?? '').slice(0, 600),
      l.sources.join(' '),
      l.query,
      l.engine ?? '',
      new Date(l.foundAt).toISOString().slice(0, 16).replace('T', ' '),
    ])
  return [header, ...rows]
}

/** Leads as CSV (UTF-8 with BOM so Excel opens Cyrillic correctly). */
export function leadsCsv(leads: Lead[]): string {
  const cell = (v: string) => (/[",\n;\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  return '\uFEFF' + leadRows(leads).map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'
}
