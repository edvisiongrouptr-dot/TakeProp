import { analyticsEnabled, analyticsRpc, loadReport, localDate, shiftDate } from '../../../../lib/analytics'
import { bearerMatches } from '../../../../lib/server-secret'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(request: Request) {
  if (!bearerMatches(request.headers.get('authorization'), process.env.CRON_SECRET)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!analyticsEnabled()) return Response.json({ enabled: false })

  const token = process.env.ANALYTICS_TELEGRAM_BOT_TOKEN
  const chat = process.env.ANALYTICS_TELEGRAM_CHAT_ID
  const since = process.env.ANALYTICS_TELEGRAM_SALES_SINCE
  const daily = new URL(request.url).searchParams.get('mode') !== 'sales'
  let delivered = 0
  let failed = 0

  async function send(key: string, message: string) {
    try {
      if (!await analyticsRpc<boolean>('analytics_claim_notification', { p_key: key })) return
      const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chat, text: message, link_preview_options: { is_disabled: true } }),
        signal: AbortSignal.timeout(4000),
      })
      if (!response.ok || !(await response.json()).ok) throw new Error('Telegram rejected delivery.')
      await analyticsRpc('analytics_finish_notification', { p_key: key })
      delivered++
    } catch {
      failed++
    }
  }

  try {
    if (daily) await analyticsRpc('analytics_prune', {})
    if (!token || !chat) return Response.json({ telegramConfigured: false })
    if (daily) {
      const day = shiftDate(localDate(), -1)
      const report = await loadReport({ start: day, end: day, group: 'day', period: 'custom' })
      await send(`daily:${day}`, [
        `TakeProp Analytics · ${day} (Asia/Tashkent)`,
        `Visits ${report.visits} · unique visitors ${report.uniqueVisitors} · page views ${report.pageViews}`,
        `Registrations ${report.registrations} · purchases ${report.purchases}`,
      ].join('\n'))
    }
    if (since && Number.isFinite(Date.parse(since))) {
      const sales = await analyticsRpc<{ sale_id: string; package: string; currency: string; amount: number }[]>(
        'analytics_pending_sales', { p_since: new Date(since).toISOString() },
      )
      const deadline = Date.now() + 32_000
      for (const sale of sales) {
        if (Date.now() >= deadline) break
        // Report the purchase event without sending customer or payment details.
        await send(`sale:${sale.sale_id}`, `TakeProp · New verified challenge purchase\n${sale.package}`)
      }
    }
    return Response.json({ delivered, failed }, { status: failed ? 503 : 200 })
  } catch {
    return Response.json({ error: 'Analytics worker unavailable.' }, { status: 503 })
  }
}
