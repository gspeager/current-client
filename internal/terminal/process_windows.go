//go:build windows

package terminal

import (
	"context"
	"os/exec"
	"strconv"
	"unsafe"

	"golang.org/x/sys/windows"
)

var lookPath = exec.LookPath

// parents is every process's parent, which stays the same once the parent is gone.
func parents() map[int]int {
	snapshot, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return nil
	}
	defer windows.CloseHandle(snapshot)
	parents := map[int]int{}
	var entry windows.ProcessEntry32
	entry.Size = uint32(unsafe.Sizeof(entry))
	for err = windows.Process32First(snapshot, &entry); err == nil; err = windows.Process32Next(snapshot, &entry) {
		parents[int(entry.ProcessID)] = int(entry.ParentProcessID)
	}
	return parents
}

func descendants(_ context.Context, pid int) []int {
	children := map[int][]int{}
	for child, parent := range parents() {
		children[parent] = append(children[parent], child)
	}
	var found []int
	var walk func(int)
	walk = func(at int) {
		for _, child := range children[at] {
			if child == pid {
				continue
			}
			found = append(found, child)
			walk(child)
		}
	}
	walk(pid)
	return found
}

func killTree(pid int) {
	_ = exec.Command("taskkill", "/T", "/F", "/PID", strconv.Itoa(pid)).Run()
}

// KillOrphansOf ends what a process that is gone had started. Its number may have been
// taken by another process since, whose children are left alone.
func KillOrphansOf(pid int) {
	if _, taken := parents()[pid]; taken {
		return
	}
	for _, child := range descendants(context.Background(), pid) {
		killTree(child)
	}
}
