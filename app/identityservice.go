package app

import (
	"context"
	"maps"

	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/identity"
	"github.com/gspeager/current-client/internal/config"
)

type IdentityService struct{}

type IdentityRef struct {
	Name  string `json:"name"`
	Email string `json:"email"`
}

type IdentityInfo struct {
	Initials string `json:"initials"`
	Color    string `json:"color"`
}

func (s *IdentityService) GetIdentities(repoPath string, refs []IdentityRef) []IdentityInfo {
	return identitiesOf(context.Background(), repoPath, refs)
}

// badgeColors are the colors of a repository's people by identity key, the chosen ones
// over those they start with. Anyone else has their identity.DefaultColor.
func badgeColors(ctx context.Context, repoPath string) map[string]string {
	chosen := configOrDefault().IdentityColors
	if repoPath == "" {
		return chosen
	}
	people, err := git.Contributors(ctx, repoPath, "", "")
	if err != nil {
		return chosen
	}
	colors := identity.AssignColors(mapSlice(people, func(c git.ContributorStat) string {
		return identity.IdentityKey(c.Name, c.Email)
	}))
	maps.Copy(colors, chosen)
	return colors
}

func identitiesOf(ctx context.Context, repoPath string, refs []IdentityRef) []IdentityInfo {
	colors := badgeColors(ctx, repoPath)
	return mapSlice(refs, func(r IdentityRef) IdentityInfo {
		return IdentityInfo{
			Initials: identity.Initials(r.Name, r.Email),
			Color:    identity.ResolveColor(colors, r.Name, r.Email),
		}
	})
}

type CurrentUserInfo struct {
	Name     string `json:"name"`
	Email    string `json:"email"`
	Initials string `json:"initials"`
	Color    string `json:"color"`
}

func (s *IdentityService) GetCurrentUser(repoPath string) CurrentUserInfo {
	ctx := context.Background()
	user := git.CurrentUser(ctx, repoPath)
	return CurrentUserInfo{
		Name:     user.Name,
		Email:    user.Email,
		Initials: identity.Initials(user.Name, user.Email),
		Color:    identity.ResolveColor(badgeColors(ctx, repoPath), user.Name, user.Email),
	}
}

func (s *IdentityService) SetIdentityColor(name, email, color string) error {
	return updateConfigErr(func(cfg *config.Config) error {
		colors, err := identity.SetColor(cfg.IdentityColors, name, email, color)
		cfg.IdentityColors = colors
		return err
	})
}

type GlobalUserInfo struct {
	Name  string `json:"name"`
	Email string `json:"email"`
}

func (s *IdentityService) GetGlobalUser() GlobalUserInfo {
	return GlobalUserInfo(git.GlobalUser(context.Background()))
}

func (s *IdentityService) SetGlobalUser(name, email string) error {
	return git.SetGlobalUser(context.Background(), name, email)
}

func (s *IdentityService) SetRepoUser(repoPath, name, email string) error {
	return git.SetRepoUser(context.Background(), repoPath, name, email)
}
