// Package db: koneksi PostgreSQL dan migrasi.
package db

import (
	"context"
	_ "embed"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed migrations.sql
var migrations string

// Open membuat pool koneksi dan memastikan database bisa dihubungi.
func Open(ctx context.Context, dsn string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return nil, fmt.Errorf("parse DATABASE_URL: %w", err)
	}
	// migrations.sql berisi banyak statement sekaligus; simple protocol yang bisa itu.
	cfg.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeSimpleProtocol

	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("buat pool: %w", err)
	}

	pingCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if err := pool.Ping(pingCtx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping database: %w", err)
	}
	return pool, nil
}

// Migrate menjalankan migrations.sql. Semua statement idempoten.
// Advisory lock mencegah dua proses (mis. beberapa paket test) migrasi bersamaan.
func Migrate(ctx context.Context, pool *pgxpool.Pool) error {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("migrasi: %w", err)
	}
	defer tx.Rollback(ctx)

	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(4747)`); err != nil {
		return fmt.Errorf("migrasi lock: %w", err)
	}
	if _, err := tx.Exec(ctx, migrations); err != nil {
		return fmt.Errorf("migrasi: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("migrasi commit: %w", err)
	}
	return nil
}
