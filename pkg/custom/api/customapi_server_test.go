package api

import (
	"bytes"
	"net"
	"os"
	"sync/atomic"
	"testing"
	"time"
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

func TestSendMagicPacketBurst(t *testing.T) {
	origSend := sendMagicPacketFunc
	defer func() { sendMagicPacketFunc = origSend }()

	var calls int32
	sendMagicPacketFunc = func(mac, broadcast string, port int) error {
		atomic.AddInt32(&calls, 1)
		return nil
	}

	sent, err := sendMagicPacketBurst("AA:BB:CC:DD:EE:FF", "255.255.255.255", 9, 4, 1*time.Millisecond)
	if err != nil {
		t.Fatalf("sendMagicPacketBurst failed: %v", err)
	}
	if sent != 4 || atomic.LoadInt32(&calls) != 4 {
		t.Fatalf("expected 4 packets sent, got sent=%d calls=%d", sent, atomic.LoadInt32(&calls))
	}
}

func TestWOLWakeMonitorConfirmsViaPingAndRetries(t *testing.T) {
	origSend := sendMagicPacketFunc
	origPing := pingHostFunc
	defer func() {
		sendMagicPacketFunc = origSend
		pingHostFunc = origPing
		wolTracker.mu.Lock()
		if wolTracker.cancel != nil {
			wolTracker.cancel()
		}
		wolTracker.state = "idle"
		wolTracker.mu.Unlock()
	}()

	var sendCalls int32
	var pingCalls int32
	sendMagicPacketFunc = func(mac, broadcast string, port int) error {
		atomic.AddInt32(&sendCalls, 1)
		return nil
	}
	// Fail first 2 pings (triggers retry burst on attempt 2), succeed on 3rd ping
	pingHostFunc = func(host string) bool {
		return atomic.AddInt32(&pingCalls, 1) >= 3
	}

	startWOLWakeMonitor("AA:BB:CC:DD:EE:FF", "255.255.255.255", 9, "192.168.1.100", 3, 15*time.Millisecond, 2*time.Second)

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		state, packets, pings, _ := wolTracker.snapshot()
		if state == "online" {
			if pings != 3 {
				t.Fatalf("expected 3 ping attempts, got %d", pings)
			}
			if packets <= 3 {
				t.Fatalf("expected retry WOL packets to be sent (>3), got %d", packets)
			}
			if atomic.LoadInt32(&sendCalls) == 0 {
				t.Fatalf("expected retry sendMagicPacketFunc calls > 0")
			}
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	state, _, _, msg := wolTracker.snapshot()
	t.Fatalf("expected wolTracker state 'online', got %q (%s)", state, msg)
}

func TestWOLWakeMonitorTimeout(t *testing.T) {
	origSend := sendMagicPacketFunc
	origPing := pingHostFunc
	defer func() {
		sendMagicPacketFunc = origSend
		pingHostFunc = origPing
		wolTracker.mu.Lock()
		if wolTracker.cancel != nil {
			wolTracker.cancel()
		}
		wolTracker.state = "idle"
		wolTracker.mu.Unlock()
	}()

	sendMagicPacketFunc = func(mac, broadcast string, port int) error { return nil }
	pingHostFunc = func(host string) bool { return false }

	startWOLWakeMonitor("AA:BB:CC:DD:EE:FF", "255.255.255.255", 9, "192.168.1.100", 3, 15*time.Millisecond, 70*time.Millisecond)

	deadline := time.Now().Add(1 * time.Second)
	for time.Now().Before(deadline) {
		state, _, _, _ := wolTracker.snapshot()
		if state == "timeout" {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	state, _, _, msg := wolTracker.snapshot()
	t.Fatalf("expected wolTracker state 'timeout', got %q (%s)", state, msg)
}
