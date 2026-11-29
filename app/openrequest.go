package app

import (
	"crypto/sha256"
	"encoding/hex"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"github.com/gspeager/current-client/internal/config"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

const openRequestedEvent = "repo:open-requested"

func init() {
	application.RegisterEvent[application.Void](openRequestedEvent)
}

// OpenRequestInfo is a repository to open, from a path argument, a
// current-client:// link or the file manager.
type OpenRequestInfo struct {
	Path string `json:"path"`
	// Confirm means a link names a repository the app doesn't know, so it asks
	// first: a repository's own settings can run programs as soon as Git reads
	// it, and a link can come from a web page.
	Confirm bool `json:"confirm"`
	// Problem is set instead of Path for a link that can't be used.
	Problem string `json:"problem"`
}

var openRequests = struct {
	sync.Mutex
	queue []OpenRequestInfo
	focus func()
}{}

// parseOpenArg reads one argument. ok is false for one that asks for nothing,
// such as a flag.
func parseOpenArg(arg, workingDir string) (OpenRequestInfo, bool) {
	if arg == "" || strings.HasPrefix(arg, "-") {
		return OpenRequestInfo{}, false
	}
	switch {
	case isLink(arg):
		return parseOpenLink(arg), true
	case strings.HasPrefix(strings.ToLower(arg), "file://"):
		parsed, err := url.Parse(arg)
		if err != nil || parsed.Path == "" {
			return OpenRequestInfo{Problem: "This address isn't a folder on this computer."}, true
		}
		return OpenRequestInfo{Path: filepath.Clean(filepath.FromSlash(fileURLPath(parsed.Path)))}, true
	}
	if !filepath.IsAbs(arg) && !isNetworkPath(arg) {
		arg = filepath.Join(workingDir, arg)
	}
	return OpenRequestInfo{Path: filepath.Clean(arg)}, true
}

func isLink(arg string) bool {
	return strings.HasPrefix(strings.ToLower(arg), "current-client:")
}

// A Windows file URL's path is /C:/repo.
func fileURLPath(path string) string {
	if len(path) > 2 && path[0] == '/' && path[2] == ':' {
		return path[1:]
	}
	return path
}

func parseOpenLink(link string) OpenRequestInfo {
	invalid := OpenRequestInfo{Problem: "This link isn't one Current Client can open."}
	parsed, err := url.Parse(link)
	if err != nil || parsed.Host != "open" {
		return invalid
	}
	path := parsed.Query().Get("path")
	if isNetworkPath(path) {
		return OpenRequestInfo{Problem: "A link can't open a network path: " + path}
	}
	if !filepath.IsAbs(path) {
		return invalid
	}
	path = filepath.Clean(path)
	return OpenRequestInfo{Path: path, Confirm: !knownRepository(path)}
}

// Reaching one would contact a server, which a link never does.
func isNetworkPath(path string) bool {
	return strings.HasPrefix(path, `\\`) || strings.HasPrefix(path, "//")
}

func knownRepository(path string) bool {
	cfg := configOrDefault()
	return slices.Contains(cfg.RecentRepositories, path) || slices.Contains(cfg.OpenTabs, path)
}

// QueueOpenArgs takes command-line arguments, without the program's name.
func QueueOpenArgs(args []string, workingDir string) {
	added := false
	// A link arrives as one quoted argument. Anything beside it came from breaking
	// out of the quotes, and isn't a path someone chose.
	if slices.ContainsFunc(args, isLink) {
		args = slices.DeleteFunc(slices.Clone(args), func(arg string) bool { return !isLink(arg) })
	}
	openRequests.Lock()
	for _, arg := range args {
		request, ok := parseOpenArg(arg, workingDir)
		if ok && !slices.Contains(openRequests.queue, request) {
			openRequests.queue = append(openRequests.queue, request)
			added = true
		}
	}
	focus := openRequests.focus
	openRequests.Unlock()
	if !added {
		return
	}
	if running := application.Get(); running != nil {
		running.Event.Emit(openRequestedEvent)
	}
	if focus != nil {
		focus()
	}
}

// TakeOpenRequests hands over what's waiting. It's a queue rather than only an
// event because the first request arrives before the frontend is listening.
func (s *RepositoryService) TakeOpenRequests() []OpenRequestInfo {
	openRequests.Lock()
	defer openRequests.Unlock()
	taken := openRequests.queue
	openRequests.queue = nil
	if taken == nil {
		return []OpenRequestInfo{}
	}
	return taken
}

// SingleInstance hands a second launch's arguments to the running app. The ID
// follows the settings folder, so a separate HOME runs a separate instance.
func SingleInstance() *application.SingleInstanceOptions {
	settings, err := config.DefaultPath()
	if err != nil {
		settings = "default"
	}
	return &application.SingleInstanceOptions{
		UniqueID: singleInstanceID(settings, devBuild),
		OnSecondInstanceLaunch: func(data application.SecondInstanceData) {
			if len(data.Args) > 1 {
				QueueOpenArgs(data.Args[1:], data.WorkingDir)
			}
		},
	}
}

// singleInstanceID keeps a dev build apart from an installed release: otherwise
// `wails3 dev` hands its launch to the release and exits at once.
func singleInstanceID(settings string, dev bool) string {
	sum := sha256.Sum256([]byte(settings))
	id := "io.github.gspeager.current-client." + hex.EncodeToString(sum[:8])
	if dev {
		id += ".dev"
	}
	return id
}

// ListenForOpenRequests covers what the OS delivers to a running app rather than
// as arguments: macOS's links and folders dropped on the app.
func ListenForOpenRequests(current *application.App, window *application.WebviewWindow) {
	openRequests.Lock()
	openRequests.focus = func() {
		window.Show()
		window.Focus()
	}
	openRequests.Unlock()
	workingDir, err := os.Getwd()
	if err != nil {
		workingDir = ""
	}
	current.Event.OnApplicationEvent(events.Common.ApplicationLaunchedWithUrl, func(event *application.ApplicationEvent) {
		QueueOpenArgs([]string{event.Context().URL()}, workingDir)
	})
	current.Event.OnApplicationEvent(events.Common.ApplicationOpenedWithFile, func(event *application.ApplicationEvent) {
		QueueOpenArgs([]string{event.Context().Filename()}, workingDir)
	})
}
