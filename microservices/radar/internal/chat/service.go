package chat

import (
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Broadcaster decouples chat storage/rules from WebSocket delivery.
type Broadcaster interface {
	Broadcast(room string, payload any)
}

// Message represents a room chat message or organizer broadcast alert.
type Message struct {
	ID         string `json:"id"`
	Room       string `json:"room"`
	Kind       string `json:"kind"` // "chat" | "alert"
	SenderName string `json:"sender_name"`
	SenderRole string `json:"sender_role"`
	Text       string `json:"text"`
	SentAt     string `json:"sent_at"`
}

type Service struct {
	msgSeq      atomic.Int64
	mu          sync.RWMutex
	history     map[string][]Message
	broadcaster Broadcaster
}

func NewService(broadcaster Broadcaster) *Service {
	return &Service{
		history:     make(map[string][]Message),
		broadcaster: broadcaster,
	}
}

func CleanRoom(raw string) string {
	room := strings.ToLower(strings.TrimSpace(raw))
	if room == "" {
		return "ops:global"
	}
	if len(room) > 80 {
		room = room[:80]
	}
	return room
}

func (s *Service) AddMessage(room, kind, senderName, senderRole, text string) Message {
	room = CleanRoom(room)
	if kind != "alert" {
		kind = "chat"
	}
	if senderName == "" {
		senderName = "Campus Member"
	}
	if senderRole == "" {
		senderRole = "member"
	}

	seq := s.msgSeq.Add(1)
	msg := Message{
		ID:         fmt.Sprintf("msg_%d_%d", time.Now().UnixMilli(), seq),
		Room:       room,
		Kind:       kind,
		SenderName: senderName,
		SenderRole: senderRole,
		Text:       text,
		SentAt:     time.Now().UTC().Format(time.RFC3339),
	}

	s.mu.Lock()
	list := s.history[room]
	if len(list) >= 100 {
		copy(list, list[1:])
		list[len(list)-1] = msg
	} else {
		list = append(list, msg)
	}
	s.history[room] = list
	s.mu.Unlock()

	if s.broadcaster != nil {
		envelope := map[string]any{
			"type":    kind,
			"message": msg,
		}
		s.broadcaster.Broadcast(room, envelope)
		if kind == "alert" && room != "ops:global" {
			s.broadcaster.Broadcast("ops:global", envelope)
		}
	}

	return msg
}

func (s *Service) History(room string) []Message {
	room = CleanRoom(room)
	s.mu.RLock()
	defer s.mu.RUnlock()

	src := s.history[room]
	out := make([]Message, len(src))
	copy(out, src)
	return out
}