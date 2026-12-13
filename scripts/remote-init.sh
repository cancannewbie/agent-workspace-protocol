#!/usr/bin/env sh
set -eu

REPO="${AWP_REPO:-cancannewbie/agent-workspace-protocol}"
REF="${AWP_REF:-main}"
TARGET_ARG="${AWP_TARGET:-$(pwd)}"
PROJECT_ID="${AWP_PROJECT_ID:-}"
ADAPTERS_ARG="${AWP_ADAPTERS:-auto}"
MODE_ARG="${AWP_MODE:-}"
HAS_EXPLICIT_OPTION=0
[ -n "$MODE_ARG" ] && HAS_EXPLICIT_OPTION=1
SKIP_INTERACTIVE=0
[ "${AWP_YES:-0}" = "1" ] && SKIP_INTERACTIVE=1
[ "${AWP_NON_INTERACTIVE:-0}" = "1" ] && SKIP_INTERACTIVE=1
[ "${CI:-}" = "true" ] || [ "${CI:-}" = "1" ] && SKIP_INTERACTIVE=1

INSTALL_GLOBAL=1
[ "${AWP_NO_GLOBAL:-0}" = "1" ] && INSTALL_GLOBAL=0
COPY_SKILL=0
if [ "${AWP_VENDOR:-0}" = "1" ] || [ "${AWP_COPY_SKILL:-0}" = "1" ]; then
  COPY_SKILL=1
  HAS_EXPLICIT_OPTION=1
fi
PROJECT_HOOKS=0
if [ "${AWP_PROJECT_HOOKS:-0}" = "1" ]; then
  PROJECT_HOOKS=1
  HAS_EXPLICIT_OPTION=1
fi
PROJECT_MCP=0
if [ "${AWP_PROJECT_MCP:-0}" = "1" ]; then
  PROJECT_MCP=1
  HAS_EXPLICIT_OPTION=1
fi
PROJECT_MCP_MODE=""
USER_HOOKS=1
[ "${AWP_NO_HOOKS:-0}" = "1" ] && USER_HOOKS=0
USER_MCP=1
[ "${AWP_NO_MCP:-0}" = "1" ] && USER_MCP=0
LOCAL_STATE=0
if [ "${AWP_LOCAL_STATE:-0}" = "1" ]; then
  LOCAL_STATE=1
  HAS_EXPLICIT_OPTION=1
fi
ZERO_FOOTPRINT=0
if [ "${AWP_ZERO_FOOTPRINT:-0}" = "1" ]; then
  ZERO_FOOTPRINT=1
  HAS_EXPLICIT_OPTION=1
fi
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
    --mode) shift; MODE_ARG="$1"; HAS_EXPLICIT_OPTION=1 ;;
    --mode=*) MODE_ARG="${1#--mode=}"; HAS_EXPLICIT_OPTION=1 ;;
    --yes|-y|--non-interactive) SKIP_INTERACTIVE=1 ;;
    --no-global) INSTALL_GLOBAL=0 ;;
    --vendor|--copy-skill) COPY_SKILL=1; HAS_EXPLICIT_OPTION=1 ;;
    --no-copy-skill) COPY_SKILL=0 ;;
    --project-hooks) PROJECT_HOOKS=1; USER_HOOKS=0; HAS_EXPLICIT_OPTION=1 ;;
    --auto-hooks) PROJECT_HOOKS=1; HAS_EXPLICIT_OPTION=1 ;;
    --no-hooks) PROJECT_HOOKS=0; USER_HOOKS=0 ;;
    --project-mcp) PROJECT_MCP=1; USER_MCP=0; HAS_EXPLICIT_OPTION=1 ;;
    --auto-mcp) PROJECT_MCP=1; HAS_EXPLICIT_OPTION=1 ;;
    --no-mcp) PROJECT_MCP=0; USER_MCP=0 ;;
    --local-state) LOCAL_STATE=1; HAS_EXPLICIT_OPTION=1 ;;
    --zero-footprint|--stealth) ZERO_FOOTPRINT=1; HAS_EXPLICIT_OPTION=1 ;;
    --no-autopilot) NO_AUTOPILOT=1 ;;
    --no-claude-md) NO_CLAUDE_MD=1 ;;
    --no-node) NO_NODE=1 ;;
    --help|-h)
      cat <<'EOF'
Usage: curl -fsSL https://raw.githubusercontent.com/cancannewbie/agent-workspace-protocol/main/scripts/remote-init.sh | sh [-s -- OPTIONS]

Interactive mode (default when running in a terminal without explicit mode flags):
  [1] 无痛瘦宿主 + 用户级 MCP/Hooks（推荐：项目仅留纯文本 .awp/ 与入口，0 代码侵入）
  [2] 个人零 Git 痕迹模式（同 [1]，并通过 .git/info/exclude 隐藏，团队仓 git status 100% 干净）
  [3] 随仓自包含模式（拷贝完整运行时到 .agents/skills/awp/ 并写入项目级相对路径 MCP/Hooks）

Options:
  --mode 1|2|3            Pre-select mode without prompting (or set AWP_MODE=1|2|3)
  -y, --yes               Non-interactive mode (accept defaults without prompting)
  --non-interactive       Same as --yes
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

SELECTED_MODE="${MODE_ARG:-1}"
if [ "$HAS_EXPLICIT_OPTION" -eq 0 ] && [ "$SKIP_INTERACTIVE" -eq 0 ] && [ -t 1 ] && [ -r /dev/tty ]; then
  printf '\n请选择 AWP 接入方式（直接回车选 1）:\n'
  printf '  [1] 无痛瘦宿主 + 用户级 MCP/Hooks（推荐：项目仅留纯文本 .awp/ 与入口，0 代码侵入）\n'
  printf '  [2] 个人零 Git 痕迹模式（同 [1]，并通过 .git/info/exclude 隐藏，团队仓 git status 100%% 干净）\n'
  printf '  [3] 随仓自包含模式（拷贝完整运行时到 .agents/skills/awp/ 并写入项目级相对路径 MCP/Hooks）\n'
  printf '请输入选项 [1/2/3]: '
  ANSWER=""
  if IFS= read -r ANSWER </dev/tty; then
    case "$ANSWER" in
      1|2|3) SELECTED_MODE="$ANSWER" ;;
      '') SELECTED_MODE="1" ;;
      *)
        printf '[AWP 提示] 未识别选项 "%s"，将使用默认选项 [1]。\n' "$ANSWER"
        SELECTED_MODE="1"
        ;;
    esac
  fi
fi

case "$SELECTED_MODE" in
  2)
    ZERO_FOOTPRINT=1
    ;;
  3)
    COPY_SKILL=1
    PROJECT_HOOKS=1
    PROJECT_MCP=1
    USER_HOOKS=0
    USER_MCP=0
    PROJECT_MCP_MODE="all"
    ;;
esac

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

# 2. Initialize host workspace (suppress redundant manual MCP install hint during orchestrated bootstrap)
set -- --target "$TARGET_ARG"
[ -n "$PROJECT_ID" ] && set -- "$@" --project-id "$PROJECT_ID"
[ "$ADAPTERS_ARG" != "auto" ] && set -- "$@" --adapters "$ADAPTERS_ARG"
[ "$COPY_SKILL" -eq 1 ] && set -- "$@" --copy-skill
[ "$PROJECT_HOOKS" -eq 1 ] && set -- "$@" --auto-hooks
if [ -n "$PROJECT_MCP_MODE" ]; then
  set -- "$@" --mcp "$PROJECT_MCP_MODE"
elif [ "$PROJECT_MCP" -eq 1 ]; then
  set -- "$@" --auto-mcp
fi
[ "$LOCAL_STATE" -eq 1 ] && set -- "$@" --local-state
[ "$ZERO_FOOTPRINT" -eq 1 ] && set -- "$@" --zero-footprint
[ "$NO_AUTOPILOT" -eq 1 ] && set -- "$@" --no-autopilot
[ "$NO_CLAUDE_MD" -eq 1 ] && set -- "$@" --no-claude-md
[ "$NO_NODE" -eq 1 ] && set -- "$@" --no-node

AWP_SUPPRESS_MCP_HINT=1 sh "$SKILL_SCRIPTS/init.sh" "$@"

# 3. Register user-level MCP & Hooks (zero host-repo pollution) when Node.js >= 18
if [ "$NO_NODE" -eq 0 ] && command -v node >/dev/null 2>&1; then
  NODE_MAJOR=$(node -v 2>/dev/null | sed 's/^v//; s/\..*//' || echo 0)
  case "$NODE_MAJOR" in
    ''|*[!0-9]*) NODE_MAJOR=0 ;;
  esac
  if [ "$NODE_MAJOR" -ge 18 ]; then
    if [ "$USER_HOOKS" -eq 1 ] && [ "$PROJECT_HOOKS" -eq 0 ] && [ -f "$SKILL_SCRIPTS/hooks.mjs" ]; then
      node "$SKILL_SCRIPTS/hooks.mjs" install --scope user --client auto --target "$TARGET_ARG" 2>/dev/null || true
    fi
    if [ "$USER_MCP" -eq 1 ] && [ "$PROJECT_MCP" -eq 0 ] && [ -f "$SKILL_SCRIPTS/mcp.mjs" ]; then
      node "$SKILL_SCRIPTS/mcp.mjs" install --scope user --client auto --target "$TARGET_ARG" 2>/dev/null || true
    fi
  fi
fi

echo "AWP 全部就绪（模式 [$SELECTED_MODE]），无需后续手动执行命令，直接与任意智能体对话即可。"
