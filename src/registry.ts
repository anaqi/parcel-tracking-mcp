import { browserCarriers } from './carriers/browser.js'
import { httpCarriers } from './carriers/http.js'
import type { Carrier, TrackResult } from './types.js'
import { result } from './util.js'

export const carriers: Carrier[] = [...httpCarriers, ...browserCarriers].sort((a, b) => a.name.localeCompare(b.name))

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

export const normalizeNumber = (n: string) => n.replace(/[\s-]/g, '').toUpperCase()

export function findCarrier(name: string): Carrier {
  const k = key(name)
  const hit =
    carriers.find(c => key(c.id) === k || key(c.name) === k || c.aliases.some(a => key(a) === k)) ||
    carriers.find(c => key(c.name).includes(k) || c.aliases.some(a => key(a).includes(k) || k.includes(key(a))))
  if (!hit) throw new Error(`Unknown carrier "${name}". Supported: ${carriers.map(c => c.name).join(', ')}`)
  return hit
}

/** Carriers whose number format matches, fast (plain HTTP) ones first. */
export function candidates(n: string): Carrier[] {
  return carriers.filter(c => c.detect?.(n)).sort((a, b) => Number(a.browser) - Number(b.browser))
}

export async function track(number: string, carrierName?: string): Promise<TrackResult & { triedCarriers?: string[] }> {
  const n = normalizeNumber(number)
  if (!/^[A-Z0-9]{6,40}$/.test(n)) throw new Error(`"${number}" does not look like a tracking number`)
  if (carrierName) return findCarrier(carrierName).track(n)

  const list = candidates(n)
  if (!list.length)
    throw new Error(
      `Could not tell the carrier from "${number}". Pass carrier as one of: ${carriers.map(c => c.name).join(', ')}`
    )
  const tried: string[] = []
  let last: TrackResult | null = null
  const errors: string[] = []
  for (const c of list) {
    tried.push(c.name)
    try {
      const r = await c.track(n)
      if (r.found) return list.length > 1 ? { ...r, triedCarriers: tried } : r
      last = r
    } catch (e: any) {
      errors.push(`${c.name}: ${e?.message || e}`)
    }
  }
  const many = tried.length > 1 ? { triedCarriers: tried } : {}
  if (last) return { ...last, ...many, ...(errors.length ? { note: errors.join(' | ') } : {}) }
  const fallback = list[0]
  return {
    ...result(fallback, n, fallback.browser ? 'browser' : 'api', { found: false, note: errors.join(' | ') }),
    ...many,
  }
}
