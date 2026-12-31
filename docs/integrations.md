# Host integration

Current Client can show what a Git host knows about a repository: merge requests / pull requests, CI results, review threads and issues, from GitLab (gitlab.com or Self-Managed), GitHub (github.com or Enterprise Server) and Gitea or Forgejo (self-hosted, or Codeberg), and the issues in a team's Jira or OpenProject site. This guide says exactly when it talks to a host or tracker, what it asks for, what it keeps and how to turn it off or keep it off. It covers 0.10.0 in full: every endpoint, its trigger and its scope, the refresh and cache model, what works at each level of access, credentials, certificates and proxies, the managed policy, the build without the code, and what Diagnostics may contain.

The rules it works under are the [privacy rules](../CONTRIBUTING.md#privacy-rules): the only destinations are the host the repository's remotes already point at and an issue tracker the user configures by its address, and nothing is contacted until someone turns integration on for that host or tracker. The same opt-in, off-by-default and `policy.json` lock apply to both.

## Off until turned on

Integration is per host and off by default. Turning it on is a deliberate choice: the switch in Settings → Integrations, or the first-use prompt shown once when a repository on a supported host is opened, which names the host and says exactly what would be contacted ("While it is on, Current Client calls its API when you fetch or refresh, and for the merge requests, issues and CI results on screen.", with pull requests for GitHub). **Not now** is remembered per host. Showing the prompt reads the remote's address and makes no request. Until a host is on, nothing is sent: the **Merge requests** (or **Pull requests**) tab shows dimmed with **off**, as does **Issues** while no issue tracker lists issues either, and clicking one opens Settings → Integrations. A host locked off by `policy.json` shows no tab of its own. Turning a host off clears everything cached from it and deletes the refs fetched for it (below).

Settings → Integrations lists every host found in the open repository's remotes plus any added by hand, each with its switch, provider type, API address, credential status, **Test connection** (the one action on the page that contacts the host, and only while it is on) and **Remove**. While integration is on for the current repository, the status bar names the API host actually contacted (`api.github.com`, not `github.com`), its dot filled while a request is in flight, and its tooltip says when it is contacted, the budget it last reported and when it was last asked ("no requests yet", "last request 2m ago"), so the promise can be watched rather than taken on trust; clicking it opens Settings.

The set of enabled hosts is decided by the app, not by `core/`. `core/` cannot read the settings file; it is handed the set by whichever app embeds it (Current Client passes what Settings says, other apps pass their own), and it refuses any host outside that set before a connection is opened. That is what makes "integration off means no request" a property of the library, not of each caller. An app that embeds Current Client and has host features of its own uses the same client and enabled set (`app.HostClient`, `app.EnabledHosts`, `app.SetHostEnabled`), so `policy.json` applies to its requests too; the embedding guide has the details.

## Which host, and which API

A repository's host is worked out from its remote URLs alone: HTTPS, `ssh://` and scp-like `git@host:group/repo.git` forms, with ports and nested GitLab groups. An SSH alias from `~/.ssh/config` (`git@work:group/repo`) is resolved with `ssh -G`, which prints the configured hostname without connecting. Nothing probes the server.

github.com and gitlab.com are recognized by name, and codeberg.org as Forgejo. Any other host is taken for Forgejo when its name contains "forgejo", for Gitea when it contains "gitea", for GitLab when it contains "gitlab" or the project path has nested groups, and for GitHub otherwise. The type can be changed per host in Settings → Integrations, and the links the app builds for that host follow the choice.

The API address is derived from the type, and can be edited for unusual installs such as a custom port or GitLab served under a relative URL:

| Host | API address |
| --- | --- |
| gitlab.com, GitLab Self-Managed | `https://<host>/api/v4` |
| github.com | `https://api.github.com` |
| GitHub Enterprise Server | `https://<host>/api/v3` |
| Gitea, Forgejo, Codeberg | `https://<host>/api/v1` |

Settings and the host indicator show the address actually contacted, `api.github.com` rather than `github.com`.

## When requests happen

A **refresh** is the only thing that fetches from a host:

- The refresh button in a host panel, the Issues tab or the Inbox (the Inbox's for a repository not read yet).
- Opening a host panel or the Issues tab for the first time in a session. While no connection to the host can be made, this first load is tried again, after five seconds and then at least ten seconds apart, until it answers or the tab is left.
- **Check status** in the sidebar's slot for the checked-out branch.
- A Git fetch or pull the user starts.

A push refreshes nothing on the host.

Nothing else does, with bounded exceptions that each follow a click: CI results for commits that come into view in History are asked for as you scroll, in batches, each commit once until the next refresh; the merge request tab's **Closed** filter asks for one page of closed changes the first time it is chosen; a change's **Checks**, **Threads**, **Files** and **Commits** tabs ask for what the refresh didn't bring, each once per change until the next refresh; the Issues tab's **All** and **Closed** ask for one page each the first time each is chosen; the new-branch form's **From an issue** asks for the issues assigned to you the first time it opens, until the next refresh; and opening an issue's panel asks for that issue and its comments, once per issue until the next refresh. Creating an issue, commenting on one and closing or reopening it are one write each, sent on that button's click; the panel then shows what the host answered without asking again. The Inbox, across every open repository, reads Git and the cache only: opening it fetches nothing; its **Done** button is the one write it makes, on the host's own to-do list. Its **Standup…** summary reads the same cache and Git, and asks nothing either. A refresh also reads the assigned issues of a repository's issue tracker, once, while that tracker's integration is on. A refresh also reads the host's to-do list once, for the Inbox, and keeps only the entries about repositories open in the app. Switching branches, drawing the sidebar or graph, hovering a marker or opening a diff reads what is cached and never makes a request. There is no separate background refresh: a fetch is a refresh, so the background fetch setting (off by default) covers the host too.

With integration off, the only host-related traffic is Git's own: a fetch the user starts also runs one `git ls-remote` against the remote, which lists the pull request / merge request heads the host publishes (`refs/pull/*` on GitHub, Gitea and Forgejo, `refs/merge-requests/*` on GitLab) and gives each branch its open change's number. Bitbucket publishes none, so it gives nothing. A change counts only while its head is still a branch tip, which drops every change whose branch was deleted on merge. GitHub also publishes `refs/pull/N/merge` only while a pull request is open, so there the number is an open one. GitLab keeps merge refs after closing, so Git alone cannot tell a closed merge request whose branch was kept from an open one: with integration off the branch shows the number without a state, and the state comes from the API once integration is on.

Settings → Network → **Connections** lists every one of these requests made this session, with each Git command that can reach a remote, where it went and its result. The list is kept in memory only and is gone when the app quits.

## What is cached

One cache per repository, keyed by host and repository, holding MRs/PRs with their reviews, CI results, review threads and issue titles with the time each was fetched. It lives in memory only; nothing from a host is written to disk.

- Data stays visible after it goes stale, labeled with its age, until a refresh replaces it. Offline, the last answer shows.
- The cache is cleared when integration is turned off for the host or the repository is closed.

## Issue trackers

A team whose code is on GitLab or GitHub but whose issues are in Jira or OpenProject adds the site under Settings → Integrations → **Issue trackers**: its kind (Jira Cloud, Jira Data Center or OpenProject), the site address (`https://<company>.atlassian.net` for Jira Cloud, or a self-hosted address, path included), optional project keys (for OpenProject, project identifiers), and the repositories that use it. A repository uses one tracker at most, and its host's own `#123` issues keep working beside it. Keys in commit messages, titles and branch names (`PROJ-123`) then link to `<site>/browse/PROJ-123`. Without project keys any `ABC-123`-shaped key links, so listing them avoids linking things like `UTF-8`. An OpenProject site (its address, path included) links `OP#123`, the form OpenProject's own GitHub and GitLab integrations read, to `<site>/work_packages/123`; a branch links when it names `OP#123` (`feature/OP#123-fix-login`), since a branch named `123-fix-login` is the host's issue 123. Its optional project identifiers, as OpenProject shows them and case kept, only choose which projects' work packages are listed. The link is built in the app from what was entered, and clicking it opens the browser, as **Open on host** does. The settings are kept in the app's settings file, never in the repository. A `policy.json` default is described under [Managed policy](#managed-policy).

Reading a tracker's issues in the app is off by default per site, like a host. Each tracker row has the same switch, a token kept by Git's credential helper under the app's own key (`https://current-client-api@api.<site host>`), and **Test connection**. Jira Cloud signs in with the account's email and an API token, sent as basic auth; Jira Data Center with a personal access token, sent as a bearer token; OpenProject with an API key from the account's **Access tokens** page, sent as basic auth with the user name `apikey`. There is no OAuth, which would need an app registered with Atlassian or by the OpenProject site's admin. While the switch is on, keys get hover cards, open the issue panel (read-only: moving an issue on merge stays with the host's own Jira or OpenProject integration), fill **From an issue** with the issues assigned to you, and add them to the Inbox. Requests follow the hosts' model: the issue and its comments the first time its panel opens, titles for the keys on a History page as it loads (at most 50 at a time), the assigned list when the picker first opens and on each refresh, each kept until the next refresh. While it is on, the status bar names the site and when it was last asked. With the switch off, or locked off by `policy.json` under `hosts` with the site's hostname, nothing is sent to it, and the `nohost` build has none of this code. Reporters and commenters are shown by name, never with an avatar.

## Open on host

With or without integration on, anything in the app can be opened on the host, built from the remote's address alone: a commit (its context menu) opens the commit page; a file in a commit or in Changes opens the file at that commit, or at HEAD; a branch opens its merge request / pull request when one is known, else its tree; a tag opens the tag or release page; **Open repository on host** in the command palette opens the repository's home page. The actions are hidden when no remote points at a hosted project, and none of them makes a request.

## Create a merge request / pull request, without the API

After a push that sets or updates a branch's upstream, and while the branch has no known merge request / pull request, a line above the views offers **Create merge request** (or pull request): the link the host printed in the push output when it did, else the host's pre-filled form built from the remote's address (GitLab's new-merge-request form with the source branch, GitHub's compare page with the default branch as base). The same action is in the branch's context menu and in the sidebar section for the checked-out branch. For a fork, a remote named `upstream` on the same host, GitHub's form lives in the upstream project with the fork's owner on the head; GitLab's form is the fork's own, where the target project is chosen. No request is made to show the link.

## Create a merge request / pull request in the app

With the host on, **Create merge request** opens a form in the app instead of the host's page: the target branch (the default branch, changeable), a title from the branch's commits (one commit: its subject; several: the oldest's), a description from the commit list, then `Closes #123` when the branch is named after an issue, then the repository's template when it has one (`.gitlab/merge_request_templates/Default.md` or the first template, `.github/pull_request_template.md` and GitHub's other places), and a draft toggle. A branch that isn't pushed yet is pushed first, with Git's credentials. Creating it needs write scope (GitLab `api`; GitHub write access to pull requests): a token without it gets a message naming what it lacks. The change is made in the project the primary remote points at. The created change shows on the branch at once.

## Merge a merge request / pull request in the app

A change's details list what the last refresh knows about merging it, from the cache and Git alone: its checks, where its reviews stand, unresolved threads, conflicts (GitHub's list carries no answer, so that reads as not known until the change is opened on the host), how many commits it is behind its target as of the last fetch (from the remote-tracking branch, when the change's head is fetched), and whether the target is protected. A fact the cache lacks is said to be unknown, never guessed. **Merge…** opens a dialog that asks the host once how it merges (GitLab: the project's squash setting and whether the source branch is removed; GitHub: the allowed methods and whether the head branch is deleted), repeats the facts that stand in the way, and merges on the button, naming the head the refresh saw so a change that moved since is refused rather than merged blind. The host's own rules still apply: a merge it refuses comes back as its reason in plain words (not mergeable yet, conflicts, the head moved, no permission), from the status alone; the response body is never read. After a merge the change leaves the open list and, when a local branch tracks it, **Clean up merged branches** opens with that branch. Merging needs write scope (GitLab `api`; GitHub write access to contents), named when it is missing: a GitHub refusal names the `repo` scope and the fine-grained permission the request needed.

## Clean up merged branches

**Clean up merged branches**, in the Branches sidebar's header, lists the local branches whose work is already on the default branch and offers to delete them. Git alone finds them, so this works with integration off: a branch with an upstream is merged when merging it into the default branch's upstream (`origin/main`, or the local branch without a remote) would change nothing, which catches squash and rebase merges as well as merge commits. With the host on, a branch whose merge request / pull request the cache knows as merged is listed with its number as the reason; the host is asked about a change once, on the refresh after it leaves the open list or while Git still publishes its head, and never again. A branch with commits past what was merged is marked **Newer commits** and left unselected. Building the list makes no request. Deleting goes through the same **Undo** as a single deletion; when the checked-out branch is among them, the default branch is checked out and pulled first.

## Protected branches

With the host on, a push, force-push, push that sets an upstream, or deletion on the remote of a branch the host protects is confirmed first, naming the branch, the rule when it is a wildcard (`release/*`, matched in the app) and what the host forbids: direct pushes, pushes except by some roles, force-pushes, deleting it. The action is allowed after the warning; the host enforces. The rules come from a refresh and the cache: nothing is asked at push time, and with no rules cached, or the host unreachable, the push runs as it does without the host. On GitLab the endpoint needs the Maintainer role, and a 403 means no warning rather than an error. On Gitea and Forgejo the warning comes from each branch's own answer, which says whether it is protected and whether your account may push to it: a protected branch is named as forbidding force-pushes and deletion, and direct pushes when the account may not push.

## The merge request / pull request tab

While a host is on for the repository, a tab named **Merge requests** (GitLab) or **Pull requests** (GitHub) lists the open changes from the last refresh as cards: number, draft, CI result, where its reviews stand (changes requested, approvals, or review requested), title, source and target branch and when it was updated. The header names the host and the time of the last refresh, filters the list to **Open**, **Mine**, **To review** (open changes that ask for your review) or **Closed**, and holds **Refresh** and **New merge request** (the in-app form, from the checked-out branch). Opening the tab for the first time in a session refreshes it; after that it reads the cache until **Refresh**, a fetch or a pull. **Closed** asks the host for one page of merged and closed changes the first time it is chosen, then reads the cache. The list stops at the page cap and says so, and a line at its foot says when the host is contacted and links to the integration settings.

Selecting a change shows its author, branches, each reviewer by state, checks, conflict state and labels, **Check out locally** and **Open on <host>**, then five tabs: **Overview** (the description, rendered through the one sanitizing renderer: images are links, nothing is fetched), **Checks** (the head pipeline's jobs), **Threads** (its review threads), **Files** and **Commits**. Each of the last four asks the host once per change, the first time it is opened, until the next refresh. Checking out fetches the change's head from the remote into `refs/current-client/hosts/<remote>/mr/<number>` (ordinary Git traffic, with Git's own credentials) and creates a local branch at it named after the source branch, or `<owner>/<branch>` for a change from a fork; a branch that already exists is checked out as it is. The diff, history and blame views then work on it as on any branch.

## The checked-out branch's merge request

While the host is on and the checked-out branch's upstream has a merge request / pull request in the cache, the top of the Branches sidebar shows it: number, title, state, draft, target branch, the CI result with the failed jobs named (a refresh fetches the jobs of a failing pipeline for this one branch, so no click is needed), unresolved threads, **Details** (the merge request tab) and **Open on host**. It reads the cache; checking out a branch makes no request. Review threads, the conflict forecast and the clean-up offer join it as they land.

## What a refresh found

After a refresh (the tab's button, a fetch or a pull), Current Client compares the new answer for the checked-out branch's merge request / pull request with the last one and, when something changed, shows one line above the views: "2 new comments on !138", "Pipeline failed: test on !138", "!138 was merged". Each goes to the relevant place: the file with the new thread in Changes, or the merge request's details. An unchanged answer shows nothing, nothing is shown for other branches, and nothing is modal. The comparison uses only what the refresh already fetched.

## Conflict forecast

On every refresh, with the host on, Current Client takes the open merge requests / pull requests that target the same base as the checked-out branch (its own merge request's target, else the default branch), newest first and at most 20, fetches their heads into `refs/current-client/` in one `git fetch` (ordinary Git traffic to the remote, with Git's credentials) and merges each with the checked-out branch in memory with `git merge-tree`. The result appears at the top of the Branches sidebar: "Conflicts with !138 by Ada in app/x.go", with "20 of 34 checked" when the cap cut the list. When none of the checked ones conflict, nothing is shown. Opening a merge request in its tab shows the same answer from the other side. Nothing about local work is sent to the host; the only API call is the list of open changes the refresh already made. The merges are remembered per pair of commits, so a refresh whose heads haven't moved runs none.

## Review threads

For the checked-out branch's merge request / pull request, a refresh also fetches its review threads. In the Changes diff and in any file diff opened from the History or Compare views, each thread appears under the line it was left on, read-only: who wrote it, when, and the comment rendered through the one sanitizing renderer (images are links). Resolved threads start collapsed to one line. Threads on lines the diff doesn't show, and outdated ones whose code has changed since, are listed under the diff with their original line. File lists show each file's unresolved count, and the sidebar's count opens the first file that has one.

With write scope, a review can be done in the app, every request following a click: **Reply** under a thread, and **Resolve** or **Reopen** where the host's API allows (GitLab; GitHub's REST API has no way to resolve a thread, so the button is left out there). A gutter button on a diff line opens a comment box: **Comment** sends it now, against the head the last refresh saw (GitLab refuses it when the merge request moved since), and **Add to review** keeps it as a draft in the app, shown where it will land, until **Submit review…** sends the drafts together with a verdict (Approve, Request changes where the host's API has it, or Comment) and an optional summary. GitLab has no request-changes verdict in its API and no single review call: each drafted comment is one request, the summary a note, and the approval its own call. Drafts are kept in the app only; **Discard drafts** throws them away. After each write the change's threads are read again, and its reviews after a verdict, so the counts and the list follow. A token without write scope gets the message naming the scope.

## CI results

With the host on, commits in History show an icon for the pipeline's result, each its own shape: a check when passed, a cross when failed, a slashed circle when canceled, a dashed circle while running, a clock while pending and a minus when skipped. A branch in the sidebar shows the icon only when its tip isn't passing and it has no merge request / pull request; one with a change carries the result in its change marker, and a passing tip says so in the row's tooltip. For commits the result is asked for when the commit scrolls into view, in batches of up to 50 at a time and never twice for the same commit until the next refresh; a commit without a pipeline is remembered as such. Branch tips and open merge requests get theirs on refresh. Clicking the mark lists the pipeline's jobs with stage, status and duration, fetched only then, with **Open on host**. Clicking a failed job fetches the last 50 lines of its log, with terminal colors and escape sequences removed; **Show full log** fetches the whole log up to a cap and says when it was cut, and **Open on host** goes to the job. No log is fetched for a passing job or before a click. HEAD's blue is never used for CI state.

## Environments

A refresh also reads where each environment was last deployed: GitLab's deployments, or GitHub's deployments with each environment's latest status. One request on GitLab; on GitHub one, plus one per environment for its state, at most ten. It keeps the newest deployment per environment: the commit, how it went, when, and who started it, by name. Whether a commit is in an environment is Git's answer, not the host's: the commit is an ancestor of the deployed commit, checked locally once both are fetched. When either isn't, it says unknown rather than no. History marks the deployed commit with a rocket, whose hover card lists each environment deployed there and how it went, and which opens the environment's page on the host, branch rows show the environments their tip is in, a commit's details and a merged change's details say where it has reached, and the Inbox lists your changes merged in the last month that aren't on production yet. Production is the host's own flag (GitHub's `production_environment`, GitLab's production tier), or an environment named `production` or `prod`. Reading all of this asks no host; only the refresh does.

## Hover cards

Pausing the pointer on a merge request marker, a CI mark or an issue or merge request reference, or giving one keyboard focus, shows a card with what the cache holds: for a change, its title, author, state, branches, CI result, unresolved threads and when it was updated; for a CI mark, the pipeline state and, once the jobs were opened, the failed job names and total duration; for a reference, the title and state. Hovering never makes a request. Issue titles are asked for when the History page they appear on loads, at most 50 at a time and each once until the next refresh. With integration off, a card shows only what Git supplied: the number and the link, and says the rest needs the host.

## What a branch row shows

Every branch whose upstream has a merge request / pull request gets a marker beside its pill, in the sidebar and on the graph's remote-tracking refs: the number, and when the host is on, the state (draft, open, merged, closed) and the CI result. Clicking it opens the change on the host. The marker is drawn from the cache: with the host off, the number comes from the `git ls-remote` a fetch runs (and on GitLab the state stays unknown, as Git alone can't tell a closed merge request with a kept branch from an open one); with the host on, a fetch or pull also refreshes the open changes. Drawing the sidebar or graph never makes a request.

## Refs on disk

MR/PR heads are Git refs, so fetching one (to check it out, or to forecast conflicts) does land in the repository. They go under `refs/current-client/hosts/<remote>/mr/<number>`, never `refs/remotes/`, so they never appear as branches in the sidebar. A commit only they reach isn't counted as history either: it stays out of All branches in the graph, Activity, repository stats, file churn and Standup. They are deleted when the host is turned off, or when a repository that isn't open in a tab leaves the list of recent repositories, and can be removed by hand with `git update-ref -d`.

## Host content is untrusted

A merge request description or a review comment is text anyone with an account on the host may have written, and it is shown inside a page that has bindings to run Git. Two things keep it inert:

- **A Content-Security-Policy on the page**, set as a response header by the asset server on every build: scripts and fonts only from the app itself, images only from the app or `data:` URLs, connections only to the app's own bridge, no frames, objects or form targets. Inline event handlers, `javascript:` links and remote images are then stopped by the browser, before any renderer is involved. A dev build additionally allows Vite's inline hot-reload preamble and its socket; a release build does not.
- **One renderer for all host text** (`core/hostcontent`): Markdown in, HTML out. Raw HTML in the source is dropped, not escaped into view. Only `http(s)` links are kept; relative links are resolved against the project's web address, and any other scheme becomes plain text. Images are never fetched: they render as a link to their address. Links open in your own browser through the same opener as every other link in the app, which takes only `http(s)`.

## Endpoints and scopes

Every endpoint a provider calls, what triggers it, and the token scope it needs. Read-only scope is enough for everything but the writes: creating, reviewing and merging a merge request / pull request, writing to issues, re-running CI, publishing a release and marking a to-do done. Nothing is called before integration is on for the host and one of the triggers happens.

### GitLab (gitlab.com and Self-Managed, 16.0 or newer)

All under the host's `/api/v4`. Project paths are URL-encoded (`group%2Fproject`).

| Endpoint | When | Scope |
| --- | --- | --- |
| `GET /user` | Test connection; once per session on the first refresh or the first **From an issue**, to know whose changes are **Mine** and whose issues to list | `read_api` |
| `GET /projects/:path/merge_requests?state=opened` | Refresh: the open merge requests, paged up to the cap | `read_api` |
| `GET /projects/:path/merge_requests/:iid` | Once per local branch whose merge request left the open list, to learn whether it was merged | `read_api` |
| `GET /projects/:id` | Once per fork a merge request comes from, to name it | `read_api` |
| `GET /projects/:path/merge_requests?state=merged` and `?state=closed` | The tab's **Closed** filter, once until the next refresh; one page of 25 each | `read_api` |
| `GET /projects/:path/merge_requests/:iid/reviewers` and `…/approvals` | Refresh, for each open merge request, at most 50; the approvals too, since anyone may approve | `read_api` |
| `GET /projects/:path/merge_requests/:iid/discussions` | Refresh, for the checked-out branch's merge request; a change's **Threads** tab, once per change until the next refresh | `read_api` |
| `GET /projects/:path/merge_requests/:iid/diffs` and `…/commits` | A change's **Files** or **Commits** tab, once per change until the next refresh | `read_api` |
| `GET /projects/:path/pipelines?sha=` | Refresh, for open merge requests' heads and the local branches' tips (at most 25); as commits scroll into view, once per commit until the next refresh, except that a running or pending result older than two minutes is asked for again when read; a change's **Checks** tab when the cache has none for its head | `read_api` |
| `GET /projects/:path/pipelines/:id/jobs` | Clicking a CI mark or a change's **Checks** tab; on refresh, for the checked-out branch's merge request when its pipeline failed | `read_api` |
| `GET /projects/:path/jobs/:id/trace` | Clicking a failed job | `read_api` |
| `GET /projects/:path/issues/:iid` | When a History page with `#n` references loads, each number once until the next refresh, at most 50 at a time; opening an issue's panel, once per issue until the next refresh | `read_api` |
| `GET /projects/:path/issues/:iid/notes` | Opening an issue's panel, once per issue until the next refresh; one page of 100, system notes left out | `read_api` |
| `GET /projects/:path/issues?assignee_username=&state=opened` | Refresh, for the Inbox's assigned issues; the new-branch form's **From an issue** when the cache has none; one page of 50 | `read_api` |
| `GET /projects/:path/issues?state=opened` or `state=closed` | The Issues tab's **All** or **Closed**, the first time each is chosen, then until the next refresh; one page of 50 | `read_api` |
| `GET /projects/:path/protected_branches` | Refresh; a 403 (not a Maintainer) means no warnings | `read_api` |
| `GET /todos?state=pending` | Refresh, once per host however many repositories are open: the To-Do List for the Inbox, one page of 100; only the to-dos about repositories open in the app are kept | `read_api` |
| `POST /projects/:path/merge_requests` | Create merge request | `api` |
| `POST /todos/:id/mark_as_done` | **Done** on an Inbox row that is on the To-Do List | `api` |
| `POST /projects/:path/merge_requests/:iid/discussions/:id/notes` | **Reply** under a thread | `api` |
| `PUT /projects/:path/merge_requests/:iid/discussions/:id` | **Resolve** or **Reopen** under a thread | `api` |
| `GET /projects/:path/merge_requests/:iid` (diff refs) and `POST …/discussions` | **Comment** on a diff line, and each drafted comment of a submitted review; the merge request is read first for the position, and refused when its head moved | `read_api`, `api` |
| `POST /projects/:path/merge_requests/:iid/notes` | A submitted review's summary | `api` |
| `POST /projects/:path/merge_requests/:iid/approve` | A submitted review's **Approve** | `api` |
| `GET /projects/:path` | **Merge…** on a merge request's details, when the dialog opens: the squash setting and whether the source branch is removed after merging | `read_api` |
| `PUT /projects/:path/merge_requests/:iid/merge` | **Merge** in that dialog, with the head the last refresh saw, so a merge request that moved since is refused rather than merged | `api` |
| `GET /projects/:path/deployments?order_by=id&sort=desc` | Refresh, once: one page of 100, the newest per environment kept | `read_api` |
| `POST /projects/:path/jobs/:id/retry` | **Re-run job** under a failed job's log | `api` |
| `POST /projects/:path/pipelines/:id/retry` | **Re-run failed jobs** under a pipeline's job list | `api` |
| `POST /projects/:path/releases` | **Publish release** for a tag, after the tag is pushed; no `ref` is sent, so GitLab refuses a tag it doesn't have rather than making one | `api` |
| `POST /projects/:path/issues` | **Create issue** in the New issue dialog: title, description and labels | `api` |
| `POST /projects/:path/issues/:iid/notes` | **Comment** in an issue's panel | `api` |
| `PUT /projects/:path/issues/:iid` | **Close issue** or **Reopen issue** in an issue's panel | `api` |

### Jira (Cloud and Data Center)

Under `<site>/rest/api/2`, the same version on both. Cloud's search lives at `search/jql`, Data Center's at `search`.

| Endpoint | When | Access |
| --- | --- | --- |
| `GET /myself` | **Test connection** on the tracker's row | the token's own account |
| `GET /issue/:key?fields=…` | Opening a key's issue panel, once per issue until the next refresh; a History page's keys as it loads, each once until the next refresh, at most 50 at a time | browse the project |
| `GET /issue/:key/comment?maxResults=100` | Opening a key's issue panel, once per issue until the next refresh | browse the project |
| `GET /search/jql` (Cloud) or `/search` (Data Center) with `jql=assignee = currentUser() AND statusCategory != Done` | Refresh, for the Inbox; **From an issue** when the cache has none; one page of 50, limited to the tracker's project keys when it has some | browse the projects |
| The same search with `jql=statusCategory != Done` or `statusCategory = Done` | The Issues tab's **All** or **Closed**, the first time each is chosen, then until the next refresh; one page of 50, only with project keys set: without them nothing is asked | browse the project |

### OpenProject

Under `<site>/api/v3`. Its project filter takes only numeric ids, so a tracker with project identifiers asks each project's list by identifier and keeps the 50 most recently updated across them.

| Endpoint | When | Access |
| --- | --- | --- |
| `GET /users/me` | **Test connection** on the tracker's row | the key's own account |
| `GET /work_packages/:id` | Opening a reference's issue panel, once per work package until the next refresh; a History page's references as it loads, each once until the next refresh, at most 50 at a time | view work packages |
| `GET /work_packages/:id/activities` | Opening a reference's issue panel, once per work package until the next refresh; entries without a comment are skipped | view work packages |
| `GET /users/:id` | Opening an issue panel, once for each commenter, since an activity only links its author | view users |
| `GET /work_packages` or `/projects/:identifier/work_packages` with `filters=` status open and assignee `me` | Refresh, for the Inbox; **From an issue** when the cache has none; one page of 50, from each of the tracker's projects when it has some | view work packages |
| The same per-project lists with status open or closed | The Issues tab's **All** or **Closed**, the first time each is chosen, then until the next refresh; one page of 50, only with project identifiers set: without them nothing is asked | view work packages |

### GitHub (github.com and Enterprise Server 3.11 or newer)

Under `https://api.github.com` or the server's `/api/v3`. A classic token needs the `repo` scope; a fine-grained one, read access to pull requests, checks, commit statuses, actions, contents, issues and deployments, write access to pull requests for creating and reviewing one, write access to contents for merging one and for publishing a release, write access to issues for creating, commenting on and closing one, and write access to actions for re-running a job. The two differ only in address; Enterprise Server before 3.11 has no repository rulesets, so it gets everything but the protected-branch warning.

| Endpoint | When | Access |
| --- | --- | --- |
| `GET /user` | Test connection; once per session on the first refresh or the first **From an issue**, to know whose changes are **Mine** and whose issues to list | read |
| `GET /repos/:owner/:repo/pulls?state=open` | Refresh: the open pull requests, paged up to the cap | pull requests: read |
| `GET /repos/:owner/:repo/pulls/:number` | Once per local branch whose pull request left the open list, to learn whether it was merged | pull requests: read |
| `GET /repos/:owner/:repo/pulls?state=closed` | The tab's **Closed** filter, once until the next refresh; one page of 50 | pull requests: read |
| `GET /repos/:owner/:repo/pulls/:number/reviews` | Refresh, for each open pull request, at most 50; requested reviewers come with the open list | pull requests: read |
| `GET /repos/:owner/:repo/pulls/:number/comments` | Refresh, for the checked-out branch's pull request; a change's **Threads** tab, once per change until the next refresh (review comments; the REST API doesn't say whether a thread is resolved, so none shows as resolved) | pull requests: read |
| `GET /repos/:owner/:repo/pulls/:number/files` and `…/commits` | A change's **Files** or **Commits** tab, once per change until the next refresh | pull requests: read |
| `GET /repos/:owner/:repo/commits/:sha/check-runs` and `…/status` | Refresh, for open pull requests' heads and the local branches' tips (at most 25); as commits scroll into view, once per commit until the next refresh, except that a running or pending result older than two minutes is asked for again when read; clicking a CI mark or a change's **Checks** tab for the job list. Check runs and commit statuses are read as one result | checks, commit statuses: read |
| `GET /repos/:owner/:repo/actions/jobs/:id/logs` | Clicking a failed job; the host redirects to the log's storage, which is followed without the token | actions: read |
| `GET /repos/:owner/:repo/issues/:number` | When a History page with `#n` references loads, each number once until the next refresh, at most 50 at a time; opening an issue's panel, once per issue until the next refresh | issues: read |
| `GET /repos/:owner/:repo/issues/:number/comments` | Opening an issue's panel, once per issue until the next refresh; one page of 100 | issues: read |
| `GET /repos/:owner/:repo/issues?assignee=&state=open` | Refresh, for the Inbox's assigned issues; the new-branch form's **From an issue** when the cache has none; one page of 50, pull requests left out | issues: read |
| `GET /repos/:owner/:repo/issues?state=open` or `state=closed` | The Issues tab's **All** or **Closed**, the first time each is chosen, then until the next refresh; one page of 50, pull requests left out | issues: read |
| `GET /repos/:owner/:repo/rules/branches/:branch` | Refresh, once per local branch's upstream, at most 25; a 404 (no rulesets) or 403 means no warnings | metadata: read |
| `GET /notifications` | Refresh, once per host however many repositories are open: the unread notifications for the Inbox, one page of 50; only those about repositories open in the app are kept. Fine-grained tokens can't read this endpoint: the Inbox says so once and leaves the source out | classic token: `notifications` (or `repo`) |
| `POST /repos/:owner/:repo/pulls` | Create pull request | pull requests: write |
| `PATCH /notifications/threads/:id` | **Done** on an Inbox row that is a notification | classic token: `notifications` (or `repo`) |
| `POST /repos/:owner/:repo/pulls/:number/comments/:id/replies` | **Reply** under a thread | pull requests: write |
| `POST /repos/:owner/:repo/pulls/:number/comments` | **Comment** on a diff line, against the head the last refresh saw | pull requests: write |
| `POST /repos/:owner/:repo/pulls/:number/reviews` | **Submit review**: the verdict, summary and drafted comments as one review | pull requests: write |
| `GET /repos/:owner/:repo` | **Merge…** on a pull request's details, when the dialog opens: which merge methods the repository allows and whether it deletes the head branch after merging | metadata: read; contents: write for the merge settings |
| `PUT /repos/:owner/:repo/pulls/:number/merge` | **Merge** in that dialog, with the head the last refresh saw, so a pull request that moved since is refused rather than merged | contents: write |
| `GET /repos/:owner/:repo/deployments` | Refresh, once: one page of 100, the newest per environment kept | deployments: read |
| `GET /repos/:owner/:repo/deployments/:id/statuses?per_page=1` | Refresh, once per environment for its newest deployment's state, at most 10 environments; GitHub keeps the state on the status, not the deployment | deployments: read |
| `POST /repos/:owner/:repo/actions/jobs/:id/rerun` | **Re-run job** under a failed GitHub Actions job's log | actions: write |
| `POST /repos/:owner/:repo/actions/runs/:id/rerun-failed-jobs` | **Re-run failed jobs** under a job list, once per workflow run with a failed job; the run is read from the job's address | actions: write |
| `GET /repos/:owner/:repo/git/ref/tags/:tag` and `POST /repos/:owner/:repo/releases` | **Publish release** for a tag, after the tag is pushed; the tag is checked first, since GitHub would make a missing one at the default branch | contents: read, contents: write |
| `POST /repos/:owner/:repo/issues` | **Create issue** in the New issue dialog: title, description and labels | issues: write |
| `POST /repos/:owner/:repo/issues/:number/comments` | **Comment** in an issue's panel | issues: write |
| `PATCH /repos/:owner/:repo/issues/:number` | **Close issue** or **Reopen issue** in an issue's panel | issues: write |

### Gitea and Forgejo (self-hosted and Codeberg)

Under the server's `/api/v1`; Gitea and Forgejo answer the same. The token's scopes are the server's own: `read:repository` and `read:issue` to read, `read:user` to know who you are, `write:repository` and `write:issue` to write, and `read:organization` only to give a new issue a label that belongs to the repository's organization. Lists are read 50 at a time.

| Endpoint | When | Scope |
| --- | --- | --- |
| `GET /user` | Test connection; once per session on the first refresh or the first **From an issue**, to know whose changes are **Mine** and whose issues to list | `read:user` |
| `GET /repos/:owner/:repo/pulls?state=open` | Refresh: the open pull requests, paged up to the cap | `read:repository` |
| `GET /repos/:owner/:repo/pulls/:number` | Once per local branch whose pull request left the open list, to learn whether it was merged | `read:repository` |
| `GET /repos/:owner/:repo/pulls?state=closed&sort=recentupdate` | The tab's **Closed** filter, once until the next refresh; one page | `read:repository` |
| `GET /repos/:owner/:repo/pulls/:number/reviews` | Refresh, for each open pull request, at most 50; every page, since this list has no `Link` header. Review requests are reviews of their own here | `read:repository` |
| `GET /repos/:owner/:repo/pulls/:number/reviews/:id/comments` | With the reviews, for the checked-out branch's pull request on refresh and a change's **Threads** tab: one request per submitted review that has comments | `read:repository` |
| `GET /repos/:owner/:repo/pulls/:number/files` and `…/commits` | A change's **Files** or **Commits** tab, once per change until the next refresh | `read:repository` |
| `GET /repos/:owner/:repo/commits/:sha/status` | Refresh, for open pull requests' heads and the local branches' tips (at most 25); as commits scroll into view, once per commit until the next refresh; clicking a CI mark or a change's **Checks** tab for the job list. A commit's statuses, Actions jobs among them, are read as one result | `read:repository` |
| `GET /repos/:owner/:repo/issues/:number` | When a History page with `#n` references loads, each number once until the next refresh, at most 50 at a time; opening an issue's panel, once per issue until the next refresh | `read:issue` |
| `GET /repos/:owner/:repo/issues/:number/comments` | Opening an issue's panel, once per issue until the next refresh | `read:issue` |
| `GET /repos/:owner/:repo/issues?type=issues&sort=recentupdate&assigned_by=&state=open` | Refresh, for the Inbox's assigned issues; the new-branch form's **From an issue** when the cache has none; one page | `read:issue` |
| `GET /repos/:owner/:repo/issues?type=issues&sort=recentupdate&state=open` or `state=closed` | The Issues tab's **All** or **Closed**, the first time each is chosen, then until the next refresh; one page. Forgejo sorts it by last update; Gitea ignores `sort` and lists the newest first | `read:issue` |
| `GET /repos/:owner/:repo/branches/:branch` | Refresh, once per local branch's upstream, at most 25 | `read:repository` |
| `POST /repos/:owner/:repo/pulls` | Create pull request; a draft's title starts with `WIP:` | `write:repository` |
| `GET /repos/:owner/:repo` | **Merge…** on a pull request's details, when the dialog opens: the allowed merge styles, the default one first, and whether the head branch is deleted by default | `read:repository` |
| `POST /repos/:owner/:repo/pulls/:number/merge` | **Merge** in that dialog, with the head the last refresh saw, so a pull request that moved since is refused rather than merged | `write:repository` |
| `GET /repos/:owner/:repo/tags/:tag` and `POST /repos/:owner/:repo/releases` | **Publish release** for a tag, after the tag is pushed; the tag is checked first, since the server would make a missing one | `read:repository`, `write:repository` |
| `GET /repos/:owner/:repo/labels`, `GET /orgs/:owner/labels` and `POST /repos/:owner/:repo/issues` | **Create issue** in the New issue dialog: labels are sent by id, so the repository's labels are read first, and its organization's only for a label the repository doesn't have. A label neither has is refused | `read:issue`, `write:issue`; `read:organization` for an organization's label |
| `POST /repos/:owner/:repo/issues/:number/comments` | **Comment** in an issue's panel | `write:issue` |
| `PATCH /repos/:owner/:repo/issues/:number` | **Close issue** or **Reopen issue** in an issue's panel | `write:issue` |

Not offered on Gitea and Forgejo: replying, resolving, line comments and reviews from the app, re-running jobs, job logs (a failed job opens on the server), environments and the to-do list. The API doesn't say when the code under a review comment changed, so no thread is shown as outdated. Code owners aren't read, since their `CODEOWNERS` lines are regular expressions rather than the patterns GitHub and GitLab use.

Avatar URLs in these answers are never decoded.

## What works at each level

| Feature | Integration off | Read-only token | Write scope |
| --- | --- | --- | --- |
| Links from issue and MR/PR references to the host | yes | yes | yes |
| Links from Jira issue keys and OpenProject references to the team's site | yes | yes | yes |
| Jira issues and OpenProject work packages in hover cards, the issue panel, From an issue and the Inbox (the tracker's own switch and token) | no | yes | yes |
| Open on host: commit, file at line, branch, tag, repository | yes | yes | yes |
| Create MR/PR link after a push (the host's pre-filled form) | yes | yes | yes |
| PR numbers on branches, through `git ls-remote` with a fetch | yes (number only) | with state and CI | with state and CI |
| Clean up branches merged on the host | squash merges found locally | plus merged on the host | plus merged on the host |
| MR/PR list, details, local checkout | no | yes | yes |
| The checked-out branch's MR/PR in the sidebar, and what a refresh changed | no | yes | yes |
| CI status, job list, failed job log | no | yes | yes |
| Publish a release for a tag, with notes from the changelog | no | no, says which scope | yes |
| Environments: where each was last deployed, and whether a commit, branch or merged change has reached it | no | yes | yes |
| Re-run a failed job or a pipeline's failed jobs | no | no, says which scope | yes; GitHub: Actions jobs only |
| Reviewers, approvals and the **To review** filter | no | yes | yes |
| A new branch named after an issue assigned to you | no | yes | yes |
| The host's to-do list in the Inbox (mentions, replies, assignments) | no | yes; GitHub: classic token only | plus **Done** |
| Review threads beside the code | no | yes | yes |
| Reply, resolve, comment on a line, approve or request changes | no | no, says which scope | yes; GitHub can't resolve, GitLab can't request changes |
| Conflict forecast against open MRs/PRs | no | yes | yes |
| Hover cards with title and state | local facts only | yes | yes |
| Create MR/PR in the app | no | no, says which scope | yes |
| Create, comment on, close and reopen issues (GitLab and GitHub, not Jira or OpenProject) | no | no, says which scope | yes |
| Merge an MR/PR from the app, with a readiness summary | no | the summary; the merge says which scope | yes |
| Warn before pushing to a protected branch | no | yes | yes |
| Managed policy: lock a host off or force it on | applies | applies | applies |

"Off" means the host is never contacted for it. A read-only token is GitLab `read_api`, GitHub fine-grained read access to pull requests, checks, commit statuses, actions, contents, issues and deployments, or Gitea and Forgejo `read:repository`, `read:issue` and `read:user`. What Gitea and Forgejo leave out is listed under their endpoints.

## Credentials

Current Client stores no credentials of its own. Two ways to a token, both through Git's credential helper:

- **Git's own sign-in.** With no token saved, Current Client asks Git's credential helper for the host the remote points at (`github.com`, not `api.github.com`), with `git credential fill`. Git Credential Manager often already holds a token there, so many people need no setup. This runs only on a user action, since a helper may show its own window, and once per host per session.
- **A personal access token**, for SSH-only remotes or when the helper has nothing. It is pasted once in Settings → Integrations and handed to Git with `git credential approve`, so the user's own helper keeps it (the OS keychain, Git Credential Manager, `store`…). **Remove** hands it to `git credential reject`. The settings file records only that a token exists, never the token.

The token is saved under its own key, `https://current-client-api@api.<host>`, not under the host itself. A fetch or push asks the helper for the host alone, and a helper answers with any entry it has for that host, so a read-only token stored under the host would be tried for a push, rejected, and erased by Git. No Git operation ever asks for `api.<host>`, so the two can't collide. The token reaches Git on standard input, never on a command line, and never appears in logs or Diagnostics.

**Scopes.** Read-only is enough for everything but the writes (creating, reviewing and merging a merge request / pull request, writing to issues, re-running CI, publishing releases, and **Done** in the Inbox): GitLab `read_api`; GitHub fine-grained read access to pull requests, checks, commit statuses, actions, contents, issues and deployments; Gitea and Forgejo `read:repository`, `read:issue` and `read:user`. The per-endpoint tables above name the scope each feature needs.

**Errors** are plain messages, never the host's answer: a rejected token (401) says "The token for `<host>` was rejected. Update it in Settings → Integrations."; a missing scope (403) names the scope the action needs, and on GitHub the fine-grained permission too: "The token for `<host>` lacks the repo scope this needs, or for a fine-grained token, write access to Contents. Update it in Settings → Integrations." A rejected token is forgotten so the next request asks Git again, which is how a sign-in renewed in Git Credential Manager gets picked up.

## Certificates and proxies

Host API traffic trusts and routes exactly as Git does for the same URL. Before the first request to a host, Current Client reads `git config --get-urlmatch http <API address>` from your global and system Git configuration and applies:

- `http.sslCAInfo` and `http.sslCAPath`: your internal certificate authority, used instead of the system trust store, as Git uses it.
- `http.proxy`, and otherwise the `HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY` environment, as Git falls back to them.
- `http.sslVerify = false` (or `GIT_SSL_NO_VERIFY`): shown as a warning in Settings. Certificate checks are never turned off; configure the authority instead.

So a self-hosted GitLab behind a corporate proxy with a private CA needs no setup beyond what `git fetch` already needed. `GIT_SSL_CAINFO` and `GIT_SSL_CAPATH` in the environment override the configuration, as they do for Git.

Every request has a timeout and can be cancelled. When a host answers 429, or 403 with its rate limit exhausted, Current Client waits for the time the host named (`Retry-After`, GitHub's `X-RateLimit-Reset` or GitLab's `RateLimit-Reset`, at most an hour) and sends nothing to that host until then; the panel shows a quiet message. Paged answers are followed through the `Link` header up to a fixed number of pages, never off the API address, and the panel says when a list was cut. A host being unreachable never affects Git operations: it becomes a plain message in the panel and in Diagnostics' recent errors, without the response body.

## Managed policy

An organization can fix the networked switches for every user of a machine with one file, read once at start-up and never contacted for anything:

| Platform | Path |
| --- | --- |
| Windows | `%ProgramData%\Current Client\policy.json` |
| macOS | `/Library/Application Support/Current Client/policy.json` |
| Linux | `/etc/current-client/policy.json` |

```json
{
  "hosts": {
    "gitlab.example.com": { "enabled": true },
    "github.com": { "enabled": false }
  },
  "autoFetch": { "enabled": true, "intervalMinutes": 15 },
  "offline": { "enabled": true },
  "tracker": { "site": "https://example.atlassian.net", "kind": "jira-cloud", "keys": ["PROJ", "OPS"] }
}
```

A host with `enabled: false` is locked off: its switch in Settings is disabled and labeled **Managed by organization policy**, the prompt to turn it on never shows, and the HTTP client refuses it whatever the user's settings say. With `enabled: true` it is forced on, with the same label. A host the file doesn't name is the user's to decide, as is everything with no file at all. `autoFetch` works the same for background fetch; forced on without an interval fetches every five minutes. `offline` forces **Offline** on (or off), so nothing connects but a remote on disk. `tracker` is the organization's issue tracker, of kind `jira-cloud`, `jira-data-center` or `openproject`: every repository without one of its own links its issue keys there, and Settings shows it as **Set by organization policy**. Its integration switch, like any tracker's, is locked or forced under `hosts` by the site's hostname (`"example.atlassian.net": { "enabled": false }`). A file that can't be read or parsed is ignored, as if absent; Settings and Diagnostics then say why its limits aren't in effect. The Windows registry and macOS configuration profiles are for a later release.

## Building without host integration

For a deployment that must not carry the code at all, build with the `nohost` tag:

```bash
wails3 build EXTRA_TAGS=nohost
```

That build has no host API client, no `HostService`, no Integrations settings, no first-use prompt and no host indicator; Diagnostics says "Host integration: not built in". A test (`TestNohostBuildLeavesOutHostIntegration`) checks that the tagged build does not depend on `core/hostapi` or `core/hostcontent`, and the test suite runs under the tag too.

## Diagnostics

Settings → Diagnostics → **Copy diagnostics** reports which hosts integration is on for and the last errors shown. Tokens (by shape, and anything after `token=`, `Bearer` or `PRIVATE-TOKEN:`) and host answers (JSON objects, HTML pages) are replaced before the report is made, however they got into a message, and **Leave out hostnames** replaces every known host and API host with `<host>`. Repository paths and the home folder were already left out.
