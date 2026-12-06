import path from 'path'

/** Chrome profile directory (cookies from carrier sites; no account data). */
export const PROFILE_DIR = path.resolve(process.env.TRACKER_PROFILE_DIR || './profile')

/** Chrome or Chromium binary. */
export const CHROME_PATH = process.env.CHROME_PATH || ''

/** Headless Chrome. Off by default: several carrier sites challenge headless browsers. Use Xvfb on servers. */
export const HEADLESS = process.env.HEADLESS === 'true'

/** Close Chrome after this many ms without browser-based lookups (0 = keep it open). */
export const IDLE_CLOSE_MS = Number(process.env.BROWSER_IDLE_CLOSE_MS ?? 10 * 60 * 1000)

/** Page load timeout for browser-based carriers. */
export const NAV_TIMEOUT_MS = Number(process.env.TRACKER_NAV_TIMEOUT_MS ?? 45000)

/** Timeout for plain HTTP carrier requests. */
export const HTTP_TIMEOUT_MS = Number(process.env.TRACKER_HTTP_TIMEOUT_MS ?? 20000)

/** How long a browser-based carrier may take to return its data after the page opens. */
export const CAPTURE_TIMEOUT_MS = Number(process.env.TRACKER_CAPTURE_TIMEOUT_MS ?? 30000)

/** When set, pages that failed are saved here (screenshot + HTML) for debugging. They can contain tracking data. */
export const DEBUG_DIR = process.env.TRACKER_DEBUG_DIR || ''

/** Browser-like user agent for plain HTTP requests. */
export const HTTP_USER_AGENT =
  process.env.TRACKER_HTTP_USER_AGENT ||
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36'
