package auth

import (
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"time"

	"wilwoop/httpx"
)

const maxAvatarBytes = 5 << 20 // 5 MB

var avatarNamePattern = regexp.MustCompile(`^[0-9a-fA-F-]{36}\.(jpg|png|webp)$`)

var avatarExt = map[string]string{
	"image/jpeg": "jpg",
	"image/png":  "png",
	"image/webp": "webp",
}

func (h *Handler) uploadAvatar(w http.ResponseWriter, r *http.Request) {
	u, err := h.UserFromRequest(r)
	if err != nil {
		h.writeUserErr(w, err)
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxAvatarBytes)
	if err := r.ParseMultipartForm(maxAvatarBytes); err != nil {
		httpx.WriteErr(w, http.StatusRequestEntityTooLarge, "file_too_large", "foto maksimal 5 MB")
		return
	}
	file, _, err := r.FormFile("avatar")
	if err != nil {
		httpx.WriteErr(w, http.StatusBadRequest, "file_missing", `kirim file di field "avatar"`)
		return
	}
	defer file.Close()

	head := make([]byte, 512)
	n, err := io.ReadFull(file, head)
	if err != nil && !errors.Is(err, io.ErrUnexpectedEOF) && !errors.Is(err, io.EOF) {
		httpx.WriteErr(w, http.StatusBadRequest, "file_invalid", "gagal membaca file")
		return
	}
	ext, ok := avatarExt[http.DetectContentType(head[:n])]
	if !ok {
		httpx.WriteErr(w, http.StatusBadRequest, "file_invalid", "format harus JPG, PNG, atau WebP")
		return
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		httpx.WriteErr(w, http.StatusBadRequest, "file_invalid", "gagal membaca file")
		return
	}

	dir := h.cfg.AvatarDir
	if err := os.MkdirAll(dir, 0o755); err != nil {
		slog.Error("buat folder avatar", "err", err)
		httpx.WriteErr(w, http.StatusInternalServerError, "file", "gagal menyimpan foto")
		return
	}

	name := u.ID + "." + ext
	dst, err := os.Create(filepath.Join(dir, name))
	if err != nil {
		slog.Error("buat file avatar", "err", err)
		httpx.WriteErr(w, http.StatusInternalServerError, "file", "gagal menyimpan foto")
		return
	}
	written, copyErr := io.Copy(dst, io.LimitReader(file, maxAvatarBytes+1))
	closeErr := dst.Close()
	if copyErr != nil || closeErr != nil {
		os.Remove(filepath.Join(dir, name))
		httpx.WriteErr(w, http.StatusInternalServerError, "file", "gagal menyimpan foto")
		return
	}
	if written > maxAvatarBytes {
		os.Remove(filepath.Join(dir, name))
		httpx.WriteErr(w, http.StatusRequestEntityTooLarge, "file_too_large", "foto maksimal 5 MB")
		return
	}

	// hapus versi lama dengan ekstensi lain
	for _, other := range avatarExt {
		if other != ext {
			os.Remove(filepath.Join(dir, u.ID+"."+other))
		}
	}

	url := "/avatars/" + name + "?v=" + strconv.FormatInt(time.Now().Unix(), 10)
	row := h.pool.QueryRow(r.Context(),
		`update users set avatar_url = $2, avatar_custom = true where id = $1
		 returning id, username, email, display_name, avatar_url`, u.ID, url)

	var res User
	if err := row.Scan(&res.ID, &res.Username, &res.Email, &res.DisplayName, &res.AvatarURL); err != nil {
		slog.Error("simpan avatar gagal", "err", err)
		httpx.WriteErr(w, http.StatusInternalServerError, "db", "gagal menyimpan foto")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, meResponse{User: res, HasUsername: res.HasUsername()})
}

func (h *Handler) deleteAvatar(w http.ResponseWriter, r *http.Request) {
	u, err := h.UserFromRequest(r)
	if err != nil {
		h.writeUserErr(w, err)
		return
	}

	for _, ext := range avatarExt {
		os.Remove(filepath.Join(h.cfg.AvatarDir, u.ID+"."+ext))
	}

	// avatar_custom tetap true: foto Google tidak dipakai lagi, tampil inisial.
	row := h.pool.QueryRow(r.Context(),
		`update users set avatar_url = null, avatar_custom = true where id = $1
		 returning id, username, email, display_name, avatar_url`, u.ID)

	var res User
	if err := row.Scan(&res.ID, &res.Username, &res.Email, &res.DisplayName, &res.AvatarURL); err != nil {
		slog.Error("hapus avatar gagal", "err", err)
		httpx.WriteErr(w, http.StatusInternalServerError, "db", "gagal menghapus foto")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, meResponse{User: res, HasUsername: res.HasUsername()})
}

func (h *Handler) serveAvatar(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("file")
	if !avatarNamePattern.MatchString(name) {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	http.ServeFile(w, r, filepath.Join(h.cfg.AvatarDir, name))
}
