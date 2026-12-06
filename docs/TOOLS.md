# parcel-tracking-mcp tool guide

For AI assistants using this server: what each tool does, its inputs and outputs, and how to use the results.

## Ground rules

- Both tools are **read-only**. They only look parcels up on the carriers' own websites.
- A lookup contacts the real carrier site: about 1 second for most carriers, 3-30 seconds for ones that need a browser
  (Canada Post, FedEx, UPS, DHL, Purolator, eMile, Landmark Global, Asendia). Look up one number at a time; do not loop
  over many numbers quickly.
- `carrier` is optional. Pass it when you know it (from the shipping email, the seller or the order page): it skips
  detection and is the most reliable.
- Tracking numbers are private to the person. Do not paste them into other services.

## `track_package`

| Input | Notes |
|---|---|
| `number` | Required. Spaces and dashes are ignored. |
| `carrier` | Optional. Name, id or alias, e.g. `"Canada Post"`, `"ups"`, `"intelcom"`, `"apple express"`. |

Returns:

| Field | Meaning |
|---|---|
| `carrier`, `carrierName` | Which carrier answered |
| `trackingNumber` | The normalized number |
| `found` | false when the carrier has no record (expired, not yet scanned, wrong number or wrong carrier) |
| `status` | `pre_transit` (label created / waiting), `in_transit`, `out_for_delivery`, `delivered`, `exception` (delay, failed attempt, customs, address problem), `returned`, `not_found`, `unknown` |
| `statusText` | The carrier's own wording, e.g. "Delivered to your community mailbox" |
| `delivered`, `deliveredAt` | Delivered flag and time |
| `estimatedDelivery` | When the carrier gives one |
| `signedBy` | Who signed, when shown |
| `service`, `origin`, `destination` | When shown |
| `events[]` | Every scan, **newest first**: `time`, `description`, `location`, `status` |
| `url` | The carrier's own tracking page for this number |
| `source` | `api` (carrier data feed), `page` (parsed web page) or `browser` (real browser) |
| `timeNote` | Present when times need a caveat (no offset, UTC, local time) |
| `note` | Extra information, e.g. why a fallback was used |
| `triedCarriers` | Present when several carriers were tried because the number format fits more than one |

Times are ISO 8601 with an offset when the carrier provides one. Some carriers give local time without an offset
(`timeNote` says so).

### Detection

The carrier is guessed from the number's format: UPS `1Z…`, Canada Post 16 digits or `AA#########CA`, FedEx 12, 15,
20 or 22 digits, Purolator 12 digits, DHL 10 digits, USPS `9…` 22 digits or `AA#########US`, eMile `EM############CA`,
Intelcom/Dragonfly `AECA…`, UniUni `UUS…`/`JY…`, Straightship `STR…`, 4PX `4PX…`, Cainiao `LP…`, Canpar `D` plus 21
digits, Landmark `LTN…`, Apple Express 8 or 13 digits. A number that fits several carriers is tried against each
(plain-HTTP carriers first) and the first one that finds it wins. Asendia is only used when named.

### Examples

*"Where is my parcel 1Z…?"* → `track_package {"number": "1Z…"}` → read `status`, `statusText`, and the first event.

*"Did my order arrive? The tracking number is …, and the seller says Straightship."* →
`track_package {"number": "…", "carrier": "Straightship"}`.

*"Is it out for delivery yet?"* → check `status === "out_for_delivery"`; otherwise report `statusText` and
`estimatedDelivery`.

### Reading the result

- `found: false` is not an error. Check the number and carrier. Very old numbers expire (carriers keep them about
  60-120 days), and brand-new ones may not be scanned yet. Suggest opening `url`.
- Marketplace orders often hand parcels between carriers, so the same number may show only part of
  the journey. A last-mile carrier may have its own number.
- An error (not a result) means the carrier's site did not return data: it may be down, slow or have changed. Say so
  and give the `url`.
- USPS parcels bound for Canada are looked up on Canada Post (`note` says so).

## `list_carriers`

| Input | Notes |
|---|---|
| `number` | Optional. Adds `likelyCarriers` for that number. |

Returns `carriers[]` (`id`, `name`, `aliases`, `needsBrowser`, `autoDetect`).
