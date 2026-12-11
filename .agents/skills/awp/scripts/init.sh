#!/usr/bin/env sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
SKILL_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
TEMPLATE_DIR="$SKILL_DIR/templates/minimal"

TARGET_ARG=""
PROJECT_ID=""
NO_AUTOPILOT=0
NO_CLAUDE_MD=0
COPY_SKILL=0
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
    --no-autopilot) NO_AUTOPILOT=1 ;;
    --no-claude-md) NO_CLAUDE_MD=1 ;;
    --copy-skill) COPY_SKILL=1 ;;
    --no-node) NO_NODE=1 ;;
    --merge-agents|--with-claude-md|--adopt-partial|--json)
      EXTRA_ARGS="$EXTRA_ARGS $1"
      ;;
    --help|-h)
      cat <<'EOF'
Usage: init.sh [--target DIR] [--project-id ID] [--copy-skill] [--no-autopilot] [--no-claude-md] [--no-node]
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

# Prefer Node.js >= 18 init.mjs when available unless --no-node is requested
if [ "$NO_NODE" -eq 0 ] && command -v node >/dev/null 2>&1; then
  NODE_VER=$(node -v 2>/dev/null || echo '')
  NODE_MAJOR=$(printf '%s' "$NODE_VER" | sed 's/^v//; s/\..*//')
  case "$NODE_MAJOR" in
    ''|*[!0-9]*) NODE_MAJOR=0 ;;
  esac
  if [ "$NODE_MAJOR" -ge 18 ]; then
    set -- --target "$TARGET_DIR"
    [ -n "$PROJECT_ID" ] && set -- "$@" --project-id "$PROJECT_ID"
    [ "$NO_AUTOPILOT" -eq 1 ] && set -- "$@" --no-autopilot
    [ "$NO_CLAUDE_MD" -eq 1 ] && set -- "$@" --no-claude-md
    [ "$COPY_SKILL" -eq 1 ] && set -- "$@" --copy-skill
    for arg in $EXTRA_ARGS; do
      set -- "$@" "$arg"
    done
    exec node "$SCRIPT_DIR/init.mjs" "$@"
  fi
fi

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
KEPT=0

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
  if [ -e "$dest" ] || [ -L "$dest" ]; then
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
  mkdir -p "$dest_dir"
  for item in "$src_dir"/* "$src_dir"/.[!.]* "$src_dir"/..?*; do
    [ -e "$item" ] || continue
    name=$(basename -- "$item")
    if [ -d "$item" ] && [ ! -L "$item" ]; then
      copy_tree_exclusive "$item" "$dest_dir/$name"
    elif [ -f "$item" ] && [ ! -L "$item" ]; then
      copy_exclusive_file "$item" "$dest_dir/$name"
    fi
  done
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

for f in .awp/PROJECT.md .awp/PLAN.md .awp/TASK.md .awp/HANDOFF.md .awp/memory/INDEX.md AGENTS.md; do
  copy_exclusive_file "$TEMPLATE_DIR/$f" "$TARGET_DIR/$f"
done

if [ "$NO_CLAUDE_MD" -eq 0 ]; then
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

if [ "$COPY_SKILL" -eq 1 ]; then
  DEST_SKILL="$TARGET_DIR/.agents/skills/awp"
  if [ "$DEST_SKILL" != "$SKILL_DIR" ]; then
    for item in SKILL.md references templates scripts; do
      if [ -d "$SKILL_DIR/$item" ]; then
        copy_tree_exclusive "$SKILL_DIR/$item" "$DEST_SKILL/$item"
      elif [ -f "$SKILL_DIR/$item" ]; then
        copy_exclusive_file "$SKILL_DIR/$item" "$DEST_SKILL/$item"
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

echo "AWP 初始化完成 (pure-sh): $TARGET_DIR (projectId=$PROJECT_ID, autopilot=$AUTOPILOT_VAL, created=$CREATED, kept=$KEPT)"
