// 게임 네트워크 계층. 게임이 보내는 모든 API 요청은 여기를 지난다.
//
// 예전에는 여기에 '프로세스' 연결점이 있어서, 옆 창의 해킹 툴킷이 붙어 패킷을 가로채고
// 게임 메모리를 읽고 썼다. 그 설계는 폐기했다. 이 게임은 겉으로도 속으로도 평범한
// 레이싱 게임이고, 취약점은 전부 서버 쪽에 있다. 참가자는 게임 기능(라이브 타이밍 검색)과
// 자기 도구(브라우저 개발자도구, 버프)로 서버를 공격한다.
(() => {
  const N1 = (globalThis.N1 = globalThis.N1 || {});
  const net = (N1.net = {});
  const listeners = [];

  net.token = () => localStorage.getItem('n1gp.token') || '';
  net.setToken = (t) => localStorage.setItem('n1gp.token', t);
  net.onResponse = (fn) => listeners.push(fn);

  net.request = async (method, path, body, opts = {}) => {
    const headers = {};
    if (path.startsWith('/api/v1/')) headers.Authorization = `Bearer ${net.token()}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const req = { method, path, headers, body: body === undefined ? '' : JSON.stringify(body) };

    let res, text = '';
    try {
      const noBody = req.method === 'GET' || req.method === 'HEAD';
      res = await fetch(req.path, {
        method: req.method,
        headers: req.headers,
        body: noBody ? undefined : req.body || undefined,
        credentials: 'same-origin',
        cache: 'no-store',
      });
      text = await res.text();
    } catch (e) {
      return { ok: false, status: 0, data: null, path: req.path, method: req.method };
    }
    let data = null;
    try { data = JSON.parse(text); } catch (e) { data = null; }
    const out = { ok: res.ok, status: res.status, data, path: req.path, method: req.method };
    for (const fn of listeners) fn(out);
    return out;
  };
})();
