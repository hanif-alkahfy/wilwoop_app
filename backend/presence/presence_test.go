package presence

import "testing"

func TestConnectDisconnect(t *testing.T) {
	tr := New()
	if tr.Online("u1") {
		t.Fatal("user belum connect harusnya offline")
	}
	tr.Connect("u1")
	tr.Connect("u1") // dua tab
	if !tr.Online("u1") {
		t.Fatal("harusnya online")
	}
	tr.Disconnect("u1")
	if !tr.Online("u1") {
		t.Fatal("masih ada satu koneksi, harusnya tetap online")
	}
	tr.Disconnect("u1")
	if tr.Online("u1") {
		t.Fatal("semua koneksi tutup, harusnya offline")
	}
	tr.Disconnect("u1") // tidak boleh panic atau negatif
	if tr.Online("u1") {
		t.Fatal("harusnya offline")
	}
}
