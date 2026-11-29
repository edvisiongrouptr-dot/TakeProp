import type { NextRequest } from 'next/server'
import writeExcelFile from 'write-excel-file/node'
import { analyticsAccess, loadReport, reportRange } from '../../../../lib/analytics'

export const dynamic = 'force-dynamic'

type Cell = string | number | null
const csv = (value: Cell) => {
  if (typeof value === 'number') return String(value)
  let text = value ?? ''
  if (/^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(text)) text = `'${text}`
  return `"${text.replaceAll('"', '""')}"`
}

export async function GET(request: NextRequest) {
  const access = await analyticsAccess()
  if (access !== 'admin') return new Response(null, { status: access === 'anonymous' ? 401 : 403 })
  const format = request.nextUrl.searchParams.get('format')
  if (format !== 'csv' && format !== 'xlsx') return new Response(null, { status: 400 })
  try {
    const filters = reportRange(Object.fromEntries(request.nextUrl.searchParams))
    const report = await loadReport(filters)
    const { trend, dimensions, sources, channels, packages, ...summary } = report
    const sections: Record<string, Cell[][]> = {
      Summary: [['Metric', 'Value'], ['Start', filters.start], ['End', filters.end], ['Time zone', 'Asia/Tashkent'], ...Object.entries(summary)],
      Trend: [['Date', 'Visits', 'Unique visitors', 'Page views', 'Purchases'], ...trend.map(r => [r.date, r.visits, r.uniqueVisitors, r.views, r.purchases])],
      Distribution: [['Dimension', 'Label', 'Total'], ...dimensions.map(r => [r.dimension, r.label, r.total])],
      Sources: [['Source', 'Visits', 'Purchases'], ...sources.map(r => [r.source, r.visits, r.purchases])],
      Channels: [['Source', 'UTM source', 'UTM medium', 'Campaign', 'Visits', 'Purchases'], ...channels.map(r => [r.source, r.utm_source, r.utm_medium, r.campaign, r.visits, r.purchases])],
      Packages: [['Package', 'Currency', 'Purchases', 'Gross', 'Refunds', 'Refunded'], ...packages.map(r => [r.package, r.currency, r.purchases, r.gross, r.refunds, r.refunded])],
    }
    const headers = {
      'Cache-Control': 'private, no-store',
      'Content-Disposition': `attachment; filename="takeprop-analytics-${filters.start}-${filters.end}.${format}"`,
      'Content-Type': format === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }
    if (format === 'csv') {
      const rows = Object.entries(sections).flatMap(([section, rows]) =>
        rows.map(row => [section, ...row].map(csv).join(',')))
      return new Response(`\ufeff${rows.join('\r\n')}`, { headers })
    }
    const workbook = writeExcelFile(Object.entries(sections).map(([sheet, rows]) => ({
      sheet,
      data: rows.map((row, index) => index ? row : row.map(value => ({ value: value ?? '', fontWeight: 'bold' as const }))),
      columns: rows[0].map(() => ({ width: 22 })),
    })))
    return new Response(Uint8Array.from(await workbook.toBuffer()), { headers })
  } catch (error) {
    return new Response(null, { status: error instanceof RangeError ? 400 : 503 })
  }
}
