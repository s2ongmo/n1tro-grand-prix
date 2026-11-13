// 부스 모니터용 타이밍 타워: 부문 세 개를 나란히 보여 준다. 3초마다 새로 그린다.
(() => {
  const { h, fmt } = N1;
  const SEV = { 중간: 'mid', 높음: 'high', 치명: 'crit' };
  const BOARDS = [
    { key: 'circuit', title: '서킷 레코드', sub: '해킹 없이 달린 베스트 랩', cls: 'circuit', value: (r) => fmt.lap(r.clean_ms) },
    { key: 'hack', title: '해킹 점수', sub: '찾은 취약점의 영향도 점수', cls: 'hack', value: (r) => `${r.hack_points}점`, chips: true },
    { key: 'trap', title: '스피드 트랩', sub: '메인 스트레이트 최고 속도 · 해킹 허용', cls: 'trap',
      value: (r) => `${Math.round(r.trap_kmh).toLocaleString('ko-KR')} km/h` },
  ];
  async function load() {
    try {
      const res = await fetch('/api/tower', { cache: 'no-store' });
      const data = await res.json();
      document.getElementById('count').textContent = `${data.count}명 참가`;
      document.getElementById('now').textContent = data.now;
      document.getElementById('boards').replaceChildren(...BOARDS.map((b) => {
        const rows = (data.boards && data.boards[b.key]) || [];
        return h('section.board.' + b.cls, null,
          h('header', null, h('h2', { text: b.title }), h('p', { text: b.sub })),
          ...(rows.length ? rows.map((r, k) => h('div.row' + (k < 3 ? `.p${k + 1}` : ''), null,
            h('span.pos', { text: k + 1 }),
            h('span.name', { text: r.driver }),
            b.chips ? h('span.chips', null, ...data.vulns.map((v) => h('i.' + (SEV[v.severity] || 'mid') + (r.found.includes(v.id) ? '.got' : ''), { title: v.area }))) : null,
            h('span.val', { text: b.value(r) }))) : [h('p.empty', { text: '아직 기록이 없어요' })]));
      }));
    } catch (e) { /* 다음에 다시 */ }
  }
  load();
  setInterval(load, 3000);
})();
