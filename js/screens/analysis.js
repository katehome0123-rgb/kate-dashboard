import { h, segmented, trendEl } from '../ui.js';
import * as E from '../engine.js';

// 集客分析: 成約率・利益率・割合をまとめて見るタブ画面
const SUBS = [
  { value: 'closing', label: '成約率' },
  { value: 'profit', label: '利益率' },
  { value: 'ratio', label: '割合' },
];

export function render(ctx) {
  const st = ctx.state;
  if (!SUBS.some((s) => s.value === st.analysisTab)) st.analysisTab = 'closing';
  const tabSel = segmented(SUBS, st.analysisTab, (v) => { st.analysisTab = v; ctx.rerender(); }, '見方');
  const body = st.analysisTab === 'profit' ? renderProfit(ctx)
    : st.analysisTab === 'ratio' ? renderRatio(ctx)
    : renderClosing(ctx);
  return h('div', null,
    h('div', { class: 'head' }, h('div', null, h('h1', null, '集客分析'), h('div', { class: 'sub' }, '成約率・利益率・割合をまとめて見ます'))),
    h('div', { class: 'controls' }, tabSel),
    body);
}

// ---- 成約率 = 成約 ÷ (成約+不成約) ------------------------------------------
function renderClosing(ctx) {
  const st = ctx.state;
  const years = E.leadYears(ctx.data['反響']);
  const active = new Set(E.activePersons(ctx.data, ctx.custs));
  const persons = E.leadPersons(ctx.data['反響']).filter((p) => active.has(p));
  if (st.person && !persons.includes(st.person)) st.person = '';
  if (st.aYear !== 0 && !years.includes(st.aYear)) st.aYear = 0;
  const t = E.closingTable(ctx.data['反響'], { year: st.aYear || null, person: st.person });

  const sel = h('select', { 'aria-label': '担当', onchange: (e) => { st.person = e.target.value; ctx.rerender(); } },
    h('option', { value: '' }, '全体'), persons.map((p) => h('option', { value: p, selected: p === st.person }, p)));

  const rowEl = (label, x, cls, sub) => h('tr', { class: cls },
    h('td', { class: sub ? 'sub' : '' }, label),
    h('td', { class: 'num' }, x.leads),
    h('td', { class: 'num' }, x.win),
    h('td', { class: 'num' }, x.lose),
    h('td', { class: 'num muted' }, x.pending),
    h('td', { class: 'num' }, E.fmtPct(x.rate, 0)));

  const body = [];
  for (const sec of t.sections) {
    body.push(rowEl(sec.section, sec.total, 'sec'));
    for (const r of sec.rows) body.push(rowEl(r.media, r, '', true));
  }
  body.push(rowEl(st.person ? `${st.person} 合計` : '全体 合計', t.total, 'tot'));

  const scope = `${st.aYear ? st.aYear + '年' : '累計'}・${st.person || '全体'}`;
  return h('div', null,
    h('div', { class: 'controls' },
      segmented([{ value: 0, label: '累計' }, ...years.map((y) => ({ value: y, label: `${y}年` }))], st.aYear, (v) => { st.aYear = v; ctx.rerender(); }, '期間'),
      sel),
    h('div', { class: 'card' },
      h('h2', null, `成約率(${scope})`),
      h('div', { class: 'tablewrap' }, h('table', null,
        h('thead', null, h('tr', null, h('th', null, '区分 / 媒体'), h('th', { class: 'num' }, '反響'), h('th', { class: 'num' }, '成約'),
          h('th', { class: 'num' }, '不成約'), h('th', { class: 'num' }, '結果待ち'), h('th', { class: 'num' }, '成約率'))),
        h('tbody', null, body))),
      h('p', { class: 'small muted' }, '「結果待ち」は見積り待ち・長期追客・時期・任せたい・連絡つかず等で、成約率の分母には入れていません。契約後にキャンセルになった案件は成約として数えています。'),
      t.total.leads === 0 ? h('p', { class: 'notice' }, 'この条件に当てはまる反響がありません。') : null),
    portalCard(ctx, scope));
}

// ポータル: 何社紹介の何番手が決まりやすいか(番手 × 紹介数 の成約率)
function portalCard(ctx, scope) {
  const st = ctx.state;
  const ps = E.portalSlots(ctx.data['反響'], { year: st.aYear || null, person: st.person });
  const pct = (x) => (x.rate === null ? '–' : `${Math.round(x.rate * 100)}%`);
  const sub = (x) => (x.win + x.lose ? `${x.win}/${x.win + x.lose}` : '');
  // 判定に使える件数(成約+不成約)が3件以上あるマスの中で、成約率が最も高いところに色を付ける
  const cells = ps.grid.flatMap((g) => g.cells).filter((x) => x.win + x.lose >= 3 && x.rate !== null);
  const best = cells.length ? Math.max(...cells.map((x) => x.rate)) : null;
  const td = (x, extra = '') => h('td', { class: `num slot ${extra} ${best !== null && x.win + x.lose >= 3 && x.rate === best ? 'best' : ''}` },
    h('div', null, pct(x)), h('div', { class: 'tiny muted' }, sub(x)));
  const body = [
    h('h2', null, `ポータル: 何社紹介の何番手が決まりやすいか(${scope})`),
  ];
  if (!ps.entered) {
    body.push(h('p', { class: 'notice' }, 'ポータル管理シートの「紹介数」「番手」を入れ始めると、ここに 番手 × 紹介数 の成約率が出ます。'));
  } else {
    body.push(h('div', { class: 'tablewrap' }, h('table', { class: 'slottable' },
      h('thead', null, h('tr', null, h('th', null, '番手 \\ 紹介数'), ps.counts.map((n) => h('th', { class: 'num' }, `${n}社`)), h('th', { class: 'num' }, '番手ごとの合計'))),
      h('tbody', null,
        ps.grid.map((g) => h('tr', null, h('td', null, `${g.rank}番手`), g.cells.map((x) => td(x)), td(g.total, 'allcol'))),
        h('tr', { class: 'tot' }, h('td', null, '紹介数ごとの合計'), ps.byCount.map((x) => td(x)), td(ps.all, 'allcol'))))));
    body.push(h('p', { class: 'small muted' }, `各マスは 成約率(成約/成約+不成約)です。結果待ちは入れていません。緑の枠は、判定できる件数が3件以上あるマスのうち成約率がいちばん高いところです。件数が少ないうちは参考程度に見てください。入力済み ${ps.entered}件`
      + (ps.missing ? `、紹介数・番手が空欄のポータル案件 ${ps.missing}件は含めていません。` : '。')));
  }
  return h('div', { class: 'card' }, body);
}

// ---- 利益率 = 着地利益 ÷ 税抜売上。媒体 × 年、前の年との比較つき -------------------
function renderProfit(ctx) {
  const st = (ctx.state.profitTab ||= '');
  const persons = E.profitPersons(ctx.data, ctx.custs);
  const tab = st === '' || persons.includes(st) ? st : '';
  const base = tab ? E.forPerson(ctx.custs, tab) : ctx.custs;
  const pm = E.profitByMedia(base);
  const { years } = pm;
  const cnt = (c) => (c.doneCount < c.count ? `${c.count}件(完工${c.doneCount})` : `${c.count}件`);
  const cellTd = (c) => h('td', { class: 'num' },
    c.rate === null ? '–' : E.fmtPct(c.rate, 1),
    c.count ? h('div', { class: 'small muted' }, cnt(c)) : null,
    c.count ? h('div', { class: 'small muted' }, `売上${E.fmtMan(c.sales, 0)}万・利益${E.fmtMan(E.yenToMan(c.landing), 0)}万`) : null);
  const trendTd = (r) => {
    const y = years[years.length - 1];
    const d = E.trend(r.byYear, years, y);
    return h('td', null, trendEl(d), d === null ? null : h('div', { class: 'small muted' }, `${years[years.length - 2]}年比`));
  };
  const line = (r, cls) => h('tr', { class: cls || '' },
    h('td', null, r.group),
    years.map((y) => cellTd(r.byYear[y])),
    cellTd(r.total),
    trendTd(r));
  return h('div', null,
    h('div', { class: 'controls' },
      segmented([...persons.map((p) => ({ value: p, label: p })), { value: '', label: '全体' }], tab, (v) => { ctx.state.profitTab = v; ctx.rerender(); }, '表示する人')),
    h('div', { class: 'card' },
      h('h2', null, '利益率(着地利益 ÷ 税抜売上)'),
      h('div', { class: 'tablewrap' }, h('table', null,
        h('thead', null, h('tr', null, h('th', null, '媒体'), years.map((y) => h('th', { class: 'num' }, `${y}年`)), h('th', { class: 'num' }, '累計'), h('th', null, '変化'))),
        h('tbody', null,
          pm.rows.map((r) => line(r)),
          line(pm.all, 'tot'),
          pm.extra.length ? h('tr', { class: 'sec' }, h('td', { colspan: years.length + 3 }, '参考(契約本数には数えない案件)')) : null,
          pm.extra.map((r) => line(r))))),
      h('p', { class: 'small muted' }, '訪問には足場、ポータルにはヌリカエ・窓口・リショップを含めています。「全体」は追加・下請けも含めた数字で、媒体の行は含めていません。完工日が入っていない案件は経費が確定していないため、件数には数えても利益率・売上・利益の計算には入れていません(表の「完工○」は計算に使った件数)。売上は契約金額(税込・万円)の合計、利益は着地利益(税抜売上－実際の経費・万円)の合計です。' + (tab ? `${tab}さんの表は、${tab}さんがクロ(担当C)またはアポ(担当A)の案件を、売上と同じ割合(クロ40%・アポ60%)で数えた利益率・売上・利益です。件数は共同担当でも1件と数えます。` : ''))));
}

// ---- 割合: 集客経路ごとの契約件数・割合・売上・利益・利益率 --------------------------
const manYen = (n) => Math.round(n).toLocaleString('ja-JP');
const pctR = (x, d = 1) => (x === null || x === undefined ? '–' : `${(x * 100).toFixed(d)}%`);
function renderRatio(ctx) {
  const st = (ctx.state.ratio ||= { year: 0, by: 'route' });
  const years = E.yearsOfCustomers(ctx.custs);
  if (st.year !== 0 && !years.includes(st.year)) st.year = 0;
  const cur = E.routeShare(ctx.custs, { year: st.year || null, by: st.by });
  const scope = st.year ? `${st.year}年` : '累計';
  const rowEl = (r, cls) => h('tr', { class: cls },
    h('td', { class: 'nowrap' }, r.name),
    h('td', { class: 'num' }, r.count),
    h('td', { class: 'num' }, pctR(r.shareCount)),
    h('td', { class: 'num' }, manYen(r.sales)),
    h('td', { class: `num ${r.profit < 0 ? 'negv' : ''}` }, r.doneCount ? manYen(r.profit) : '–'),
    h('td', { class: `num strongv ${r.rate !== null && r.rate < 0 ? 'negv' : ''}` }, pctR(r.rate),
      r.count ? h('div', { class: 'tiny muted' }, `完工${r.doneCount}/${r.count}`) : null));
  return h('div', null,
    h('div', { class: 'controls' },
      segmented([{ value: 0, label: '累計' }, ...years.map((y) => ({ value: y, label: `${y}年` }))], st.year, (v) => { st.year = v; ctx.rerender(); }, '期間'),
      segmented([{ value: 'route', label: '集客経路ごと' }, { value: 'group', label: 'まとめて' }], st.by, (v) => { st.by = v; ctx.rerender(); }, '分け方')),
    h('div', { class: 'card' },
      h('h2', null, `${scope}の集客経路ごとの成績`),
      cur.total.count === 0 ? h('p', { class: 'notice' }, 'この期間の契約がありません。') : h('div', { class: 'tablewrap' }, h('table', { class: 'ratiotable' },
        h('thead', null, h('tr', null, h('th', null, st.by === 'group' ? '媒体' : '集客経路'), h('th', { class: 'num' }, '契約件数'), h('th', { class: 'num' }, '割合'),
          h('th', { class: 'num' }, '売上(万円)'), h('th', { class: 'num' }, '利益(万円)'), h('th', { class: 'num' }, '利益率'))),
        h('tbody', null, cur.rows.map((r) => rowEl(r)), rowEl(cur.total, 'tot')))),
      h('p', { class: 'small muted' }, '売上は税込です。利益は 税抜売上 − 実際の経費(着地利益)、利益率は 利益 ÷ 税抜売上 で、完工日が入っている案件だけで計算しています(下の「完工◯/◯」は、その件数 / 契約件数)。割合は契約件数の割合です。追加工事(集客経路が「追加」・顧客名に「邸追」)と下請け(MIRAI)は、集客ではないので入れていません。')));
}
