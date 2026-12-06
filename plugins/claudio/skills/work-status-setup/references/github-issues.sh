#!/bin/zsh
# A /work-status tracker command for GitHub Issues: prints the list named by $1 (inProgress, toDo,
# blocked, handedOff) as the board's JSON. gh's own login is the auth. Set REPO; the "in progress"
# and "blocked" labels mark those states (change them to the repo's labels).
set -euo pipefail
export REPO=owner/name
ME=$(gh api user -q .login)
issues() { gh issue list -R "$REPO" --state open --limit 100 --json number,title,url,updatedAt,assignees,labels "$@"; }
to_board='map({key: "\(env.REPO | split("/")[1])#\(.number)", summary: .title,
  status: (if any(.labels[]; .name == "blocked") then "Blocked" elif any(.labels[]; .name == "in progress") then "In Progress" else "To Do" end),
  assignee: (.assignees[0].login // null), url, updated: .updatedAt})'
case "${1:-}" in
  inProgress) issues --assignee @me --label "in progress" | jq "map(select(all(.labels[]; .name != \"blocked\"))) | $to_board" ;;
  blocked) issues --assignee @me --label blocked | jq "$to_board" ;;
  toDo) issues --assignee @me | jq "map(select(all(.labels[]; .name != \"in progress\" and .name != \"blocked\"))) | $to_board" ;;
  handedOff) issues --author @me | jq --arg me "$ME" "map(select((.assignees | length) > 0 and all(.assignees[]; .login != \$me))) | $to_board" ;;
  *) echo '[]' ;;
esac
