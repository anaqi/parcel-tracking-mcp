export type Status = 'pre_transit' | 'in_transit' | 'out_for_delivery' | 'delivered' | 'exception' | 'returned' | 'not_found' | 'unknown'

export interface TrackEvent {
  /** ISO 8601 when the carrier gives a time zone, otherwise the carrier's local time as given (see timeNote). */
  time: string | null
  description: string
  location: string | null
  status: Status
}

export interface TrackResult {
  carrier: string
  carrierName: string
  trackingNumber: string
  found: boolean
  status: Status
  statusText: string | null
  delivered: boolean
  deliveredAt: string | null
  estimatedDelivery: string | null
  signedBy: string | null
  service: string | null
  origin: string | null
  destination: string | null
  events: TrackEvent[]
  /** Carrier's own tracking page for this number. */
  url: string
  /** "api" = carrier's public data feed, "page" = carrier's web page, "browser" = carrier's page in a real browser. */
  source: 'api' | 'page' | 'browser'
  timeNote?: string
  note?: string
}

export interface Carrier {
  id: string
  name: string
  aliases: string[]
  /** Likely-match test on a normalized (upper-case, no spaces) number. */
  detect?: (n: string) => boolean
  /** Does this carrier need the browser (slower)? Used to try fast carriers first when auto-detecting. */
  browser: boolean
  url: (n: string) => string
  track: (n: string) => Promise<TrackResult>
}
