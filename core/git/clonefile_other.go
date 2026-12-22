//go:build !darwin

package git

import "os"

func cloneFile(*os.File, *os.Root, string) (bool, error) { return false, nil }
