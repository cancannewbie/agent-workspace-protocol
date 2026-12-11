#!/usr/bin/env sh
set -eu

REPO="${AWP_REPO:-cancannewbie/agent-workspace-protocol}"
REF="${AWP_REF:-main}"
TARGET_ARG="${AWP_TARGET:-$(pwd)}"
PROJECT_ID="${AWP_PROJECT_ID:-}"
NO_AUTOPILOT=0
NO_CLAUDE_MD=0
COPY_SKILL=0
NO_NODE=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --repo) shift; REPO="$1" ;;
    --repo=*) REPO="${1#--repo=}" ;;
    --ref) shift; REF="$1" ;;
    --ref=*) REF="${1#--ref=}" ;;
    --target) shift; TARGET_ARG="$1" ;;
    --target=*) TARGET_ARG="${1#--target=}" ;;
    --project-id) shift; PROJECT_ID="$1" ;;
    --project-id=*) PROJECT_ID="${1#--project-id=}" ;;
    --no-autopilot) NO_AUTOPILOT=1 ;;
    --no-claude-md) NO_CLAUDE_MD=1 ;;
    --copy-skill) COPY_SKILL=1 ;;
    --no-node) NO_NODE=1 ;;
    --help|-h)
      cat <<'EOF'
Usage: curl -fsSL https://raw.githubusercontent.com/cancannewbie/agent-workspace-protocol/main/scripts/remote-init.sh | sh [-s -- OPTIONS]

Options:
  --repo OWNER/REPO   GitHub repository (default: cancannewbie/agent-workspace-protocol)
  --ref REF           Git branch or tag (default: main)
  --target DIR        Target project directory (default: current working directory)
  --project-id ID     Explicit projectId
  --copy-skill        Also copy .agents/skills/awp into target project
  --no-autopilot      Initialize with autopilot disabled
  --no-claude-md      Skip generating thin CLAUDE.md pointer
  --no-node           Force pure POSIX shell fallback initializer
EOF
      exit 0
      ;;
    *) echo "ERROR: unknown option: $1" >&2; exit 1 ;;
  esac
  shift
done

TMP_DIR=$(mktemp -d 2>/dev/null || mktemp -d -t awp-remote-init)
cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT INT TERM

ARCHIVE_URL="https://codeload.github.com/${REPO}/tar.gz/${REF}"
ARCHIVE_FILE="$TMP_DIR/awp.tar.gz"

echo "Downloading AWP (${REPO}@${REF})..."
if command -v curl >/dev/null 2>&1; then
  curl -fsSL "$ARCHIVE_URL" -o "$ARCHIVE_FILE"
elif command -v wget >/dev/null 2>&1; then
  wget -qO "$ARCHIVE_FILE" "$ARCHIVE_URL"
else
  echo "ERROR: neither curl nor wget is available." >&2
  exit 1
fi

command -v tar >/dev/null 2>&1 || { echo "ERROR: tar is required." >&2; exit 1; }
tar -xzf "$ARCHIVE_FILE" -C "$TMP_DIR"

INNER_INIT=""
for d in "$TMP_DIR"/*; do
  if [ -f "$d/.agents/skills/awp/scripts/init.sh" ]; then
    INNER_INIT="$d/.agents/skills/awp/scripts/init.sh"
    break
  fi
done
[ -n "$INNER_INIT" ] || { echo "ERROR: init.sh not found in downloaded archive." >&2; exit 1; }

set -- --target "$TARGET_ARG"
[ -n "$PROJECT_ID" ] && set -- "$@" --project-id "$PROJECT_ID"
[ "$NO_AUTOPILOT" -eq 1 ] && set -- "$@" --no-autopilot
[ "$NO_CLAUDE_MD" -eq 1 ] && set -- "$@" --no-claude-md
[ "$COPY_SKILL" -eq 1 ] && set -- "$@" --copy-skill
[ "$NO_NODE" -eq 1 ] && set -- "$@" --no-node

sh "$INNER_INIT" "$@"
