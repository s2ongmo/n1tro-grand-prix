# 2단계와 3단계가 일어나는 DB 서버.
FROM postgres:18-alpine

# sudo      : 3단계가 쓰는 잘못된 설정을 심기 위해
# findutils : busybox find 대신 GNU find 를 둡니다. 실무 환경과 같은 동작을 보여 주려고요.
# curl      : 4단계에서 참가자가 사내 서버로 요청을 보낼 때 씁니다.
RUN apk add --no-cache sudo findutils curl

# 여기가 3단계의 취약점입니다.
# 관리자는 "find 하나만 허용했다"고 생각했지만, find 의 -exec 가 아무 명령이나
# root 로 실행해 주므로 사실상 전부 허용한 것과 같습니다.
RUN printf 'postgres ALL=(ALL) NOPASSWD: /usr/bin/find\n' > /etc/sudoers.d/timing-maintenance \
    && chmod 440 /etc/sudoers.d/timing-maintenance \
    && /usr/bin/find --version > /dev/null \
    && echo "find=$(command -v find)"

COPY init.sql /docker-entrypoint-initdb.d/10-timing.sql
COPY entrypoint.sh /usr/local/bin/lab-entrypoint.sh
RUN chmod 755 /usr/local/bin/lab-entrypoint.sh

ENTRYPOINT ["/usr/local/bin/lab-entrypoint.sh"]
CMD ["postgres"]
