package main

import (
	"fmt"
	"log"
	"net/http"
	"os"

	"unitik/radar/internal/chat"
	"unitik/radar/internal/gps"
	"unitik/radar/internal/realtime"
	"unitik/radar/internal/telemetry"
	"unitik/radar/internal/transport"
)

func main() {
	hub := realtime.NewHub()
	telemetrySvc := telemetry.NewService(hub)
	chatSvc := chat.NewService(hub)
	gpsSvc := gps.NewService(hub)

	server := transport.NewServer(hub, telemetrySvc, chatSvc, gpsSvc)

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
	if err := http.ListenAndServe(addr, server.Routes()); err != nil {
		log.Fatal(err)
	}
}