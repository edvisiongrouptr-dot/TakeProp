'use client'

import { useState } from 'react'
import type { Report } from '../../../lib/analytics'
import styles from './analytics.module.css'

const measures = { visits: 'Visits', uniqueVisitors: 'Unique visitors', views: 'Page views', purchases: 'Purchases' } as const

export default function Trend({ current, previous }: { current: Report['trend']; previous: Report['trend'] }) {
  const [metric, setMetric] = useState<keyof typeof measures>('visits')
  const [selected, select] = useState<number>()
  const length = Math.max(current.length, previous.length)
  const max = Math.max(1, ...current.map(point => point[metric]), ...previous.map(point => point[metric]))
  const points = (data: Report['trend']) => data.map((point, index) =>
    `${40 + 680 * index / Math.max(1, length - 1)},${170 - point[metric] / max * 145}`).join(' ')
  const index = Math.min(selected ?? length - 1, length - 1)
  return <section className={styles.panel}>
    <header className={styles.panelHeader}><h2>Performance over time</h2>
      <label>Metric <select value={metric} onChange={e => setMetric(e.target.value as keyof typeof measures)}>
        {Object.entries(measures).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select></label>
    </header>
    <svg className={styles.chart} viewBox="0 0 750 195" role="img" aria-label={`${measures[metric]} in the selected and previous periods`}>
      {[0, .5, 1].map(fraction => <g key={fraction}><line x1="40" x2="720" y1={170 - fraction * 145} y2={170 - fraction * 145}/><text x="30" y={174 - fraction * 145}>{Math.round(max * fraction)}</text></g>)}
      <polyline points={points(previous)} className={styles.previous} />
      <polyline points={points(current)} className={styles.current} />
      {current.length === 1 && <circle cx="40" cy={170 - current[0][metric] / max * 145} r="4" fill="#63db9e" />}
      {previous.length === 1 && <circle cx="40" cy={170 - previous[0][metric] / max * 145} r="3" fill="#94a6bd" />}
      {length > 0 && <line x1={40 + 680 * index / Math.max(1, length - 1)} x2={40 + 680 * index / Math.max(1, length - 1)} y1="25" y2="170" strokeDasharray="3 3" />}
    </svg>
    {length > 1 && <label className={styles.scrubber}>Inspect a time bucket <input type="range" min="0" max={length - 1} value={index} onChange={e => select(Number(e.target.value))}/></label>}
    <div className={styles.legend}>
      <span>Selected period <strong>{current[index] ? `${current[index].date} · ${current[index][metric].toLocaleString()}` : '—'}</strong></span>
      <span>Previous period <strong>{previous[index] ? `${previous[index].date} · ${previous[index][metric].toLocaleString()}` : '—'}</strong></span>
    </div>
  </section>
}
