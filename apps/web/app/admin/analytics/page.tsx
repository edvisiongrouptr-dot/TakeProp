import Link from 'next/link'
import { redirect } from 'next/navigation'
import { analyticsAccess, loadReport, localDate, reportRange, shiftDate } from '../../../lib/analytics'
import type { Report } from '../../../lib/analytics'
import styles from './analytics.module.css'
import Trend from './trend'
import LiveVisitors from './live-visitors'

export const dynamic = 'force-dynamic'

const count = new Intl.NumberFormat('en-US')
const amount = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 8 })
const number = (n: number) => count.format(n)
const change = (n: number, previous: number) => `${n >= previous ? '+' : '−'}${number(Math.abs(n - previous))} vs previous period`

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const access = await analyticsAccess()
  if (access === 'anonymous') redirect('/auth?next=/admin/analytics')
  if (access !== 'admin') redirect('/dashboard')

  let range: ReturnType<typeof reportRange>
  let reports: [Report, Report]
  try {
    range = reportRange(await searchParams)
    const days = Math.round((Date.parse(range.end) - Date.parse(range.start)) / 86_400_000) + 1
    const previous = { ...range, end: shiftDate(range.start, -1), start: shiftDate(range.start, -days) }
    reports = await Promise.all([loadReport(range), loadReport(previous)])
  } catch (error) {
    return <main className={styles.page}><Link href="/admin">← Operations center</Link><h1>Analytics</h1>
      <p role="alert">{error instanceof RangeError ? error.message : 'Analytics data is currently unavailable.'}</p>
      <Link href="/admin/analytics">Reload analytics</Link>
    </main>
  }

  const [report, previous] = reports
  const query = new URLSearchParams(range)
  const money = new Map<string, { gross: number; refunded: number; refunds: number }>()
  for (const row of report.packages) {
    const total = money.get(row.currency) ?? { gross: 0, refunded: 0, refunds: 0 }
    total.gross += row.gross
    total.refunded += row.refunded
    total.refunds += row.refunds
    money.set(row.currency, total)
  }
  const distinct = report.uniqueVisitors
  const conversion = distinct ? `${(100 * report.convertedVisitors / distinct).toFixed(2)}%` : '—'
  const metrics = [
    ['Visits', number(report.visits), change(report.visits, previous.visits)],
    ['Unique visitors', number(distinct), change(distinct, previous.uniqueVisitors)],
    ['Page views', number(report.pageViews), change(report.pageViews, previous.pageViews)],
    ['Avg. active time', `${Math.floor(report.averageSeconds / 60)}m ${report.averageSeconds % 60}s`, 'Per measured session'],
    ['New registrations', number(report.registrations), change(report.registrations, previous.registrations)],
    ['Successful purchases', number(report.purchases), change(report.purchases, previous.purchases)],
    ['Visitor conversion', conversion, 'Measured visitors linked to a completed purchase'],
    ['Unpaid orders', number(report.unpaidOrders), 'Submitted more than 24 hours ago'],
  ]
  return <main className={styles.page}>
    <header className={styles.hero}>
      <div><Link href="/admin">← Operations center</Link><h1>Analytics</h1>
        <p>{range.start} to {range.end} · Asia/Tashkent</p></div>
      <div className={styles.exports}><a href={`/admin/analytics/export?${query}&format=csv`}>Export CSV</a><a href={`/admin/analytics/export?${query}&format=xlsx`}>Export Excel</a></div>
    </header>
    <form className={styles.filters}>
      <label>Period<select name="period" defaultValue={range.period}>
        <option value="1">Today</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option>
        <option value="365">Last 365 days</option><option value="custom">Custom range</option>
      </select></label>
      <label>Custom start<input name="start" type="date" defaultValue={range.start} max={localDate()}/></label>
      <label>Custom end<input name="end" type="date" defaultValue={range.end} max={localDate()}/></label>
      <label>Group by<select name="group" defaultValue={range.group}><option value="day">Day</option><option value="week">Week</option><option value="month">Month</option></select></label>
      <button type="submit">Apply filters</button>
    </form>
    <p className={styles.note}>{report.trackingSince
      ? `First recorded traffic: ${localDate(new Date(report.trackingSince))}. Traffic includes visitors who allowed analytics.`
      : 'No visitor traffic has been recorded yet. Orders and registrations come from existing records.'}</p>
    <div className={styles.kpis}>{metrics.map(([label, value, note]) => <article key={label}>
      <h2>{label}</h2><strong>{value}</strong><p>{note}</p>
    </article>)}<LiveVisitors initial={report.liveVisitors} /></div>
    <Trend current={report.trend} previous={previous.trend} />
    <div className={styles.columns}>
      <section className={styles.panel}><h2>Conversion funnel</h2>
        <ol className={styles.funnel}>{[
          ['Unique visitors', distinct], ['Reached checkout', report.checkoutVisitors], ['Purchased after checkout', report.convertedVisitors],
        ].map(([label, value]) => <li key={label}><div><span>{label}</span><strong>{number(Number(value))}</strong></div>
          <progress max={Math.max(distinct, 1)} value={Number(value)} aria-label={String(label)}/></li>)}</ol>
        <p className={styles.note}>{number(report.packageVisitors)} unique visitors viewed a challenge package.</p>
      </section>
      <section className={styles.panel}><h2>Revenue and refunds</h2>
        <Table headers={['Currency', 'Gross', 'Refunds', 'Refunded', 'Net']} rows={[...money].map(([currency, v]) =>
          [currency, amount.format(v.gross), number(v.refunds), amount.format(v.refunded), amount.format(v.gross - v.refunded)])}/>
      </section>
    </div>
    <section className={styles.panel}><h2>Traffic sources</h2>
      <Table headers={['Source', 'Visits', 'Attributed purchases']} rows={report.sources.map(s =>
        [s.source, number(s.visits), number(s.purchases)])}/>
    </section>
    <section className={styles.panel}><h2>UTM campaign details</h2>
      <Table headers={['Source', 'UTM source', 'Medium', 'Campaign', 'Visits', 'Attributed purchases']} rows={report.channels.map(c =>
        [c.source, c.utm_source ?? '—', c.utm_medium ?? '—', c.campaign ?? '—', number(c.visits), number(c.purchases)])}/>
    </section>
    <section className={styles.panel}><h2>Package sales</h2>
      <Table headers={['Package', 'Currency', 'Purchases', 'Gross', 'Refunds', 'Refunded']} rows={report.packages.map(p =>
        [p.package, p.currency, number(p.purchases), amount.format(p.gross), number(p.refunds), amount.format(p.refunded)])}/>
    </section>
    <div className={styles.columns}>{[
      ['country', 'Countries', 'Unique visitors'], ['device', 'Devices', 'Unique visitors'], ['page', 'Pages', 'Page views'], ['package', 'Challenge packages', 'Views'],
    ].map(([key, label, metric]) => <section className={styles.panel} key={key}><h2>{label}</h2>
      <Table headers={[label, metric]} rows={report.dimensions.filter(d => d.dimension === key).map(d => [d.label, number(d.total)])}/>
    </section>)}</div>
  </main>
}

function Table({ headers, rows }: { headers: string[]; rows: string[][] }) {
  if (!rows.length) return <p className={styles.note}>No records in this period.</p>
  return <section className={styles.table} aria-label={headers[0]}><table>
    <thead><tr>{headers.map(header => <th key={header} scope="col">{header}</th>)}</tr></thead>
    <tbody>{rows.map(row => <tr key={JSON.stringify(row)}>{headers.map((header, column) => <td key={header}>{row[column]}</td>)}</tr>)}</tbody>
  </table></section>
}
