import { describe, expect, it } from 'vitest'
import { jobAd, plausibleName } from './pipeline'

describe('a name that says the model found none (it7 12-25: a lead "N/A" from nhs.uk\'s common cold page)', () => {
  it('is no name', () => {
    expect(plausibleName('N/A', 'Common cold - NHS. N/A')).toBe(false)
    expect(plausibleName('Unknown', 'Unknown')).toBe(false)
    expect(plausibleName('не указано', 'не указано')).toBe(false)
    expect(plausibleName('Origin Oliva', 'Origin Oliva, olive oil exporter')).toBe(true)
  })
})

describe('a job ad is no business (it7 12-25: a recruiter\'s Property Manager ad as a handyman\'s partner)', () => {
  it('by its board, or by a jobs address with a jobs title', () => {
    expect(jobAd('https://jobmove.com/jobs/property-manager-hireful-1240996', 'Property Manager at hireful - Job Expired | jobmove')).toBe(true)
    expect(jobAd('https://it-manager-jobs.com/jobs/hireful/property-manager-23wH', 'Role closed — Property Manager at hireful. · ITManagerJobs')).toBe(true)
    expect(jobAd('https://uk.indeed.com/cmp/Hireful/salaries', 'hireful Property Manager salaries')).toBe(true)
    expect(jobAd('https://kazan.hh.ru/vacancy/123', 'Вакансия уборщица')).toBe(true)
    expect(jobAd('https://lpmproperties.co.uk/', 'LPM Property Management Leeds')).toBe(false)
    expect(jobAd('https://www.homebirdproperty.com/flexible-furnished-short-term-rentals-in-leeds', 'Short term rentals in Leeds')).toBe(false)
  })
})

