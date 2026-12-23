// Package auth: login Google OAuth, session JWT, dan identitas user.
package auth

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/oauth2"
	"golang.org/x/oauth2/google"

	"wilwoop/httpx"
)

const (
	sessionCookie = "session"
	stateCookie   = "oauth_state"
	stateTTL      = 600
	userInfoURL   = "https://openidconnect.googleapis.com/v1/userinfo"
)

// ErrUnauthorized dipakai handler lain untuk membedakan 401 dari error server.
var ErrUnauthorized = errors.New("belum login")

// Config diisi dari environment.
type Config struct {
	ClientID     string
	ClientSecret string
	RedirectURL  string   // default (localhost)
	RedirectURLs []string // tambahan yang boleh dipakai, dipilih menurut Host permintaan
	JWTSecret    []byte
	CookieSecure bool
	FrontendURL  string
	AvatarDir    string
	DevLogin     bool // aktifkan POST /auth/dev (login tanpa Google, khusus dev/LAN)
}

// User adalah data user yang aman dikirim ke klien.
type User struct {
	ID          string  `json:"id"`
	Username    *string `json:"username"`
	Email       string  `json:"email"`
	DisplayName string  `json:"display_name"`
	AvatarURL   *string `json:"avatar_url"`
}

// HasUsername false berarti user masih harus memilih username.
func (u User) HasUsername() bool {
	return u.Username != nil && *u.Username != ""
}

type meResponse struct {
	User
	HasUsername bool `json:"has_username"`
}

// Handler memegang konfigurasi OAuth dan akses database.
type Handler struct {
	cfg   Config
	pool  *pgxpool.Pool
	oauth *oauth2.Config
	now   func() time.Time
}

func New(pool *pgxpool.Pool, cfg Config) (*Handler, error) {
	switch {
	case cfg.ClientID == "" || cfg.ClientSecret == "" || cfg.RedirectURL == "":
		return nil, errors.New("GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URL wajib diisi")
	case len(cfg.JWTSecret) < 32:
		return nil, errors.New("JWT_SECRET minimal 32 karakter")
	}
	if cfg.FrontendURL == "" {
		cfg.FrontendURL = "/"
	}
	if cfg.AvatarDir == "" {
		cfg.AvatarDir = "data/avatars"
	}
	return &Handler{
		cfg:  cfg,
		pool: pool,
		now:  time.Now,
		oauth: &oauth2.Config{
			ClientID:     cfg.ClientID,
			ClientSecret: cfg.ClientSecret,
			RedirectURL:  cfg.RedirectURL,
			Endpoint:     google.Endpoint,
			Scopes:       []string{"openid", "email", "profile"},
		},
	}, nil
}

func (h *Handler) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /auth/google", h.start)
	mux.HandleFunc("GET /auth/google/callback", h.callback)
	if h.cfg.DevLogin {
		mux.HandleFunc("POST /auth/dev", h.devLogin)
	}
	mux.HandleFunc("POST /auth/logout", h.logout)
	mux.HandleFunc("GET /me", h.me)
	mux.HandleFunc("POST /me/username", h.setUsername)
	mux.HandleFunc("POST /me/name", h.setDisplayName)
	mux.HandleFunc("POST /me/avatar", h.uploadAvatar)
	mux.HandleFunc("DELETE /me/avatar", h.deleteAvatar)
	mux.HandleFunc("GET /avatars/{file}", h.serveAvatar)
}

// UserFromRequest membaca Bearer token (Authorization) atau cookie session lalu memuat user.
func (h *Handler) UserFromRequest(r *http.Request) (User, error) {
	if token := bearerToken(r); token != "" {
		return h.UserFromToken(r.Context(), token)
	}
	c, err := r.Cookie(sessionCookie)
	if err != nil {
		return User{}, ErrUnauthorized
	}
	return h.UserFromToken(r.Context(), c.Value)
}

func bearerToken(r *http.Request) string {
	const prefix = "Bearer "
	h := r.Header.Get("Authorization")
	if len(h) > len(prefix) && strings.EqualFold(h[:len(prefix)], prefix) {
		return strings.TrimSpace(h[len(prefix):])
	}
	return ""
}

// UserFromToken memverifikasi JWT lalu memuat user dari database.
func (h *Handler) UserFromToken(ctx context.Context, token string) (User, error) {
	uid, err := parseSession(h.cfg.JWTSecret, token)
	if err != nil {
		return User{}, ErrUnauthorized
	}
	u, err := h.userByID(ctx, uid)
	if err != nil {
		if errors.Is(err, errUserNotFound) {
			return User{}, ErrUnauthorized
		}
		return User{}, err
	}
	return u, nil
}

// redirectFor memilih redirect URI yang cocok dengan Host permintaan, kalau tidak ada pakai default.
func (h *Handler) redirectFor(r *http.Request) string {
	host := r.Host
	for _, u := range h.cfg.RedirectURLs {
		if strings.Contains(u, "://"+host+"/") {
			return u
		}
	}
	return h.cfg.RedirectURL
}

// frontendURL mengembalikan alamat web. Kalau Host permintaan terdaftar di redirect URI,
// origin itu yang dipakai (mendukung http LAN maupun https tunnel); selain itu pakai FRONTEND_URL.
func (h *Handler) frontendURL(r *http.Request) string {
	for _, raw := range h.cfg.RedirectURLs {
		u, err := url.Parse(raw)
		if err != nil || u.Host != r.Host {
			continue
		}
		return u.Scheme + "://" + u.Host + "/"
	}
	return h.cfg.FrontendURL
}

func (h *Handler) oauthConfig(r *http.Request) *oauth2.Config {
	c := *h.oauth
	c.RedirectURL = h.redirectFor(r)
	return &c
}

func (h *Handler) start(w http.ResponseWriter, r *http.Request) {
	state, err := randomState()
	if err != nil {
		httpx.WriteErr(w, http.StatusInternalServerError, "internal", "gagal membuat state")
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name:     stateCookie,
		Value:    state,
		Path:     "/",
		MaxAge:   stateTTL,
		HttpOnly: true,
		Secure:   h.cfg.CookieSecure,
		SameSite: http.SameSiteLaxMode,
	})
	http.Redirect(w, r, h.oauthConfig(r).AuthCodeURL(state), http.StatusFound)
}

func (h *Handler) callback(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()

	c, err := r.Cookie(stateCookie)
	clearCookie(w, stateCookie, h.cfg.CookieSecure, http.SameSiteLaxMode)
	if err != nil || q.Get("state") == "" ||
		subtle.ConstantTimeCompare([]byte(c.Value), []byte(q.Get("state"))) != 1 {
		httpx.WriteErr(w, http.StatusBadRequest, "state_invalid", "state OAuth tidak cocok, ulangi login")
		return
	}
	if e := q.Get("error"); e != "" {
		httpx.WriteErr(w, http.StatusUnauthorized, "oauth_denied", "login Google dibatalkan: "+e)
		return
	}
	if q.Get("code") == "" {
		httpx.WriteErr(w, http.StatusBadRequest, "code_missing", "code tidak ada")
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()

	tok, err := h.oauthConfig(r).Exchange(ctx, q.Get("code"))
	if err != nil {
		slog.Warn("tukar code gagal", "err", err)
		httpx.WriteErr(w, http.StatusUnauthorized, "exchange_failed", "gagal menukar code ke Google")
		return
	}
	gu, err := fetchUserInfo(ctx, tok)
	if err != nil {
		slog.Warn("ambil userinfo gagal", "err", err)
		httpx.WriteErr(w, http.StatusBadGateway, "userinfo_failed", "gagal mengambil profil Google")
		return
	}

	u, err := h.upsertGoogleUser(ctx, gu)
	if err != nil {
		slog.Error("simpan user gagal", "err", err)
		httpx.WriteErr(w, http.StatusInternalServerError, "db", "gagal menyimpan user")
		return
	}

	token, err := h.sessionToken(u)
	if err != nil {
		httpx.WriteErr(w, http.StatusInternalServerError, "internal", "gagal membuat sesi")
		return
	}
	h.setSessionCookie(w, token)
	slog.Info("login", "user", u.ID, "has_username", u.HasUsername())
	// Token di fragment tidak terkirim ke server/log; frontend menyimpannya untuk header Authorization.
	http.Redirect(w, r, h.frontendURL(r)+"#token="+token, http.StatusFound)
}

func (h *Handler) sessionToken(u User) (string, error) {
	return signSession(h.cfg.JWTSecret, u.ID, h.now())
}

func (h *Handler) setSessionCookie(w http.ResponseWriter, token string) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookie,
		Value:    token,
		Path:     "/",
		MaxAge:   int((30 * 24 * time.Hour).Seconds()),
		HttpOnly: true,
		Secure:   h.cfg.CookieSecure,
		SameSite: h.sessionSameSite(),
	})
}

// setSession membuat JWT dan memasang cookie sesi (dipakai dev login / klien same-origin).
func (h *Handler) setSession(w http.ResponseWriter, u User) error {
	token, err := h.sessionToken(u)
	if err != nil {
		return err
	}
	h.setSessionCookie(w, token)
	return nil
}

// sessionSameSite None di HTTPS supaya cookie terkirim dari frontend Vercel (beda origin).
func (h *Handler) sessionSameSite() http.SameSite {
	if h.cfg.CookieSecure {
		return http.SameSiteNoneMode
	}
	return http.SameSiteLaxMode
}

// devLogin login tanpa Google sebagai user yang sudah punya username.
// Hanya didaftarkan kalau DEV_LOGIN=true; untuk membuka aplikasi dari device lain di LAN.
func (h *Handler) devLogin(w http.ResponseWriter, r *http.Request) {
	// Tolak host publik (mis. tunnel) supaya bypass ini tetap hanya untuk LAN/localhost.
	if !devLoginAllowed(r.Host) {
		slog.Warn("dev login ditolak: bukan host LAN", "host", r.Host)
		http.NotFound(w, r)
		return
	}
	var body struct {
		Username string `json:"username"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&body); err != nil {
		httpx.WriteErr(w, http.StatusBadRequest, "body_invalid", "body harus JSON {username}")
		return
	}
	var u User
	err := h.pool.QueryRow(r.Context(),
		`select id, username, email, display_name, avatar_url from users where username = $1`,
		normalizeUsername(body.Username)).
		Scan(&u.ID, &u.Username, &u.Email, &u.DisplayName, &u.AvatarURL)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			httpx.WriteErr(w, http.StatusNotFound, "user_not_found", "username tidak ditemukan")
			return
		}
		slog.Error("dev login gagal", "err", err)
		httpx.WriteErr(w, http.StatusInternalServerError, "db", "gagal membaca user")
		return
	}
	if err := h.setSession(w, u); err != nil {
		httpx.WriteErr(w, http.StatusInternalServerError, "internal", "gagal membuat sesi")
		return
	}
	slog.Info("dev login", "user", u.ID)
	httpx.WriteJSON(w, http.StatusOK, meResponse{User: u, HasUsername: u.HasUsername()})
}

// devLoginAllowed hanya untuk localhost, IP private, atau hostname mDNS (.local).
func devLoginAllowed(hostport string) bool {
	host := hostport
	if h, _, err := net.SplitHostPort(hostport); err == nil {
		host = h
	}
	if host == "localhost" || strings.HasSuffix(host, ".local") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && (ip.IsLoopback() || ip.IsPrivate())
}

func (h *Handler) logout(w http.ResponseWriter, _ *http.Request) {
	clearCookie(w, sessionCookie, h.cfg.CookieSecure, h.sessionSameSite())
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) me(w http.ResponseWriter, r *http.Request) {
	u, err := h.UserFromRequest(r)
	if err != nil {
		h.writeUserErr(w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, meResponse{User: u, HasUsername: u.HasUsername()})
}

func (h *Handler) setUsername(w http.ResponseWriter, r *http.Request) {
	u, err := h.UserFromRequest(r)
	if err != nil {
		h.writeUserErr(w, err)
		return
	}

	var body struct {
		Username string `json:"username"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&body); err != nil {
		httpx.WriteErr(w, http.StatusBadRequest, "body_invalid", "body harus JSON {username}")
		return
	}
	name := normalizeUsername(body.Username)
	if msg := usernameProblem(name); msg != "" {
		httpx.WriteErr(w, http.StatusBadRequest, "username_invalid", msg)
		return
	}

	row := h.pool.QueryRow(r.Context(),
		`update users set username = $2 where id = $1
		 returning id, username, email, display_name, avatar_url`, u.ID, name)

	var res User
	if err := row.Scan(&res.ID, &res.Username, &res.Email, &res.DisplayName, &res.AvatarURL); err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			httpx.WriteErr(w, http.StatusConflict, "username_taken", "username sudah dipakai")
			return
		}
		slog.Error("set username gagal", "err", err)
		httpx.WriteErr(w, http.StatusInternalServerError, "db", "gagal menyimpan username")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, meResponse{User: res, HasUsername: res.HasUsername()})
}

func (h *Handler) setDisplayName(w http.ResponseWriter, r *http.Request) {
	u, err := h.UserFromRequest(r)
	if err != nil {
		h.writeUserErr(w, err)
		return
	}

	var body struct {
		DisplayName string `json:"display_name"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&body); err != nil {
		httpx.WriteErr(w, http.StatusBadRequest, "body_invalid", `body harus JSON {"display_name":"..."}`)
		return
	}
	name := strings.TrimSpace(body.DisplayName)
	switch n := utf8.RuneCountInString(name); {
	case n == 0:
		httpx.WriteErr(w, http.StatusBadRequest, "name_invalid", "nama wajib diisi")
		return
	case n > 60:
		httpx.WriteErr(w, http.StatusBadRequest, "name_invalid", "nama maksimal 60 karakter")
		return
	}

	row := h.pool.QueryRow(r.Context(),
		`update users set display_name = $2 where id = $1
		 returning id, username, email, display_name, avatar_url`, u.ID, name)

	var res User
	if err := row.Scan(&res.ID, &res.Username, &res.Email, &res.DisplayName, &res.AvatarURL); err != nil {
		slog.Error("set nama gagal", "err", err)
		httpx.WriteErr(w, http.StatusInternalServerError, "db", "gagal menyimpan nama")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, meResponse{User: res, HasUsername: res.HasUsername()})
}

func (h *Handler) writeUserErr(w http.ResponseWriter, err error) {
	if errors.Is(err, ErrUnauthorized) {
		httpx.WriteErr(w, http.StatusUnauthorized, "unauthorized", "belum login")
		return
	}
	slog.Error("baca user gagal", "err", err)
	httpx.WriteErr(w, http.StatusInternalServerError, "db", "gagal membaca user")
}

var errUserNotFound = errors.New("user tidak ada")

func (h *Handler) userByID(ctx context.Context, id string) (User, error) {
	var u User
	err := h.pool.QueryRow(ctx,
		`select id, username, email, display_name, avatar_url from users where id = $1`, id).
		Scan(&u.ID, &u.Username, &u.Email, &u.DisplayName, &u.AvatarURL)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return User{}, errUserNotFound
		}
		return User{}, fmt.Errorf("query user: %w", err)
	}
	return u, nil
}

type googleUser struct {
	Sub           string `json:"sub"`
	Email         string `json:"email"`
	Name          string `json:"name"`
	Picture       string `json:"picture"`
	EmailVerified bool   `json:"email_verified"`
}

func fetchUserInfo(ctx context.Context, tok *oauth2.Token) (googleUser, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, userInfoURL, nil)
	if err != nil {
		return googleUser{}, err
	}
	tok.SetAuthHeader(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return googleUser{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return googleUser{}, fmt.Errorf("userinfo status %d", resp.StatusCode)
	}
	var gu googleUser
	if err := json.NewDecoder(resp.Body).Decode(&gu); err != nil {
		return googleUser{}, err
	}
	if gu.Sub == "" {
		return googleUser{}, errors.New("userinfo tanpa sub")
	}
	if gu.Name == "" {
		gu.Name = gu.Email
	}
	return gu, nil
}

func (h *Handler) upsertGoogleUser(ctx context.Context, gu googleUser) (User, error) {
	var u User
	err := h.pool.QueryRow(ctx,
		`insert into users (google_id, email, display_name, avatar_url)
		 values ($1, $2, $3, nullif($4, ''))
		 on conflict (google_id) do update
		   set email = excluded.email,
		       avatar_url = case when users.avatar_custom then users.avatar_url else excluded.avatar_url end
		 returning id, username, email, display_name, avatar_url`,
		gu.Sub, gu.Email, gu.Name, gu.Picture).
		Scan(&u.ID, &u.Username, &u.Email, &u.DisplayName, &u.AvatarURL)
	if err != nil {
		return User{}, fmt.Errorf("upsert user: %w", err)
	}
	return u, nil
}

func randomState() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func clearCookie(w http.ResponseWriter, name string, secure bool, sameSite http.SameSite) {
	http.SetCookie(w, &http.Cookie{
		Name:     name,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   secure,
		SameSite: sameSite,
	})
}
