#!/usr/bin/env bash
# Creates or updates the agent dispatch labels on EngineerBlue Labs repositories.
# Safe to run again: existing labels get their color and description updated.
#
#   scripts/sync-labels.sh                 every private repo in the org
#   scripts/sync-labels.sh repo-a repo-b   only these repos
#
# Needs the GitHub CLI (gh), signed in with access to the repos' issues.
# New repos also get these labels from the org's default repository labels
# (see docs/ops/agent-dispatch.md in engineerblue-labs).
set -euo pipefail

ORG="${ORG:-engineerblue-labs}"

# name|color|description
LABELS=(
  "agent-ready|0E8A16|Ready for an agent: add one worker label too"
  "agent-working|FBCA04|An agent runner is working this issue"
  "agent-failed|D93F0B|The last agent run failed; see the issue comments"
  "agent-review-loop|1D76DB|Opt in to the bounded cross-vendor subscription review loop"
  "needs-human-review|D93F0B|Cross-vendor agent loop stopped and needs a maintainer"
  "agent-review-passed|0E8A16|Cross-vendor review passed for the recorded commit"
  "worker:claude-sub|5319E7|Claude Code on the Claude subscription"
  "worker:claude-api|5319E7|Claude Agent SDK on an Anthropic API key"
  "worker:codex-sub|5319E7|Codex on the ChatGPT subscription"
  "worker:codex-api|5319E7|OpenAI Responses worker on an OpenAI API key"
  "worker:ollama|5319E7|Codex against a local Ollama model"
  "worker:noop|BFD4F2|Smoke test: no model, commits a run log and opens a draft PR"
)

if [ "$#" -gt 0 ]; then
  repos=("$@")
else
  mapfile -t repos < <(gh api "orgs/$ORG/repos?type=private&per_page=100" --paginate --jq '.[] | select(.archived | not) | .name')
fi

for repo in "${repos[@]}"; do
  for entry in "${LABELS[@]}"; do
    IFS='|' read -r name color description <<<"$entry"
    if gh api -X POST "repos/$ORG/$repo/labels" -f name="$name" -f color="$color" -f description="$description" >/dev/null 2>&1; then
      echo "$repo: created $name"
    else
      enc=$(printf '%s' "$name" | sed 's/:/%3A/g')
      gh api -X PATCH "repos/$ORG/$repo/labels/$enc" -f color="$color" -f description="$description" >/dev/null
      echo "$repo: updated $name"
    fi
  done
done
