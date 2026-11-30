package auth

import (
	"regexp"
	"strings"
)

var usernamePattern = regexp.MustCompile(`^[a-z0-9_]{3,20}$`)

// reserved: bentrok dengan rute atau terlihat seperti milik sistem.
var reserved = map[string]bool{
	"admin": true, "api": true, "auth": true, "me": true, "messages": true,
	"contacts": true, "conversations": true, "health": true, "ws": true,
	"support": true, "help": true, "wilwoop": true, "root": true,
	"system": true, "null": true, "undefined": true,
}

// normalizeUsername membuat input "Hanif " dan "hanif" sama.
func normalizeUsername(s string) string {
	return strings.ToLower(strings.TrimSpace(s))
}

// usernameProblem mengembalikan pesan untuk klien, atau "" kalau valid.
func usernameProblem(name string) string {
	switch {
	case name == "":
		return "username wajib diisi"
	case len(name) < 3 || len(name) > 20:
		return "username harus 3-20 karakter"
	case !usernamePattern.MatchString(name):
		return "username hanya boleh huruf kecil, angka, dan garis bawah"
	case reserved[name]:
		return "username ini tidak boleh dipakai"
	}
	return ""
}
