// Package env memuat file .env sederhana: KEY=nilai, baris kosong dan komentar (#) dilewati.
package env

import (
	"bufio"
	"os"
	"strings"
)

// Load membaca file pertama yang ada di paths dan mengisi process environment.
// Variabel yang sudah ada di environment tidak ditimpa.
//
// shortcut: nilai ber-kutip atau ber-escape tidak didukung; .env proyek ini polos.
func Load(paths ...string) {
	for _, p := range paths {
		f, err := os.Open(p)
		if err != nil {
			continue
		}
		defer f.Close()

		s := bufio.NewScanner(f)
		for s.Scan() {
			line := strings.TrimSpace(s.Text())
			if line == "" || strings.HasPrefix(line, "#") {
				continue
			}
			k, v, ok := strings.Cut(line, "=")
			if !ok {
				continue
			}
			k = strings.TrimSpace(k)
			if _, exists := os.LookupEnv(k); exists {
				continue
			}
			os.Setenv(k, strings.TrimSpace(v))
		}
		return
	}
}
