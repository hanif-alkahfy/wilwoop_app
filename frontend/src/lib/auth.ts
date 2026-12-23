const TOKEN_KEY = 'wilwoop_token'

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function setToken(token: string) {
  try {
    localStorage.setItem(TOKEN_KEY, token)
  } catch {
    // storage diblokir (mis. mode privat ketat): tetap jalan selama tab terbuka? token tidak tersimpan
  }
}

export function clearToken() {
  try {
    localStorage.removeItem(TOKEN_KEY)
  } catch {
    // abaikan
  }
}

// captureTokenFromUrl mengambil token dari redirect OAuth (#token=...) lalu membersihkan URL.
export function captureTokenFromUrl() {
  if (!location.hash.includes('token=')) return
  const token = new URLSearchParams(location.hash.slice(1)).get('token')
  if (token) setToken(token)
  history.replaceState(null, '', location.pathname + location.search)
}
