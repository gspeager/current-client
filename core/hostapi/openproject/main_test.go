package openproject

import (
	"testing"

	"github.com/gspeager/current-client/internal/gittest"
)

// TestMain keeps the developer's own Git configuration out of these tests.
func TestMain(m *testing.M) { gittest.Main(m) }
