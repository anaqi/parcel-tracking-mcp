// One long-lived Chrome on a persistent profile, shared by browser-based carriers.
//
// - rebrowser-puppeteer-core removes the CDP "Runtime.enable" leak that bot checks look for.
// - The persistent profile keeps carrier cookies between lookups, so sites see one returning browser.
// - Chrome is closed after a quiet period and relaunched on demand.

import './env.js' // sets the rebrowser patch mode before the library loads
import fs from 'fs'
import path from 'path'
import puppeteer, { type Browser, type HTTPResponse, type Page } from 'rebrowser-puppeteer-core'
import { CAPTURE_TIMEOUT_MS, CHROME_PATH, DEBUG_DIR, HEADLESS, IDLE_CLOSE_MS, NAV_TIMEOUT_MS, PROFILE_DIR } from './config.js'

let shared: Promise<Browser> | null = null
let closing: Promise<void> | null = null
let lastUsed = Date.now()
let openPages = 0
let idleTimer: NodeJS.Timeout | null = null
const LEAKED_PAGE_MS = 30 * 60 * 1000
const log = (m: string) => console.error(`[tracker] ${m}`)

function findChrome(): string {
  if (CHROME_PATH) return CHROME_PATH
  const candidates = [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ]
  const found = candidates.find(p => fs.existsSync(p))
  if (!found) throw new Error('Chrome not found. Set CHROME_PATH to a Chrome or Chromium binary.')
  return found
}

async function launchBrowser(): Promise<Browser> {
  fs.mkdirSync(PROFILE_DIR, { recursive: true, mode: 0o700 })
  for (const f of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) {
    try {
      fs.rmSync(path.join(PROFILE_DIR, f), { force: true })
    } catch {}
  }
  const browser = await puppeteer.launch({
    headless: HEADLESS,
    executablePath: findChrome(),
    userDataDir: PROFILE_DIR,
    defaultViewport: null,
    args: ['--no-sandbox', '--disable-blink-features=AutomationControlled', '--password-store=basic', '--window-size=1366,900'],
    ignoreDefaultArgs: ['--enable-automation'],
  })
  browser.on('disconnected', () => {
    if (closing) return
    shared = null
    openPages = 0
    log('Chrome disconnected; it will relaunch on the next request')
  })
  return browser
}

async function closeShared(reason: string) {
  const pending = shared
  if (!pending) return
  shared = null
  openPages = 0
  closing = (async () => {
    try {
      await (await pending).close()
      log(`Closed Chrome (${reason})`)
    } catch (e: any) {
      log(`Closing Chrome failed: ${e?.message || e}`)
    } finally {
      closing = null
    }
  })()
  await closing
}

function watchIdle() {
  if (idleTimer || !(IDLE_CLOSE_MS > 0)) return
  idleTimer = setInterval(() => {
    if (!shared || closing) return
    const idle = Date.now() - lastUsed
    if ((openPages === 0 && idle >= IDLE_CLOSE_MS) || idle >= Math.max(LEAKED_PAGE_MS, IDLE_CLOSE_MS)) {
      void closeShared(`idle ${Math.round(idle / 60000)} min`)
    }
  }, Math.min(60 * 1000, IDLE_CLOSE_MS))
  idleTimer.unref()
}

async function getBrowser(): Promise<Browser> {
  lastUsed = Date.now()
  while (closing) await closing
  if (!shared) {
    shared = launchBrowser().catch(e => {
      shared = null
      throw e
    })
    watchIdle()
  }
  return shared
}

/** Run fn with a fresh tab in the shared browser; the tab is always closed afterwards. */
export async function withPage<T>(fn: (page: Page) => Promise<T>): Promise<T> {
  const browser = await getBrowser()
  const page = await browser.newPage()
  openPages++
  try {
    page.setDefaultNavigationTimeout(NAV_TIMEOUT_MS)
    return await fn(page)
  } finally {
    openPages = Math.max(0, openPages - 1)
    lastUsed = Date.now()
    await page.close().catch(() => {})
  }
}

export async function shutdown() {
  if (idleTimer) clearInterval(idleTimer)
  await closeShared('shutdown')
}

export async function saveDebug(page: Page, label: string) {
  if (!DEBUG_DIR) return
  try {
    fs.mkdirSync(DEBUG_DIR, { recursive: true, mode: 0o700 })
    const base = path.join(DEBUG_DIR, `${new Date().toISOString().replace(/[:.]/g, '-')}-${label}`)
    await page.screenshot({ path: `${base}.png` })
    fs.writeFileSync(`${base}.html`, await page.content(), { mode: 0o600 })
  } catch {}
}

export class BlockedError extends Error {
  constructor(carrier: string, detail: string) {
    super(`${carrier}'s website did not return tracking data (${detail}).`)
    this.name = 'BlockedError'
  }
}

/**
 * Open `url` and return the body of the first response the page itself makes that matches `match` (the carrier's
 * own tracking data request). `drive` can interact with the page after it loads (e.g. pass a checkbox); `accept`
 * can skip matching responses (e.g. wait for the detail call unless the summary already says "not found").
 */
export async function captureResponse(
  carrier: string,
  url: string,
  match: (r: HTTPResponse) => boolean,
  drive?: (page: Page) => Promise<void>,
  accept: (body: string, r: HTTPResponse) => boolean = () => true,
  timeoutMs: number = CAPTURE_TIMEOUT_MS
): Promise<{ body: string; page: string }> {
  return withPage(async page => {
    let resolveBody!: (v: string) => void
    const got = new Promise<string>(r => (resolveBody = r))
    page.on('response', async r => {
      try {
        if (!['xhr', 'fetch', 'document'].includes(r.request().resourceType()) || !match(r)) return
        const t = await r.text()
        if (t && accept(t, r)) resolveBody(t)
      } catch {}
    })
    await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(e => log(`${carrier}: ${e.message.split('\n')[0]}`))
    if (drive) await drive(page).catch(e => log(`${carrier} drive: ${e.message}`))
    const body = await Promise.race([got, new Promise<string>(r => setTimeout(() => r(''), timeoutMs))])
    if (!body) {
      await saveDebug(page, carrier)
      const text = await page.evaluate(() => (document.body?.innerText || '').slice(0, 300)).catch(() => '')
      throw new BlockedError(carrier, text ? `page said: "${text.replace(/\s+/g, ' ').slice(0, 160)}"` : 'blank page')
    }
    const pageText = await page.evaluate(() => document.body?.innerText || '').catch(() => '')
    return { body, page: pageText }
  })
}

/** Open `url`, wait for the page to settle, and return its visible text (for carriers that render HTML). */
export async function pageText(carrier: string, url: string, ready: (text: string) => boolean): Promise<string> {
  return withPage(async page => {
    await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(e => log(`${carrier}: ${e.message.split('\n')[0]}`))
    const start = Date.now()
    let text = ''
    while (Date.now() - start < CAPTURE_TIMEOUT_MS) {
      await new Promise(r => setTimeout(r, 1000))
      text = await page.evaluate(() => document.body?.innerText || '').catch(() => '')
      if (ready(text)) return text
    }
    await saveDebug(page, carrier)
    return text
  })
}

/**
 * Click a Cloudflare Turnstile checkbox. The widget is in a closed shadow root, so it is clicked by position relative
 * to a reference element (the form's submit button): the 300 px widget sits centred just above it.
 */
export async function clickTurnstile(page: Page, buttonText: RegExp) {
  await new Promise(r => setTimeout(r, 4000))
  const btn = await page.evaluate(src => {
    const rx = new RegExp(src, 'i')
    const b = [...document.querySelectorAll('button, input[type=submit]')].find(
      x => (x as HTMLElement).offsetParent && rx.test((x as HTMLElement).innerText || (x as HTMLInputElement).value || '')
    )
    const r = b?.getBoundingClientRect()
    return r ? { x: r.x, y: r.y, w: r.width } : null
  }, buttonText.source)
  if (!btn) return false
  const cx = btn.x + btn.w / 2 - 150 + 22
  const cy = btn.y - 40
  await page.mouse.move(cx - 60, cy + 30, { steps: 10 })
  await new Promise(r => setTimeout(r, 400))
  await page.mouse.move(cx, cy, { steps: 6 })
  await page.mouse.click(cx, cy, { delay: 110 })
  return true
}
