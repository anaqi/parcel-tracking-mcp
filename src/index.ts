#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { shutdown } from './browser.js'
import { candidates, carriers, normalizeNumber, track } from './registry.js'

const server = new McpServer({ name: 'parcel-tracking', version: '0.1.0' })

const ok = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] })
const fail = (e: any) => ({ isError: true, content: [{ type: 'text' as const, text: `Error: ${e?.message || e}` }] })

server.registerTool(
  'track_package',
  {
    title: 'Track a parcel',
    description:
      'Track a parcel on the carrier\'s own website. Returns status (pre_transit, in_transit, out_for_delivery, ' +
      'delivered, exception, returned, not_found), status text, delivered time / estimated delivery, signed by, ' +
      'origin/destination, every scan event (time, description, location) newest first, and the carrier\'s tracking ' +
      'link. carrier is optional: it is detected from the number format, and when a format fits several carriers ' +
      '(e.g. 12 digits = FedEx or Purolator) each is tried, fastest first. Carriers: ' +
      carriers.map(c => c.name).join(', ') +
      '. Lookups take ~1 s for most carriers and 5-30 s for ones that need a browser (FedEx, UPS, Canada Post, DHL, ' +
      'Purolator, eMile, Landmark).',
    inputSchema: {
      number: z.string().min(4).describe('Tracking number (spaces and dashes are ignored)'),
      carrier: z.string().optional().describe('Carrier name or id, e.g. "Canada Post", "ups", "intelcom" (optional)'),
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  async ({ number, carrier }) => {
    try {
      return ok(await track(number, carrier))
    } catch (e) {
      console.error('[tracker]', e)
      return fail(e)
    }
  }
)

server.registerTool(
  'list_carriers',
  {
    title: 'Supported carriers',
    description: 'List supported carriers (id, name, aliases, whether lookups need a browser). With number, also which carriers that number could belong to.',
    inputSchema: { number: z.string().optional().describe('Optional tracking number to identify') },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ number }) =>
    ok({
      carriers: carriers.map(c => ({ id: c.id, name: c.name, aliases: c.aliases, needsBrowser: c.browser, autoDetect: !!c.detect })),
      ...(number ? { likelyCarriers: candidates(normalizeNumber(number)).map(c => c.name) } : {}),
    })
)

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    await shutdown()
    process.exit(0)
  })
}

await server.connect(new StdioServerTransport())
console.error('[tracker] MCP server ready on stdio')
