'use client'

import { Suspense, useEffect, useState } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { analyticsConsent, analyticsPage, analyticsRoutes, analyticsSession, analyticsVisitor } from '../lib/analytics-config'
import styles from './analytics-consent.module.css'

function readCookie(name: string) {
  return document.cookie.split('; ').find(value => value.startsWith(`${name}=`))?.slice(name.length + 1)
}

function cookie(name: string, value: string, seconds: number) {
  // biome-ignore lint/suspicious/noDocumentCookie: Support browsers without the Cookie Store API. Names and values are generated locally.
  document.cookie = `${name}=${value}; Path=/; Max-Age=${seconds}; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`
}

function track(page: string, data: Record<string, string | number | undefined>) {
  const exclude = data.kind === 'exclude'
  if ((!exclude && !analyticsRoutes.has(page)) || readCookie(analyticsConsent) !== 'yes') return
  if (!readCookie(analyticsVisitor)) {
    if (exclude) return
    cookie(analyticsVisitor, crypto.randomUUID(), 365 * 86400)
  }
  const session = readCookie(analyticsSession) || crypto.randomUUID()
  cookie(analyticsSession, session, 1800)
  void fetch('/api/analytics', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: crypto.randomUUID(), page, ...data }),
    keepalive: true,
  }).catch(() => {})
}

export function trackPackage(plan: string) {
  track(location.pathname, { kind: 'package', plan })
}

function PageTracker() {
  const pathname = usePathname()
  const staffPage = pathname === '/admin' || pathname.startsWith('/admin/')
  const page = analyticsPage(pathname)
  const params = useSearchParams()
  const plan = page === '/checkout' ? params.get('plan') : null
  const _plan = page === '/checkout' ? params.get('plan') : null
  const utmSource = params.get('utm_source') ?? undefined
  const utmMedium = params.get('utm_medium') ?? undefined
  const campaign = params.get('utm_campaign') ?? undefined
  useEffect(() => {
    if (staffPage) {
      track('/admin', { kind: 'exclude' })
      return
    }
    if (page === '/checkout' && !plan) return
    let referrer: string | undefined
    try {
      const host = new URL(document.referrer).hostname
      if (host !== location.hostname) referrer = host
    } catch {}
    track(page, {
      kind: 'page', referrer, utmSource, utmMedium, campaign,
    })
    if (!analyticsRoutes.has(page)) return
    let last = performance.now()
    let wasVisible = document.visibilityState === 'visible'
    let lastInteraction = last
    const interaction = () => { lastInteraction = performance.now() }
    const recordActivity = () => {
      const now = performance.now()
      const seconds = Math.min(30, Math.floor((Math.min(now, lastInteraction + 120_000) - last) / 1000))
      last = now
      if (wasVisible && seconds > 0) track(page, { kind: 'active', seconds })
      wasVisible = document.visibilityState === 'visible'
    }
    const tick = window.setInterval(recordActivity, 30_000)
    window.addEventListener('pointerdown', interaction)
    window.addEventListener('keydown', interaction)
    window.addEventListener('scroll', interaction, { passive: true })
    window.addEventListener('pagehide', recordActivity)
    document.addEventListener('visibilitychange', recordActivity)
    return () => {
      clearInterval(tick)
      recordActivity()
      window.removeEventListener('pagehide', recordActivity)
      window.removeEventListener('pointerdown', interaction)
      window.removeEventListener('keydown', interaction)
      window.removeEventListener('scroll', interaction)
      document.removeEventListener('visibilitychange', recordActivity)
    }
  }, [page, plan, staffPage, utmSource, utmMedium, campaign])
  return null
}

export default function AnalyticsTracker() {
  const [choice, setChoice] = useState<string>()
  const [show, setShow] = useState(false)
  const [blocked, setBlocked] = useState(false)
  useEffect(() => {
    if ((navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl) {
      setBlocked(true)
      return
    }
    const saved = readCookie(analyticsConsent)
    setChoice(saved)
    setShow(!saved)
    const open = () => setShow(true)
    window.addEventListener('takeprop-analytics-preferences', open)
    return () => window.removeEventListener('takeprop-analytics-preferences', open)
  }, [])
  function choose(value: string) {
    cookie(analyticsConsent, value, 365 * 86400)
    if (value === 'no') {
      cookie(analyticsVisitor, '', 0)
      cookie(analyticsSession, '', 0)
    }
    setChoice(value)
    setShow(false)
    window.dispatchEvent(new Event('takeprop-analytics-consent-change'))
  }
  if (blocked) return null
  return <>
    {show && <aside className={styles.banner} aria-label="Analytics cookie preferences">
      <div><strong>Analytics cookies</strong><p>Allow optional cookies to measure visits and improve TakeProp. <a href="/privacy">Privacy policy</a></p></div>
      <button type="button" onClick={() => choose('no')}>Decline</button>
      <button type="button" onClick={() => choose('yes')}>Allow analytics</button>
    </aside>}
    {choice === 'yes' && <Suspense fallback={null}><PageTracker /></Suspense>}
  </>
}

export function AnalyticsPreferences() {
  const [blocked, setBlocked] = useState(false)
  useEffect(() => {
    setBlocked((navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true)
  }, [])
  if (blocked) return <p>Global Privacy Control is active. Analytics cookies are disabled.</p>
  return <button type="button" className={styles.preferences} onClick={() => window.dispatchEvent(new Event('takeprop-analytics-preferences'))}>Analytics cookie preferences</button>
}
