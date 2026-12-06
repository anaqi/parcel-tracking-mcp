// Carriers whose tracking data is only served to a real browser on their own site (bot protection, signed requests
// or a Cloudflare checkbox). Each opens the carrier's page and reads the data request the page itself makes.
import { BlockedError, captureResponse, clickTurnstile, pageText } from '../browser.js'
import { CAPTURE_TIMEOUT_MS } from '../config.js'
import type { Carrier, TrackEvent, TrackResult } from '../types.js'
import { classify, clean, event, genericEvents, iso, parseJson, result } from '../util.js'

const enc = encodeURIComponent
const NOT_FOUND_TEXT = /not found|no (results|information|record|item)|invalid|unable to (find|locate)|could not be found|cannot find|does not exist|check the number|didn.?t find|can.?t (find|locate)/i

/** Run a capture; if the page clearly says "not found", return a not-found result instead of an error. */
async function tryCapture(c: Carrier, n: string, run: () => Promise<TrackResult>): Promise<TrackResult> {
  try {
    return await run()
  } catch (e: any) {
    if (e instanceof BlockedError && NOT_FOUND_TEXT.test(e.message)) return result(c, n, 'browser', { found: false })
    throw e
  }
}

export const canadaPost: Carrier = {
  id: 'canada-post',
  name: 'Canada Post',
  aliases: ['canada post', 'canadapost', 'postes canada', 'cp'],
  browser: true,
  detect: n => /^\d{16}$/.test(n) || /^[A-Z]{2}\d{9}CA$/.test(n),
  url: n => `https://www.canadapost-postescanada.ca/track-reperage/en#/details/${enc(n)}`,
  track(n) {
    return cpLookup(this, n, CAPTURE_TIMEOUT_MS)
  },
}

async function cpLookup(c: Carrier, n: string, timeoutMs: number): Promise<TrackResult> {
  return tryCapture(c, n, async () => {
    // The page first asks for a summary (package?pins=N): an error there (e.g. "No PIN History") means not found, so
    // stop early; otherwise wait for the detail call that carries the events.
    const isDetail = (u: string) => /\/rs\/track\/json\/package\/[^/]+\/detail/.test(u)
    const { body } = await captureResponse(
      c.name,
      c.url(n),
      r => isDetail(r.url()) || /\/rs\/track\/json\/package\?pins=/.test(r.url()),
      undefined,
      (b, r) => isDetail(r.url()) || /"error"\s*:/.test(b) || !/"pin"\s*:/.test(b),
      timeoutMs
    )
    const d = parseJson(c.name, body)
    if (!d?.pin) return result(c, n, 'browser', { found: false })
    const dt = (x: any) => (x?.date ? iso(`${x.date} ${x.time || '00:00:00'}`, x.zoneOffset) : null)
    const events: TrackEvent[] = (d.events || []).map((e: any) => {
      const loc = [e.locationAddr?.city, e.locationAddr?.regionCd].filter(Boolean).join(', ')
      const ev = event(dt(e.datetime), e.descEn, loc || null)
      if (e.type === 'Delivered') ev.status = 'delivered'
      return ev
    })
    return result(c, n, 'browser', {
      events,
      delivered: !!d.delivered,
      statusText: d.status,
      status: d.delivered ? 'delivered' : undefined,
      deliveredAt: d.actualDlvryDate || null,
      estimatedDelivery: d.expectedDlvryDateTime?.revisedDate || d.expectedDlvryDateTime?.dlvryDate || null,
      service: d.productNmEn,
    })
  })
}

export const dhl: Carrier = {
  id: 'dhl',
  name: 'DHL Express',
  aliases: ['dhl', 'dhl express'],
  browser: true,
  detect: n => /^\d{10}$/.test(n) || /^(JJD|JD)\d{10,}$/.test(n),
  url: n => `https://www.dhl.com/ca-en/home/tracking/tracking-express.html?submit=1&tracking-id=${enc(n)}`,
  track(n) {
    return tryCapture(this, n, async () => {
      const { body } = await captureResponse(this.name, this.url(n), r => /\/utapi\?/.test(r.url()))
      const j = parseJson(this.name, body)
      const s = (j?.shipments || []).find((x: any) => String(x.id).toUpperCase() === n) || j?.shipments?.[0]
      if (!s) return result(this, n, 'browser', { found: false })
      const loc = (x: any) => clean(x?.location?.address?.addressLocality)
      const events: TrackEvent[] = (s.events || []).map((e: any) => event(iso(e.timestamp), e.description || e.status, loc(e), e.statusCode))
      return result(this, n, 'browser', {
        events,
        statusText: s.status?.description || s.status?.status,
        status: classify(s.status?.statusCode),
        estimatedDelivery: s.estimatedTimeOfDelivery || null,
        service: s.details?.product?.productName || s.service,
        origin: clean(s.origin?.address?.addressLocality) || clean(s.origin?.address?.countryCode),
        destination: clean(s.destination?.address?.addressLocality) || clean(s.destination?.address?.countryCode),
        signedBy: s.details?.proofOfDelivery?.signed?.name || null,
      })
    })
  },
}

export const purolator: Carrier = {
  id: 'purolator',
  name: 'Purolator',
  aliases: ['purolator', 'purolator express'],
  browser: true,
  detect: n => /^\d{12}$/.test(n) || /^[A-Z]{3}\d{9}$/.test(n),
  url: n => `https://www.purolator.com/en/shipping/tracker?pins=${enc(n)}`,
  track(n) {
    return tryCapture(this, n, async () => {
      const { body } = await captureResponse(this.name, this.url(n), r => /public-tracking\.purolator\.com\/tracking\/data/.test(r.url()))
      const j = parseJson(this.name, body)
      const sr = j?.searchResult?.[0]
      if (!sr || /not found/i.test(sr.status) || !(j.shipment || []).length) return result(this, n, 'browser', { found: false })
      const ship = j.shipment[sr.shipmentIndex ?? 0] || j.shipment[0]
      return result(this, n, 'browser', {
        found: true,
        events: genericEvents(ship),
        statusText: clean(ship.status || ship.statusDescription || sr.status),
        estimatedDelivery: clean(ship.estimatedDeliveryDate || ship.expectedDeliveryDate),
        signedBy: clean(ship.signedBy || ship.signature),
        timeNote: 'Event format inferred; times as given by the carrier.',
      })
    })
  },
}

export const fedex: Carrier = {
  id: 'fedex',
  name: 'FedEx',
  aliases: ['fedex', 'fed ex', 'federal express'],
  browser: true,
  // 22-digit numbers starting 92-95 are USPS (IMpb), not FedEx
  detect: n => /^(\d{12}|\d{15}|\d{20}|\d{22})$/.test(n) && !/^9[2-5]\d{20}$/.test(n),
  url: n => `https://www.fedex.com/fedextrack/?trknbr=${enc(n)}`,
  track(n) {
    return tryCapture(this, n, async () => {
      const { body } = await captureResponse(this.name, this.url(n), r => /api\.fedex\.com\/track\/v2\/shipments/.test(r.url()) && r.request().method() === 'POST')
      const p = parseJson(this.name, body)?.output?.packages?.[0]
      if (!p || (p.errorList || []).some((e: any) => e?.code && e.code !== '0') || (!p.keyStatus && !(p.scanEventList || []).length))
        return result(this, n, 'browser', { found: false })
      const addr = (a: any) => [a?.city, a?.stateOrProvinceCode, a?.countryCode].filter(Boolean).join(', ') || null
      const events: TrackEvent[] = (p.scanEventList || []).map((e: any) => {
        const ev = event(iso(`${e.date} ${e.time}`, e.gmtOffset), [e.status, e.scanDetails].filter(Boolean).join(' - '), e.scanLocation, e.statusCD)
        if (e.delivered) ev.status = 'delivered'
        else if (e.exception || e.delException) ev.status = 'exception'
        return ev
      })
      return result(this, n, 'browser', {
        events,
        statusText: clean(p.statusWithDetails) || clean(p.keyStatus),
        status: p.delivered ? 'delivered' : classify(p.keyStatus, p.keyStatusCD),
        delivered: !!p.delivered,
        deliveredAt: clean(p.actDeliveryDt),
        estimatedDelivery: clean(p.estDeliveryDt),
        signedBy: clean(p.receivedByNm),
        service: clean(p.trackingCarrierDesc),
        origin: addr(p.shipperAddress),
        destination: addr(p.recipientAddress),
      })
    })
  },
}

export const ups: Carrier = {
  id: 'ups',
  name: 'UPS',
  aliases: ['ups', 'united parcel service'],
  browser: true,
  detect: n => /^1Z[0-9A-Z]{16}$/.test(n),
  url: n => `https://www.ups.com/track?loc=en_CA&tracknum=${enc(n)}`,
  track(n) {
    return tryCapture(this, n, async () => {
      const { body } = await captureResponse(this.name, this.url(n), r => /\/track\/api\/Track\/GetStatus/i.test(r.url()))
      const d = parseJson(this.name, body)?.trackDetails?.[0]
      if (!d || d.errorCode) return result(this, n, 'browser', { found: false })
      const usDate = (date: string, time?: string) => {
        const m = String(date || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
        return m ? `${m[3]}-${m[1]}-${m[2]}${time ? ` ${time}` : ''}` : clean(`${date || ''} ${time || ''}`)
      }
      const events: TrackEvent[] = (d.shipmentProgressActivities || [])
        .filter((a: any) => a.activityScan || a.milestoneName)
        .map((a: any) => event(usDate(a.date, a.time), a.activityScan || a.milestoneName?.name, a.location))
      return result(this, n, 'browser', {
        events,
        statusText: clean(d.packageStatus),
        status: classify(d.packageStatus, d.packageStatusType),
        estimatedDelivery: clean(d.scheduledDeliveryDate) ? usDate(d.scheduledDeliveryDate) : null,
        deliveredAt: clean(d.deliveredDate) ? usDate(d.deliveredDate, d.deliveredTime) : null,
        signedBy: clean(d.receivedBy),
        service: clean(d.additionalInformation?.serviceInformation?.serviceName),
        timeNote: 'Times are the local time at each scan, as UPS shows them.',
      })
    })
  },
}

export const landmark: Carrier = {
  id: 'landmark',
  name: 'Landmark Global',
  aliases: ['landmark', 'landmark global'],
  browser: true,
  detect: n => /^LTN[A-Z0-9]{6,}$/.test(n),
  url: n => `https://track.landmarkglobal.com/?trck=${enc(n)}`,
  async track(n) {
    const text = await pageText(this.name, this.url(n), t => /updated:|delivered|in transit|not found|no results/i.test(t))
    if (NOT_FOUND_TEXT.test(text) && !/updated:/i.test(text)) return result(this, n, 'browser', { found: false })
    // Event blocks read "Description / Location / Weekday, Mon D, h:mm AM" in the rendered page.
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean)
    const DATE = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*, [A-Z][a-z]{2} \d{1,2}(, \d{4})?, \d{1,2}:\d{2} ?(AM|PM)/i
    const events: TrackEvent[] = []
    lines.forEach((l, i) => {
      if (!DATE.test(l) || i < 1) return
      const desc = lines[i - 2] && !DATE.test(lines[i - 2]) ? lines[i - 2] : lines[i - 1]
      const loc = desc === lines[i - 1] ? null : lines[i - 1]
      events.push(event(l, desc, loc))
    })
    const partner = text.match(/DELIVERY PARTNER\s*\n?\s*([^\n]+)/i)?.[1]
    const to = text.match(/SHIPPING TO\s*\n?\s*([^\n]+)/i)?.[1]
    return result(this, n, 'browser', {
      found: events.length > 0 || /updated:/i.test(text),
      events,
      destination: to || null,
      note: partner ? `Final delivery by ${clean(partner)}; track there for doorstep detail.` : undefined,
      timeNote: 'Times as shown on the Landmark page (it labels them UTC).',
    })
  },
}

export const emile: Carrier = {
  id: 'emile',
  name: 'eMile',
  aliases: ['emile', 'e-mile', 'emile express'],
  browser: true,
  detect: n => /^EM\d{12}CA$/.test(n),
  url: n => `https://www.emileps.com/tracking?tracking=${enc(n)}`,
  track(n) {
    return tryCapture(this, n, async () => {
      const { body } = await captureResponse(
        this.name,
        this.url(n),
        r => /emileps\.com\/api\/track/.test(r.url()) && r.request().method() === 'POST',
        async page => {
          // The site asks for a Cloudflare "Verify you are human" check before it will look up a number.
          await clickTurnstile(page, /^\s*track\s*$/)
          await new Promise(r => setTimeout(r, 5000))
          await page.evaluate(() =>
            ([...document.querySelectorAll('button')].find(b => /^\s*track\s*$/i.test(b.innerText)) as HTMLButtonElement | undefined)?.click()
          )
        }
      )
      const d = parseJson(this.name, body)?.data?.[0]
      if (!d || d.errorMessage || !(d.trackInfos || []).length) return result(this, n, 'browser', { found: false })
      const events: TrackEvent[] = d.trackInfos.map((t: any) => event(iso(t.date, t.timeZone), t.statusDesc, [t.remark || t.city, t.province].filter(Boolean).join(', ') || null))
      return result(this, n, 'browser', { events, destination: clean(d.recipientCountry) })
    })
  },
}

export const asendia: Carrier = {
  id: 'asendia',
  name: 'Asendia',
  aliases: ['asendia'],
  browser: true,
  url: n => `https://track.asendia.com/track/${enc(n)}`,
  track(n) {
    return tryCapture(this, n, async () => {
      const { body } = await captureResponse(
        this.name,
        'https://track.asendia.com/track',
        r => /track\.asendia\.com\/api\//.test(r.url()) && !/auth|config|locales|branded-url/.test(r.url()),
        async page => {
          await new Promise(r => setTimeout(r, 3000))
          const input = await page.evaluateHandle(
            () => [...document.querySelectorAll('input, textarea')].find(x => (x as HTMLElement).offsetParent && !['checkbox', 'password', 'email', 'hidden'].includes((x as HTMLInputElement).type)) || null
          )
          const el = input.asElement() as any
          if (el) {
            await el.click({ clickCount: 3 })
            await el.type(n, { delay: 50 })
          }
          await clickTurnstile(page, /track/)
          await new Promise(r => setTimeout(r, 5000))
          await page.keyboard.press('Enter')
        }
      )
      const j = parseJson(this.name, body)
      const events = genericEvents(j)
      return result(this, n, 'browser', { found: events.length > 0, events, timeNote: 'Event format inferred.' })
    })
  },
}

/** USPS blocks automated lookups; parcels to Canada are handed to Canada Post and can usually be tracked there. */
export const usps: Carrier = {
  id: 'usps',
  name: 'USPS',
  aliases: ['usps', 'us postal service', 'united states postal service'],
  browser: true,
  detect: n => /^9[1-5]\d{18,20}$/.test(n) || /^[A-Z]{2}\d{9}US$/.test(n),
  url: n => `https://tools.usps.com/go/TrackConfirmAction?tLabels=${enc(n)}`,
  async track(n) {
    const viaCp = await cpLookup(canadaPost, n, 8000).catch(() => null)
    if (viaCp?.found)
      return {
        ...viaCp,
        carrier: this.id,
        carrierName: this.name,
        url: this.url(n),
        note: 'Tracked on Canada Post: USPS hands parcels bound for Canada to Canada Post. USPS\'s own site blocks automated lookups.',
      }
    return result(this, n, 'page', {
      found: false,
      note: 'USPS\'s website blocks automated lookups and Canada Post has no record of this number. Open the USPS link to check it.',
    })
  },
}

export const browserCarriers = [canadaPost, dhl, purolator, fedex, ups, landmark, emile, asendia, usps]
