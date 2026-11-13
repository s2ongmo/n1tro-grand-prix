// 게임 화면들이 같이 쓰는 도구: 시간 표기와 요소 만들기.
(() => {
  const N1 = (globalThis.N1 = globalThis.N1 || {});

  N1.fmt = {
    lap(ms) {
      if (ms === null || ms === undefined || !Number.isFinite(ms)) return '-:--.---';
      const neg = ms < 0;
      ms = Math.abs(Math.round(ms));
      const m = Math.floor(ms / 60000), s = Math.floor((ms % 60000) / 1000), r = ms % 1000;
      return `${neg ? '-' : ''}${m}:${String(s).padStart(2, '0')}.${String(r).padStart(3, '0')}`;
    },
    clock(ms) {
      const s = Math.max(0, Math.ceil(ms / 1000));
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    },
    gap(sec) {
      return sec <= 0.0005 ? 'LEADER' : `+${sec.toFixed(3)}`;
    },
  };

  // 화면 요소 만들기: h('div.cls#id', {attr}, ...children). 사용자 글자는 textContent 로만 넣는다.
  N1.h = (spec, attrs, ...kids) => {
    const m = /^([a-z0-9]+)?((?:[.#][\w-]+)*)$/i.exec(spec);
    const el = document.createElement((m && m[1]) || 'div');
    for (const part of ((m && m[2]) || '').match(/[.#][\w-]+/g) || []) {
      if (part[0] === '.') el.classList.add(part.slice(1)); else el.id = part.slice(1);
    }
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else if (k === 'text') el.textContent = v;
        else if (k === 'style') Object.assign(el.style, v);
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const kid of kids.flat()) {
      if (kid === null || kid === undefined || kid === false) continue;
      el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return el;
  };
})();
