import 'server-only'
import { getAuthenticatedUser, getOwnData, supabaseConfig } from './supabase-rest'

export function analyticsEnabled() {
  return process.env.ANALYTICS_ENABLED === 'true' && process.env.VERCEL_ENV !== 'preview'
}

export async function analyticsRpc<T>(name: string, body: unknown): Promise<T> {
  const { url } = supabaseConfig()
  const key = process.env.SUPABASE_ANALYTICS_KEY
  if (!key) throw new Error('Analytics database configuration is missing.')
  const response = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: key,
      ...(key.startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${key}` }),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(6000),
  })
  if (!response.ok) throw new Error(`Analytics database request failed (${response.status}).`)
  return response.json() as Promise<T>
}

export async function analyticsAccess() {
  const auth = await getAuthenticatedUser()
  if (!auth) return 'anonymous'
  const roles = await getOwnData<{ role: string }[]>(
    `user_roles?select=role&user_id=eq.${auth.user.id}`, auth.accessToken,
  )
  return roles.some(({ role }) => role === 'admin') ? 'admin' : 'forbidden'
}

export type Report = {
  trackingSince: string | null
  visits: number
  uniqueVisitors: number
  liveVisitors: number
  pageViews: number
  averageSeconds: number
  packageVisitors: number
  checkoutVisitors: number
  convertedVisitors: number
  registrations: number
  unpaidOrders: number
  purchases: number
  trend: { date: string; visits: number; uniqueVisitors: number; views: number; purchases: number }[]
  dimensions: { dimension: string; label: string; total: number }[]
  sources: { source: string; visits: number; purchases: number }[]
  channels: { source: string; utm_source: string | null; utm_medium: string | null; campaign: string | null; visits: number; purchases: number }[]
  packages: { package: string; currency: string; purchases: number; gross: number; refunds: number; refunded: number }[]
}

const dateFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent', year: 'numeric', month: '2-digit', day: '2-digit' })
export function localDate(now = new Date()) {
  const parts = Object.fromEntries(dateFormatter.formatToParts(now).map(({ type, value }) => [type, value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

export function shiftDate(date: string, days: number) {
  return new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10)
}

export function reportRange(params: Record<string, string | string[] | undefined>) {
  const today = localDate()
  const period = typeof params.period === 'string' && ['1', '7', '30', '365', 'custom'].includes(params.period) ? params.period : '30'
  const group = params.group === 'week' || params.group === 'month' ? params.group : 'day'
  const valid = (date: unknown): date is string =>
    typeof date === 'string' && /^20\d\d-\d\d-\d\d$/.test(date) &&
    Number.isFinite(Date.parse(date)) && shiftDate(date, 0) === date && date <= today
  if (period === 'custom' && (!valid(params.start) || !valid(params.end))) {
    throw new RangeError('Select two valid dates ending today or earlier.')
  }
  const end = period === 'custom' && valid(params.end) ? params.end : today
  const start = period === 'custom' && valid(params.start) ? params.start : shiftDate(end, -(Number(period) - 1))
  if (start > end || start < shiftDate(end, -365)) throw new RangeError('Select a date range of up to 366 days.')
  return { start, end, group, period }
}

export function loadReport({ start, end, group }: ReturnType<typeof reportRange>) {
  return analyticsRpc<Report>('analytics_report', { p_start: start, p_end: end, p_group: group })
}
