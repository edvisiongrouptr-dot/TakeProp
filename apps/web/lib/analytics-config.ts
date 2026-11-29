export const analyticsRoutes = new Set([
  '/', '/checkout', '/auth', '/dashboard', '/support', '/terms', '/privacy',
  '/refund-policy', '/risk-disclosure', '/aml-kyc', '/terminal', '/kyc',
  '/payouts', '/notifications', '/forgot-password', '/reset-password', '/support/ticket',
])

export const analyticsConsent = 'takeprop-analytics-consent'
export const analyticsVisitor = 'takeprop-analytics-visitor'
export const analyticsSession = 'takeprop-analytics-session'

export function analyticsPage(path: string) {
  return path.startsWith('/support/') ? '/support/ticket' : path
}
