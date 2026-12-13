#!/usr/bin/env sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
SKILL_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
TEMPLATE_DIR="$SKILL_DIR/templates/minimal"

TARGET_ARG=""
PROJECT_ID=""
ADAPTERS_ARG="auto"
NO_AUTOPILOT=0
NO_CLAUDE_MD=0
COPY_SKILL=0
AUTO_HOOKS=0
AUTO_MCP=0
MCP_MODE=""
LOCAL_STATE=0
ZERO_FOOTPRINT=0
NO_NODE=0
EXTRA_ARGS=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --target)
      shift
      [ "$#" -gt 0 ] || { echo "ERROR: --target requires a value" >&2; exit 1; }
      TARGET_ARG="$1"
      ;;
    --target=*) TARGET_ARG="${1#--target=}" ;;
    --project-id)
      shift
      [ "$#" -gt 0 ] || { echo "ERROR: --project-id requires a value" >&2; exit 1; }
      PROJECT_ID="$1"
      ;;
    --project-id=*) PROJECT_ID="${1#--project-id=}" ;;
    --adapters)
      shift
      [ "$#" -gt 0 ] || { echo "ERROR: --adapters requires a value" >&2; exit 1; }
      ADAPTERS_ARG="$1"
      ;;
    --adapters=*) ADAPTERS_ARG="${1#--adapters=}" ;;
    --no-autopilot) NO_AUTOPILOT=1 ;;
    --no-claude-md) NO_CLAUDE_MD=1 ;;
    --copy-skill) COPY_SKILL=1 ;;
    --auto-hooks) AUTO_HOOKS=1 ;;
    --auto-mcp) AUTO_MCP=1 ;;
    --mcp)
      shift
      [ "$#" -gt 0 ] || { echo "ERROR: --mcp requires a value" >&2; exit 1; }
      MCP_MODE="$1"
      ;;
    --mcp=*) MCP_MODE="${1#--mcp=}" ;;
    --local-state) LOCAL_STATE=1 ;;
    --zero-footprint|--stealth) ZERO_FOOTPRINT=1 ;;
    --no-node) NO_NODE=1 ;;
    --merge-agents|--with-claude-md|--adopt-partial|--json)
      EXTRA_ARGS="$EXTRA_ARGS $1"
      ;;
    --help|-h)
      cat <<'EOF'
Usage: init.sh [--target DIR] [--project-id ID] [--adapters auto|all|none] [--copy-skill] [--auto-hooks] [--local-state] [--no-autopilot] [--no-claude-md] [--no-node]
EOF
      exit 0
      ;;
    *)
      echo "ERROR: unknown option: $1" >&2
      exit 1
      ;;
  esac
  shift
done

TARGET_DIR="${TARGET_ARG:-$(pwd)}"

NODE_VER=""
NODE_MAJOR=0
if command -v node >/dev/null 2>&1; then
  NODE_VER=$(node -v 2>/dev/null || echo '')
  NODE_MAJOR=$(printf '%s' "$NODE_VER" | sed 's/^v//; s/\..*//')
  case "$NODE_MAJOR" in
    ''|*[!0-9]*) NODE_MAJOR=0 ;;
  esac
fi

# Prefer Node.js >= 18 init.mjs when available unless --no-node is requested
if [ "$NO_NODE" -eq 0 ] && [ "$NODE_MAJOR" -ge 18 ]; then
  set -- --target "$TARGET_DIR"
  [ -n "$PROJECT_ID" ] && set -- "$@" --project-id "$PROJECT_ID"
  [ "$ADAPTERS_ARG" != "auto" ] && set -- "$@" --adapters "$ADAPTERS_ARG"
  [ "$NO_AUTOPILOT" -eq 1 ] && set -- "$@" --no-autopilot
  [ "$NO_CLAUDE_MD" -eq 1 ] && set -- "$@" --no-claude-md
  [ "$COPY_SKILL" -eq 1 ] && set -- "$@" --copy-skill
  [ "$AUTO_HOOKS" -eq 1 ] && set -- "$@" --auto-hooks
  if [ -n "$MCP_MODE" ]; then
    set -- "$@" --mcp "$MCP_MODE"
  elif [ "$AUTO_MCP" -eq 1 ]; then
    set -- "$@" --auto-mcp
  fi
  [ "$LOCAL_STATE" -eq 1 ] && set -- "$@" --local-state
  [ "$ZERO_FOOTPRINT" -eq 1 ] && set -- "$@" --zero-footprint
  for arg in $EXTRA_ARGS; do
    set -- "$@" "$arg"
  done
  exec node "$SCRIPT_DIR/init.mjs" "$@"
fi

if [ "$NO_NODE" -eq 1 ]; then
  VER_NOTE="当前以 --no-node 纯脚本降级模式运行"
elif [ -n "$NODE_VER" ] && [ "$NODE_MAJOR" -lt 18 ]; then
  VER_NOTE="当前检测到 Node.js ${NODE_VER}（低于要求的 v18+）"
else
  VER_NOTE="未检测到 Node.js"
fi
cat <<EOF
[AWP 提示] ${VER_NOTE}，将先初始化基础工作区（MCP Server / Hooks / 事件内核 / 隐形快照需 Node.js >= 18）。
建议安装 Node.js 官方 LTS 版本（>= 18）：
  - 官方下载：https://nodejs.org/ （请选择 LTS 长期支持版）
  - macOS / Linux：brew install node@22 或 nvm install --lts
安装完成后重跑同一条命令，即可自动无损升级并启用全部 AWP v1.0.0 能力。
EOF

# Fallback pure-POSIX sh initializer (for machines without Node.js >= 18)
[ -z "$EXTRA_ARGS" ] || {
  echo "ERROR: $EXTRA_ARGS requires Node.js >= 18" >&2
  exit 1
}

if [ -L "$TARGET_DIR" ] || { [ -e "$TARGET_DIR" ] && [ ! -d "$TARGET_DIR" ]; }; then
  echo "ERROR: target path is not a regular directory: $TARGET_DIR" >&2
  exit 1
fi
mkdir -p "$TARGET_DIR"
TARGET_DIR=$(CDPATH= cd -- "$TARGET_DIR" && pwd)

if [ -z "$PROJECT_ID" ]; then
  BASE_NAME=$(basename -- "$TARGET_DIR")
  PROJECT_ID=$(printf '%s' "$BASE_NAME" | LC_ALL=C tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9][^a-z0-9]*/-/g; s/^-//; s/-$//')
  [ -n "$PROJECT_ID" ] || PROJECT_ID="awp-project"
fi

case "$PROJECT_ID" in
  ''|*[!a-z0-9-]*|-*|*-|*--*)
    echo "ERROR: invalid projectId \"$PROJECT_ID\"" >&2
    exit 1
    ;;
esac

CREATED=0
UPDATED=0
KEPT=0
IS_UPGRADE=0
[ -f "$TARGET_DIR/.awp/workspace.json" ] && IS_UPGRADE=1

write_exclusive_text() {
  dest="$1"
  if [ -e "$dest" ] || [ -L "$dest" ]; then
    KEPT=$((KEPT + 1))
    return 1
  fi
  (
    set -C
    cat > "$dest"
  )
  CREATED=$((CREATED + 1))
  return 0
}

copy_exclusive_file() {
  src="$1"
  dest="$2"
  allow_update="${3:-0}"
  if [ -e "$dest" ] || [ -L "$dest" ]; then
    if [ "$allow_update" -eq 1 ] && [ -f "$dest" ] && [ ! -L "$dest" ]; then
      if ! cmp -s "$src" "$dest"; then
        cat < "$src" > "$dest"
        UPDATED=$((UPDATED + 1))
        return 0
      fi
    fi
    KEPT=$((KEPT + 1))
    return 0
  fi
  mkdir -p "$(dirname -- "$dest")"
  (
    set -C
    cat < "$src" > "$dest"
  )
  CREATED=$((CREATED + 1))
}

copy_tree_exclusive() {
  src_dir="$1"
  dest_dir="$2"
  allow_update="${3:-0}"
  mkdir -p "$dest_dir"
  for item in "$src_dir"/* "$src_dir"/.[!.]* "$src_dir"/..?*; do
    [ -e "$item" ] || continue
    name=$(basename -- "$item")
    if [ -d "$item" ] && [ ! -L "$item" ]; then
      copy_tree_exclusive "$item" "$dest_dir/$name" "$allow_update"
    elif [ -f "$item" ] && [ ! -L "$item" ]; then
      copy_exclusive_file "$item" "$dest_dir/$name" "$allow_update"
    fi
  done
}

upgrade_agents_autopilot() {
  target_agents="$1"
  tpl_agents="$2"
  [ -f "$target_agents" ] && [ ! -L "$target_agents" ] || return 0
  tmp_body=$(mktemp 2>/dev/null || mktemp -t awp-rule-body)
  tmp_out=$(mktemp 2>/dev/null || mktemp -t awp-agents-out)
  awk '
    /^##[[:space:]]+无感自动托管（Autopilot）[[:space:]]*$/ { in_sec=1; next }
    in_sec && /^#{1,6}[[:space:]]+/ { exit }
    in_sec { print }
  ' "$tpl_agents" > "$tmp_body"

  if [ -s "$tmp_body" ]; then
    if grep -Eq '^#{2,3}[[:space:]]+无感自动托管（Autopilot）[[:space:]]*$' "$target_agents"; then
      awk -v body_file="$tmp_body" '
        function print_body(   line) {
          while ((getline line < body_file) > 0) print line
          close(body_file)
        }
        BEGIN { state=0 }
        state == 0 && /^#{2,3}[[:space:]]+无感自动托管（Autopilot）[[:space:]]*$/ {
          match($0, /^#{2,3}/)
          prefix = substr($0, 1, RLENGTH)
          print prefix " 无感自动托管（Autopilot）"
          print_body()
          state = 1
          next
        }
        state == 1 {
          if ($0 ~ /^#{1,6}[[:space:]]+/) {
            print ""
            print $0
            state = 2
          }
          next
        }
        { print }
      ' "$target_agents" > "$tmp_out"
    elif grep -qF '.awp/workspace.json' "$target_agents" && grep -qF 'TASK.md' "$target_agents" && grep -qF 'HANDOFF.md' "$target_agents"; then
      cp "$target_agents" "$tmp_out"
      printf '\n## 无感自动托管（Autopilot）\n' >> "$tmp_out"
      cat "$tmp_body" >> "$tmp_out"
    else
      cp "$target_agents" "$tmp_out"
    fi
    if [ -s "$tmp_out" ] && ! cmp -s "$target_agents" "$tmp_out"; then
      cat < "$tmp_out" > "$target_agents"
      KEPT=$((KEPT - 1))
      UPDATED=$((UPDATED + 1))
    fi
  fi
  rm -f "$tmp_body" "$tmp_out"
}

mkdir -p "$TARGET_DIR/.awp/memory" "$TARGET_DIR/.agents/skills"

AUTOPILOT_VAL="true"
[ "$NO_AUTOPILOT" -eq 1 ] && AUTOPILOT_VAL="false"

WS_PATH="$TARGET_DIR/.awp/workspace.json"
if [ ! -e "$WS_PATH" ] && [ ! -L "$WS_PATH" ]; then
  write_exclusive_text "$WS_PATH" <<EOF || true
{
  "protocol": "awp",
  "protocolVersion": "0.1.0",
  "projectId": "$PROJECT_ID",
  "autopilot": $AUTOPILOT_VAL
}
EOF
else
  KEPT=$((KEPT + 1))
fi

for f in .awp/PROJECT.md .awp/PLAN.md .awp/TASK.md .awp/HANDOFF.md .awp/memory/INDEX.md; do
  copy_exclusive_file "$TEMPLATE_DIR/$f" "$TARGET_DIR/$f"
done

PREV_CREATED=$CREATED
copy_exclusive_file "$TEMPLATE_DIR/AGENTS.md" "$TARGET_DIR/AGENTS.md"
if [ "$CREATED" -eq "$PREV_CREATED" ] && [ "$IS_UPGRADE" -eq 1 ]; then
  upgrade_agents_autopilot "$TARGET_DIR/AGENTS.md" "$TEMPLATE_DIR/AGENTS.md"
fi

USE_CLAUDE=0
USE_CURSOR=0
USE_COPILOT=0
ADAPTER_NORM=$(printf '%s' "$ADAPTERS_ARG" | LC_ALL=C tr '[:upper:]' '[:lower:]')
case "$ADAPTER_NORM" in
  all) USE_CLAUDE=1; USE_CURSOR=1; USE_COPILOT=1 ;;
  auto)
    USE_CLAUDE=1
    [ -d "$TARGET_DIR/.cursor" ] && [ ! -L "$TARGET_DIR/.cursor" ] && USE_CURSOR=1
    [ -d "$TARGET_DIR/.github" ] && [ ! -L "$TARGET_DIR/.github" ] && USE_COPILOT=1
    ;;
  none) ;;
  *)
    for p in $(printf '%s' "$ADAPTER_NORM" | tr ',' ' '); do
      case "$p" in
        claude) USE_CLAUDE=1 ;;
        cursor) USE_CURSOR=1 ;;
        copilot) USE_COPILOT=1 ;;
      esac
    done
    ;;
esac
[ "$NO_CLAUDE_MD" -eq 1 ] && USE_CLAUDE=0

if [ "$USE_CLAUDE" -eq 1 ]; then
  CLAUDE_PATH="$TARGET_DIR/CLAUDE.md"
  if [ ! -e "$CLAUDE_PATH" ] && [ ! -L "$CLAUDE_PATH" ]; then
    write_exclusive_text "$CLAUDE_PATH" <<'EOF' || true
# Claude Code 入口

请直接遵循 @AGENTS.md（[AGENTS.md](AGENTS.md)）中的 AWP 入口与无感自动托管规则。
EOF
  else
    KEPT=$((KEPT + 1))
  fi
fi

if [ "$USE_CURSOR" -eq 1 ]; then
  mkdir -p "$TARGET_DIR/.cursor/rules"
  CURSOR_PATH="$TARGET_DIR/.cursor/rules/awp.mdc"
  if [ ! -e "$CURSOR_PATH" ] && [ ! -L "$CURSOR_PATH" ]; then
    write_exclusive_text "$CURSOR_PATH" <<'EOF' || true
---
description: AWP (Agent Workspace Protocol) entry pointer
alwaysApply: true
---

请直接遵循项目根目录的 [AGENTS.md](../../AGENTS.md) 中的 AWP 入口与无感自动托管规则。
EOF
  else
    KEPT=$((KEPT + 1))
  fi
fi

if [ "$USE_COPILOT" -eq 1 ]; then
  mkdir -p "$TARGET_DIR/.github"
  COPILOT_PATH="$TARGET_DIR/.github/copilot-instructions.md"
  if [ ! -e "$COPILOT_PATH" ] && [ ! -L "$COPILOT_PATH" ]; then
    write_exclusive_text "$COPILOT_PATH" <<'EOF' || true
# GitHub Copilot 入口

请直接遵循项目根目录的 [AGENTS.md](../AGENTS.md) 中的 AWP 入口与无感自动托管规则。
EOF
  else
    KEPT=$((KEPT + 1))
  fi
fi

HAS_EXISTING_SKILL=0
[ -d "$TARGET_DIR/.agents/skills/awp" ] && [ ! -L "$TARGET_DIR/.agents/skills/awp" ] && HAS_EXISTING_SKILL=1

if [ "$COPY_SKILL" -eq 1 ] || { [ "$IS_UPGRADE" -eq 1 ] && [ "$HAS_EXISTING_SKILL" -eq 1 ]; }; then
  DEST_SKILL="$TARGET_DIR/.agents/skills/awp"
  if [ "$DEST_SKILL" != "$SKILL_DIR" ]; then
    for item in SKILL.md references templates scripts; do
      if [ -d "$SKILL_DIR/$item" ]; then
        copy_tree_exclusive "$SKILL_DIR/$item" "$DEST_SKILL/$item" "$IS_UPGRADE"
      elif [ -f "$SKILL_DIR/$item" ]; then
        copy_exclusive_file "$SKILL_DIR/$item" "$DEST_SKILL/$item" "$IS_UPGRADE"
      fi
    done
  fi
else
  SKILLS_DIR="$TARGET_DIR/.agents/skills"
  HAS_ENTRIES=0
  for item in "$SKILLS_DIR"/* "$SKILLS_DIR"/.[!.]* "$SKILLS_DIR"/..?*; do
    [ -e "$item" ] || continue
    HAS_ENTRIES=1
    break
  done
  if [ "$HAS_ENTRIES" -eq 0 ]; then
    write_exclusive_text "$SKILLS_DIR/.gitkeep" </dev/null || true
  fi
fi

if [ "$IS_UPGRADE" -eq 1 ]; then
  echo "AWP 检测到已有工作区记录，已完成版本升级（保留历史记录） (pure-sh): $TARGET_DIR (mode=upgrade, projectId=$PROJECT_ID, autopilot=$AUTOPILOT_VAL, created=$CREATED, updated=$UPDATED, kept=$KEPT)"
else
  echo "AWP 初始化完成 (pure-sh): $TARGET_DIR (mode=init, projectId=$PROJECT_ID, autopilot=$AUTOPILOT_VAL, created=$CREATED, updated=$UPDATED, kept=$KEPT)"
fi
