// 다른 곳(웹 페이지, 구글 문서, 워드, 이 앱)에서 복사한 서식을 이 편집기 형식으로 바꿈
// 남기는 것: 문단, 제목(1·2), 인용, 목록, 장면 전환, 링크, 굵게·기울임·밑줄·취소선, 글자 정렬, 이 앱의 그림
// 버리는 것: 글꼴, 글자 크기·색, 표 모양, 외부 그림, 스크립트 등 나머지 전부
// 결과는 허용한 태그와 속성만으로 새로 만들기 때문에 붙여 넣은 HTML이 그대로 들어가지 않음

const SKIP = /^(SCRIPT|STYLE|META|LINK|TITLE|HEAD|TEMPLATE|NOSCRIPT|SVG|MATH|IFRAME|OBJECT|EMBED|BUTTON|INPUT|SELECT|TEXTAREA|CANVAS|AUDIO|VIDEO|SOURCE|FIGCAPTION)$/;
const BLOCK = /^(P|DIV|H[1-6]|BLOCKQUOTE|UL|OL|LI|HR|PRE|SECTION|ARTICLE|HEADER|FOOTER|MAIN|ASIDE|NAV|TABLE|TBODY|THEAD|TFOOT|TR|TD|TH|DL|DT|DD|FIGURE|ADDRESS|CENTER)$/;
const OUT_BLOCK = /^(P|H1|H2|BLOCKQUOTE|UL|OL|LI|HR|FIGURE)$/;

const alignOf = (el) => {
  const a = (el.style?.textAlign || el.getAttribute('align') || (el.tagName === 'CENTER' ? 'center' : '')).toLowerCase();
  return a === 'center' ? 'center' : a === 'right' || a === 'end' ? 'right' : a === 'justify' ? 'justify' : a ? 'left' : null;
};

// 글자 서식: 태그와 인라인 스타일을 함께 봄 (구글 문서는 <span style="font-weight:700"> 식으로 줌)
function marks(el, m) {
  const t = el.tagName, s = el.style || {};
  const n = { ...m };
  if (t === 'B' || t === 'STRONG') n.b = true;
  if (t === 'I' || t === 'EM' || t === 'CITE') n.i = true;
  if (t === 'U' || t === 'INS') n.u = true;
  if (t === 'S' || t === 'STRIKE' || t === 'DEL') n.s = true;
  const w = s.fontWeight;
  if (w) n.b = w === 'bold' || w === 'bolder' || +w >= 600;
  if (s.fontStyle) n.i = s.fontStyle === 'italic' || s.fontStyle === 'oblique';
  const d = s.textDecorationLine || s.textDecoration || '';
  if (d.includes('underline')) n.u = true;
  if (d.includes('line-through')) n.s = true;
  if (t === 'A') {
    const h = (el.getAttribute('href') || '').trim();
    if (/^(https?:|mailto:)/i.test(h)) n.a = h;
  }
  return n;
}

export function pasteHTML(html) {
  const src = new DOMParser().parseFromString(html, 'text/html');
  const out = document.implementation.createHTMLDocument('');
  const el = (tag, align) => {
    const e = out.createElement(tag);
    if (align && align !== 'left') e.style.textAlign = align;
    return e;
  };
  const isBlock = (n) => n.nodeType === 1 && OUT_BLOCK.test(n.tagName);

  // 글자 하나하나에 서식을 감싸 붙임 (링크 > 굵게 > 기울임 > 밑줄 > 취소선 순)
  const text = (str, m) => {
    let n = out.createTextNode(str);
    for (const [k, tag] of [['s', 's'], ['u', 'u'], ['i', 'i'], ['b', 'b']]) if (m[k]) { const w = out.createElement(tag); w.append(n); n = w; }
    if (m.a) { const a = out.createElement('a'); a.href = m.a; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.append(n); n = a; }
    return n;
  };

  // 글자 묶음은 문단(tag)으로 감싸고, 블록은 그대로 둠
  const group = (items, tag, align) => {
    const res = [];
    let run = [];
    const flush = () => {
      if (run.some((n) => n.nodeName === 'BR' || n.textContent.trim())) {
        const p = el(tag, align);
        while (run.length && run[run.length - 1].nodeName === 'BR' && run.length > 1) run.pop(); // 문단 끝 줄바꿈 정리
        p.append(...run);
        res.push(p);
      }
      run = [];
    };
    for (const n of items) { if (isBlock(n)) { flush(); res.push(n); } else run.push(n); }
    flush();
    return res;
  };

  // 목록 항목 안에서는 문단을 풀어 줄바꿈으로 이음
  const inlineOnly = (items) => {
    const res = [];
    for (const n of items) {
      if (!isBlock(n)) { res.push(n); continue; }
      if (/^(UL|OL)$/.test(n.nodeName)) { res.push(n); continue; }
      if (res.length && res[res.length - 1].nodeName !== 'BR') res.push(out.createElement('br'));
      res.push(...inlineOnly([...n.childNodes]));
    }
    return res;
  };

  const conv = (node, m, align, pre) => {
    if (node.nodeType === 3) {
      let s = node.nodeValue;
      if (!pre) s = s.replace(/[\t\n\r ]+/g, ' ');
      if (!s) return [];
      if (pre && s.includes('\n')) return s.split('\n').flatMap((l, i) => (i ? [out.createElement('br'), ...(l ? [text(l, m)] : [])] : l ? [text(l, m)] : []));
      return [text(s, m)];
    }
    if (node.nodeType !== 1) return [];
    const t = node.tagName.toUpperCase();
    if (SKIP.test(t) || node.getAttribute('aria-hidden') === 'true') return [];
    const nm = marks(node, m);
    const a = alignOf(node) || align;
    const kids = (mm = nm, aa = a, pp = pre || t === 'PRE') => [...node.childNodes].flatMap((c) => conv(c, mm, aa, pp));

    if (t === 'BR') return [out.createElement('br')];
    if (t === 'HR') return [out.createElement('hr')];
    if (t === 'IMG') {
      const s = node.getAttribute('src') || '';
      if (!/^data:image\//i.test(s)) return [];
      const f = out.createElement('figure');
      f.className = 'img';
      f.dataset.size = node.closest('figure')?.dataset.size || 'l';
      const img = out.createElement('img');
      img.src = s;
      img.alt = node.getAttribute('alt') || '';
      f.append(img);
      return [f];
    }
    if (/^H[1-6]$/.test(t)) {
      const tag = t === 'H1' ? 'h1' : 'h2';
      return group(kids({ ...nm, b: false }), tag, a); // 제목은 원래 굵으니 굵게 표시는 뺌
    }
    if (t === 'BLOCKQUOTE') {
      const q = el('blockquote');
      q.append(...group(kids(), 'p', a));
      return q.childNodes.length ? [q] : [];
    }
    if (t === 'UL' || t === 'OL') {
      const l = el(t.toLowerCase());
      for (const n of kids()) {
        if (n.nodeName === 'LI') l.append(n);
        else if (n.textContent.trim() || isBlock(n)) { const li = el('li'); li.append(...inlineOnly([n])); l.append(li); }
      }
      return l.childNodes.length ? [l] : [];
    }
    if (t === 'LI') {
      const li = el('li', a);
      li.append(...inlineOnly(kids()));
      return [li];
    }
    if (t === 'P' || BLOCK.test(t)) {
      const items = kids();
      // 내용 없는 문단은 빈 줄로 남김
      if (t === 'P' && !items.length) return [el('p', a)].map((p) => (p.append(out.createElement('br')), p));
      return group(items, 'p', a);
    }
    return kids(); // span, font 같은 나머지는 껍데기만 벗김
  };

  const body = src.body;
  // 워드·구글 문서가 붙이는 시작/끝 표시 주석 바깥은 무시됨 (DOMParser가 body만 줌)
  const top = group(conv(body, {}, null, false), 'p', null);
  const wrap = out.createElement('div');
  wrap.append(...top);
  // 빈 서식 태그 정리
  wrap.querySelectorAll('b,i,u,s,a').forEach((n) => { if (!n.textContent && !n.querySelector('br')) n.remove(); });
  return wrap.innerHTML;
}
