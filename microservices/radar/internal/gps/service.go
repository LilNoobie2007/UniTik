package gps

import (
	"math"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Broadcaster decouples geofence presence updates from WebSocket delivery.
type Broadcaster interface {
	Broadcast(room string, payload any)
}

// PingRequest is submitted by volunteers/students during geofenced sessions.
type PingRequest struct {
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

// Presence stores the latest geofenced location check for a participant.
type Presence struct {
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

type Service struct {
	totalPings  atomic.Int64
	mu          sync.Mutex
	presenceMap map[string]map[string]Presence
	broadcaster Broadcaster
}

func NewService(broadcaster Broadcaster) *Service {
	return &Service{
		presenceMap: make(map[string]map[string]Presence),
		broadcaster: broadcaster,
	}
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

func (s *Service) RecordPing(req PingRequest) Presence {
	s.totalPings.Add(1)
	now := time.Now().UTC()

	dist := 0.0
	inside := true
	if req.RadiusM > 0 {
		dist = haversineMeters(req.Lat, req.Lng, req.TargetLat, req.TargetLng)
		inside = dist <= req.RadiusM
	}

	p := Presence{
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

	s.mu.Lock()
	if s.presenceMap[p.ScheduleID] == nil {
		s.presenceMap[p.ScheduleID] = make(map[string]Presence)
	}
	s.presenceMap[p.ScheduleID][p.StudentID] = p
	s.mu.Unlock()

	if s.broadcaster != nil {
		s.broadcaster.Broadcast("gps:"+strings.ToLower(p.ScheduleID), map[string]any{
			"type":     "gps_ping",
			"presence": p,
		})
	}
	return p
}

func (s *Service) Active(scheduleID string) []Presence {
	cutoff := time.Now().UTC().Add(-15 * time.Minute).Unix()
	s.mu.Lock()
	defer s.mu.Unlock()

	schedMap := s.presenceMap[strings.TrimSpace(scheduleID)]
	out := make([]Presence, 0, len(schedMap))
	for sid, p := range schedMap {
		if p.updatedUnix < cutoff {
			delete(schedMap, sid)
			continue
		}
		out = append(out, p)
	}
	return out
}

func (s *Service) TotalPings() int64 {
	return s.totalPings.Load()
}