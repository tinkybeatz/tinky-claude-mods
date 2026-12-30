/** Number and time formats both layouts share. */

export const formatCount = (count: number) => {
  if (count < 1000) return `${count}`
  if (count < 1_000_000) return `${(count / 1000).toFixed(1)}k`
  return `${(count / 1_000_000).toFixed(2)}M`
}

export const formatDuration = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  if (h > 0) return `${h}h${String(m).padStart(2, '0')}m`
  if (m > 0) return `${m}m${String(s).padStart(2, '0')}s`
  return `${s}s`
}

/** Time left until an ISO timestamp, as `2h14m` or `3d04h`; empty when unknown or past. */
export const formatUntil = (iso: string | undefined, at: number) => {
  const resets = iso === undefined ? Number.NaN : Date.parse(iso)
  if (Number.isNaN(resets) || resets <= at) return ''
  const minutes = Math.ceil((resets - at) / 60_000)
  const d = Math.floor(minutes / 1440)
  const h = Math.floor((minutes % 1440) / 60)
  const m = minutes % 60
  if (d > 0) return `${d}d${String(h).padStart(2, '0')}h`
  if (h > 0) return `${h}h${String(m).padStart(2, '0')}m`
  return `${m}m`
}

/** A moment of a run as `m:ss` since the run began, the way a step log reads. */
export const formatClock = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}
