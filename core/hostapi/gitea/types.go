package gitea

import "time"

// user reads only what the model keeps; avatar_url is never decoded.
type user struct {
	Login    string `json:"login"`
	FullName string `json:"full_name"`
}

type branchRef struct {
	Ref  string `json:"ref"`
	SHA  string `json:"sha"`
	Repo *struct {
		FullName string `json:"full_name"`
	} `json:"repo"`
}

type pullRequest struct {
	Number    int       `json:"number"`
	Title     string    `json:"title"`
	Body      string    `json:"body"`
	State     string    `json:"state"`
	Draft     bool      `json:"draft"`
	Merged    bool      `json:"merged"`
	MergeSHA  string    `json:"merge_commit_sha"`
	Mergeable bool      `json:"mergeable"`
	Head      branchRef `json:"head"`
	Base      branchRef `json:"base"`
	User      user      `json:"user"`
	Labels    []label   `json:"labels"`
	Reviewers []user    `json:"requested_reviewers"`
	UpdatedAt time.Time `json:"updated_at"`
	HTMLURL   string    `json:"html_url"`
}

type label struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

type review struct {
	ID        int64  `json:"id"`
	User      user   `json:"user"`
	State     string `json:"state"`
	Dismissed bool   `json:"dismissed"`
	Comments  int    `json:"comments_count"`
}

type reviewComment struct {
	ID        int64     `json:"id"`
	Path      string    `json:"path"`
	Line      int       `json:"position"`
	OldLine   int       `json:"original_position"`
	Body      string    `json:"body"`
	User      user      `json:"user"`
	Resolver  *user     `json:"resolver"`
	CreatedAt time.Time `json:"created_at"`
}

type changedFile struct {
	Filename         string `json:"filename"`
	PreviousFilename string `json:"previous_filename"`
	Status           string `json:"status"`
	Additions        int    `json:"additions"`
	Deletions        int    `json:"deletions"`
}

type pullCommit struct {
	SHA    string `json:"sha"`
	Commit struct {
		Message string `json:"message"`
		Author  struct {
			Name string    `json:"name"`
			Date time.Time `json:"date"`
		} `json:"author"`
	} `json:"commit"`
}

type combinedStatus struct {
	Statuses []struct {
		ID        int64  `json:"id"`
		Context   string `json:"context"`
		Status    string `json:"status"`
		TargetURL string `json:"target_url"`
	} `json:"statuses"`
}

type issue struct {
	Number      int       `json:"number"`
	Title       string    `json:"title"`
	State       string    `json:"state"`
	HTMLURL     string    `json:"html_url"`
	PullRequest *struct{} `json:"pull_request"`
	Body        string    `json:"body"`
	Labels      []label   `json:"labels"`
	Milestone   *struct {
		Title string `json:"title"`
	} `json:"milestone"`
	User      user      `json:"user"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

type issueComment struct {
	User      user      `json:"user"`
	Body      string    `json:"body"`
	CreatedAt time.Time `json:"created_at"`
}

type branch struct {
	Protected   bool `json:"protected"`
	UserCanPush bool `json:"user_can_push"`
}
