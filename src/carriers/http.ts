// Carriers whose public tracking pages load their data from an endpoint that answers plain HTTPS requests.
import type { Carrier, TrackEvent } from '../types.js'
import { classify, clean, decode, event, genericEvents, htmlRows, http, iso, parseJson, result } from '../util.js'

const enc = encodeURIComponent

export const cainiao: Carrier = {
  id: 'cainiao',
  name: 'Cainiao',
  aliases: ['cainiao', 'aliexpress'],
  browser: false,
  detect: n => /^LP\d{14}$/.test(n) || /^CN[A-Z0-9]{12,}$/.test(n),
  url: n => `https://global.cainiao.com/newDetail.htm?mailNoList=${enc(n)}`,
  async track(n) {
    const r = await http(`https://global.cainiao.com/global/detail.json?mailNos=${enc(n)}&lang=en-US&language=en-US`)
    const m = parseJson(this.name, r.text)?.module?.[0] || {}
    const list: any[] = m.detailList || []
    const events: TrackEvent[] = list.map(d =>
      event(iso(d.timeStr, d.timeZone) || (d.time ? new Date(d.time).toISOString() : null), d.standerdDesc || d.desc, d.group?.nodeDesc || null, d.actionCode)
    )
    return result(this, n, 'api', { events, statusText: clean(m.statusDesc), destination: clean(m.destCountry) })
  },
}

export const fourPx: Carrier = {
  id: '4px',
  name: '4PX',
  aliases: ['4px', 'four px'],
  browser: false,
  detect: n => /^4PX[A-Z0-9]{8,}$/.test(n),
  url: n => `https://track.4px.com/#/result/0/${enc(n)}`,
  async track(n) {
    const r = await http('https://track.4px.com/track/v2/front/listTrackV3', {
      method: 'POST',
      json: { queryCodes: [n], language: 'en-us', translateLanguage: '' },
    })
    const d = parseJson(this.name, r.text)?.data?.[0] || {}
    const tracks: any[] = d.tracks || []
    const events: TrackEvent[] = tracks.length
      ? tracks.map(t => event(iso(t.tkDate, t.tkTimeZone || t.timeZone), t.tkDesc, t.tkLocation, t.tkCode))
      : genericEvents(d)
    return result(this, n, 'api', {
      events,
      origin: d.ctStartName && d.ctStartName !== '未知' ? d.ctStartName : null,
      destination: d.ctEndName && d.ctEndName !== '未知' ? d.ctEndName : null,
    })
  },
}

/** UniUni's tracking page calls this endpoint with a public key embedded in the page; override if it changes. */
const UNIUNI_KEY = process.env.UNIUNI_TRACKING_KEY || 'SMq45nJhQuNR3WHsJA6N'
export const uniuni: Carrier = {
  id: 'uniuni',
  name: 'UniUni',
  aliases: ['uniuni', 'uni uni', 'uniexpress'],
  browser: false,
  detect: n => /^(UUS|UUSC|JY)[A-Z0-9]{8,}$/.test(n),
  url: n => `https://www.uniuni.com/tracking/#tracking-detail?no=${enc(n)}`,
  async track(n) {
    const r = await http(`https://tracking-service-api.uniuni.ca/tracking/trackinguniuninew?id=${enc(n)}&key=${UNIUNI_KEY}&source=web`)
    const data = parseJson(this.name, r.text)?.data || {}
    const t = (data.valid_tno || [])[0]
    if (!t) return result(this, n, 'api', { found: false })
    const events: TrackEvent[] = (t.spath_list || []).map((p: any) => {
      const e = event(iso(p.dateTime?.localTime, p.dateTime?.timezone), p.pathInfo, clean(p.pathAddress) || clean(p.city))
      if (p.state === 203) e.status = 'delivered'
      return e
    })
    return result(this, n, 'api', { events, delivered: t.state === 203 || undefined })
  },
}

export const intelcom: Carrier = {
  id: 'intelcom',
  name: 'Intelcom (Dragonfly)',
  aliases: ['intelcom', 'dragonfly', 'dragonfly shipping'],
  browser: false,
  detect: n => /^(INTLCM|AECA|DFCA)[A-Z0-9]{6,}$/.test(n),
  url: n => `https://dragonflyshipping.ca/en/track-your-package/?tracking-id=${enc(n)}`,
  async track(n) {
    const r = await http(`https://dragonflyshipping.ca/cfworker/v3/tracking/${enc(n)}/`)
    const j = parseJson(this.name, r.text)
    const res = j?.data?.result
    if (!j?.success || !res) return result(this, n, 'api', { found: false })
    const events = genericEvents(res)
    return result(this, n, 'api', {
      found: true,
      events,
      statusText: clean(res.status?.description || res.statusDescription || res.status),
      estimatedDelivery: clean(res.estimatedDeliveryDate || res.eta),
      timeNote: 'Event format inferred; times as given by the carrier.',
    })
  },
}

export const appleExpress: Carrier = {
  id: 'apple-express',
  name: 'Apple Express',
  aliases: ['apple express', 'appleexpress', 'apple'],
  browser: false,
  detect: n => /^\d{8}$/.test(n) || /^\d{13}$/.test(n),
  url: n => `https://track.appleexpress.com/en-US/orderNumber/${enc(n)}`,
  async track(n) {
    const r = await http(`https://trackapi.appleexpress.com/api/track/order/${enc(n)}/language/en-US`)
    if (r.status === 404 || !r.text.trim()) return result(this, n, 'api', { found: false })
    const j = parseJson(this.name, r.text)
    const o = j?.orderDetails
    if (!o) return result(this, n, 'api', { found: false })
    const events: TrackEvent[] = (j.statusDetails || []).map((s: any) => event(iso(s.generatedAt, s.generatedAtTimeZone), s.statusDescriptionOverride || s.status, s.location))
    return result(this, n, 'api', {
      events,
      statusText: clean(o.statusChangeText) || clean(o.currentStatus),
      status: classify(o.currentStatus),
      origin: [o.pickupCity, o.pickupProvince].filter(Boolean).join(', ') || null,
      destination: [o.deliveryCity, o.deliveryProvince].filter(Boolean).join(', ') || null,
      timeNote: 'Times are the carrier local time (Eastern) without an offset.',
    })
  },
}

export const straightship: Carrier = {
  id: 'straightship',
  name: 'Straightship',
  aliases: ['straightship', 'straight ship'],
  browser: false,
  detect: n => /^STR[A-Z0-9]{6,}$/.test(n),
  url: n => `https://straightship.com/track-your-shipment/tracking-id/${enc(n)}`,
  async track(n) {
    const r = await http(this.url(n), { headers: { accept: 'text/html' } })
    const rows = htmlRows(r.text)
    const field = (k: string) => clean(rows.find(c => c[0]?.toLowerCase() === k.toLowerCase())?.[1])
    // History rows: [timestamp (UTC), status, city]
    const events = rows
      .filter(c => c.length >= 2 && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(c[0]))
      .map(c => event(iso(c[0], 'Z'), c[1], c[2] || null))
    const statusText = field('Package Status')
    if (!events.length && !statusText) return result(this, n, 'page', { found: false })
    return result(this, n, 'page', { events, statusText, status: statusText ? classify(statusText) : undefined, found: true })
  },
}

export const canpar: Carrier = {
  id: 'canpar',
  name: 'Canpar',
  aliases: ['canpar', 'canpar express'],
  browser: false,
  detect: n => /^D\d{21}$/.test(n),
  url: n => `https://www.canpar.com/en/tracking/delivery_options.htm?barcode=${enc(n)}`,
  async track(n) {
    const r = await http(this.url(n), { headers: { accept: 'text/html' } })
    const text = decode(r.text.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ')
    if (/no (results|information)|not found|invalid/i.test(text) && !/delivered/i.test(text)) return result(this, n, 'page', { found: false })
    const DATE = /\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2},? \d{4}/i
    const events = htmlRows(r.text)
      .filter(c => c.length >= 2 && c.some(x => DATE.test(x)))
      .map(c => {
        const di = c.findIndex(x => DATE.test(x))
        const rest = c.filter((_, i) => i !== di && c[i])
        return event(clean(c[di]), rest.sort((a, b) => b.length - a.length)[0] || '', rest.length > 1 ? rest[rest.length - 1] : null)
      })
    return result(this, n, 'page', {
      events,
      timeNote: 'Parsed from the Canpar web page; times as shown there (local).',
    })
  },
}

export const httpCarriers = [cainiao, fourPx, uniuni, intelcom, appleExpress, straightship, canpar]
