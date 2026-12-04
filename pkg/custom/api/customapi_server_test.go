package api

import (
	"bytes"
	"net"
	"os"
	"testing"
)

func TestParseMACAddress(t *testing.T) {
	validCases := []string{
		"AA:BB:CC:DD:EE:FF",
		"aa-bb-cc-dd-ee-ff",
		"aabb.ccdd.eeff",
		"AABBCCDDEEFF",
		" 01:23:45:67:89:ab ",
	}
	for _, tc := range validCases {
		hw, err := ParseMACAddress(tc)
		if err != nil {
			t.Fatalf("expected valid MAC for %q, got error: %v", tc, err)
		}
		if len(hw) != 6 {
			t.Fatalf("expected 6 bytes for %q, got %d", tc, len(hw))
		}
	}

	invalidCases := []string{
		"",
		"   ",
		"ZZ:BB:CC:DD:EE:FF",
		"AA:BB:CC:DD:EE",
		"AABBCCDDEE",
	}
	for _, tc := range invalidCases {
		if _, err := ParseMACAddress(tc); err == nil {
			t.Fatalf("expected error for invalid MAC %q", tc)
		}
	}
}

func TestBuildMagicPacket(t *testing.T) {
	hw, err := ParseMACAddress("01:23:45:67:89:AB")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	pkt, err := BuildMagicPacket(hw)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(pkt) != 102 {
		t.Fatalf("expected packet length 102, got %d", len(pkt))
	}
	if !bytes.Equal(pkt[:6], []byte{0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF}) {
		t.Fatalf("expected 6 0xFF header bytes, got %x", pkt[:6])
	}
	for i := 1; i <= 16; i++ {
		chunk := pkt[i*6 : (i+1)*6]
		if !bytes.Equal(chunk, hw) {
			t.Fatalf("repetition %d mismatch: got %x, want %x", i, chunk, hw)
		}
	}
}

func TestCheckServerOnlineTCP(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("failed to listen: %v", err)
	}
	defer ln.Close()

	addr := ln.Addr().(*net.TCPAddr)
	if !checkServerOnline("127.0.0.1", addr.Port) {
		t.Fatalf("expected listening TCP port %d to report online", addr.Port)
	}

	ln.Close()
	if checkServerOnline("127.0.0.1", addr.Port) {
		t.Fatalf("expected closed TCP port %d to report offline", addr.Port)
	}
}

func TestGetDiskSpace(t *testing.T) {
	wd, err := os.Getwd()
	if err != nil {
		t.Fatalf("failed to get working dir: %v", err)
	}
	free, total, err := getDiskSpace(wd)
	if err != nil {
		t.Fatalf("getDiskSpace failed: %v", err)
	}
	if total == 0 {
		t.Fatalf("expected totalBytes > 0")
	}
	if free > total {
		t.Fatalf("expected freeBytes (%d) <= totalBytes (%d)", free, total)
	}
}

func TestSendMagicPacket(t *testing.T) {
	if err := sendMagicPacket("AA:BB:CC:DD:EE:FF", "255.255.255.255", 9); err != nil {
		t.Fatalf("sendMagicPacket failed: %v", err)
	}
}
