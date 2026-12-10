#!/usr/bin/env sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
SKILL_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)

FORCE=0
NO_NODE=0
DRY_RUN=0
UNINSTALL=0
HOME_DIR="${HOME:-}"
CLIENTS_ARG=""
TARGETS_ARG=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --force) FORCE=1 ;;
    --no-node) NO_NODE=1 ;;
    --dry-run) DRY_RUN=1 ;;
    --uninstall) UNINSTALL=1 ;;
    --home)
      shift
      [ "$#" -gt 0 ] || { echo "ERROR: --home requires a value" >&2; exit 1; }
      HOME_DIR="$1"
      ;;
    --home=*) HOME_DIR="${1#--home=}" ;;
    --clients)
      shift
      [ "$#" -gt 0 ] || { echo "ERROR: --clients requires a value" >&2; exit 1; }
      CLIENTS_ARG="$1"
      ;;
    --clients=*) CLIENTS_ARG="${1#--clients=}" ;;
    --targets)
      shift
      [ "$#" -gt 0 ] || { echo "ERROR: --targets requires a value" >&2; exit 1; }
      TARGETS_ARG="$1"
      ;;
    --targets=*) TARGETS_ARG="${1#--targets=}" ;;
    --help|-h)
      cat <<'EOF'
Usage: install.sh [--force] [--dry-run] [--uninstall] [--no-node] [--home DIR] [--clients LIST] [--targets LIST]
EOF
      exit 0
      ;;
    *)
      if [ "$NO_NODE" -eq 1 ]; then
        echo "ERROR: unknown option in --no-node mode: $1" >&2
        exit 1
      fi
      ;;
  esac
  shift
done

# Prefer Node.js installer when available unless --no-node is requested
if [ "$NO_NODE" -eq 0 ] && command -v node >/dev/null 2>&1; then
  set --
  [ "$FORCE" -eq 1 ] && set -- "$@" --force
  [ "$DRY_RUN" -eq 1 ] && set -- "$@" --dry-run
  [ "$UNINSTALL" -eq 1 ] && set -- "$@" --uninstall
  [ -n "$HOME_DIR" ] && set -- "$@" --home "$HOME_DIR"
  [ -n "$CLIENTS_ARG" ] && set -- "$@" --clients "$CLIENTS_ARG"
  [ -n "$TARGETS_ARG" ] && set -- "$@" --targets "$TARGETS_ARG"
  exec node "$SKILL_DIR/scripts/install.mjs" "$@"
fi

# Fallback pure-POSIX sh installer (for machines without Node.js)
[ -n "$HOME_DIR" ] || { echo "ERROR: HOME is not set; pass --home <dir>" >&2; exit 1; }

CODEX_BASE="${CODEX_HOME:-$HOME_DIR/.codex}"
CLAUDE_BASE="${CLAUDE_CONFIG_DIR:-$HOME_DIR/.claude}"
TARGET_LIST=""

append_target() {
  case "
$TARGET_LIST
" in
    *"
$1
"*) ;;
    *)
      if [ -z "$TARGET_LIST" ]; then
        TARGET_LIST="$1"
      else
        TARGET_LIST="$TARGET_LIST
$1"
      fi
      ;;
  esac
}

if [ -n "$TARGETS_ARG" ]; then
  OLD_IFS=$IFS
  IFS=','
  for t in $TARGETS_ARG; do
    [ -n "$t" ] && append_target "$t"
  done
  IFS=$OLD_IFS
elif [ -z "$CLIENTS_ARG" ] && [ -n "${AWP_SKILL_TARGETS:-}" ]; then
  OLD_IFS=$IFS
  case "$AWP_SKILL_TARGETS" in
    *,*) IFS=',' ;;
    *) IFS=':' ;;
  esac
  for t in $AWP_SKILL_TARGETS; do
    [ -n "$t" ] && append_target "$t"
  done
  IFS=$OLD_IFS
else
  MODE="${CLIENTS_ARG:-auto}"
  if [ "$MODE" = "auto" ]; then
    append_target "$HOME_DIR/.agents/skills"
    if [ -n "${CODEX_HOME:-}" ] || [ -d "$CODEX_BASE" ]; then
      append_target "$CODEX_BASE/skills"
    fi
    if [ -n "${CLAUDE_CONFIG_DIR:-}" ] || [ -d "$CLAUDE_BASE" ]; then
      append_target "$CLAUDE_BASE/skills"
    fi
    [ -d "$HOME_DIR/.cursor/skills" ] && append_target "$HOME_DIR/.cursor/skills"
    [ -d "$HOME_DIR/.gemini/skills" ] && append_target "$HOME_DIR/.gemini/skills"
  elif [ "$MODE" = "all" ]; then
    append_target "$HOME_DIR/.agents/skills"
    append_target "$CODEX_BASE/skills"
    append_target "$CLAUDE_BASE/skills"
    append_target "$HOME_DIR/.cursor/skills"
    append_target "$HOME_DIR/.gemini/skills"
  else
    OLD_IFS=$IFS
    IFS=','
    for c in $MODE; do
      case "$c" in
        agents) append_target "$HOME_DIR/.agents/skills" ;;
        codex) append_target "$CODEX_BASE/skills" ;;
        claude) append_target "$CLAUDE_BASE/skills" ;;
        cursor) append_target "$HOME_DIR/.cursor/skills" ;;
        gemini) append_target "$HOME_DIR/.gemini/skills" ;;
        "") ;;
        *) echo "ERROR: unknown client '$c'" >&2; exit 1 ;;
      esac
    done
    IFS=$OLD_IFS
  fi
fi

echo "AWP Skill source (sh fallback): $SKILL_DIR"
OLD_IFS=$IFS
IFS='
'
for skills_root in $TARGET_LIST; do
  dest="$skills_root/awp"
  if [ "$UNINSTALL" -eq 1 ]; then
    if [ -e "$dest" ] || [ -L "$dest" ]; then
      if [ "$DRY_RUN" -eq 1 ]; then
        echo "- $dest -> dry-run-uninstalled"
      else
        rm -rf "$dest"
        echo "- $dest -> uninstalled"
      fi
    else
      echo "- $dest -> not-installed"
    fi
    continue
  fi

  if [ -e "$dest" ] || [ -L "$dest" ]; then
    if [ "$FORCE" -eq 0 ]; then
      echo "- $dest -> skipped-exists"
      continue
    fi
    status="updated"
  else
    status="installed"
  fi

  if [ "$DRY_RUN" -eq 1 ]; then
    echo "- $dest -> dry-run-$status"
    continue
  fi

  mkdir -p "$skills_root"
  [ -e "$dest" ] || [ -L "$dest" ] && rm -rf "$dest"
  mkdir -p "$dest"
  for item in SKILL.md references templates scripts; do
    if [ -e "$SKILL_DIR/$item" ]; then
      cp -R "$SKILL_DIR/$item" "$dest/$item"
    fi
  done
  echo "- $dest -> $status"
done
IFS=$OLD_IFS
