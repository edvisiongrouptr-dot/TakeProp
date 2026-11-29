import { createHmac } from 'node:crypto'
import { type NextRequest, NextResponse } from 'next/server'
import { analyticsEnabled, analyticsRpc } from '../../../lib/analytics'
import { analyticsConsent, analyticsRoutes, analyticsSession, analyticsVisitor } from '../../../lib/analytics-config'
import { authCookies, getAuthenticatedUser } from '../../../lib/supabase-rest'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const bot = /bot|crawler|spider|headless|curl|wget|preview|slurp|facebookexternalhit|python|scrapy/i
const label = (value: unknown) =>
  typeof value === 'string' && /^[a-z\d][a-z\d_.-]{0,63}$/i.test(value) ? value.toLowerCase() : null
const empty = (status: number) => new NextResponse(null, { status })

function sourceFor(host: string | null, utm: string | null) {
  if (utm === 'ig' || [host, utm].some(x => x === 'instagram' || x?.endsWith('.instagram.com') || x === 'instagram.com')) return 'Instagram'
  if (utm === 'tg' || [host, utm].some(x => x === 'telegram' || x === 't.me' || x === 'telegram.me' || x === 'telegram.org')) return 'Telegram'
  if ([host, utm].some(x => x === 'google' || /(^|\.)google\.(com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/.test(x ?? ''))) return 'Google'
  return utm || host ? 'Other' : 'Direct'
}

export async function POST(request: NextRequest) {
  if (!analyticsEnabled() || request.headers.get('sec-gpc') === '1' ||
      request.cookies.get(analyticsConsent)?.value !== 'yes') return empty(204)

  const headers = request.headers
  const agent = headers.get('user-agent') ?? ''
  if (!agent || bot.test(agent)) return empty(204)
  if (headers.get('origin') !== request.nextUrl.origin ||
      (headers.has('sec-fetch-site') && headers.get('sec-fetch-site') !== 'same-origin')) return empty(403)

  const visitor = request.cookies.get(analyticsVisitor)?.value ?? ''
  const session = request.cookies.get(analyticsSession)?.value ?? ''
  const length = Number(headers.get('content-length'))
  if (!uuid.test(visitor) || !uuid.test(session) || length > 2048 ||
      !headers.get('content-type')?.startsWith('application/json')) return empty(400)

  try {
    const reader = request.body?.getReader()
    if (!reader) return empty(400)
    let total = 0
    const chunks: Uint8Array[] = []
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > 2048) {
        await reader.cancel()
        return empty(413)
      }
      chunks.push(value)
    }
    const event = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (!event || typeof event.id !== 'string' || !uuid.test(event.id) ||
        !['page', 'package', 'active', 'exclude'].includes(event.kind) ||
        (event.kind === 'exclude' ? event.page !== '/admin' : !analyticsRoutes.has(event.page))) return empty(400)

    const plan = label(event.plan)
    const seconds = event.kind === 'active' ? event.seconds : 0
    if ((event.kind === 'package' && (event.page !== '/' || !plan)) ||
        !Number.isInteger(seconds) || seconds < 0 || seconds > 60) return empty(400)

    const auth = await getAuthenticatedUser()
    if (!auth && (event.kind === 'exclude' || request.cookies.has(authCookies().accessCookie) || request.cookies.has(authCookies().refreshCookie))) return empty(204)

    const country = headers.get('x-vercel-ip-country') ?? ''
    const ip = headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim()
      || headers.get('x-real-ip') || 'unknown'
    const secret = process.env.ANALYTICS_RATE_SECRET || process.env.SUPABASE_ANALYTICS_KEY
    if (!secret) return empty(503)
    const rateKey = createHmac('sha256', secret).update(ip).digest('hex')
    const utm = label(event.utmSource)
    const referrer = label(event.referrer)
    const accepted = await analyticsRpc<boolean>('analytics_collect', {
      p_rate_key: rateKey,
      p_event: {
        id: event.id, visitor, session, account: auth?.user.id ?? null,
        kind: event.kind, page: event.page, plan: event.kind === 'package' ? plan : null,
        country: /^[A-Z]{2}$/.test(country) ? country : 'Unknown',
        device: /ipad|tablet|android(?!.*mobile)/i.test(agent) ? 'Tablet' : /mobile|iphone/i.test(agent) ? 'Mobile' : 'Desktop',
        source: sourceFor(referrer, utm), utm_source: utm,
        utm_medium: label(event.utmMedium), campaign: label(event.campaign), active_seconds: seconds,
      },
    })
    return empty(accepted ? 204 : 429)
  } catch (error) {
    if (error instanceof SyntaxError) return empty(400)
    return empty(503)
  }
}
