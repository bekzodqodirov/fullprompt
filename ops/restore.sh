#!/bin/sh
# The company's database, put back from ONE file (docs/BACKUP.md «Tiklash»).
#
#   sh ops/restore.sh gsr-baza-2026-12-22-2100.dump    the file from Telegram, copied beside the project
#   sh ops/restore.sh gsr-20261222-160002.dump         one of the server's own (/backups)
#   sh ops/restore.sh                                  the list of those
#   sh ops/restore.sh --ortga                          back to what stood here before the last restore
#
# NOTHING IS EVER DROPPED but a copy this script made itself. The file is loaded
# into a NEW database beside the live one; only when it is all in do the two
# change NAMES, in one transaction, and the old one stays as gsr_oldin_<hour>.
# So a mistyped name, a part that is missing, a full disk, Ctrl-C or a closed
# window each end where it began — also when the live database is damaged and
# cannot be read or dumped, which is the usual reason to be here.
#
# A SCRIPT and not lines to paste: a page of commands lost the database on a
# mistyped name, and a terminal that sends a paste as keystrokes feeds the next
# lines to `docker compose exec`, which reads them as its own input — hence the
# </dev/null on every one.
set -u

NAME="${1:-}"
case "$NAME" in
  /*) FILE="$NAME" ;;
  *) FILE="$(pwd)/$NAME" ;;
esac
cd "$(dirname "$0")/.." || exit 1

IN=/tmp/restore.dump
STAMP=$(date +%Y%m%d_%H%M%S)
OLD="gsr_oldin_$STAMP"
NEW=gsr_yangi
# How far it got: '' nothing yet · loading (the new one) · names (the site is down, they change)
STEP=

say() { printf '%s\n' "$@"; }
pg() { docker compose exec -T postgres "$@" </dev/null; }
sql() { pg psql -v ON_ERROR_STOP=1 -U gsr -d "$1" -tAc "$2" 2>/dev/null; }
count() { sql gsr "select count(*) from $1" || say "?"; }
own_list() {
  say "" "Serverning o'zidagi zaxiralar (oxirgi 10 tasi):"
  docker compose exec -T backup sh -c 'ls /backups | grep "^gsr-.*dump$" | tail -n 10' </dev/null
}

# Two databases change names together or not at all. Whoever is still connected
# is let go first; postgres itself then waits a few seconds for them to leave.
rename() {
  pg env PGAPPNAME=gsr-tiklash psql -v ON_ERROR_STOP=1 -q -1 -U gsr -d postgres -o /dev/null \
    -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('$1', '$3') AND pid <> pg_backend_pid()" \
    -c "ALTER DATABASE $1 RENAME TO $2" -c "ALTER DATABASE $3 RENAME TO $4"
}

# The site, and the listener where there is one — running or not: an earlier try
# may have stopped it.
start() {
  case "$(docker compose --profile telegram ps -a --services </dev/null 2>/dev/null)" in
    *tg-listen*) docker compose --profile telegram up -d --no-recreate app tg-listen </dev/null ;;
    *) docker compose up -d --no-recreate app </dev/null ;;
  esac
}

# Every way this can fail ends here, with the database that stood here this morning.
give_up() {
  trap '' INT TERM HUP
  if [ "$STEP" = names ]; then
    # Interrupted, the renaming may still be on its way inside postgres: let it
    # end, then ask which database is which instead of remembering it.
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      [ "$(sql postgres "select count(*) from pg_stat_activity where application_name = 'gsr-tiklash'")" != 0 ] || break
      sleep 1
    done
    if [ "$(sql postgres "select count(*) from pg_database where datname = '$OLD'")" != 0 ]; then
      say "" "Avvalgi baza qaytarilyapti…"
      if ! rename gsr "$NEW" "$OLD" gsr; then
        say "" "❌ $1" "   Avvalgi baza JOYIDA, faqat nomi boshqa: $OLD. O'chirmang va yordam so'rang."
        exit 1
      fi
    fi
    start
  fi
  [ "$NEW" != gsr_yangi ] || [ -z "$STEP" ] || pg dropdb --force --if-exists -U gsr "$NEW"
  pg rm -f "$IN"
  say "" "❌ $1" "   Baza AVVALGIDEK turibdi, hech narsa yo'qolmadi."
  exit 1
}

[ -n "$NAME" ] || {
  say "Fayl nomini yozing:  sh ops/restore.sh FAYL-NOMI.dump"
  own_list
  exit 1
}
pg pg_isready -q -U gsr || {
  say "❌ Baza ishlamayapti. Avval tizimni ko'taring (docs/DEPLOY.md), keyin qaytadan urinib ko'ring."
  exit 1
}

if [ "$NAME" = --ortga ]; then
  NEW=$(sql postgres "select datname from pg_database where datname like 'gsr\_oldin\_%' order by 1 desc limit 1")
  [ -n "$NEW" ] || { NEW=gsr_yangi; give_up "Qaytariladigan avvalgi baza yo'q."; }
  WHAT="Qaytariladi: $NEW ($(sql "$NEW" 'select count(*) from clients' || say '?') mijoz)."
else
  # 1. The file, into the database's container.
  docker compose up -d --no-recreate backup </dev/null >/dev/null 2>&1
  pg rm -f "$IN"
  if [ -f "$FILE" ]; then
    docker compose cp "$FILE" "postgres:$IN" >/dev/null 2>&1 || give_up "Faylni ko'chirib bo'lmadi (diskda joy bormi? df -h /)."
  elif docker compose exec -T backup test -f "/backups/$NAME" </dev/null; then
    docker compose exec -T backup cat "/backups/$NAME" </dev/null | docker compose exec -T postgres sh -c "cat > $IN" \
      || give_up "Faylni ko'chirib bo'lmadi (diskda joy bormi? df -h /)."
  else
    say "❌ Bunday fayl topilmadi: $NAME" "   Nomini tekshirib, qaytadan yozing. Bazaga tegilmadi."
    own_list
    exit 1
  fi

  # 2. Read to its end: a part that is missing shows here, and only here.
  say "Fayl tekshirilyapti…"
  pg pg_restore -f /dev/null "$IN" || give_up "Fayl buzuq yoki qismlaridan biri yetishmaydi. Hamma qismini qaytadan yuklab, birlashtiring."
  TOC=$(pg pg_restore -l "$IN")
  case "$TOC" in
    *" TABLE public clients "*" TABLE DATA public receipts "*) ;;
    *) give_up "Bu GSR bazasining fayli emas: ichida mijozlar va prixodlar yo'q." ;;
  esac
  # Both databases stand on this disk for a while, and a full disk stops postgres.
  ROOM=$(pg sh -c "echo \$((\$(df -Pk /var/lib/postgresql/data | awk 'NR==2 { print \$4 }') - \$(wc -c < $IN) / 102))")
  [ "${ROOM:-0}" -gt 0 ] || give_up "Diskda joy kam: tiklash uchun fayldan 10 barobar ko'p bo'sh joy kerak (df -h /)."
  TAKEN=$(say "$TOC" | sed -n 's/^;  *Archive created at //p')
  # Tashkent's clock, like the file's own name; no zone tables needed for it.
  TAKEN=$(TZ=UZT-5 date -d "$TAKEN" '+%d.%m.%Y %H:%M' 2>/dev/null || say "$TAKEN")
  WHAT="Fayl butun. Olingan vaqti: $TAKEN"
fi

# 3. A person's word.
say "" "$WHAT" \
  "Hozirgi baza: $(count clients) mijoz, $(count receipts) prixod. U o'chmaydi — $OLD nomi bilan yonida qoladi." \
  "" "Almashtirish uchun HA deb yozib, Enter bosing:"
ANSWER=
read -r ANSWER || true
case "$ANSWER" in
  HA | Ha | ha) ;;
  *) give_up "To'xtatildi." ;;
esac
trap 'give_up "Yarmida to'"'"'xtatildi."' INT TERM HUP

# 4. Into a NEW database, while the site goes on working. Never over the old one:
# there a newer schema and an older dump are poured together, and the migrations
# never pass again (DECISIONS #1926). The role is the cluster's and not in the
# file; without it 75 grants are errors.
if [ "$NEW" = gsr_yangi ]; then
  STEP=loading
  say "" "Fayl yangi bazaga tushirilyapti, sayt hozircha ishlab turadi…"
  pg dropdb --force --if-exists -U gsr "$NEW" 2>/dev/null
  pg psql -v ON_ERROR_STOP=1 -q -U gsr -d postgres -c "CREATE DATABASE $NEW" \
    -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'gsr_ai_reader') THEN CREATE ROLE gsr_ai_reader NOLOGIN; END IF; END \$\$" \
    || give_up "Yangi baza ochilmadi."
  pg pg_restore -U gsr -d "$NEW" --no-owner "$IN" || give_up "Fayl oxirigacha tushmadi (diskda joy bormi? df -h /)."
fi

# 5. The names change; the migrations run on what is `gsr` now.
say "" "Sayt to'xtatilib, bazalar almashtirilyapti…"
STEP=names
docker compose --profile telegram stop app tg-listen </dev/null
rename gsr "$OLD" "$NEW" gsr || give_up "Bazalar almashmadi."
docker compose run -T --rm migrate </dev/null || give_up "Migratsiya o'tmadi."

# 6. Done: from here on nothing goes back by itself.
trap '' INT TERM HUP
pg rm -f "$IN"
docker compose exec -T backup /backup.sh </dev/null || say "⚠ Yangi zaxira olinmadi — keyinroq: docker compose exec -T backup /backup.sh"
start || say "⚠ Sayt yoqilmadi: docker compose up -d app"

say "" "✅ BAZA TIKLANDI: $(count clients) mijoz, $(count receipts) prixod. Saytga kirib, oxirgi prixodlarni tekshiring." \
  "" "   Avvalgisi kerak bo'lib qolsa:   sh ops/restore.sh --ortga" \
  "   Hammasi joyida bo'lsa, o'chiring: docker compose exec -T postgres dropdb -U gsr $OLD"
if grep -q '^DOMAIN=.' .env 2>/dev/null; then
  case "$(docker compose --profile https ps --services --status running </dev/null 2>/dev/null)" in
    *caddy*) ;;
    *) say "" "⚠ Sayt manzili bu serverda hali yoqilmagan:  docker compose --profile https --profile telegram up -d" ;;
  esac
fi
