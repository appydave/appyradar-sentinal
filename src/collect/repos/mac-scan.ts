/**
 * The read-only look through one Mac: a bash script, and the reader of its answer.
 * The last line is `END <number of clones found>`; anything else is a cut-off answer.
 */
import { stripCredentials } from './remote.js'
import type { Clone, MacScan } from './types.js'

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

export function scanScript(o: { owners: string[]; guardDir: string }): string {
  const owners = o.owners.map(x => x.toLowerCase()).filter(x => /^[\w.-]+$/.test(x)).join(' ')
  const guardDir = o.guardDir.startsWith('~/') ? `"$HOME"/${quote(o.guardDir.slice(2))}` : quote(o.guardDir)
  return String.raw`
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY GIT_NAMESPACE GIT_PREFIX
export GIT_NO_LAZY_FETCH=1 GIT_TERMINAL_PROMPT=0 GIT_OPTIONAL_LOCKS=0 LC_ALL=C
export GIT_ALLOW_PROTOCOL=none
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
export OWNERS=${quote(owners)}
tmp=$(mktemp -d) || exit 1
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/out"
export tmp

{
  find -H "$HOME" -mindepth 1 -maxdepth 5 \( -path "$HOME/Library" -o -path "$HOME/.Trash" -o -path "$HOME/Pictures" -o -path "$HOME/Music" -o -path "$HOME/Movies" -o -path "$HOME/dev" -o -name node_modules \) -prune -o -name .git -prune -print0
  [ -d "$HOME/dev" ] && find -H "$HOME/dev" -name node_modules -prune -o -name .git -prune -print0
} > "$tmp/found" 2> "$tmp/errors"

g() { git --no-optional-locks -c core.fsmonitor=false -c core.hooksPath=/dev/null "$@" 2>/dev/null; }
clean() { printf '%s' "$1" | tr '\n\037' '??'; }

one() {
  out="$tmp/out/$1"; dot=$2; dir=$(dirname "$dot")
  # A .git FILE under worktrees/ or modules/ belongs to a clone counted elsewhere.
  # One that points nowhere (tool caches leave empty ones) is not a repo at all.
  if [ -f "$dot" ]; then
    case "$(head -1 "$dot")" in
      */worktrees/*|*/modules/*) echo S > "$out"; return ;;
      gitdir:*) ;;
      *) echo S > "$out"; return ;;
    esac
  fi
  remote=$(g --git-dir="$dot" remote get-url origin)
  if [ -z "$remote" ]; then
    first=$(g --git-dir="$dot" remote | head -1)
    [ -n "$first" ] && remote=$(g --git-dir="$dot" remote get-url "$first")
  fi
  remote=$(printf '%s' "$remote" | sed -E 's#^([A-Za-z+]+://)[^/]*@#\1#')
  case "$dir" in
    "$HOME"/dev/upstream/*)
      low=$(printf '%s' "$remote" | tr '[:upper:]' '[:lower:]'); mine=
      for o in $OWNERS; do case "$low" in *github*[:/]"$o"/*) mine=1 ;; esac; done
      [ -n "$mine" ] || { echo S > "$out"; return; } ;;
  esac

  state=ok; dirty=0; unpushed=0; trees=0
  branch=$(g --git-dir="$dot" branch --show-current)
  if s=$(g --git-dir="$dot" --work-tree="$dir" status --porcelain --no-renames -uall); then
    [ -n "$s" ] && dirty=$(printf '%s\n' "$s" | wc -l | tr -d ' ')
  else state=err; fi
  head=; g --git-dir="$dot" rev-parse -q --verify HEAD >/dev/null && head=HEAD
  unpushed=$(g --git-dir="$dot" rev-list --count --branches $head --not --remotes) || state=err

  # worktrees count under their clone, wherever they are
  list=$(g --git-dir="$dot" worktree list --porcelain | sed -n 's/^worktree //p' | sed 1d)
  while IFS= read -r wt; do
    [ -n "$wt" ] && [ -d "$wt" ] || continue
    trees=$((trees+1))
    if s=$(g -C "$wt" status --porcelain --no-renames -uall); then
      [ -n "$s" ] && dirty=$((dirty + $(printf '%s\n' "$s" | wc -l)))
    else state=err; fi
    if [ -z "$(g -C "$wt" branch --show-current)" ]; then
      n=$(g -C "$wt" rev-list --count HEAD --not --branches --remotes) && unpushed=$((unpushed + n))
    fi
  done <<< "$list"

  printf 'C\037%s\037%s\037%s\037%s\037%s\037%s\037%s\n' "$(clean "$dir")" "$(clean "$remote")" "$(clean "$branch")" "$dirty" "$unpushed" "$state" "$trees" > "$out"
}
export -f g clean one

i=0
while IFS= read -r -d '' p; do i=$((i+1)); printf '%s\0%s\0' "$i" "$p"; done < "$tmp/found" |
  xargs -0 -n 2 -P 4 bash -c 'one "$1" "$2"' _

printf 'H\037%s\n' "$HOME"
printf 'D\037%s\n' 'your home folder (4 folders deep)' 'all of ~/dev'
printf 'N\037%s\n' Library Pictures Music Movies Trash 'node_modules folders'
sed -n 's/^find: \(.*\): [^:]*$/\1/p' "$tmp/errors" | sort -u | head -20 | while IFS= read -r u; do printf 'U\037%s\n' "$u"; done
listed=$(stat -f %m ${guardDir}/private-repos.txt 2>/dev/null) && printf 'L\037%s\n' "$listed"
find "$tmp/out" -type f -exec cat {} +
echo "END $(tr -cd '\0' < "$tmp/found" | wc -c | tr -d ' ')"
`
}

export function parseScan(raw: string): MacScan {
  const lines = raw.split('\n').filter(Boolean)
  const end = lines.pop()?.match(/^END (\d+)$/)
  const records = lines.filter(l => l === 'S' || l.startsWith('C\x1f'))
  if (!end || Number(end[1]) !== records.length) throw new Error('the answer was cut off')

  const fields = lines.map(l => l.split('\x1f'))
  const home = fields.find(f => f[0] === 'H')?.[1]
  const tilde = (p: string) => (home && p.startsWith(home + '/') ? '~' + p.slice(home.length) : p)
  const listed = fields.find(f => f[0] === 'L')?.[1]

  const clones: Clone[] = fields.filter(f => f[0] === 'C').map(f => ({
    folder:     tilde(f[1]!),
    remote:     f[2] ? stripCredentials(f[2]) : null,
    branch:     f[3] ?? '',
    dirty:      Number(f[4]) || 0,
    unpushed:   Number(f[5]) || 0,
    unreadable: f[6] !== 'ok',
    worktrees:  Number(f[7]) || 0,
  }))
  clones.sort((a, b) => a.folder.localeCompare(b.folder))
  return {
    clones,
    searched:          fields.filter(f => f[0] === 'D').map(f => f[1]!),
    notSearched:       fields.filter(f => f[0] === 'N').map(f => f[1]!),
    unreadableFolders: fields.filter(f => f[0] === 'U').map(f => tilde(f[1]!)),
    listsAt:           listed ? new Date(Number(listed) * 1000).toISOString() : null,
  }
}
