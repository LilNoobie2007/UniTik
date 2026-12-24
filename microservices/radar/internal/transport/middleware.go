package transport

import (
	"encoding/json"
	"net/http"
	"strings"
)

func IsAllowedOrigin(origin string) bool {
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

func WriteJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func WithCORS(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" && IsAllowedOrigin(origin) {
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