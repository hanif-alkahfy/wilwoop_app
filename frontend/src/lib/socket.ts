import { useEffect, useState } from 'react'
import { API_BASE } from '@/lib/api'
import { getToken } from '@/lib/auth'
import type { ClientFrame, ServerFrame } from '@/types'

export type SocketStatus = 'offline' | 'connecting' | 'open' | 'expired'

const MIN_DELAY = 1000
const MAX_DELAY = 10_000

class ChatSocket {
  private ws: WebSocket | null = null
  private retryTimer: number | undefined
  private attempt = 0
  private manual = false
  private current: SocketStatus = 'offline'
  private frameListeners = new Set<(frame: ServerFrame) => void>()
  private statusListeners = new Set<(status: SocketStatus) => void>()

  connect() {
    this.manual = false
    if (this.ws || this.retryTimer !== undefined) return
    this.open()
  }

  disconnect() {
    this.manual = true
    if (this.retryTimer !== undefined) {
      window.clearTimeout(this.retryTimer)
      this.retryTimer = undefined
    }
    const ws = this.ws
    this.ws = null
    ws?.close()
    this.setStatus('offline')
  }

  send(frame: ClientFrame): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false
    this.ws.send(JSON.stringify(frame))
    return true
  }

  onFrame(fn: (frame: ServerFrame) => void) {
    this.frameListeners.add(fn)
    return () => {
      this.frameListeners.delete(fn)
    }
  }

  onStatus(fn: (status: SocketStatus) => void) {
    this.statusListeners.add(fn)
    fn(this.current)
    return () => {
      this.statusListeners.delete(fn)
    }
  }

  getStatus() {
    return this.current
  }

  private open() {
    this.setStatus('connecting')
    const url = new URL(API_BASE || location.origin)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    url.pathname = '/ws'
    url.search = ''
    url.hash = ''
    let ws: WebSocket
    try {
      const token = getToken()
      ws = new WebSocket(url.toString(), token ? ['wilwoop', token] : undefined)
    } catch {
      void this.scheduleRetry()
      return
    }
    this.ws = ws

    ws.onopen = () => {
      this.attempt = 0
      this.setStatus('open')
    }

    ws.onmessage = (event) => {
      let frame: ServerFrame
      try {
        frame = JSON.parse(String(event.data)) as ServerFrame
      } catch {
        return
      }
      if (!frame || typeof frame.type !== 'string') return
      for (const fn of this.frameListeners) fn(frame)
    }

    ws.onclose = () => {
      if (this.ws !== ws) return
      this.ws = null
      this.setStatus('offline')
      void this.scheduleRetry()
    }

    ws.onerror = () => {
      ws.close()
    }
  }

  private async scheduleRetry() {
    if (this.manual || this.retryTimer !== undefined) return

    // Setelah beberapa kegagalan, cek sesi: kalau cookie sudah tidak valid, berhenti mencoba.
    if (this.attempt >= 5) {
      try {
        const token = getToken()
        const headers: Record<string, string> = {}
        if (token) headers.Authorization = `Bearer ${token}`
        const res = await fetch(API_BASE + '/me', { credentials: 'include', headers })
        if (res.status === 401) {
          this.manual = true
          this.setStatus('expired')
          return
        }
      } catch {
        // server mati, tetap coba
      }
    }

    const delay = Math.min(MIN_DELAY * 2 ** this.attempt, MAX_DELAY)
    this.attempt += 1
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = undefined
      if (!this.manual) this.open()
    }, delay)
  }

  private setStatus(status: SocketStatus) {
    if (this.current === status) return
    this.current = status
    for (const fn of this.statusListeners) fn(status)
  }
}

export const socket = new ChatSocket()

export function useSocketStatus() {
  const [status, setStatus] = useState<SocketStatus>(() => socket.getStatus())
  useEffect(() => socket.onStatus(setStatus), [])
  return status
}
