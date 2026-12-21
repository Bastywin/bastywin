import type { Contact, Lead } from './types'

/** Leads as CSV (UTF-8 with BOM so Excel opens Cyrillic correctly), best fit first. One row per lead. */
export function leadsCsv(leads: Lead[]): string {
  const join = (cs: Contact[], type: Contact['type']) =>
    cs
      .filter((c) => c.type === type)
      .map((c) => (c.confidence === 'page' ? c.value : `${c.value} (${c.confidence})`))
      .join('; ')
  const header = ['Fit', 'Name', 'Kind', 'What', 'Location', 'Why', 'Why now', 'Website', 'Emails', 'Phones', 'LinkedIn', 'Other profiles', 'People', 'Sources', 'Found by search', 'Engine', 'Found at']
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
      l.sources.join(' '),
      l.query,
      l.engine ?? '',
      new Date(l.foundAt).toISOString().slice(0, 16).replace('T', ' '),
    ])
  const cell = (v: string) => (/[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  return '﻿' + [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'
}
