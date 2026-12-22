#!/bin/sh
# A second, independent local dump: this container needs only postgres, so it
# keeps working on a night when the app is down. It is also the one that
# actually runs — the app image carries no postgres client, so the app's own
# jobs take THIS file and ship it: to the owner's Telegram a few minutes after
# 21:00 (backup/telegram.ts) and off-site at 02:00 when that is configured
# (backup/run.ts).
#
#   backup.sh        one dump, now — the by-hand line in docs/UPDATE.md
#   backup.sh loop   the service itself: a dump now, then one every 21:00
#
# `--no-owner` belongs on the RESTORE as well: pg_dump ignores it for this format
# (-Fc keeps the owners in the file), and on a laptop or a new provider with no
# `gsr` role every object would throw. docs/BACKUP.md «Tiklash» has the line.
set -e
DIR="${BACKUP_DIR:-/backups}"

if [ "${1:-}" = "loop" ]; then
  # ON A CLOCK (the owner's 2026-12-22: «har kuni kechga»). `sleep 86400`
  # counted from the container's own start, so the hour of «the nightly dump»
  # was whatever hour the last deploy happened at. 16:00 UTC = 21:00 Tashkent,
  # and Uzbekistan keeps no summer time.
  while true; do
    # The next evening is counted from the START of this dump: one that begins
    # at 20:59:50 and ends at 21:00:10 is not the evening's, and reading the
    # clock after it would sleep past the evening's own until tomorrow.
    now=$(date -u +%s)
    next=$((now - now % 86400 + 57600))
    [ "$next" -gt "$now" ] || next=$((next + 86400))
    # A CHILD, not a function: called inside an `if`, a function runs with
    # `set -e` switched off, and a pg_dump that died half-way would be renamed
    # below and sent to the owner as tonight's.
    if sh "$0"; then
      # Asked every minute rather than slept through: one long sleep does not
      # move with the clock when the host pauses the machine.
      until [ "$(date -u +%s)" -ge "$next" ]; do sleep 60; done
    else
      # A failed night is tried again in ten minutes, not tomorrow: the usual
      # reason is postgres still starting beside us.
      echo "backup.sh: FAILED — trying again in 10 minutes" >&2
      sleep 600
    fi
  done
fi

STAMP=$(date -u +%Y%m%d-%H%M%S)
OUT="$DIR/gsr-$STAMP.dump"
TMP="$OUT.part"

# What a killed container left half-written. BEFORE the dump, unlike the prune
# at the bottom: it is no backup, and the night the disk is full is the night
# this line has to be reached.
find "$DIR" -name 'gsr-*.dump.part' -mmin +720 -delete || true

# The database lives on this same disk, and a full disk stops it. So a dump that
# may not fit is refused before the first byte — the app then tells the owner
# that tonight's was not taken.
LAST=$(ls -t "$DIR"/gsr-*.dump 2>/dev/null | head -n 1)
if [ -n "$LAST" ]; then
  NEED=$(($(wc -c < "$LAST") / 512))
  FREE=$(df -Pk "$DIR" | awk 'NR==2 { print $4 }')
  if [ "$FREE" -lt "$NEED" ]; then
    echo "backup.sh: only $FREE KB free, a dump may need $NEED — not taken" >&2
    exit 1
  fi
fi

# Written under another name and RENAMED when it is whole: the app reads this
# folder on its own clock, and a dump that is still being written has the right
# name, the right date and half of the company in it.
trap 'rm -f "$TMP"' EXIT
pg_dump -h postgres -U gsr -d gsr -Fc --no-owner -f "$TMP"

# A dump that "succeeded" and wrote nothing is the worst possible outcome: the
# file has the right name and the right date, the prune below then deletes the
# last good one thirty days later, and nobody finds out until a restore. 4096
# bytes is far below any real dump of this database and far above an empty
# custom-format header.
SIZE=$(wc -c < "$TMP")
if [ "$SIZE" -lt 4096 ]; then
  echo "backup.sh: dump is only $SIZE bytes — removing it and keeping the old ones" >&2
  exit 1
fi
mv "$TMP" "$OUT"

# PRUNE ONLY AFTER A GOOD DUMP, which is why it is below the check and not
# beside it. `set -e` plus the exit above means a bad night deletes nothing —
# and from here on nothing may turn a good night into a failed one, or the loop
# above takes another full dump every ten minutes until the disk is gone.
find "$DIR" -name 'gsr-*.dump' -mtime +30 -delete || echo "backup.sh: old dumps not pruned" >&2
echo "backup.sh: $OUT ($SIZE bytes)"
