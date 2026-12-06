import { HTTP_TIMEOUT_MS, HTTP_USER_AGENT } from './config.js'
import type { Carrier, Status, TrackEvent, TrackResult } from './types.js'

export const clean = (s: unknown): string | null => {
  if (s === null || s === undefined) return null
  const t = String(s).replace(/\s+/g, ' ').trim()
  return t && t !== '-' ? t : null
}

/** Map carrier wording to a normalized status. Order matters: the most specific checks first. */
export function classify(text: string | null | undefined, code?: string | null): Status {
  const t = `${text || ''} ${code || ''}`.toLowerCase()
  if (!t.trim()) return 'unknown'
  if (/not found|no (tracking )?(information|data|record)|invalid tracking|unable to locate|does not exist|no updates? yet/.test(t)) return 'not_found'
  if (/return(ed|ing)? to (sender|shipper)|returned/.test(t)) return 'returned'
  if (/out for delivery|with (the )?(delivery )?(driver|courier)|on (its|the) way to you|sorti pour livraison|\bod\b|\bout\b/.test(t)) return 'out_for_delivery'
  if (/deliver(ed|y completed)|\bdl\b|livr[ée]|picked up by recipient|signed for|left at/.test(t) && !/not delivered|attempt/.test(t)) return 'delivered'
  if (/exception|attempt(ed)?|fail|delay|unable|refused|damaged|held|hold|customs|address (issue|problem)|missed/.test(t)) return 'exception'
  if (/label (created|printed)|shipment (information|info)? ?(received|created)|waybill generated|information (is )?(created|received)|pre-?transit|awaiting|waiting for parcel|order (created|processed)|electronic(ally)? notif|manifest|pending/.test(t)) return 'pre_transit'
  if (/transit|arriv|depart|process|scan|received|picked up|accepted|sort|hub|facility|station|assigned|in progress|shipped|en route|on the way|moving/.test(t)) return 'in_transit'
  return 'unknown'
}

/** "2026-07-04 14:02:38" + offset/zone → ISO string when possible, else the input trimmed. */
export function iso(date: string | null | undefined, offset?: string | null): string | null {
  const d = clean(date)
  if (!d) return null
  const m = d.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/)
  if (!m) return d
  const time = m[2].length === 5 ? `${m[2]}:00` : m[2]
  let zone = m[4] || clean(offset)?.replace(/^GMT/i, '') || ''
  if (/^[+-]\d{4}$/.test(zone)) zone = `${zone.slice(0, 3)}:${zone.slice(3)}`
  if (zone && !/^(Z|[+-]\d{2}:\d{2})$/.test(zone)) zone = ''
  return `${m[1]}T${time}${zone}`
}

export function result(carrier: Pick<Carrier, 'id' | 'name' | 'url'>, n: string, src: TrackResult['source'], p: Partial<TrackResult>): TrackResult {
  const events = (p.events || []).filter(e => e.description || e.time)
  // newest first
  events.sort((a, b) => (b.time || '').localeCompare(a.time || ''))
  const latest = events[0]
  const found = p.found ?? events.length > 0
  let status: Status = p.status || (latest ? latest.status : found ? 'unknown' : 'not_found')
  if (!found) status = 'not_found'
  if (status === 'unknown' && latest) status = latest.status
  const delivered = p.delivered ?? status === 'delivered'
  return {
    carrier: carrier.id,
    carrierName: carrier.name,
    trackingNumber: n,
    found,
    status,
    statusText: clean(p.statusText) || latest?.description || null,
    delivered,
    deliveredAt: p.deliveredAt ?? (delivered ? events.find(e => e.status === 'delivered')?.time || latest?.time || null : null),
    estimatedDelivery: clean(p.estimatedDelivery),
    signedBy: clean(p.signedBy),
    service: clean(p.service),
    origin: clean(p.origin),
    destination: clean(p.destination),
    events,
    url: carrier.url(n),
    source: src,
    ...(p.timeNote ? { timeNote: p.timeNote } : {}),
    ...(p.note ? { note: p.note } : {}),
  }
}

export function event(time: string | null, description: unknown, location: unknown, code?: string | null): TrackEvent {
  const d = clean(description) || ''
  return { time, description: d, location: clean(location), status: classify(d, code) }
}

export async function http(url: string, init: RequestInit & { json?: unknown } = {}): Promise<{ status: number; text: string }> {
  const headers: Record<string, string> = {
    'user-agent': HTTP_USER_AGENT,
    accept: 'application/json, text/plain, */*',
    'accept-language': 'en-CA,en;q=0.9',
    ...((init.headers as Record<string, string>) || {}),
  }
  let body = init.body
  if (init.json !== undefined) {
    body = JSON.stringify(init.json)
    headers['content-type'] = 'application/json'
  }
  const r = await fetch(url, { ...init, body, headers, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) })
  return { status: r.status, text: await r.text() }
}

export function parseJson(carrier: string, text: string): any {
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${carrier} returned an unexpected response (not JSON)`)
  }
}

/** HTML → rows of cell texts for every <tr>. */
export function htmlRows(html: string): string[][] {
  const rows: string[][] = []
  for (const tr of html.match(/<tr[\s\S]*?<\/tr>/gi) || []) {
    const cells = (tr.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi) || []).map(c =>
      decode(c.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
    )
    if (cells.length) rows.push(cells)
  }
  return rows
}

export const decode = (s: string) =>
  s
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')

const DATEISH = /\b(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2})/i

/**
 * Fallback for carriers whose event format is not known in advance: find the largest array of objects that have a
 * date/time-like field and a description-like field, anywhere in the JSON.
 */
export function genericEvents(json: unknown): TrackEvent[] {
  let best: any[] = []
  const walk = (o: any, depth: number) => {
    if (!o || depth > 8) return
    if (Array.isArray(o)) {
      if (o.length > best.length && o.every(x => x && typeof x === 'object' && !Array.isArray(x)) && o.some(x => timeKey(x) && descKey(x))) best = o
      o.forEach(x => walk(x, depth + 1))
    } else if (typeof o === 'object') Object.values(o).forEach(v => walk(v, depth + 1))
  }
  walk(json, 0)
  return best.map(x => {
    const tk = timeKey(x)
    const dk = descKey(x)
    const lk = Object.keys(x).find(k => /locat|city|place|address|area|site/i.test(k) && typeof x[k] === 'string')
    return event(tk ? iso(String(x[tk])) : null, dk ? x[dk] : '', lk ? x[lk] : null)
  })
}
const timeKey = (x: any) =>
  Object.keys(x).find(k => /date|time|timestamp/i.test(k) && (typeof x[k] === 'string' || typeof x[k] === 'number') && DATEISH.test(String(x[k]))) ||
  Object.keys(x).find(k => /^(time|date|timestamp|tkDate|eventTime)$/i.test(k))
const descKey = (x: any) =>
  Object.keys(x).find(k => /desc|status|event|info|activity|remark|message|detail|text/i.test(k) && typeof x[k] === 'string' && x[k].trim().length > 2)
