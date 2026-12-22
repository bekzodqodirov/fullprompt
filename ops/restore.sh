#!/bin/sh
# The company's database, put back from ONE file (docs/BACKUP.md «Tiklash»).
#
#   sh ops/restore.sh gsr-baza-2026-12-22-2100.dump    the file from Telegram, copied beside the project
#   sh ops/restore.sh gsr-20261222-160002.dump         one of the server's own (/backups)
#   sh ops/restore.sh                                  the list of those
#
# A SCRIPT and not lines to paste. The page this replaces dropped the live
# database on the line after a copy nobody had checked, so a mistyped name cost
# the company; and a terminal that sends a paste as keystrokes feeds the next
# lines to `docker compose exec`, which reads them as its own input. Nothing
# below touches the database before the file has been read to its end, the owner
# has typed HA, and what stands there now is safe in a file of its own.
set -u

NAME="${1:-}"
case "$NAME" in
  /*) FILE="$NAME" ;;
  *) FILE="$(pwd)/$NAME" ;;
esac
cd "$(dirname "$0")/.." || exit 1

IN=/tmp/restore.dump
say() { printf '%s\n' "$@"; }
# `exec -T` reads the terminal: without this a pasted next line is swallowed.
pg() { docker compose exec -T postgres "$@" </dev/null; }
sql() { pg psql -v ON_ERROR_STOP=1 -U gsr -d "$1" -tAc "$2" 2>/dev/null; }
untouched() {
  pg rm -f "$IN" >/dev/null 2>&1
  say "" "❌ $*" "   Bazaga TEGILMADI — hammasi avvalgidek."
  exit 1
}
own_list() {
  say "Serverning o'zidagi zaxiralar (oxirgi 10 tasi):"
  docker compose exec -T backup sh -c 'ls /backups | grep "^gsr-.*dump$" | tail -n 10' </dev/null
}

if [ -z "$NAME" ]; then
  say "Fayl nomini yozing:  sh ops/restore.sh FAYL-NOMI.dump" ""
  own_list
  exit 1
fi

pg pg_isready -q -U gsr || {
  say "❌ Baza ishlamayapti. Avval tizimni ko'taring (docs/DEPLOY.md), keyin qaytadan urinib ko'ring."
  exit 1
}

# 1. The file, into the database's container.
pg rm -f "$IN"
if [ -f "$FILE" ]; then
  docker compose cp "$FILE" "postgres:$IN" >/dev/null 2>&1 || untouched "Faylni ko'chirib bo'lmadi (diskda joy bormi? df -h /)."
elif docker compose exec -T backup test -f "/backups/$NAME" </dev/null; then
  docker compose exec -T backup cat "/backups/$NAME" </dev/null | docker compose exec -T postgres sh -c "cat > $IN" \
    || untouched "Faylni ko'chirib bo'lmadi (diskda joy bormi? df -h /)."
else
  say "❌ Bunday fayl topilmadi: $NAME" "   Bazaga TEGILMADI. Nomini tekshirib, qaytadan yozing." ""
  own_list
  exit 1
fi

# 2. Read to its end: a part that is missing shows here, and only here.
say "Fayl tekshirilyapti…"
pg pg_restore -f /dev/null "$IN" || untouched "Fayl buzuq yoki qismlaridan biri yetishmaydi. Hamma qismini qaytadan yuklab, birlashtiring."
TOC=$(pg pg_restore -l "$IN")
case "$TOC" in
  *" TABLE public clients "*" TABLE DATA public receipts "*) ;;
  *) untouched "Bu GSR bazasining fayli emas: ichida mijozlar va prixodlar yo'q." ;;
esac
TAKEN=$(say "$TOC" | sed -n 's/^;  *Archive created at //p')
# Tashkent's clock, like the file's own name; no zone tables needed for it.
TAKEN=$(TZ=UZT-5 date -d "$TAKEN" '+%d.%m.%Y %H:%M' 2>/dev/null || say "$TAKEN")

# 3. What stands here now, and a person's word.
CLIENTS=$(sql gsr 'select count(*) from clients') || CLIENTS=0
RECEIPTS=$(sql gsr 'select count(*) from receipts') || RECEIPTS=0
say "" "Fayl butun. Olingan vaqti: ${TAKEN:-noma'lum}" \
  "Hozirgi baza: ${CLIENTS:-0} mijoz, ${RECEIPTS:-0} prixod. U O'CHADI, o'rniga fayldagisi tushadi." \
  "" "Davom etish uchun HA deb yozib, Enter bosing:"
ANSWER=
read -r ANSWER || true
case "$ANSWER" in
  HA | Ha | ha) ;;
  *) untouched "To'xtatildi." ;;
esac

# 4. Nobody writes from here on, and what is here now goes into a file first.
WAS=$(docker compose --profile telegram ps --services --status running </dev/null 2>/dev/null)
UP=app
case "$WAS" in *tg-listen*) UP="app tg-listen" ;; esac
# shellcheck disable=SC2086 — two words, two services
start() { docker compose --profile telegram up -d $UP </dev/null; }
docker compose --profile telegram stop app tg-listen </dev/null

OLD=
if [ "${CLIENTS:-0}" -gt 0 ]; then
  OLD="tiklashdan-oldin-$(date +%Y%m%d-%H%M%S).dump"
  if ! pg pg_dump -U gsr -d gsr -Fc >"$OLD"; then
    rm -f "$OLD"
    start
    untouched "Hozirgi bazadan nusxa olib bo'lmadi (diskda joy bormi? df -h /)."
  fi
  say "Hozirgi baza saqlab qo'yildi: $(pwd)/$OLD"
fi

broken() {
  trap - INT TERM HUP
  say "" "❌ $*" "   Sayt TO'XTATILGAN holda turibdi. Shu buyruqni qaytadan yuritish mumkin."
  [ -z "$OLD" ] || say "   Avvalgi baza shu faylda, uni qaytarish: sh ops/restore.sh $OLD"
  say "   Yuqoridagi yozuvlarni saqlab qo'ying — sababi o'sha yerda."
  exit 1
}
trap 'broken "Yarmida to'"'"'xtatildi."' INT TERM HUP

# 5. Into an EMPTY database: over a newer schema the two companies are poured
# together and the migrations never pass again (DECISIONS #1926). The role is
# the cluster's and not in the file; without it 75 grants are errors.
say "" "Baza almashtirilyapti…"
pg psql -v ON_ERROR_STOP=1 -q -U gsr -d postgres \
  -c 'DROP DATABASE IF EXISTS gsr WITH (FORCE)' -c 'CREATE DATABASE gsr' \
  -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'gsr_ai_reader') THEN CREATE ROLE gsr_ai_reader NOLOGIN; END IF; END \$\$" \
  || broken "Bo'sh baza ochilmadi."
pg pg_restore -U gsr -d gsr --no-owner "$IN" || broken "Fayl oxirigacha tushmadi."
docker compose run -T --rm migrate </dev/null || broken "Migratsiya o'tmadi."

# 6. A dump of what stands here NOW: until tonight the server's own copies are of the other one.
docker compose exec -T backup /backup.sh </dev/null || say "⚠ Yangi zaxira olinmadi — keyinroq: docker compose exec -T backup /backup.sh"
start || broken "Baza tiklandi, lekin sayt yoqilmadi."
trap - INT TERM HUP
pg rm -f "$IN"

say "" "✅ BAZA TIKLANDI: $(sql gsr 'select count(*) from clients') mijoz, $(sql gsr 'select count(*) from receipts') prixod." \
  "   Saytga kirib, oxirgi prixodlarni tekshiring."
[ -z "$OLD" ] || say "   Avvalgi baza: $(pwd)/$OLD — hammasi joyida bo'lsa, o'chirib tashlang."
