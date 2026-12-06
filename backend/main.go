package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"wilwoop/auth"
	"wilwoop/contacts"
	"wilwoop/db"
	"wilwoop/env"
	"wilwoop/presence"
	"wilwoop/profiles"
	"wilwoop/ws"
)

func main() {
	env.Load(".env", "../.env")

	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}

	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		slog.Error("DATABASE_URL kosong; isi .env (contoh di .env.example)")
		os.Exit(1)
	}

	startCtx, cancelStart := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancelStart()

	pool, err := db.Open(startCtx, dsn)
	if err != nil {
		slog.Error("database tidak siap", "err", err)
		os.Exit(1)
	}
	defer pool.Close()

	if err := db.Migrate(startCtx, pool); err != nil {
		slog.Error("migrasi gagal", "err", err)
		os.Exit(1)
	}
	slog.Info("database siap")

	authHandler, err := auth.New(pool, auth.Config{
		ClientID:     os.Getenv("GOOGLE_CLIENT_ID"),
		ClientSecret: os.Getenv("GOOGLE_CLIENT_SECRET"),
		RedirectURL:  os.Getenv("GOOGLE_REDIRECT_URL"),
		RedirectURLs: splitList(os.Getenv("GOOGLE_REDIRECT_URLS")),
		JWTSecret:    []byte(os.Getenv("JWT_SECRET")),
		CookieSecure: os.Getenv("COOKIE_SECURE") == "true",
		FrontendURL:  os.Getenv("FRONTEND_URL"),
		AvatarDir:    os.Getenv("AVATAR_DIR"),
		DevLogin:     os.Getenv("DEV_LOGIN") == "true",
	})
	if err != nil {
		slog.Error("konfigurasi auth tidak lengkap", "err", err)
		os.Exit(1)
	}
	if os.Getenv("DEV_LOGIN") == "true" {
		slog.Warn("DEV_LOGIN aktif: login tanpa Google tersedia di POST /auth/dev; jangan pakai di produksi")
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", handleHealth)
	authHandler.Register(mux)

	tracker := presence.New()
	hub := ws.New(authHandler, tracker, pool)
	contacts.New(pool, authHandler, tracker, hub).Register(mux)
	profiles.New(pool, authHandler, hub).Register(mux)
	hub.Register(mux)

	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	go func() {
		slog.Info("server listening", "addr", srv.Addr)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			slog.Error("server failed", "err", err)
			os.Exit(1) // exit code harus gagal supaya supervisor bisa restart
		}
	}()

	<-ctx.Done()
	slog.Info("shutting down")

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		slog.Error("shutdown failed", "err", err)
		os.Exit(1)
	}
	slog.Info("stopped")
}

func handleHealth(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Write([]byte(`{"status":"ok"}`))
}

// splitList memecah "a,b , c" jadi slice tanpa spasi kosong.
func splitList(s string) []string {
	if strings.TrimSpace(s) == "" {
		return nil
	}
	parts := strings.Split(s, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if v := strings.TrimSpace(p); v != "" {
			out = append(out, v)
		}
	}
	return out
}
