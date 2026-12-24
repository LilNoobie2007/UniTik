package realtime

import (
	"encoding/json"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// MessageHandler decouples WebSocket frame ingestion from chat persistence logic.
type MessageHandler func(room, kind, senderName, senderRole, text string)

type inboundFrame struct {
	Type string `json:"type"` // "chat" | "alert"
	Text string `json:"text"`
}

// Client represents a single WebSocket connection subscribed to a room.
type Client struct {
	conn     *websocket.Conn
	send     chan []byte
	room     string
	userName string
	role     string
}

func NewClient(conn *websocket.Conn, room, userName, role string) *Client {
	return &Client{
		conn:     conn,
		send:     make(chan []byte, 64),
		room:     room,
		userName: userName,
		role:     role,
	}
}

func (c *Client) SendJSON(payload any) {
	raw, err := json.Marshal(payload)
	if err != nil {
		return
	}
	select {
	case c.send <- raw:
	default:
	}
}

func (c *Client) Start(hub *Hub, onMessage MessageHandler) {
	go c.writePump()
	go c.readPump(hub, onMessage)
}

func (c *Client) writePump() {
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

func (c *Client) readPump(hub *Hub, onMessage MessageHandler) {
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
		var in inboundFrame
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
		if onMessage != nil {
			onMessage(c.room, kind, c.userName, c.role, text)
		}
	}
}

// Hub manages concurrent WebSocket rooms and fan-out broadcasts.
type Hub struct {
	mu    sync.RWMutex
	rooms map[string]map[*Client]bool
}

func NewHub() *Hub {
	return &Hub{
		rooms: make(map[string]map[*Client]bool),
	}
}

func (h *Hub) Register(c *Client) int {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.rooms[c.room] == nil {
		h.rooms[c.room] = make(map[*Client]bool)
	}
	h.rooms[c.room][c] = true
	return len(h.rooms[c.room])
}

func (h *Hub) Unregister(c *Client) int {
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

func (h *Hub) Broadcast(room string, payload any) {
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
		}
	}
}

func (h *Hub) RoomCount(room string) int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return len(h.rooms[room])
}

func (h *Hub) Stats() (wsConnections int, activeRooms int) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	for _, members := range h.rooms {
		wsConnections += len(members)
	}
	return wsConnections, len(h.rooms)
}