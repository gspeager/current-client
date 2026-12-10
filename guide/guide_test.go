package guide

import (
	"encoding/json"
	"io/fs"
	"path"
	"regexp"
	"strings"
	"testing"
)

var (
	reference = regexp.MustCompile(`(?:\b(?:src|href)="|url\("?)([^")]+)`)
	loaded    = regexp.MustCompile(`(?:\bsrc="|<link [^>]*href="|url\("?|@import )([^")]+)`)
	ids       = regexp.MustCompile(`\bid="([^"]+)"`)
)

// The website's own product page, which the app hides links to.
const productPage = "../current-client.html"

func TestEveryLinkAndImageIsInTheGuide(t *testing.T) {
	pages := Pages()
	text := map[string]string{}
	files, err := fs.Glob(pages, "*.*")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range files {
		if ext := path.Ext(name); ext == ".html" || ext == ".css" {
			content, err := fs.ReadFile(pages, name)
			if err != nil {
				t.Fatal(err)
			}
			text[name] = string(content)
		}
	}
	if text["index.html"] == "" {
		t.Fatal("the guide has no index.html")
	}

	for name, content := range text {
		for _, match := range loaded.FindAllStringSubmatch(content, -1) {
			if strings.HasPrefix(match[1], "http") || strings.HasPrefix(match[1], "//") {
				t.Errorf("%s loads %s from the network", name, match[1])
			}
		}
		for _, match := range reference.FindAllStringSubmatch(content, -1) {
			ref := match[1]
			if strings.HasPrefix(ref, "http") || strings.HasPrefix(ref, "data:") || ref == productPage {
				continue
			}
			file, anchor, _ := strings.Cut(ref, "#")
			if file == "" {
				file = name
			}
			if _, err := fs.Stat(pages, file); err != nil {
				t.Errorf("%s links to %s, which isn't in the guide", name, ref)
				continue
			}
			if anchor != "" && !hasID(text[file], anchor) {
				t.Errorf("%s links to %s, a section that isn't there", name, ref)
			}
		}
	}
}

func TestSearchFindsOnlyWhatIsInTheGuide(t *testing.T) {
	script, err := fs.ReadFile(Pages(), "search-index.js")
	if err != nil {
		t.Fatal(err)
	}
	list := strings.TrimSuffix(strings.TrimSpace(strings.TrimPrefix(string(script), "window.DOCS_SEARCH = ")), ";")
	var found []struct {
		Page     string     `json:"u"`
		Sections [][]string `json:"h"` // heading, id, text
	}
	if err := json.Unmarshal([]byte(list), &found); err != nil {
		t.Fatal(err)
	}
	for _, result := range found {
		content, err := fs.ReadFile(Pages(), result.Page)
		if err != nil {
			t.Errorf("search finds %s, which isn't in the guide", result.Page)
			continue
		}
		for _, section := range result.Sections {
			if !hasID(string(content), section[1]) {
				t.Errorf("search finds %s#%s, a section that isn't there", result.Page, section[1])
			}
		}
	}
}

func hasID(content, id string) bool {
	for _, match := range ids.FindAllStringSubmatch(content, -1) {
		if match[1] == id {
			return true
		}
	}
	return false
}
