// Package guide holds the user guide the app shows without a connection.
package guide

import (
	"embed"
	"io/fs"
)

//go:embed pages
var embedded embed.FS

func Pages() fs.FS {
	pages, err := fs.Sub(embedded, "pages")
	if err != nil {
		panic(err)
	}
	return pages
}
