// Base URL API. Kosong di dev (lewat proxy Vite); diisi VITE_API_BASE saat deploy (frontend beda origin).
import { getToken } from '@/lib/auth'

export const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '')

// assetUrl menyiapkan URL aset (mis. avatar) yang dikirim backend sebagai path relatif.
export function assetUrl(path: string | null | undefined): string | undefined {
  if (!path) return undefined
  if (/^https?:\/\//.test(path)) return path
  return API_BASE + path
}

export class ApiError extends Error {
  code: string
  status: number

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  const isForm = typeof FormData !== 'undefined' && init.body instanceof FormData
  if (init.body && !isForm && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const token = getToken()
  if (token) headers.set('Authorization', `Bearer ${token}`)

  let res: Response
  try {
    res = await fetch(API_BASE + path, {
      credentials: 'include',
      ...init,
      headers,
    })
  } catch {
    throw new ApiError(0, 'network', 'Tidak dapat terhubung ke server.')
  }

  if (res.status === 204) return undefined as T

  const text = await res.text()
  let data: unknown = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = null
    }
  }

  if (!res.ok) {
    const body = (data ?? {}) as { error?: string; message?: string }
    throw new ApiError(
      res.status,
      body.error ?? `http_${res.status}`,
      body.message ??
        (res.status >= 500
          ? 'Tidak dapat terhubung ke server.'
          : 'Terjadi kesalahan. Coba lagi.'),
    )
  }

  return data as T
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message
  if (err instanceof Error) return err.message
  return 'Terjadi kesalahan. Coba lagi.'
}
