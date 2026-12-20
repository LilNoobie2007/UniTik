package main

import (
	"encoding/json"
	"fmt"
	"log"
	"math"
	"net/http"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gorilla/websocket"
)

// TelemetryEvent tracks live booking and gate-scan telemetry ingested from PHP.
type TelemetryEvent struct {
	Type           string  `json:"type"`
	TicketCode     string  `json:"ticket_code"`
	EventTitle     string  `json:"event_title"`
	TierName       string  `json:"tier_name,omitempty"`
	Gate           string  `json:"gate"`
	HolderName     string  `json:"holder_name,omitempty"`
	SigVerified    bool    `json:"signature_verified"`
	BookingDevice  string  `json:"booking_device,omitempty"`
	FraudRiskScore float64 `json:"fraud_risk_score,omitempty"`
	RiskLevel      string  `json:"risk_level,omitempty"`
	RecordedAt     string  `json:"recorded_at"`
}

// ChatMessage represents a room message or organizer broadcast alert.
type ChatMessage struct {
	ID         string `json:"id"`
	Room       string `json:"room"`
	Kind       string `json:"kind"` // "chat" | "alert"
	SenderName string `json:"sender_name"`
	SenderRole string `json:"sender_role"`
	Text       string `json:"text"`
	SentAt     string `json:"sent_at"`
}

// GpsPingRequest is sent by volunteers/students during geofenced attendance sessions.
type GpsPingRequest struct {
	ScheduleID  string  `json:"schedule_id"`
	StudentID   string  `json:"student_id"`
	StudentName string  `json:"student_name"`
	Lat         float64 `json:"lat"`
	Lng         float64 `json:"lng"`
	AccuracyM   float64 `json:"accuracy_m"`
	TargetLat   float64 `json:"target_lat"`
	TargetLng   float64 `json:"target_lng"`
	RadiusM     float64 `json:"radius_m"`
}

// GpsPresence stores the latest geofence telemetry ping for a participant.
type GpsPresence struct {
	ScheduleID     string  `json:"schedule_id"`
	StudentID      string  `json:"student_id"`
	StudentName    string  `json:"student_name"`
	Lat            float64 `json:"lat"`
	Lng            float64 `json:"lng"`
	AccuracyM      int     `json:"accuracy_m"`
	DistanceM      int     `json:"distance_m"`
	InsideGeofence bool    `json:"inside_geofence"`
	UpdatedAt      string  `json:"updated_at"`
	updatedUnix    int64
}

type WSClient struct {
	conn     *websocket.Conn
	send     chan []byte
	room     string
	userName string
	role     string
}

type wsInbound struct {
	Type string `json:"type"` // "chat" | "alert"
	Text string `json:"text"`
}

type RadarHub struct {
	startedAt      time.Time
	totalAdmitted  atomic.Int64
	totalDuplicate atomic.Int64
	totalForged    atomic.Int64
	totalDenied    atomic.Int64
	totalBookings  atomic.Int64
	totalGpsPings  atomic.Int64
	msgSeq         atomic.Int64

	mu      sync.RWMutex
	recent  []TelemetryEvent
	rooms   map[string]map[*WSClient]bool
	history map[string][]ChatMessage
	gpsMap  map[string]map[string]GpsPresence // scheduleID -> studentID -> presence
}

func NewRadarHub() *RadarHub {
	return &RadarHub{
		startedAt: time.Now().UTC(),
		recent:    make([]TelemetryEvent, 0, 50),
		rooms:     make(map[string]map[*WSClient]bool),
		history:   make(map[string][]ChatMessage),
		gpsMap:    make(map[string]map[string]GpsPresence),
	}
}

func cleanRoom(raw string) string {
	room := strings.ToLower(strings.TrimSpace(raw))
	if room == "" {
		return "ops:global"
	}
	if len(room) > 80 {
		room = room[:80]
	}
	return room
}

func isAllowedOrigin(origin string) bool {
	if origin == "" {
		return true
	}
	low := strings.ToLower(strings.TrimSpace(origin))
	prefixes := []string{
		"http://localhost:",
		"http://127.0.0.1:",
		"http://192.168.",
		"http://10.",
		"http://172.",
		"https://localhost:",
	}
	for _, p := range prefixes {
		if strings.HasPrefix(low, p) {
			return true
		}
	}
	if strings.HasPrefix(low, "https://") && strings.HasSuffix(low, ".trycloudflare.com") {
		return true
	}
	return low == "http://localhost" || low == "http://127.0.0.1"
}

var wsUpgrader = websocket.Upgrader{
	ReadBufferSize:  2048,
	WriteBufferSize: 2048,
	CheckOrigin: func(r *http.Request) bool {
		return isAllowedOrigin(r.Header.Get("Origin"))
	},
}

func haversineMeters(lat1, lng1, lat2, lng2 float64) float64 {
	const earthRadiusM = 6371000.0
	dLat := (lat2 - lat1) * math.Pi / 180.0
	dLng := (lng2 - lng1) * math.Pi / 180.0
	rLat1 := lat1 * math.Pi / 180.0
	rLat2 := lat2 * math.Pi / 180.0

	a := math.Sin(dLat/2)*math.Sin(dLat/2) +
		math.Cos(rLat1)*math.Cos(rLat2)*math.Sin(dLng/2)*math.Sin(dLng/2)
	c := 2 * math.Atan2(math.Sqrt(a), math.Sqrt(1-a))
	return earthRadiusM * c
}

func (h *RadarHub) Register(c *WSClient) int {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.rooms[c.room] == nil {
		h.rooms[c.room] = make(map[*WSClient]bool)
	}
	h.rooms[c.room][c] = true
	return len(h.rooms[c.room])
}

func (h *RadarHub) Unregister(c *WSClient) int {
	h.mu.Lock()
	defer h.mu.Unlock()
	members, ok := h.rooms[c.room]
	if !ok {
		return 0
	}
	if _, exists := members[c]; exists {
		delete(members, c)
		close(c.send)
	}
	remaining := len(members)
	if remaining == 0 {
		delete(h.rooms, c.room)
	}
	return remaining
}

func (h *RadarHub) Broadcast(room string, payload any) {
	raw, err := json.Marshal(payload)
	if err != nil {
		return
	}

	h.mu.RLock()
	defer h.mu.RUnlock()
	for client := range h.rooms[room] {
		select {
		case client.send <- raw:
		default:
			// Slow consumer; drop frame rather than blocking hub goroutines
		}
	}
}

func (h *RadarHub) AddChatMessage(room, kind, senderName, senderRole, text string) ChatMessage {
	room = cleanRoom(room)
	if kind != "alert" {
		kind = "chat"
	}
	if senderName == "" {
		senderName = "Campus Member"
	}
	if senderRole == "" {
		senderRole = "member"
	}

	seq := h.msgSeq.Add(1)
	msg := ChatMessage{
		ID:         fmt.Sprintf("msg_%d_%d", time.Now().UnixMilli(), seq),
		Room:       room,
		Kind:       kind,
		SenderName: senderName,
		SenderRole: senderRole,
		Text:       text,
		SentAt:     time.Now().UTC().Format(time.RFC3339),
	}

	h.mu.Lock()
	list := h.history[room]
	if len(list) >= 100 {
		copy(list, list[1:])
		list[len(list)-1] = msg
	} else {
		list = append(list, msg)
	}
	h.history[room] = list
	h.mu.Unlock()

	envelope := map[string]any{
		"type":    kind,
		"message": msg,
	}
	h.Broadcast(room, envelope)
	if kind == "alert" && room != "ops:global" {
		h.Broadcast("ops:global", envelope)
	}
	return msg
}

func (h *RadarHub) RoomHistory(room string) ([]ChatMessage, int) {
	room = cleanRoom(room)
	h.mu.RLock()
	defer h.mu.RUnlock()

	src := h.history[room]
	out := make([]ChatMessage, len(src))
	copy(out, src)
	return out, len(h.rooms[room])
}

func (h *RadarHub) RecordGpsPing(req GpsPingRequest) GpsPresence {
	h.totalGpsPings.Add(1)
	now := time.Now().UTC()

	dist := 0.0
	inside := true
	if req.RadiusM > 0 {
		dist = haversineMeters(req.Lat, req.Lng, req.TargetLat, req.TargetLng)
		inside = dist <= req.RadiusM
	}

	p := GpsPresence{
		ScheduleID:     strings.TrimSpace(req.ScheduleID),
		StudentID:      strings.TrimSpace(req.StudentID),
		StudentName:    strings.TrimSpace(req.StudentName),
		Lat:            req.Lat,
		Lng:            req.Lng,
		AccuracyM:      int(math.Round(req.AccuracyM)),
		DistanceM:      int(math.Round(dist)),
		InsideGeofence: inside,
		UpdatedAt:      now.Format(time.RFC3339),
		updatedUnix:    now.Unix(),
	}
	if p.StudentName == "" {
		p.StudentName = "Volunteer"
	}

	h.mu.Lock()
	if h.gpsMap[p.ScheduleID] == nil {
		h.gpsMap[p.ScheduleID] = make(map[string]GpsPresence)
	}
	h.gpsMap[p.ScheduleID][p.StudentID] = p
	h.mu.Unlock()

	h.Broadcast("gps:"+strings.ToLower(p.ScheduleID), map[string]any{
		"type":     "gps_ping",
		"presence": p,
	})
	return p
}

func (h *RadarHub) ActiveGps(scheduleID string) []GpsPresence {
	cutoff := time.Now().UTC().Add(-15 * time.Minute).Unix()
	h.mu.Lock()
	defer h.mu.Unlock()

	schedMap := h.gpsMap[strings.TrimSpace(scheduleID)]
	out := make([]GpsPresence, 0, len(schedMap))
	for sid, p := range schedMap {
		if p.updatedUnix < cutoff {
			delete(schedMap, sid)
			continue
		}
		out = append(out, p)
	}
	return out
}

func (h *RadarHub) Record(ev TelemetryEvent) {
	if ev.RecordedAt == "" {
		ev.RecordedAt = time.Now().UTC().Format(time.RFC3339)
	}
	if ev.Gate == "" {
		ev.Gate = "main"
	}

	switch ev.Type {
	case "admitted":
		h.totalAdmitted.Add(1)
	case "duplicate":
		h.totalDuplicate.Add(1)
	case "forged_signature":
		h.totalForged.Add(1)
	case "booked":
		h.totalBookings.Add(1)
	default:
		h.totalDenied.Add(1)
	}

	h.mu.Lock()
	if len(h.recent) >= 50 {
		copy(h.recent, h.recent[1:])
		h.recent[len(h.recent)-1] = ev
	} else {
		h.recent = append(h.recent, ev)
	}
	h.mu.Unlock()

	h.Broadcast("ops:radar", map[string]any{
		"type":  "telemetry",
		"event": ev,
	})
}

func (h *RadarHub) Snapshot() map[string]any {
	h.mu.RLock()
	items := make([]TelemetryEvent, len(h.recent))
	for i := range h.recent {
		items[len(h.recent)-1-i] = h.recent[i]
	}
	wsConns := 0
	for _, members := range h.rooms {
		wsConns += len(members)
	}
	activeRooms := len(h.rooms)
	h.mu.RUnlock()

	now := time.Now().UTC()
	oneMinAgo := now.Add(-1 * time.Minute)
	scansLastMin := 0
	for _, item := range items {
		if item.Type == "booked" {
			continue
		}
		if ts, err := time.Parse(time.RFC3339, item.RecordedAt); err == nil && ts.After(oneMinAgo) {
			scansLastMin++
		}
	}

	return map[string]any{
		"ok":             true,
		"service":        "unitik-radar",
		"uptime_seconds": int64(now.Sub(h.startedAt).Seconds()),
		"counters": map[string]int64{
			"admitted":         h.totalAdmitted.Load(),
			"duplicate":        h.totalDuplicate.Load(),
			"forged_signature": h.totalForged.Load(),
			"denied":           h.totalDenied.Load(),
			"bookings":         h.totalBookings.Load(),
			"gps_pings":        h.totalGpsPings.Load(),
		},
		"ws_connections":   wsConns,
		"active_rooms":     activeRooms,
		"scans_per_minute": scansLastMin,
		"recent":           items,
	}
}

func (c *WSClient) writePump() {
	ticker := time.NewTicker(30 * time.Second)
	defer func() {
		ticker.Stop()
		_ = c.conn.Close()
	}()

	for {
		select {
		case raw, ok := <-c.send:
			_ = c.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
			if !ok {
				_ = c.conn.WriteMessage(websocket.CloseMessage, []byte{})
				return
			}
			if err := c.conn.WriteMessage(websocket.TextMessage, raw); err != nil {
				return
			}
		case <-ticker.C:
			_ = c.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
			if err := c.conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		}
	}
}

func (c *WSClient) readPump(hub *RadarHub) {
	defer func() {
		online := hub.Unregister(c)
		hub.Broadcast(c.room, map[string]any{
			"type":   "presence",
			"room":   c.room,
			"online": online,
		})
		_ = c.conn.Close()
	}()

	c.conn.SetReadLimit(8192)
	_ = c.conn.SetReadDeadline(time.Now().Add(70 * time.Second))
	c.conn.SetPongHandler(func(string) error {
		_ = c.conn.SetReadDeadline(time.Now().Add(70 * time.Second))
		return nil
	})

	for {
		_, data, err := c.conn.ReadMessage()
		if err != nil {
			return
		}
		var in wsInbound
		if err := json.Unmarshal(data, &in); err != nil {
			continue
		}
		text := strings.TrimSpace(in.Text)
		if text == "" {
			continue
		}
		if len(text) > 1000 {
			text = text[:1000]
		}

		kind := "chat"
		if in.Type == "alert" && (c.role == "organizer" || c.role == "admin" || c.role == "committee") {
			kind = "alert"
		}
		hub.AddChatMessage(c.room, kind, c.userName, c.role, text)
	}
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func withCORS(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" && isAllowedOrigin(origin) {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Vary", "Origin")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next(w, r)
	}
}

func main() {
	hub := NewRadarHub()

	http.HandleFunc("/health", withCORS(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "Method not allowed"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":         true,
			"service":    "unitik-radar",
			"runtime":    "go",
			"websockets": true,
			"geofence":   true,
		})
	}))

	http.HandleFunc("/ingest", withCORS(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "Method not allowed"})
			return
		}
		defer r.Body.Close()

		var ev TelemetryEvent
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16384)).Decode(&ev); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Invalid JSON payload"})
			return
		}
		if ev.Type == "" {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Event type is required"})
			return
		}

		hub.Record(ev)
		writeJSON(w, http.StatusAccepted, map[string]any{"ok": true})
	}))

	http.HandleFunc("/metrics", withCORS(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "Method not allowed"})
			return
		}
		writeJSON(w, http.StatusOK, hub.Snapshot())
	}))

	// Real-time WebSocket endpoint for Organizer/Committee/Venue chat & live radar push
	http.HandleFunc("/ws", func(w http.ResponseWriter, r *http.Request) {
		conn, err := wsUpgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}

		q := r.URL.Query()
		room := cleanRoom(q.Get("room"))
		name := strings.TrimSpace(q.Get("name"))
		if name == "" {
			name = "Campus Member"
		}
		if len(name) > 80 {
			name = name[:80]
		}
		role := strings.ToLower(strings.TrimSpace(q.Get("role")))
		if role == "" {
			role = "member"
		}

		client := &WSClient{
			conn:     conn,
			send:     make(chan []byte, 64),
			room:     room,
			userName: name,
			role:     role,
		}

		online := hub.Register(client)
		history, _ := hub.RoomHistory(room)
		if initPayload, err := json.Marshal(map[string]any{
			"type":     "init",
			"room":     room,
			"online":   online,
			"messages": history,
		}); err == nil {
			client.send <- initPayload
		}

		hub.Broadcast(room, map[string]any{
			"type":   "presence",
			"room":   room,
			"online": online,
		})

		go client.writePump()
		go client.readPump(hub)
	})

	http.HandleFunc("/chat/history", withCORS(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "Method not allowed"})
			return
		}
		room := cleanRoom(r.URL.Query().Get("room"))
		history, online := hub.RoomHistory(room)
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":       true,
			"room":     room,
			"online":   online,
			"messages": history,
		})
	}))

	http.HandleFunc("/chat/send", withCORS(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "Method not allowed"})
			return
		}
		defer r.Body.Close()

		var req struct {
			Room       string `json:"room"`
			Kind       string `json:"kind"`
			SenderName string `json:"sender_name"`
			SenderRole string `json:"sender_role"`
			Text       string `json:"text"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Invalid JSON payload"})
			return
		}
		text := strings.TrimSpace(req.Text)
		if text == "" {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Message text is required"})
			return
		}
		if len(text) > 1000 {
			text = text[:1000]
		}

		msg := hub.AddChatMessage(req.Room, req.Kind, strings.TrimSpace(req.SenderName), strings.ToLower(strings.TrimSpace(req.SenderRole)), text)
		writeJSON(w, http.StatusCreated, map[string]any{"ok": true, "message": msg})
	}))

	http.HandleFunc("/gps/ping", withCORS(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "Method not allowed"})
			return
		}
		defer r.Body.Close()

		var req GpsPingRequest
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Invalid JSON payload"})
			return
		}
		if strings.TrimSpace(req.ScheduleID) == "" || strings.TrimSpace(req.StudentID) == "" {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "schedule_id and student_id are required"})
			return
		}
		if req.Lat < -90 || req.Lat > 90 || req.Lng < -180 || req.Lng > 180 {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Invalid GPS coordinates"})
			return
		}

		presence := hub.RecordGpsPing(req)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "presence": presence})
	}))

	http.HandleFunc("/gps/active", withCORS(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "Method not allowed"})
			return
		}
		scheduleID := strings.TrimSpace(r.URL.Query().Get("schedule_id"))
		if scheduleID == "" {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "schedule_id is required"})
			return
		}
		active := hub.ActiveGps(scheduleID)
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":          true,
			"schedule_id": scheduleID,
			"count":       len(active),
			"active":      active,
		})
	}))

	host := os.Getenv("RADAR_HOST")
	if host == "" {
		host = "0.0.0.0"
	}
	port := os.Getenv("RADAR_PORT")
	if port == "" {
		port = "8002"
	}

	addr := host + ":" + port
	fmt.Printf("✓ Ready on http://127.0.0.1:%s (Go WebSocket Chat, GPS & Gate Radar)\n", port)
	if err := http.ListenAndServe(addr, nil); err != nil {
		log.Fatal(err)
	}
}