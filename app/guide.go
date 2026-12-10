package app

import (
	"io/fs"
	"net/http"
	"strings"

	"github.com/wailsapp/wails/v3/pkg/application"
)

const (
	guidePath   = "/guide/"
	guideWindow = "guide"
)

// guideServed is false in an app that embeds Current Client without the guide,
// which then offers no way to open it.
var guideServed bool

// GuideMiddleware serves the user guide's pages from the app itself.
func GuideMiddleware(pages fs.FS) application.Middleware {
	guideServed = true
	return guideHandler(pages, new(PlatformService).OpenWebPage)
}

func guideHandler(pages fs.FS, openWebPage func(string) error) application.Middleware {
	files := http.StripPrefix(guidePath, http.FileServerFS(pages))
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch {
			case r.URL.Path == guidePath+"open":
				// A host's Markdown can put any address in an image, and loading
				// one is a GET: only a click in the guide opens the browser.
				if r.Method != http.MethodPost {
					http.Error(w, "", http.StatusMethodNotAllowed)
					return
				}
				if err := openWebPage(r.URL.Query().Get("url")); err != nil {
					http.Error(w, err.Error(), http.StatusBadRequest)
				}
			case strings.HasPrefix(r.URL.Path, guidePath):
				// FileServer redirects index.html to its folder, and WebKit
				// doesn't follow a redirect from the app's own scheme.
				r.URL.Path = strings.TrimSuffix(r.URL.Path, "index.html")
				files.ServeHTTP(w, r)
			default:
				next.ServeHTTP(w, r)
			}
		})
	}
}

// OpenGuide shows the user guide, in the window it's already open in if there is one.
func OpenGuide() {
	current := application.Get()
	if window, open := current.Window.GetByName(guideWindow); open {
		window.UnMinimise()
		window.Show()
		window.Focus()
		return
	}
	current.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:             guideWindow,
		Title:            "Current Client guide",
		Width:            1200,
		Height:           800,
		MinWidth:         480,
		MinHeight:        400,
		BackgroundColour: application.NewRGB(15, 19, 28), // the guide's --surface (#0f131c)
		Windows:          application.WindowsWindow{Theme: TitleBarTheme()},
		URL:              guidePath + "index.html?theme=" + normalizeTheme(configOrDefault().Theme),
	})
}

// CloseGuide keeps the guide from holding the app open once its main window closes.
func CloseGuide() {
	if window, open := application.Get().Window.GetByName(guideWindow); open {
		window.Close()
	}
}

func (s *PlatformService) OpenGuide() {
	OpenGuide()
}
