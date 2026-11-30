package db

import (
	"context"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"wilwoop/env"
)

func testPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	env.Load("../.env", ".env")
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		t.Skip("DATABASE_URL tidak diset dan ../.env tidak ditemukan")
	}

	ctx := context.Background()
	pool, err := Open(ctx, dsn)
	if err != nil {
		t.Fatalf("koneksi: %v", err)
	}
	if err := Migrate(ctx, pool); err != nil {
		t.Fatalf("migrasi: %v", err)
	}
	t.Cleanup(pool.Close)
	return pool
}

func uniqueName(prefix string) string {
	return fmt.Sprintf("%s%d", prefix, time.Now().UnixNano()%1_000_000_000)
}

func mkUser(t *testing.T, pool *pgxpool.Pool, username string) string {
	t.Helper()
	var id string
	err := pool.QueryRow(context.Background(),
		`insert into users (username, google_id, email, display_name)
		 values ($1, $2, $1 || '@test.local', 'Test') returning id`,
		username, "g-"+username).Scan(&id)
	if err != nil {
		t.Fatalf("buat user %q: %v", username, err)
	}
	t.Cleanup(func() {
		pool.Exec(context.Background(), `delete from users where id = $1`, id)
	})
	return id
}

func TestMigrateIdempoten(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	if err := Migrate(ctx, pool); err != nil {
		t.Fatalf("migrasi kedua harusnya aman: %v", err)
	}
}

func TestUsernameDitolak(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()

	invalid := []string{"", "ab", "Hanif", "hanif!", "a23456789012345678901"}
	for _, u := range invalid {
		tx, err := pool.Begin(ctx)
		if err != nil {
			t.Fatalf("begin: %v", err)
		}
		_, err = tx.Exec(ctx,
			`insert into users (username, google_id, email, display_name) values ($1,$2,'x@y.z','X')`,
			u, "g-invalid-"+u)
		tx.Rollback(ctx)
		if err == nil {
			t.Errorf("username %q harusnya ditolak constraint", u)
		}
	}
}

func TestSatuRequestPendingPerPasangan(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()

	a := mkUser(t, pool, uniqueName("ta"))
	b := mkUser(t, pool, uniqueName("tb"))

	if _, err := pool.Exec(ctx,
		`insert into contact_requests (from_user_id, to_user_id) values ($1,$2)`, a, b); err != nil {
		t.Fatalf("request pertama harusnya boleh: %v", err)
	}
	if _, err := pool.Exec(ctx,
		`insert into contact_requests (from_user_id, to_user_id) values ($1,$2)`, a, b); err == nil {
		t.Fatal("request pending kedua harusnya ditolak unique index")
	}
	if _, err := pool.Exec(ctx,
		`insert into contact_requests (from_user_id, to_user_id) values ($1,$2)`, b, a); err != nil {
		t.Fatalf("request arah sebaliknya harusnya boleh: %v", err)
	}
}

func TestKontakDiriSendiriDitolak(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()

	a := mkUser(t, pool, uniqueName("tc"))
	if _, err := pool.Exec(ctx,
		`insert into contacts (user_id, contact_id) values ($1,$1)`, a); err == nil {
		t.Fatal("kontak ke diri sendiri harusnya ditolak constraint")
	}
}
