package main

import (
	"encoding/json"
	"log"
	"net/http"
	"os"
	"sync"
	"sync/atomic"
	"time"
)

type TelemetryEvent struct {
	Type        string `json:"type"`
	TicketCode  string `json:"ticket_code"`
	EventTitle  string `json:"event_title"`
	TierName    string `json:"tier_name,omitempty"`
	Gate        string `json:"gate"`
	HolderName  string `json:"holder_name,omitempty"`
	SigVerified bool   `json:"signature_verified"`
	RecordedAt  string `json:"recorded_at"`
}

type RadarHub struct {
	startedAt      time.Time
	totalAdmitted  atomic.Int64
	totalDuplicate atomic.Int64
	totalForged    atomic.Int64
	totalDenied    atomic.Int64
	totalBookings  atomic.Int64

	mu     sync.RWMutex
	recent []TelemetryEvent
}

func NewRadarHub() *RadarHub {
	return &RadarHub{
		startedAt: time.Now().UTC(),
		recent:    make([]TelemetryEvent, 0, 50),
	}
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
	defer h.mu.Unlock()

	if len(h.recent) >= 50 {
		copy(h.recent, h.recent[1:])
		h.recent[len(h.recent)-1] = ev
	} else {
		h.recent = append(h.recent, ev)
	}
}

func (h *RadarHub) Snapshot() map[string]any {
	h.mu.RLock()
	items := make([]TelemetryEvent, len(h.recent))
	for i := range h.recent {
		items[len(h.recent)-1-i] = h.recent[i]
	}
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
		},
		"scans_per_minute": scansLastMin,
		"recent":           items,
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
		if origin == "http://localhost:3000" {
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
			"ok":      true,
			"service": "unitik-radar",
			"runtime": "go",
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

	host := os.Getenv("RADAR_HOST")
	if host == "" {
		host = "127.0.0.1"
	}
	port := os.Getenv("RADAR_PORT")
	if port == "" {
		port = "8002"
	}

	addr := host + ":" + port
	log.Printf("[unitik-radar] Listening on http://%s", addr)
	if err := http.ListenAndServe(addr, nil); err != nil {
		log.Fatal(err)
	}
}