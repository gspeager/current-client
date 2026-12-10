package app

import (
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"testing/fstest"
)

func TestGuideHandler(t *testing.T) {
	var opened []string
	pages := fstest.MapFS{
		"index.html":    {Data: []byte("guide home")},
		"branches.html": {Data: []byte("branches page")},
	}
	handler := guideHandler(pages, func(pageURL string) error {
		opened = append(opened, pageURL)
		return checkWebPageURL(pageURL)
	})(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Write([]byte("the app"))
	}))

	for _, tt := range []struct {
		method, url string
		status      int
		body        string
	}{
		{"GET", "/", 200, "the app"},
		{"GET", "/index.html", 200, "the app"},
		{"GET", "/guide/index.html?theme=dark", 200, "guide home"},
		{"GET", "/guide/branches.html", 200, "branches page"},
		{"GET", "/guide/missing.html", 404, ""},
		{"GET", "/guide/open?url=https%3A%2F%2Fexample.com", 405, ""},
		{"POST", "/guide/open?url=file%3A%2F%2F%2Fetc%2Fpasswd", 400, ""},
		{"POST", "/guide/open?url=https%3A%2F%2Fgit-scm.com", 200, ""},
	} {
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, httptest.NewRequest(tt.method, tt.url, nil))
		if recorder.Code != tt.status || !strings.Contains(recorder.Body.String(), tt.body) {
			t.Errorf("%s %s = %d %q, want %d %q", tt.method, tt.url, recorder.Code, recorder.Body, tt.status, tt.body)
		}
	}
	if want := []string{"file:///etc/passwd", "https://git-scm.com"}; !slices.Equal(opened, want) {
		t.Errorf("opened %q, want %q", opened, want)
	}
}
