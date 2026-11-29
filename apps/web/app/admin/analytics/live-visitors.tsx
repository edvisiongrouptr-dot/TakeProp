'use client'

import { useEffect, useState } from 'react'

export default function LiveVisitors({ initial }: { initial: number }) {
  const [live, setLive] = useState(initial)
  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setInterval(async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const response = await fetch('/api/admin/analytics/live', { signal: controller.signal })
        if (response.ok) {
          const result = await response.json()
          if (typeof result.visitors === 'number') setLive(result.visitors)
        }
      } catch {}
    }, 30_000)
    return () => {
      controller.abort()
      window.clearInterval(timer)
    }
  }, [])
  return <article><h2>Live visitors</h2><strong>{live.toLocaleString('en-US')}</strong><p>Active in the last 5 minutes</p></article>
}
