package hostapitest

import (
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
)

// Site answers each "path?query" in Routes with its body and anything else
// with a 404, keeping the requests it was sent.
type Site struct {
	URL    string
	Routes map[string]string

	mu       sync.Mutex
	requests []*http.Request
}

func NewSite(t testing.TB, routes map[string]string) *Site {
	t.Helper()
	s := &Site{Routes: routes}
	server := httptest.NewServer(s)
	t.Cleanup(server.Close)
	s.URL = server.URL
	return s
}

func (s *Site) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	s.requests = append(s.requests, r)
	s.mu.Unlock()
	key := r.URL.Path
	if r.URL.RawQuery != "" {
		key += "?" + r.URL.RawQuery
	}
	body, ok := s.Routes[key]
	if !ok {
		http.NotFound(w, r)
		return
	}
	w.Write([]byte(body))
}

func (s *Site) Requests() []*http.Request {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]*http.Request(nil), s.requests...)
}
