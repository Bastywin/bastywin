import { leadRows, leadsCsv } from '../agents/leads/csv'
import type { Lead } from '../agents/leads/types'
import type { Draft, DraftJob } from './types'
import { withSignature } from './writer'
import { makeXlsx, saveExport, toCsv } from './xlsx'

/**
 * Exports (owner 12-22): leads and the messages to them, as CSV (mail-merge tools, CRMs such as Zoho or Brevo)
 * and as an Excel workbook. Messages carry the signature as the person set it in the card.
 */

export function draftRows(drafts: Draft[], job: DraftJob, leads: Lead[]): string[][] {
  const byKey = new Map(leads.map((l) => [l.key, l]))
  const header = ['Name', 'Kind', 'Channel', 'To', 'Subject or title', 'Message', 'Built on', 'Lead page', 'Fit', 'Location', 'Language', 'Check']
  const rows = drafts
    .filter((d) => d.body)
    .map((d) => {
      const l = byKey.get(d.leadKey)
      return [
        d.leadName,
        d.leadKind,
        d.channel,
        d.to,
        d.subject,
        withSignature(d.body, job.signature),
        d.hook,
        d.source,
        l ? String(l.fit) : '',
        l?.location ?? '',
        d.language,
        (d.problems ?? []).join('; '),
      ]
    })
  return [header, ...rows]
}

const day = (t: number) => new Date(t).toISOString().slice(0, 10)

export async function exportLeads(leads: Lead[], createdAt: number, format: 'csv' | 'xlsx') {
  const name = `leads-${day(createdAt)}.${format}`
  return saveExport(name, format === 'csv' ? leadsCsv(leads) : makeXlsx([{ name: 'Leads', rows: leadRows(leads) }]))
}

export async function exportDrafts(drafts: Draft[], job: DraftJob, leads: Lead[], format: 'csv' | 'xlsx') {
  const name = `messages-${day(job.createdAt)}.${format}`
  const rows = draftRows(drafts, job, leads)
  return saveExport(name, format === 'csv' ? toCsv(rows) : makeXlsx([{ name: 'Messages', rows }, { name: 'Leads', rows: leadRows(leads) }]))
}
