package main

import (
	"embed"
	"log"
	"os"
	"runtime"

	"github.com/gspeager/current-client/app"
	"github.com/gspeager/current-client/guide"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

//go:embed all:frontend/dist
var assets embed.FS

const (
	defaultWindowWidth  = 1280
	defaultWindowHeight = 800
	minWindowWidth      = 960
	minWindowHeight     = 600
)

func main() {
	windowWidth, windowHeight := app.Startup()
	if windowWidth <= 0 || windowHeight <= 0 {
		windowWidth, windowHeight = defaultWindowWidth, defaultWindowHeight
	}

	workingDir, _ := os.Getwd()
	app.QueueOpenArgs(os.Args[1:], workingDir)

	currentClient := application.New(application.Options{
		Name:           "current-client",
		SingleInstance: app.SingleInstance(),
		OnShutdown:     app.Shutdown,
		ShouldQuit:     app.ShouldQuit,
		Description:    "A privacy-first, cross-platform desktop Git client.",
		Services:       app.Services(),
		Assets: application.AssetOptions{
			Handler:    application.AssetFileServerFS(assets),
			Middleware: application.ChainMiddleware(app.CSPMiddleware(), app.GuideMiddleware(guide.Pages())),
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
	})

	win := currentClient.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:     "Current Client",
		Width:     windowWidth,
		Height:    windowHeight,
		MinWidth:  minWindowWidth,
		MinHeight: minWindowHeight,
		Mac: application.MacWindow{
			InvisibleTitleBarHeight: 50,
			Backdrop:                application.MacBackdropTranslucent,
			TitleBar:                application.MacTitleBarHiddenInset,
		},
		BackgroundColour: application.NewRGB(10, 14, 22), // design-system.md --surface-lowest (#0a0e16)
		Windows:          application.WindowsWindow{Theme: app.TitleBarTheme()},
		URL:              "/",
	})

	if runtime.GOOS == "darwin" {
		currentClient.Menu.Set(macMenu())
	}
	app.ListenForOpenRequests(currentClient, win)
	app.GuardWindowClose(currentClient, win)

	win.OnWindowEvent(events.Common.WindowClosing, func(*application.WindowEvent) {
		width, height := win.Size()
		app.SaveWindowSize(width, height)
		app.CloseGuide()
	})

	if err := currentClient.Run(); err != nil {
		log.Fatal(err)
	}
}

// macMenu is Wails' default menu but for Help, whose only item there sends the
// app's window to Wails' website.
func macMenu() *application.Menu {
	menu := application.NewMenu()
	for _, role := range []application.Role{
		application.AppMenu, application.FileMenu, application.EditMenu, application.ViewMenu, application.WindowMenu,
	} {
		menu.AddRole(role)
	}
	menu.AddSubmenu("Help").Add("Current Client Guide").OnClick(func(*application.Context) { app.OpenGuide() })
	return menu
}
