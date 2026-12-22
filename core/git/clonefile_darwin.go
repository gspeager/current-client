package git

import (
	"os"
	"path"

	"golang.org/x/sys/unix"
)

// cloneFile makes name in target share in's blocks until either changes. It's
// false where the file system can't.
func cloneFile(in *os.File, target *os.Root, name string) (bool, error) {
	folder, err := target.Open(path.Dir(name))
	if err != nil {
		return false, err
	}
	defer folder.Close()
	err = unix.Fclonefileat(int(in.Fd()), int(folder.Fd()), path.Base(name), unix.CLONE_NOFOLLOW)
	return err == nil, err
}
