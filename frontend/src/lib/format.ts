export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  const first = parts[0]?.[0] ?? ''
  const second = parts[1]?.[0] ?? ''
  return (first + second).toUpperCase() || '?'
}

export function relativeTime(iso: string): string {
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return ''
  const diff = Date.now() - then
  if (diff < 60_000) return 'baru saja'
  const minutes = Math.floor(diff / 60_000)
  if (minutes < 60) return `${minutes} mnt`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} jm`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days} hr`
  return new Date(then).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })
}

export function clockTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
}

// Label pemisah hari ala WhatsApp: Hari ini, Kemarin, nama hari (<=6 hari), lalu tanggal.
export function dayLabel(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const today = new Date()
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((startOfDay(today) - startOfDay(date)) / 86_400_000)
  if (days === 0) return 'Hari ini'
  if (days === 1) return 'Kemarin'
  if (days > 1 && days < 7) {
    return new Intl.DateTimeFormat('id-ID', { weekday: 'long' }).format(date)
  }
  const sameYear = date.getFullYear() === today.getFullYear()
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'long',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(date)
}
