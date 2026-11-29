import { analyticsAccess, analyticsRpc } from '../../../../../lib/analytics'

export const dynamic = 'force-dynamic'

export async function GET() {
  const access = await analyticsAccess()
  if (access !== 'admin') return new Response(null, { status: access === 'anonymous' ? 401 : 403 })
  try {
    const visitors = await analyticsRpc<number>('analytics_live', {})
    return Response.json({ visitors }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch {
    return new Response(null, { status: 503 })
  }
}
