// 부스 모니터용 타이밍 타워: 두 부문(플래그 제출 랭킹, 완주 랭킹)을 나란히 보여 준다. 3초마다 새로 그린다.
(() => {
  const { h, fmt } = N1;
  const BOARDS = [
    { key: 'flag', title: '플래그 제출 랭킹', sub: '출발 신호부터 설계도를 꺼낼 때까지 걸린 시간', cls: 'flag',
      value: (r) => fmt.lap(r.flag_ms) },
    { key: 'finish', title: '완주 랭킹', sub: '해킹 없이 3랩을 완주한 총 시간', cls: 'finish',
      value: (r) => fmt.lap(r.finish_ms) },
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
            h('span.val', { text: b.value(r) }))) : [h('p.empty', { text: '아직 기록이 없어요' })]));
      }));
    } catch (e) { /* 다음에 다시 */ }
  }
  load();
  setInterval(load, 3000);
})();
