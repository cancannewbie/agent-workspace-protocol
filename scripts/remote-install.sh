#!/usr/bin/env sh
set -eu

REPO="${AWP_REPO:-cancannewbie/agent-workspace-protocol}"
REF="${AWP_REF:-main}"
FORCE=1
NO_NODE=0
DRY_RUN=0
UNINSTALL=0
HOME_ARG="${AWP_HOME:-}"
CLIENTS_ARG="${AWP_CLIENTS:-}"
TARGETS_ARG="${AWP_TARGETS:-}"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --repo) shift; REPO="$1" ;;
    --repo=*) REPO="${1#--repo=}" ;;
    --ref) shift; REF="$1" ;;
    --ref=*) REF="${1#--ref=}" ;;
    --force) FORCE=1 ;;
    --no-force) FORCE=0 ;;
    --no-node) NO_NODE=1 ;;
    --dry-run) DRY_RUN=1 ;;
    --uninstall) UNINSTALL=1 ;;
    --home) shift; HOME_ARG="$1" ;;
    --home=*) HOME_ARG="${1#--home=}" ;;
    --clients) shift; CLIENTS_ARG="$1" ;;
    --clients=*) CLIENTS_ARG="${1#--clients=}" ;;
    --targets) shift; TARGETS_ARG="$1" ;;
    --targets=*) TARGETS_ARG="${1#--targets=}" ;;
    --help|-h)
      cat <<'EOF'
Usage: curl -fsSL https://raw.githubusercontent.com/cancannewbie/agent-workspace-protocol/main/scripts/remote-install.sh | sh [-s -- OPTIONS]

Options:
  --repo OWNER/REPO   GitHub repository (default: cancannewbie/agent-workspace-protocol)
  --ref REF           Git branch or tag (default: main)
  --home DIR          Override target home directory
  --clients LIST      agents,codex,claude,cursor,gemini,all,auto
  --targets LIST      Comma-separated skill root directories
  --no-node           Force pure POSIX shell fallback installer
  --no-force          Skip existing installations instead of overwriting
  --dry-run           Preview without writing files
  --uninstall         Remove installed awp skill
EOF
      exit 0
      ;;
    *) echo "ERROR: unknown option: $1" >&2; exit 1 ;;
  esac
  shift
done

TMP_DIR=$(mktemp -d 2>/dev/null || mktemp -d -t awp-remote)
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

INNER_INSTALL=""
for d in "$TMP_DIR"/*; do
  if [ -f "$d/.agents/skills/awp/scripts/install.sh" ]; then
    INNER_INSTALL="$d/.agents/skills/awp/scripts/install.sh"
    break
  fi
done
[ -n "$INNER_INSTALL" ] || { echo "ERROR: install.sh not found in downloaded archive." >&2; exit 1; }

set --
[ "$FORCE" -eq 1 ] && set -- "$@" --force
[ "$NO_NODE" -eq 1 ] && set -- "$@" --no-node
[ "$DRY_RUN" -eq 1 ] && set -- "$@" --dry-run
[ "$UNINSTALL" -eq 1 ] && set -- "$@" --uninstall
[ -n "$HOME_ARG" ] && set -- "$@" --home "$HOME_ARG"
[ -n "$CLIENTS_ARG" ] && set -- "$@" --clients "$CLIENTS_ARG"
[ -n "$TARGETS_ARG" ] && set -- "$@" --targets "$TARGETS_ARG"

sh "$INNER_INSTALL" "$@"
