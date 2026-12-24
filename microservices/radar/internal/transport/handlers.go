package transport

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/gorilla/websocket"

	"unitik/radar/internal/chat"
	"unitik/radar/internal/gps"
	"unitik/radar/internal/realtime"
	"unitik/radar/internal/telemetry"
)

type Server struct {
	hub       *realtime.Hub
	telemetry *telemetry.Service
	chat      *chat.Service
	gps       *gps.Service
	upgrader  websocket.Upgrader
}

func NewServer(
	hub *realtime.Hub,
	telemetrySvc *telemetry.Service,
	chatSvc *chat.Service,
	gpsSvc *gps.Service,
) *Server {
	return &Server{
		hub:       hub,
		telemetry: telemetrySvc,
		chat:      chatSvc,
		gps:       gpsSvc,
		upgrader: websocket.Upgrader{
			ReadBufferSize:  2048,
			WriteBufferSize: 2048,
			CheckOrigin: func(r *http.Request) bool {
				return IsAllowedOrigin(r.Header.Get("Origin"))
			},
		},
	}
}

func (s *Server) Routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/health", WithCORS(s.handleHealth))
	mux.HandleFunc("/ingest", WithCORS(s.handleIngest))
	mux.HandleFunc("/metrics", WithCORS(s.handleMetrics))
	mux.HandleFunc("/ws", s.handleWS)
	mux.HandleFunc("/chat/history", WithCORS(s.handleChatHistory))
	mux.HandleFunc("/chat/send", WithCORS(s.handleChatSend))
	mux.HandleFunc("/gps/ping", WithCORS(s.handleGpsPing))
	mux.HandleFunc("/gps/active", WithCORS(s.handleGpsActive))
	return mux
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "Method not allowed"})
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"ok":         true,
		"service":    "unitik-radar",
		"runtime":    "go",
		"websockets": true,
		"geofence":   true,
	})
}

func (s *Server) handleIngest(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "Method not allowed"})
		return
	}
	defer r.Body.Close()

	var ev telemetry.Event
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16384)).Decode(&ev); err != nil {
		WriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Invalid JSON payload"})
		return
	}
	if ev.Type == "" {
		WriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Event type is required"})
		return
	}

	s.telemetry.Record(ev)
	WriteJSON(w, http.StatusAccepted, map[string]any{"ok": true})
}

func (s *Server) handleMetrics(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "Method not allowed"})
		return
	}
	wsConns, activeRooms := s.hub.Stats()
	WriteJSON(w, http.StatusOK, s.telemetry.Snapshot(s.gps.TotalPings(), wsConns, activeRooms))
}

func (s *Server) handleWS(w http.ResponseWriter, r *http.Request) {
	conn, err := s.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}

	q := r.URL.Query()
	room := chat.CleanRoom(q.Get("room"))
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

	client := realtime.NewClient(conn, room, name, role)
	online := s.hub.Register(client)

	client.SendJSON(map[string]any{
		"type":     "init",
		"room":     room,
		"online":   online,
		"messages": s.chat.History(room),
	})

	s.hub.Broadcast(room, map[string]any{
		"type":   "presence",
		"room":   room,
		"online": online,
	})

	client.Start(s.hub, func(rm, kind, senderName, senderRole, text string) {
		s.chat.AddMessage(rm, kind, senderName, senderRole, text)
	})
}

func (s *Server) handleChatHistory(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "Method not allowed"})
		return
	}
	room := chat.CleanRoom(r.URL.Query().Get("room"))
	WriteJSON(w, http.StatusOK, map[string]any{
		"ok":       true,
		"room":     room,
		"online":   s.hub.RoomCount(room),
		"messages": s.chat.History(room),
	})
}

func (s *Server) handleChatSend(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "Method not allowed"})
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
		WriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Invalid JSON payload"})
		return
	}
	text := strings.TrimSpace(req.Text)
	if text == "" {
		WriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Message text is required"})
		return
	}
	if len(text) > 1000 {
		text = text[:1000]
	}

	msg := s.chat.AddMessage(
		req.Room,
		req.Kind,
		strings.TrimSpace(req.SenderName),
		strings.ToLower(strings.TrimSpace(req.SenderRole)),
		text,
	)
	WriteJSON(w, http.StatusCreated, map[string]any{"ok": true, "message": msg})
}

func (s *Server) handleGpsPing(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "Method not allowed"})
		return
	}
	defer r.Body.Close()

	var req gps.PingRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&req); err != nil {
		WriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Invalid JSON payload"})
		return
	}
	if strings.TrimSpace(req.ScheduleID) == "" || strings.TrimSpace(req.StudentID) == "" {
		WriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "schedule_id and student_id are required"})
		return
	}
	if req.Lat < -90 || req.Lat > 90 || req.Lng < -180 || req.Lng > 180 {
		WriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "Invalid GPS coordinates"})
		return
	}

	presence := s.gps.RecordPing(req)
	WriteJSON(w, http.StatusOK, map[string]any{"ok": true, "presence": presence})
}

func (s *Server) handleGpsActive(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "Method not allowed"})
		return
	}
	scheduleID := strings.TrimSpace(r.URL.Query().Get("schedule_id"))
	if scheduleID == "" {
		WriteJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "schedule_id is required"})
		return
	}
	active := s.gps.Active(scheduleID)
	WriteJSON(w, http.StatusOK, map[string]any{
		"ok":          true,
		"schedule_id": scheduleID,
		"count":       len(active),
		"active":      active,
	})
}