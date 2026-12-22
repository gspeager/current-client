// Package filekind says from a file's path whether it's a test, a generated
// file or a lockfile, so every view agrees. It never reads the file.
package filekind

import (
	"path"
	"regexp"
	"slices"
)

type Kind string

const (
	Code      Kind = ""
	Test      Kind = "test"
	Generated Kind = "generated"
	Lockfile  Kind = "lockfile"
)

var lockfiles = []string{
	"package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml", "bun.lock", "bun.lockb", "deno.lock",
	"go.sum", "go.work.sum", "Cargo.lock", "poetry.lock", "uv.lock", "pdm.lock", "Pipfile.lock", "Gemfile.lock",
	"composer.lock", "mix.lock", "pubspec.lock", "Podfile.lock", "Package.resolved", "gradle.lockfile",
	"packages.lock.json", "flake.lock", "Chart.lock", ".terraform.lock.hcl",
}

var generatedPath = regexp.MustCompile(`(^|/)(dist|build|vendor|node_modules|generated|__generated__|target)/|\.min\.(js|css)$|\.pb\.go$|[._]generated\.[a-z]+$`)

var testPath = regexp.MustCompile(`(^|/)(tests?|__tests__|specs?|testdata|__snapshots__|e2e)/` +
	`|(^|/)test_[^/]+\.py$|(^|/)conftest\.py$` +
	`|[^/]_(test|spec)\.[a-z]+$|[^/]\.(test|spec)\.[a-z]+$` +
	`|[^/](Test|Tests|Spec)\.(java|kt|kts|scala|groovy|cs|fs|vb|swift|php|m|mm)$`)

var secretName = regexp.MustCompile(`(?i)^(\.env([._-].+)?|.+\.env|\.envrc|\.dev\.vars|\.npmrc|\.pypirc|\.netrc|_netrc|\.htpasswd|\.git-credentials` +
	`|credentials([.-].+)?|\.?secrets?(\..+)?|service[-_]account.*\.json|local\.settings\.json` +
	`|.+\.(pem|key|p12|pfx|jks|keystore|tfvars|tfvars\.json|tfstate|tfstate\.backup)|id_(rsa|dsa|ecdsa|ed25519))$`)

var secretFolder = regexp.MustCompile(`(?i)(^|/)\.?secrets?/`)

var sampleName = regexp.MustCompile(`(?i)[._-](example|sample|template|dist|defaults?)$`)

var installedPath = regexp.MustCompile(`(^|/)(node_modules|vendor|\.?venv|site-packages)/`)

// IsSecret is a name that credentials are usually kept under, outside
// installed packages, whose test keys are public.
func IsSecret(file string) bool {
	name := path.Base(file)
	return (secretName.MatchString(name) || secretFolder.MatchString(file)) && !sampleName.MatchString(name) && !installedPath.MatchString(file)
}

func IsGenerated(file string) bool {
	return generatedPath.MatchString(file)
}

func Of(file string) Kind {
	switch {
	case slices.Contains(lockfiles, path.Base(file)):
		return Lockfile
	case IsGenerated(file):
		return Generated
	case testPath.MatchString(file):
		return Test
	}
	return Code
}
