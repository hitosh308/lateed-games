#!/bin/sh
set -eu
umask 077

die() {
  echo "$*" >&2
  exit 1
}

usage() {
  die "Usage: sh deploy-static.sh --dry-run|--apply SHA RELEASE_JSON_SHA256
       sh deploy-static.sh --rollback-dry-run|--rollback
       sh deploy-static.sh --pull-pause|--pull-resume
       sh deploy-static.sh --apply-pull SHA RELEASE_JSON_SHA256 RUN_NUMBER"
}

validate_approval() {
  case "$1:$2" in
    *[!a-f0-9:]*) die "Invalid approval SHA or SHA-256." ;;
  esac
  test "${#1}" -eq 40 && test "${#2}" -eq 64 || die "Invalid approval SHA or SHA-256."
  case "$1$2" in
    *:*) die "Invalid approval SHA or SHA-256." ;;
  esac
}

operation=${1:-}
case "$operation" in
  --dry-run|--apply)
    test "$#" -eq 3 || usage
    validate_approval "$2" "$3"
    sha=$2
    approved=$3
    ;;
  --apply-pull)
    test "$#" -eq 4 || usage
    validate_approval "$2" "$3"
    sha=$2
    approved=$3
    sequence=$4
    case "$sequence" in
      ''|0*|*[!0-9]*) die "Invalid publication run number." ;;
    esac
    test "${#sequence}" -le 10 || die "Invalid publication run number."
    ;;
  --rollback-dry-run|--rollback|--pull-pause|--pull-resume)
    test "$#" -eq 1 || usage
    ;;
  *) usage ;;
esac

tools=$(CDPATH='' cd -P "$(dirname "$0")" && pwd -P)
home=$(CDPATH='' cd -P "$HOME" && pwd -P)
releases="$home/lateed-games-releases"
web="$home/www/lateed-games"
lock="$releases/.deploy-lock"
history="$releases/.deploy-history"
pending="$releases/.deploy-pending"
https_pending="$releases/.https-pending"
enabled="$releases/.pull-enabled"
attempted="$releases/.pull-attempted"
verifier="$tools/verify-release.php"

test "$(CDPATH='' cd -P "$releases" && pwd -P)" = "$releases" || die "Invalid staging root."
test "$(CDPATH='' cd -P "$web" && pwd -P)" = "$web" || die "Invalid public root."
mkdir "$lock" || die "Another deployment holds the lock: $lock"
cleanup() {
  rm -rf -- "$lock"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

for path in "$history" "$pending" "$https_pending" "$enabled" "$attempted"; do
  test ! -L "$path" || die "Unsafe deployment state: $path"
  if test -e "$path"; then
    test -f "$path" || die "Unsafe deployment state: $path"
  fi
done

case "$operation" in
  --pull-pause)
    rm -f -- "$enabled"
    exit 0
    ;;
  --pull-resume)
    test ! -e "$pending" || die "Recover the interrupted deployment before resuming pull."
    test ! -e "$https_pending" || die "Recheck public HTTPS before resuming pull."
    touch "$enabled"
    exit 0
    ;;
  --apply-pull)
    test -f "$enabled" || die "Pull is paused."
    test ! -e "$pending" || die "Recover the interrupted deployment before applying a release."
    test ! -e "$https_pending" || die "Recheck public HTTPS before applying a release."
    if test -f "$attempted"; then
      highwater=$(cat "$attempted")
      case "$highwater" in
        ''|0*|*[!0-9]*) die "Invalid pull state." ;;
      esac
      test "${#highwater}" -le 10 || die "Invalid pull state."
      if test "$sequence" -le "$highwater"; then
        echo "Publication already consumed."
        exit 0
      fi
    fi
    ;;
esac

last=
if test -f "$history"; then
  last=$(tail -n 1 "$history")
fi

case "$operation" in
  --dry-run|--apply|--apply-pull)
    if test -f "$history"; then
      awk -v sha="$sha" -v approved="$approved" '$3 == sha && $4 != approved { exit 1 }' "$history" ||
        die "Release metadata conflict for $sha: deployment history has a different hash."
    fi
    ;;
  --rollback*)
    test -n "$last" || die "No recorded successful release. Use the first-deployment backup."
    if test -f "$pending"; then
      # The latest recorded success is the recovery target after an interrupted write.
      target=$last
    else
      target=$(tail -n 2 "$history" | head -n 1)
      test "$target" != "$last" || die "No previous successful release. Use the first-deployment backup."
    fi
    read -r timestamp action sha approved <<ROW
$target
ROW
    validate_approval "$sha" "$approved"
    ;;
esac

site="$releases/$sha"
php "$verifier" "$site" "$sha" "$approved" --check-live "$web"
if test -n "$last"; then
  read -r timestamp action last_sha last_approved <<ROW
$last
ROW
  validate_approval "$last_sha" "$last_approved"
  if test ! -f "$pending"; then
    php "$verifier" "$releases/$last_sha" "$last_sha" "$last_approved" --verify-live "$web"
  fi
fi

# The verifier supplies the allowlist for both preflight and rsync.
directories=$(php "$verifier" --directories)
files=$(php "$verifier" --files)
cd "$site/static"

sync_release() {
  for dir in $directories; do
    rsync "$@" -rp --checksum --delete-delay --chmod=D755,F644 --temp-dir="$lock" "./$dir/" "$web/$dir/"
  done
  rsync "$@" -p --checksum --chmod=F644 --temp-dir="$lock" $files "$web/"
  rsync "$@" -p --checksum --chmod=F644 --temp-dir="$lock" "$site/release.json" "$web/"
}

printf '%s %s (%s) -> %s\n' "$operation" "$sha" "$approved" "$web"
sync_release --dry-run --itemize-changes
case "$operation" in
  --dry-run|--rollback-dry-run) exit 0 ;;
esac
if test "$operation" = --apply-pull; then
  # Consume before live writes so even a failed publication cannot replay after rollback.
  printf '%s\n' "$sequence" > "$lock/attempted"
  mv -f -- "$lock/attempted" "$attempted"
fi
if test ! -f "$pending" && test -n "$last" && test "$sha:$approved" = "$last_sha:$last_approved"; then
  if test "$operation" = --apply-pull; then
    touch "$https_pending"
  fi
  echo "File deployment already current: $sha"
  exit 0
fi

# An operator write or rollback pauses CRON under the same lock as its apply.
if test "$operation" != --apply-pull; then
  rm -f -- "$enabled"
fi

# Mark the attempt before writes. A failed rsync or postflight leaves the recovery marker.
printf '%s %s %s %s\n' "$(date -u +%FT%TZ)" "$operation" "$sha" "$approved" > "$lock/pending"
mv -f -- "$lock/pending" "$pending"
sync_release --itemize-changes
php "$verifier" "$site" "$sha" "$approved" --verify-live "$web"

if test -f "$history"; then
  cat "$history" > "$lock/history"
fi
# A retry of the current release repairs it without losing its previous rollback target.
if test -z "$last" || test "$sha:$approved" != "$last_sha:$last_approved"; then
  printf '%s %s %s %s\n' "$(date -u +%FT%TZ)" "$operation" "$sha" "$approved" >> "$lock/history"
  mv -f -- "$lock/history" "$history"
fi
# Leave a durable gate before clearing the file deployment recovery marker.
if test "$operation" = --apply-pull; then
  touch "$https_pending"
fi
rm -- "$pending"
echo "File deployment verified: $sha"
