// Command-line check: node build/smoke.js <number> [carrier]
import { shutdown } from './browser.js'
import { track } from './registry.js'

const [number, carrier] = process.argv.slice(2)
if (!number) {
  console.error('usage: node build/smoke.js <tracking number> [carrier]')
  process.exit(2)
}
try {
  const t0 = Date.now()
  const r = await track(number, carrier)
  console.log(JSON.stringify({ ...r, events: r.events.slice(0, 5), eventCount: r.events.length, ms: Date.now() - t0 }, null, 2))
} catch (e: any) {
  console.error('error:', e?.message || e)
  process.exitCode = 1
} finally {
  await shutdown()
}
