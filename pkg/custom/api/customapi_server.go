package api

import (
	"context"
	"encoding/hex"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	restfulspec "github.com/emicklei/go-restful-openapi/v2"
	"github.com/emicklei/go-restful/v3"

	"github.com/xbapps/xbvr/pkg/config"
	"github.com/xbapps/xbvr/pkg/models"
)

type ServerResource struct{}

type ServerStatusInfo struct {
	Configured      bool   `json:"configured"`
	Name            string `json:"name"`
	Host            string `json:"host"`
	MacAddress      string `json:"macAddress"`
	StatusPort      int    `json:"statusPort"`
	Status          string `json:"status"` // "online", "offline", "unconfigured"
	CheckedAt       string `json:"checkedAt"`
	WolState        string `json:"wolState"`        // "idle", "waking", "online", "timeout"
	WolPacketsSent  int    `json:"wolPacketsSent"`
	WolPingAttempts int    `json:"wolPingAttempts"`
	WolMessage      string `json:"wolMessage"`
}

type StorageVolumeInfo struct {
	ID          uint   `json:"id"`
	Path        string `json:"path"`
	Type        string `json:"type"`
	IsAvailable bool   `json:"isAvailable"`
	FreeBytes   uint64 `json:"freeBytes"`
	TotalBytes  uint64 `json:"totalBytes"`
}

type SystemStatusResponse struct {
	Server  ServerStatusInfo    `json:"server"`
	Storage []StorageVolumeInfo `json:"storage"`
}

type WOLRequest struct {
	MacAddress       string `json:"macAddress"`
	BroadcastAddress string `json:"broadcastAddress"`
	WolPort          int    `json:"wolPort"`
	Host             string `json:"host"`
}

const (
	defaultWOLBurstCount    = 3
	defaultWOLBurstInterval = 200 * time.Millisecond
	defaultWOLPingInterval  = 3 * time.Second
	defaultWOLMaxWait       = 60 * time.Second
)

type wolTrackerState struct {
	mu           sync.Mutex
	state        string // "idle", "waking", "online", "timeout"
	packetsSent  int
	pingAttempts int
	message      string
	updatedAt    time.Time
	cancel       context.CancelFunc
}

var wolTracker = &wolTrackerState{
	state: "idle",
}

var (
	sendMagicPacketFunc = sendMagicPacket
	pingHostFunc        = pingHost
)

func (w *wolTrackerState) snapshot() (state string, packetsSent int, pingAttempts int, message string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.state == "" {
		return "idle", 0, 0, ""
	}
	return w.state, w.packetsSent, w.pingAttempts, w.message
}

func (i ServerResource) WebService() *restful.WebService {
	tags := []string{"CustomServer"}

	ws := new(restful.WebService)
	ws.Path("/api_custom/server").
		Consumes(restful.MIME_JSON).
		Produces(restful.MIME_JSON)

	ws.Route(ws.GET("/status").To(i.getStatus).
		Metadata(restfulspec.KeyOpenAPITags, tags))

	ws.Route(ws.POST("/wol").To(i.wakeOnLAN).
		Metadata(restfulspec.KeyOpenAPITags, tags))

	return ws
}

// ParseMACAddress parses MAC addresses in standard formats (AA:BB:CC:DD:EE:FF, AA-BB-CC-DD-EE-FF, AABB.CCDD.EEFF, or AABBCCDDEEFF).
func ParseMACAddress(raw string) (net.HardwareAddr, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil, fmt.Errorf("MACアドレスが空です")
	}

	if hw, err := net.ParseMAC(trimmed); err == nil {
		if len(hw) != 6 {
			return nil, fmt.Errorf("6バイトのMACアドレスを指定してください")
		}
		return hw, nil
	}

	// Support 12-char hex string without separators
	clean := strings.NewReplacer(":", "", "-", "", ".", "").Replace(trimmed)
	if len(clean) == 12 {
		decoded, err := hex.DecodeString(clean)
		if err == nil && len(decoded) == 6 {
			return net.HardwareAddr(decoded), nil
		}
	}

	return nil, fmt.Errorf("不正なMACアドレス形式です: %s", raw)
}

// BuildMagicPacket constructs a 102-byte Wake-on-LAN magic packet.
func BuildMagicPacket(hw net.HardwareAddr) ([]byte, error) {
	if len(hw) != 6 {
		return nil, fmt.Errorf("MACアドレスは6バイトである必要があります")
	}
	packet := make([]byte, 102)
	for i := 0; i < 6; i++ {
		packet[i] = 0xFF
	}
	for i := 1; i <= 16; i++ {
		copy(packet[i*6:], hw)
	}
	return packet, nil
}

type broadcastTarget struct {
	localIP net.IP
	remote  string
}

func collectBroadcastTargets(broadcastAddr string, port int) []broadcastTarget {
	if port <= 0 || port > 65535 {
		port = 9
	}
	addr := strings.TrimSpace(broadcastAddr)
	if addr == "" {
		addr = "255.255.255.255"
	}

	seen := map[string]struct{}{}
	var targets []broadcastTarget
	addTarget := func(localIP net.IP, ip string) {
		remote := net.JoinHostPort(ip, strconv.Itoa(port))
		localStr := ""
		if localIP != nil {
			localStr = localIP.String()
		}
		key := localStr + "->" + remote
		if _, ok := seen[key]; !ok {
			seen[key] = struct{}{}
			targets = append(targets, broadcastTarget{localIP: localIP, remote: remote})
		}
	}

	addTarget(nil, addr)

	// When using global broadcast, also send from each active IPv4 interface to its directed broadcast
	// so multi-NIC Windows hosts (e.g. with WSL/Hyper-V/VPN) transmit the packet on the physical LAN.
	if addr == "255.255.255.255" {
		ifaces, err := net.Interfaces()
		if err == nil {
			for _, iface := range ifaces {
				if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
					continue
				}
				addrs, err := iface.Addrs()
				if err != nil {
					continue
				}
				for _, a := range addrs {
					ipNet, ok := a.(*net.IPNet)
					if !ok {
						continue
					}
					ip4 := ipNet.IP.To4()
					if ip4 == nil || len(ipNet.Mask) != 4 {
						continue
					}
					bcast := make(net.IP, 4)
					for i := 0; i < 4; i++ {
						bcast[i] = ip4[i] | ^ipNet.Mask[i]
					}
					addTarget(ip4, bcast.String())
					addTarget(ip4, "255.255.255.255")
				}
			}
		}
	}

	return targets
}

func sendMagicPacket(macStr, broadcastAddr string, port int) error {
	hw, err := ParseMACAddress(macStr)
	if err != nil {
		return err
	}
	packet, err := BuildMagicPacket(hw)
	if err != nil {
		return err
	}

	targets := collectBroadcastTargets(broadcastAddr, port)
	var lastErr error
	sentCount := 0
	for _, target := range targets {
		udpAddr, err := net.ResolveUDPAddr("udp4", target.remote)
		if err != nil {
			lastErr = err
			continue
		}
		var laddr *net.UDPAddr
		if target.localIP != nil {
			laddr = &net.UDPAddr{IP: target.localIP, Port: 0}
		}
		conn, err := net.DialUDP("udp4", laddr, udpAddr)
		if err != nil {
			lastErr = err
			continue
		}
		_, writeErr := conn.Write(packet)
		conn.Close()
		if writeErr != nil {
			lastErr = writeErr
			continue
		}
		sentCount++
	}

	if sentCount == 0 && lastErr != nil {
		return fmt.Errorf("マジックパケットの送信に失敗しました: %w", lastErr)
	}
	return nil
}

func sendMagicPacketBurst(macStr, broadcastAddr string, port, count int, interval time.Duration) (int, error) {
	if count <= 0 {
		count = 1
	}
	sent := 0
	var lastErr error
	for i := 0; i < count; i++ {
		if i > 0 && interval > 0 {
			time.Sleep(interval)
		}
		if err := sendMagicPacketFunc(macStr, broadcastAddr, port); err != nil {
			lastErr = err
			continue
		}
		sent++
	}
	if sent == 0 && lastErr != nil {
		return 0, lastErr
	}
	return sent, nil
}

func pingHost(host string) bool {
	host = strings.TrimSpace(host)
	if host == "" {
		return false
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()

	var cmd *exec.Cmd
	if runtime.GOOS == "windows" {
		cmd = exec.CommandContext(ctx, "ping", "-n", "1", "-w", "1000", host)
	} else {
		cmd = exec.CommandContext(ctx, "ping", "-c", "1", "-W", "1", host)
	}
	return cmd.Run() == nil
}

func checkServerOnline(host string, port int) bool {
	host = strings.TrimSpace(host)
	if host == "" {
		return false
	}

	if port > 0 {
		conn, err := net.DialTimeout("tcp", net.JoinHostPort(host, strconv.Itoa(port)), 1500*time.Millisecond)
		if err != nil {
			return false
		}
		conn.Close()
		return true
	}

	return pingHostFunc(host)
}

func startWOLWakeMonitor(mac, broadcast string, port int, host string, initialPackets int, pingInterval, maxWait time.Duration) {
	if pingInterval <= 0 {
		pingInterval = defaultWOLPingInterval
	}
	if maxWait <= 0 {
		maxWait = defaultWOLMaxWait
	}

	wolTracker.mu.Lock()
	if wolTracker.cancel != nil {
		wolTracker.cancel()
	}
	ctx, cancel := context.WithTimeout(context.Background(), maxWait)
	wolTracker.cancel = cancel
	wolTracker.state = "waking"
	wolTracker.packetsSent = initialPackets
	wolTracker.pingAttempts = 0
	wolTracker.message = fmt.Sprintf("WOLパケット送信済み (%d回) - PINGで起動確認中 (%s)", initialPackets, host)
	wolTracker.updatedAt = time.Now()
	wolTracker.mu.Unlock()

	go func() {
		defer cancel()
		ticker := time.NewTicker(pingInterval)
		defer ticker.Stop()

		attempt := 0
		for {
			select {
			case <-ctx.Done():
				wolTracker.mu.Lock()
				if wolTracker.state == "waking" {
					wolTracker.state = "timeout"
					wolTracker.message = fmt.Sprintf("PINGによる起動確認がタイムアウトしました (%s / 送信%d回・PING%d回)", host, wolTracker.packetsSent, wolTracker.pingAttempts)
					wolTracker.updatedAt = time.Now()
				}
				wolTracker.mu.Unlock()
				log.Warnf("WOL wake monitor timed out for %s (%s)", host, mac)
				return
			case <-ticker.C:
				attempt++
				online := pingHostFunc(host)

				wolTracker.mu.Lock()
				if wolTracker.state != "waking" {
					wolTracker.mu.Unlock()
					return
				}
				wolTracker.pingAttempts = attempt
				if online {
					wolTracker.state = "online"
					wolTracker.message = fmt.Sprintf("サーバの起動をPINGで確認しました (%s / 送信%d回・PING%d回)", host, wolTracker.packetsSent, attempt)
					wolTracker.updatedAt = time.Now()
					wolTracker.mu.Unlock()
					log.Infof("WOL wake confirmed via PING for %s (packets=%d, attempts=%d)", host, wolTracker.packetsSent, attempt)
					return
				}
				wolTracker.mu.Unlock()

				// Re-send WOL burst every 2nd failed ping attempt (~6 seconds) to overcome dropped packets
				if attempt%2 == 0 {
					sent, err := sendMagicPacketBurst(mac, broadcast, port, defaultWOLBurstCount, defaultWOLBurstInterval)
					if err != nil {
						log.Warnf("WOL retry burst failed for %s: %v", mac, err)
					} else if sent > 0 {
						wolTracker.mu.Lock()
						if wolTracker.state == "waking" {
							wolTracker.packetsSent += sent
							wolTracker.message = fmt.Sprintf("WOLパケット再送済み (計%d回) - PINGで起動確認中 (%s / %d回目)", wolTracker.packetsSent, host, attempt)
							wolTracker.updatedAt = time.Now()
						}
						wolTracker.mu.Unlock()
						log.Infof("Re-sent WOL burst (%d packets) to %s while waiting for PING (%s)", sent, mac, host)
					}
				} else {
					wolTracker.mu.Lock()
					if wolTracker.state == "waking" {
						wolTracker.message = fmt.Sprintf("WOLパケット送信済み (計%d回) - PINGで起動確認中 (%s / %d回目)", wolTracker.packetsSent, host, attempt)
						wolTracker.updatedAt = time.Now()
					}
					wolTracker.mu.Unlock()
				}
			}
		}
	}()
}

func getStorageVolumesInfo() []StorageVolumeInfo {
	db, err := models.GetDB()
	if err != nil {
		return []StorageVolumeInfo{}
	}
	defer db.Close()

	var volumes []models.Volume
	db.Find(&volumes)

	result := make([]StorageVolumeInfo, 0, len(volumes))
	for _, vol := range volumes {
		info := StorageVolumeInfo{
			ID:   vol.ID,
			Path: vol.Path,
			Type: vol.Type,
		}
		if vol.Type == "local" {
			if _, statErr := os.Stat(vol.Path); statErr == nil {
				freeBytes, totalBytes, diskErr := getDiskSpace(vol.Path)
				if diskErr == nil {
					info.IsAvailable = true
					info.FreeBytes = freeBytes
					info.TotalBytes = totalBytes
				}
			}
		} else {
			info.IsAvailable = vol.IsAvailable
		}
		result = append(result, info)
	}
	return result
}

func (i ServerResource) getStatus(req *restful.Request, resp *restful.Response) {
	sc := config.Config.Custom.ServerControl
	name := strings.TrimSpace(sc.ServerName)
	if name == "" {
		name = "Server"
	}

	status := "unconfigured"
	if strings.TrimSpace(sc.Host) != "" {
		if checkServerOnline(sc.Host, sc.StatusPort) {
			status = "online"
		} else {
			status = "offline"
		}
	}

	wolState, wolPackets, wolPings, wolMsg := wolTracker.snapshot()
	out := SystemStatusResponse{
		Server: ServerStatusInfo{
			Configured:      strings.TrimSpace(sc.MacAddress) != "" || strings.TrimSpace(sc.Host) != "",
			Name:            name,
			Host:            sc.Host,
			MacAddress:      sc.MacAddress,
			StatusPort:      sc.StatusPort,
			Status:          status,
			CheckedAt:       time.Now().Format(time.RFC3339),
			WolState:        wolState,
			WolPacketsSent:  wolPackets,
			WolPingAttempts: wolPings,
			WolMessage:      wolMsg,
		},
		Storage: getStorageVolumesInfo(),
	}

	resp.WriteHeaderAndEntity(http.StatusOK, out)
}

func (i ServerResource) wakeOnLAN(req *restful.Request, resp *restful.Response) {
	var body WOLRequest
	_ = req.ReadEntity(&body)

	sc := config.Config.Custom.ServerControl
	mac := strings.TrimSpace(body.MacAddress)
	if mac == "" {
		mac = strings.TrimSpace(sc.MacAddress)
	}
	broadcast := strings.TrimSpace(body.BroadcastAddress)
	if broadcast == "" {
		broadcast = strings.TrimSpace(sc.BroadcastAddress)
	}
	port := body.WolPort
	if port <= 0 {
		port = sc.WolPort
	}
	host := strings.TrimSpace(body.Host)
	if host == "" {
		host = strings.TrimSpace(sc.Host)
	}

	if mac == "" {
		resp.WriteHeaderAndEntity(http.StatusBadRequest, map[string]string{
			"error": "MACアドレスが設定されていません。オプションでMACアドレスを登録してください。",
		})
		return
	}

	// Send initial burst (multiple packets) since a single UDP magic packet is often dropped
	burstCount := defaultWOLBurstCount
	if host == "" {
		// When no host is configured for PING verification, send 5 packets immediately
		burstCount = 5
	}
	sent, err := sendMagicPacketBurst(mac, broadcast, port, burstCount, defaultWOLBurstInterval)
	if err != nil {
		log.Errorf("WOL send failed: %v", err)
		resp.WriteHeaderAndEntity(http.StatusBadRequest, map[string]string{
			"error": err.Error(),
		})
		return
	}

	log.Infof("Sent initial WOL magic packet burst (%d packets) to %s (broadcast: %s, port: %d)", sent, mac, broadcast, port)

	if host != "" {
		startWOLWakeMonitor(mac, broadcast, port, host, sent, defaultWOLPingInterval, defaultWOLMaxWait)
		resp.WriteHeaderAndEntity(http.StatusOK, map[string]interface{}{
			"ok":          true,
			"wolState":    "waking",
			"packetsSent": sent,
			"host":        host,
			"message":     fmt.Sprintf("WOLマジックパケットを%d回送信しました (%s)。PINGで起動確認・未応答時は自動再送します。", sent, mac),
		})
		return
	}

	resp.WriteHeaderAndEntity(http.StatusOK, map[string]interface{}{
		"ok":          true,
		"wolState":    "idle",
		"packetsSent": sent,
		"message":     fmt.Sprintf("WOLマジックパケットを%d回送信しました (%s)（ホスト未設定のためPING確認はスキップ）", sent, mac),
	})
}
