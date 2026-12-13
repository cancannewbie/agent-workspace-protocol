#!/usr/bin/env sh
set -eu

REPO="${AWP_REPO:-cancannewbie/agent-workspace-protocol}"
REF="${AWP_REF:-main}"
TARGET_ARG="${AWP_TARGET:-$(pwd)}"
PROJECT_ID="${AWP_PROJECT_ID:-}"
ADAPTERS_ARG="${AWP_ADAPTERS:-auto}"
INSTALL_GLOBAL=1
[ "${AWP_NO_GLOBAL:-0}" = "1" ] && INSTALL_GLOBAL=0
COPY_SKILL=0
[ "${AWP_VENDOR:-0}" = "1" ] && COPY_SKILL=1
[ "${AWP_COPY_SKILL:-0}" = "1" ] && COPY_SKILL=1
PROJECT_HOOKS=0
[ "${AWP_PROJECT_HOOKS:-0}" = "1" ] && PROJECT_HOOKS=1
PROJECT_MCP=0
[ "${AWP_PROJECT_MCP:-0}" = "1" ] && PROJECT_MCP=1
USER_HOOKS=1
[ "${AWP_NO_HOOKS:-0}" = "1" ] && USER_HOOKS=0
USER_MCP=1
[ "${AWP_NO_MCP:-0}" = "1" ] && USER_MCP=0
LOCAL_STATE=0
[ "${AWP_LOCAL_STATE:-0}" = "1" ] && LOCAL_STATE=1
ZERO_FOOTPRINT=0
[ "${AWP_ZERO_FOOTPRINT:-0}" = "1" ] && ZERO_FOOTPRINT=1
NO_AUTOPILOT=0
NO_CLAUDE_MD=0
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
    --adapters) shift; ADAPTERS_ARG="$1" ;;
    --adapters=*) ADAPTERS_ARG="${1#--adapters=}" ;;
    --no-global) INSTALL_GLOBAL=0 ;;
    --vendor|--copy-skill) COPY_SKILL=1 ;;
    --no-copy-skill) COPY_SKILL=0 ;;
    --project-hooks) PROJECT_HOOKS=1; USER_HOOKS=0 ;;
    --auto-hooks) PROJECT_HOOKS=1 ;;
    --no-hooks) PROJECT_HOOKS=0; USER_HOOKS=0 ;;
    --project-mcp) PROJECT_MCP=1; USER_MCP=0 ;;
    --auto-mcp) PROJECT_MCP=1 ;;
    --no-mcp) PROJECT_MCP=0; USER_MCP=0 ;;
    --local-state) LOCAL_STATE=1 ;;
    --zero-footprint|--stealth) ZERO_FOOTPRINT=1 ;;
    --no-autopilot) NO_AUTOPILOT=1 ;;
    --no-claude-md) NO_CLAUDE_MD=1 ;;
    --no-node) NO_NODE=1 ;;
    --help|-h)
      cat <<'EOF'
Usage: curl -fsSL https://raw.githubusercontent.com/cancannewbie/agent-workspace-protocol/main/scripts/remote-init.sh | sh [-s -- OPTIONS]

Default mode (thin host + fat global):
  1. Installs/syncs AWP runtime into ~/.agents/skills/awp and detected global client skill dirs.
  2. Initializes minimal pure-text .awp/ + AGENTS.md (+ thin CLAUDE.md) in the target project without polluting it with JS runtime files.
  3. Registers user-level MCP & Hooks (--scope user) when Node.js >= 18 is available.

Options:
  --repo OWNER/REPO       GitHub repository (default: cancannewbie/agent-workspace-protocol)
  --ref REF               Git branch or tag (default: main)
  --target DIR            Target project directory (default: current working directory)
  --project-id ID         Explicit projectId
  --adapters MODE         auto | all | none | claude,cursor,copilot (default: auto)
  --no-global             Skip syncing global skill/runtime to user home
  --vendor, --copy-skill  Vendor .agents/skills/awp runtime inside the project repo
  --project-hooks         Write project-level hooks into .claude/.cursor instead of user-level
  --project-mcp           Write project-level MCP configs using portable relative paths
  --no-hooks              Skip installing hooks
  --no-mcp                Skip registering MCP servers
  --local-state           Exclude transient state via .git/info/exclude
  --zero-footprint        Exclude .awp/ and newly created entry files via .git/info/exclude
  --no-autopilot          Initialize with autopilot disabled
  --no-claude-md          Skip generating thin CLAUDE.md pointer
  --no-node               Force pure POSIX shell fallback initializer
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

EXTRACTED_ROOT=""
for d in "$TMP_DIR"/*; do
  if [ -f "$d/.agents/skills/awp/scripts/init.sh" ]; then
    EXTRACTED_ROOT="$d"
    break
  fi
done
[ -n "$EXTRACTED_ROOT" ] || { echo "ERROR: init.sh not found in downloaded archive." >&2; exit 1; }

SKILL_SCRIPTS="$EXTRACTED_ROOT/.agents/skills/awp/scripts"

# 1. Sync fat global runtime unless --no-global
if [ "$INSTALL_GLOBAL" -eq 1 ] && [ -f "$SKILL_SCRIPTS/install.sh" ]; then
  if [ "$NO_NODE" -eq 1 ]; then
    sh "$SKILL_SCRIPTS/install.sh" --no-node --force
  else
    sh "$SKILL_SCRIPTS/install.sh" --force
  fi
fi

# 2. Initialize thin pure-text host workspace
set -- --target "$TARGET_ARG"
[ -n "$PROJECT_ID" ] && set -- "$@" --project-id "$PROJECT_ID"
[ "$ADAPTERS_ARG" != "auto" ] && set -- "$@" --adapters "$ADAPTERS_ARG"
[ "$COPY_SKILL" -eq 1 ] && set -- "$@" --copy-skill
[ "$PROJECT_HOOKS" -eq 1 ] && set -- "$@" --auto-hooks
[ "$PROJECT_MCP" -eq 1 ] && set -- "$@" --auto-mcp
[ "$LOCAL_STATE" -eq 1 ] && set -- "$@" --local-state
[ "$ZERO_FOOTPRINT" -eq 1 ] && set -- "$@" --zero-footprint
[ "$NO_AUTOPILOT" -eq 1 ] && set -- "$@" --no-autopilot
[ "$NO_CLAUDE_MD" -eq 1 ] && set -- "$@" --no-claude-md
[ "$NO_NODE" -eq 1 ] && set -- "$@" --no-node

sh "$SKILL_SCRIPTS/init.sh" "$@"

# 3. Register user-level MCP & Hooks (zero host-repo pollution) when Node.js >= 18
if [ "$NO_NODE" -eq 0 ] && command -v node >/dev/null 2>&1; then
  NODE_MAJOR=$(node -v 2>/dev/null | sed 's/^v//; s/\..*//' || echo 0)
  case "$NODE_MAJOR" in
    ''|*[!0-9]*) NODE_MAJOR=0 ;;
  esac
  if [ "$NODE_MAJOR" -ge 18 ]; then
    if [ "$USER_HOOKS" -eq 1 ] && [ "$PROJECT_HOOKS" -eq 0 ] && [ -f "$SKILL_SCRIPTS/hooks.mjs" ]; then
      node "$SKILL_SCRIPTS/hooks.mjs" install --scope user --client auto --target "$TARGET_ARG" >/dev/null 2>&1 || true
    fi
    if [ "$USER_MCP" -eq 1 ] && [ "$PROJECT_MCP" -eq 0 ] && [ -f "$SKILL_SCRIPTS/mcp.mjs" ]; then
      node "$SKILL_SCRIPTS/mcp.mjs" install --scope user --client auto --target "$TARGET_ARG" >/dev/null 2>&1 || true
    fi
  fi
fi
