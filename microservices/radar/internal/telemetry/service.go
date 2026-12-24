package telemetry

import (
	"sync"
	"sync/atomic"
	"time"
)

// Broadcaster decouples telemetry recording from any specific transport.
type Broadcaster interface {
	Broadcast(room string, payload any)
}

// Event tracks live booking and gate-scan telemetry ingested from PHP.
type Event struct {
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

type Service struct {
	startedAt      time.Time
	totalAdmitted  atomic.Int64
	totalDuplicate atomic.Int64
	totalForged    atomic.Int64
	totalDenied    atomic.Int64
	totalBookings  atomic.Int64

	mu          sync.RWMutex
	recent      []Event
	broadcaster Broadcaster
}

func NewService(broadcaster Broadcaster) *Service {
	return &Service{
		startedAt:   time.Now().UTC(),
		recent:      make([]Event, 0, 50),
		broadcaster: broadcaster,
	}
}

func (s *Service) Record(ev Event) {
	if ev.RecordedAt == "" {
		ev.RecordedAt = time.Now().UTC().Format(time.RFC3339)
	}
	if ev.Gate == "" {
		ev.Gate = "main"
	}

	switch ev.Type {
	case "admitted":
		s.totalAdmitted.Add(1)
	case "duplicate":
		s.totalDuplicate.Add(1)
	case "forged_signature":
		s.totalForged.Add(1)
	case "booked":
		s.totalBookings.Add(1)
	default:
		s.totalDenied.Add(1)
	}

	s.mu.Lock()
	if len(s.recent) >= 50 {
		copy(s.recent, s.recent[1:])
		s.recent[len(s.recent)-1] = ev
	} else {
		s.recent = append(s.recent, ev)
	}
	s.mu.Unlock()

	if s.broadcaster != nil {
		s.broadcaster.Broadcast("ops:radar", map[string]any{
			"type":  "telemetry",
			"event": ev,
		})
	}
}

func (s *Service) Snapshot(gpsPings int64, wsConns int, activeRooms int) map[string]any {
	s.mu.RLock()
	items := make([]Event, len(s.recent))
	for i := range s.recent {
		items[len(s.recent)-1-i] = s.recent[i]
	}
	s.mu.RUnlock()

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
		"uptime_seconds": int64(now.Sub(s.startedAt).Seconds()),
		"counters": map[string]int64{
			"admitted":         s.totalAdmitted.Load(),
			"duplicate":        s.totalDuplicate.Load(),
			"forged_signature": s.totalForged.Load(),
			"denied":           s.totalDenied.Load(),
			"bookings":         s.totalBookings.Load(),
			"gps_pings":        gpsPings,
		},
		"ws_connections":   wsConns,
		"active_rooms":     activeRooms,
		"scans_per_minute": scansLastMin,
		"recent":           items,
	}
}