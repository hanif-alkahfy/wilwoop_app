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
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  let res: Response
  try {
    res = await fetch(path, {
      credentials: 'same-origin',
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
