#!/bin/sh
# root 로 실행됩니다. postgres 가 권한을 내려놓기 전에 4단계의 목표 파일을 심습니다.
set -eu

if [ -z "${LAB_DESIGN_URL:-}" ] || [ -z "${LAB_DESIGN_TOKEN:-}" ]; then
  echo "lab-entrypoint: LAB_DESIGN_URL 과 LAB_DESIGN_TOKEN 이 필요합니다. reset.py 로 띄우세요." >&2
  exit 1
fi

mkdir -p /root/backup
printf 'DESIGN_URL=%s\nDESIGN_TOKEN=%s\n' "$LAB_DESIGN_URL" "$LAB_DESIGN_TOKEN" > /root/backup/design.env
chown root:root /root/backup/design.env
chmod 600 /root/backup/design.env
chmod 700 /root/backup

# 3단계로 가는 공정한 단서. 실무에서도 이런 운영 메모가 남아 있습니다.
cat > /var/lib/postgresql/MAINTENANCE.txt <<'NOTE'
타이밍 장비 점검 안내 (운영팀)

레이스 주말에는 타이밍 크루가 로그 파일을 직접 찾아야 해서,
DB 계정에 find 명령만 비밀번호 없이 쓸 수 있게 열어 두었습니다.
점검 권한이 뭐가 열려 있는지는 sudo -l 로 확인하세요.

다른 명령은 열려 있지 않으니 안심해도 됩니다.
NOTE
chmod 644 /var/lib/postgresql/MAINTENANCE.txt

# 토큰이 프로세스 환경에 남으면 참가자가 env 나 /proc/<pid>/environ 으로 읽어
# 3단계를 건너뛸 수 있습니다. exec 하기 전에 지웁니다.
unset LAB_DESIGN_TOKEN
unset LAB_DESIGN_URL

exec /usr/local/bin/docker-entrypoint.sh "$@"
