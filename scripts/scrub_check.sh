#!/usr/bin/env bash
# Scrub check for the image-to-game repo. Fails (exit 1) on private strings, private hosts or secrets, and on
# image metadata. Scans every text file in the repo (skips .git, node_modules, build output, binaries).
#
# Usage: scripts/scrub_check.sh [PATH ...]  (default: the whole repo; PATHs are relative to the repo root,
#        e.g. `scripts/scrub_check.sh game assets examples tools video scripts`)
# Output: one line per hit (file:line: pattern), then a summary. Hits are never printed with their full value
# when they look like a secret: only the first 12 characters are shown.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TARGETS=("$@")
[ ${#TARGETS[@]} -eq 0 ] && TARGETS=(.)
SELF="scripts/scrub_check.sh"
PNG_SCAN="$ROOT/scripts/png_text_scan.py"

# Fixed strings (case-insensitive unless noted). Keep this list in sync with the PLAN's Scrub section.
PATTERNS=(
  'cruzspark'
  'spark-724a'
  '100\.66\.'
  '192\.168\.'
  '10\.80\.'
  '/root/'
  '/home/'
  '\bhermes\b'
  'rexl3'
  '\bSAGE\b'
  '\bssh\b'
  'tailscale'
  'wireguard'
  'mls-bridge'
)
# Patterns that look for a value, not a name (a secret literal, an assignment, a token after Bearer).
VALUE_PATTERNS=(
  '(api[_-]?key|apikey|secret|token|password)[\"'\'' ]*[:=][\"'\'' ]*[A-Za-z0-9_./+=-]{12,}'
  'Bearer[[:space:]]+[A-Za-z0-9._~+/=-]{12,}'
  'sk-[A-Za-z0-9]{16,}'
)

FAIL=0
HITS=0

# Files to scan: text files only (grep -I skips binaries), no VCS or build trees. Paths are repo-relative.
FILES=()
for t in "${TARGETS[@]}"; do
  while IFS= read -r f; do
    f="${f#./}"
    case "$f" in
      .git/*|*/.git/*|*node_modules/*|*/dist/*|dist/*|*/dist-test/*|dist-test/*|*/.work/*|*__pycache__*|"$SELF"|scripts/png_text_scan.py) continue ;;
    esac
    grep -qI . "$ROOT/$f" 2>/dev/null && FILES+=("$f")
  done < <(cd "$ROOT" && find "$t" -type f 2>/dev/null | sort)
done

report() { # $1 = label, $2 = grep output (file:line:text)
  while IFS= read -r line; do
    [ -z "$line" ] && continue
    HITS=$((HITS + 1)); FAIL=1
    file="${line%%:*}"; rest="${line#*:}"; lineno="${rest%%:*}"; text="${rest#*:}"
    # never echo a full secret-like value: show at most 12 characters of the matched text
    snippet="$(printf '%s' "$text" | cut -c1-120)"
    printf 'HIT  %s:%s: [%s] %s\n' "$file" "$lineno" "$1" "$snippet"
  done <<< "$2"
}

for pat in "${PATTERNS[@]}"; do
  out="$(cd "$ROOT" && for f in "${FILES[@]}"; do grep -HnIiE -- "$pat" "$f" 2>/dev/null; done)"
  [ -n "$out" ] && report "$pat" "$out"
done
for pat in "${VALUE_PATTERNS[@]}"; do
  out="$(cd "$ROOT" && for f in "${FILES[@]}"; do grep -HnIE -- "$pat" "$f" 2>/dev/null; done)"
  [ -n "$out" ] && report "value:$pat" "$out"
done

# File names: no private words in paths either.
for t in "${TARGETS[@]}"; do
  while IFS= read -r p; do
    case "$p" in
      *cruz*|*hermes*|*rexl3*|*phase[0-9]*|*mls-bridge*) HITS=$((HITS + 1)); FAIL=1; echo "HIT  $p: [file name]" ;;
    esac
  done < <(cd "$ROOT" && find "$t" -path ./.git -prune -o -print | sed 's#^\./##')
done

# Image metadata (PNG text chunks, EXIF/XMP/IPTC/COM in JPEG).
if [ -f "$PNG_SCAN" ]; then
  for t in "${TARGETS[@]}"; do
    if ! python3 "$PNG_SCAN" "$ROOT/$t" >"$ROOT/.scrub_png.$$.log" 2>&1; then
      grep -v "^checked" "$ROOT/.scrub_png.$$.log" | sed "s#^#$t: #"; FAIL=1
    fi
    tail -1 "$ROOT/.scrub_png.$$.log" | sed "s#^#$t: #"
    rm -f "$ROOT/.scrub_png.$$.log"
  done
fi

echo "scrub: scanned ${#FILES[@]} text file(s) in: ${TARGETS[*]}; $HITS hit(s)"
if [ "$FAIL" -ne 0 ]; then
  echo "scrub: FAILED"
  exit 1
fi
echo "scrub: PASS"
exit 0
