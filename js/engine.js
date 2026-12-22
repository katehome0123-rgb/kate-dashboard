// 計算ロジック(画面に依存しない純粋な関数だけ)。Node からもテストできます。
// データは { 反響:[...], 顧客:[...], ... } の形。日付は 'YYYY-MM-DD' の文字列。

export const COST_COLS = ['材料費', '足場発注', '職人①発注', '職人②発注', '職人③発注', '職人④発注', '駐車場代', '道路使用', '道路占用', '塗板', 'その他'];
export const SETTLED = ['成約', '不成約']; // 成約率の分母に入る結果

export const num = (v) => {
  if (v === null || v === undefined || v === '') return 0;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[,，円万\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
export const yearOf = (d) => (d ? Number(String(d).slice(0, 4)) : null);
export const monthOf = (d) => (d ? Number(String(d).slice(5, 7)) : null);
export const ymOf = (d) => (d ? String(d).slice(0, 7) : null);

// ---- 顧客の分類 -------------------------------------------------
export const isAdd = (c) => c['集客経路'] === '追加' || /邸追/.test(String(c['顧客名'] || ''));
export const isSub = (c) => c['集客経路'] === 'MIRAI'; // 下請け(ソーラー業者の案件)
export const isCountable = (c) => !isAdd(c) && !isSub(c); // 契約本数に数える

// 媒体グループ(既存の「利益率」シートと同じまとめ方)
export function mediaGroup(route) {
  const r = String(route || '').trim();
  if (r === '訪問' || r === '足場') return '訪問';
  if (/^(ヌリカエ|窓口|リショップ)/.test(r)) return 'ポータル';
  return r || '(不明)';
}

// ---- 顧客ごとの数字 ---------------------------------------------
// 予想粗利(万円)の列。見出しが『粗利(万円・手入力)』でも『予想粗利』などに書き換えられていても拾う('粗利'を含む見出しを探す)
export function grossOf(c) {
  for (const k of ['粗利(万円・手入力)', '予想粗利', '粗利']) if (k in c) return num(c[k]);
  const k = Object.keys(c).find((x) => x.includes('粗利') && !x.startsWith('_'));
  return k ? num(c[k]) : 0;
}
export function enrichCustomer(c) {
  const sales = num(c['契約金額(万円)']); // 税込・万円
  const gross = grossOf(c); // 予想粗利・万円
  const costs = COST_COLS.reduce((s, k) => s + num(c[k]), 0); // 円
  const taxEx = (sales * 10000) / 1.1; // 円
  return {
    ...c,
    _sales: sales,
    _gross: gross,
    _costs: costs,
    _taxEx: taxEx,
    _landing: taxEx - costs, // 着地利益(円)
    _costEntered: costs > 0,
    _done: !!c['完工日'], // 完工日が入っていない案件は経費が未確定なので、利益率には入れない
    _year: yearOf(c['契約日']),
    _ym: ymOf(c['契約日']),
    _add: isAdd(c),
    _sub: isSub(c),
    _count: isCountable(c),
    _group: mediaGroup(c['集客経路']),
  };
}
export const enrichAll = (data) => (data['顧客'] || []).filter((c) => c['契約日']).map(enrichCustomer);

// ---- 契約月ごとの集計 -------------------------------------------
export function monthlySummary(custs, year) {
  const rows = Array.from({ length: 12 }, (_, i) => ({
    month: i + 1, sales: 0, gross: 0, count: 0, add: 0, sub: 0, landing: 0, noCost: 0, notDone: 0,
  }));
  for (const c of custs) {
    if (c._year !== year) continue;
    const r = rows[monthOf(c['契約日']) - 1];
    r.sales += c._sales;
    r.gross += c._gross;
    r.landing += c._landing;
    if (c._add) r.add += 1;
    else if (c._sub) r.sub += 1;
    else r.count += 1;
    if (!c._costEntered) r.noCost += 1;
    if (!c._done) r.notDone += 1;
  }
  return rows;
}
export function sumRows(rows) {
  return rows.reduce((t, r) => {
    for (const k of ['sales', 'gross', 'count', 'add', 'sub', 'landing', 'noCost', 'notDone']) t[k] += r[k];
    return t;
  }, { sales: 0, gross: 0, count: 0, add: 0, sub: 0, landing: 0, noCost: 0, notDone: 0 });
}
export const yearsOfCustomers = (custs) => [...new Set(custs.map((c) => c._year).filter(Boolean))].sort((a, b) => b - a);

// ---- 担当者別の月次(売上・粗利・契約本数) -----------------------
// 売上・粗利は按分: 担当Cのみ→100%、担当Cとアポ(担当A)がいる→C 40% : A 60%、担当Aだけ→A 60%(既存の売上シートと同じ)。
// 契約本数: countBothOnJoint=true(既定・着工粗利タブ等)では、共同担当の案件は二人とも1本と数える(全体は重複なし)。
// countBothOnJoint=false(売上タブ)では、共同担当の案件は担当Aだけに1本を入れる(担当Cには入れない)。担当Cだけの案件は従来通り担当Cに入る。
// どちらも追加・下請けは本数に数えない。
// actualIfDone=true(着工粗利タブ)では、完工済み(_done)の案件は契約時の予想粗利(_gross)の代わりに、
// 実際の着地利益(_landing・円)を万円に直したものを使う。未完工の案件は経費が未確定なので従来通り予想粗利のまま。
export const NO_PERSON = '(担当なし)';
// 月次集計で使う粗利: actualIfDone=trueかつ完工済みなら実際の利益(_landing・万円)、それ以外は予想粗利(_gross)のまま。
const monthlyGross = (c, actualIfDone) => (actualIfDone && c._done ? c._landing / 10000 : c._gross);
export function personMonthly(custs, year, by = '契約日', { countBothOnJoint = true, actualIfDone = false } = {}) {
  const blank = () => ({ sales: 0, gross: 0, count: 0 });
  const rows = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, all: blank(), by: {} }));
  const total = { all: blank(), by: {} };
  const totals = new Map();
  const put = (bucket, name, sales, gross, count) => {
    const b = (bucket.by[name] ||= blank());
    b.sales += sales; b.gross += gross; b.count += count;
  };
  for (const c of custs) {
    if (!c[by] || yearOf(c[by]) !== year) continue;
    const C = c['担当C'] || '', A = c['担当A'] || '';
    const shares = [];
    if (C && A) shares.push([C, 0.4], [A, 0.6]);
    else if (A) shares.push([A, 0.6]); // クロ(担当C)が空: アポの60%分だけ。残り40%は全体にだけ入る(既存の売上シートと同じ)
    else shares.push([C || NO_PERSON, 1]);
    const r = rows[monthOf(c[by]) - 1];
    const n = c._count ? 1 : 0;
    const g = monthlyGross(c, actualIfDone); // 完工済みは実際の利益、未完工は予想粗利のまま
    r.all.sales += c._sales; r.all.gross += g; r.all.count += n;
    total.all.sales += c._sales; total.all.gross += g; total.all.count += n;
    // 本数の割り当て先: countBothOnJoint=falseかつ担当C・担当Aの両方がいる案件は、担当Aだけに本数を入れる
    const countOnlyTo = !countBothOnJoint && C && A ? A : null;
    for (const [name, share] of shares) {
      const cnt = countOnlyTo === null ? n : (name === countOnlyTo ? n : 0);
      put(r, name, c._sales * share, g * share, cnt);
      put(total, name, c._sales * share, g * share, cnt);
      totals.set(name, (totals.get(name) || 0) + c._sales * share);
    }
  }
  const persons = [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
  return { persons, rows, total };
}

// ---- 利益率(媒体グループ × 年) ----------------------------------
// 利益率 = 着地利益の合計 ÷ 税抜売上の合計(既存の「利益率」シートと同じ式)。
// 予想粗利率(手入力の粗利 ÷ 売上)も参考に持つ。年は契約年。
// 媒体の行は追加・下請けを除く。追加・下請けは参考行に分け、「全体」には含める。
// 完工日が入っていない案件は、件数(count)には数えるが利益率の計算(rate)からは外す(onlyDone=true)。
export function profitByMedia(custs, { onlyDone = true } = {}) {
  const years = yearsOfCustomers(custs).sort((a, b) => a - b);
  const cell = (list, countAll = false) => {
    const rated = onlyDone ? list.filter((c) => c._done) : list; // 利益率の計算に使う案件
    const taxEx = rated.reduce((s, c) => s + c._taxEx, 0);
    const landing = rated.reduce((s, c) => s + c._landing, 0);
    const sales = rated.reduce((s, c) => s + c._sales, 0);
    const gross = rated.reduce((s, c) => s + c._gross, 0);
    const counted = countAll ? list : list.filter((c) => c._count);
    return {
      count: counted.length,
      doneCount: countAll ? rated.length : rated.filter((c) => c._count).length,
      sales, taxEx, landing, gross,
      rate: taxEx ? landing / taxEx : null,
      grossRate: sales ? gross / sales : null,
    };
  };
  const build = (label, list, countAll = false) => {
    const byYear = {};
    for (const y of years) byYear[y] = cell(list.filter((c) => c._year === y), countAll);
    return { group: label, byYear, total: cell(list, countAll) };
  };
  const main = custs.filter((c) => c._count);
  const groups = [...new Set(main.map((c) => c._group))];
  const rows = groups.map((g) => build(g, main.filter((c) => c._group === g))).sort((a, b) => b.total.count - a.total.count || b.total.sales - a.total.sales);
  const extra = [];
  const adds = custs.filter((c) => c._add);
  const subs = custs.filter((c) => c._sub && !c._add);
  if (adds.length) extra.push(build('追加工事', adds, true));
  if (subs.length) extra.push(build('下請け(MIRAI)', subs, true));
  return { years, rows, extra, all: build('全体', custs) };
}
// 担当者ごとの利益率: その人がクロ(担当C)かアポ(担当A)の案件を、売上の按分と同じ割合(C40%:A60%、Aだけ60%、Cだけ100%)で数字に入れる。
// 件数は共同担当でも1件と数える。割合は分子・分母に同じ重みが掛かるので、その人の加重平均になる。
export function forPerson(custs, person) {
  const out = [];
  for (const c of custs) {
    const C = c['担当C'] || '', A = c['担当A'] || '';
    let w = 0;
    if (C === person) w = A ? 0.4 : 1;
    else if (A === person) w = 0.6;
    if (!w) continue;
    out.push({ ...c, _sales: c._sales * w, _gross: c._gross * w, _taxEx: c._taxEx * w, _landing: c._landing * w, _costs: c._costs * w });
  }
  return out;
}
// 今いる担当者: 最新の契約年に契約(担当C・担当A)がある人。設定シートの「現役の担当」にカンマ区切りで書けば、その名前を優先
export function activePersons(data, custs) {
  const set = settingValue(data, '現役の担当').split(/[,、，\s]+/).filter(Boolean);
  if (set.length) return set;
  const y = Math.max(0, ...custs.map((c) => c._year || 0));
  const m = new Map();
  for (const c of custs) {
    if (c._year !== y) continue;
    for (const p of [c['担当C'], c['担当A']]) if (p) m.set(p, (m.get(p) || 0) + c._sales);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([p]) => p);
}
// 利益率のタブに出す担当者: 最新の契約年に契約がある人(設定シートの「利益率のタブ」にカンマ区切りで書けば、その名前を優先)
export function profitPersons(data, custs) {
  const set = settingValue(data, '利益率のタブ').split(/[,、，\s]+/).filter(Boolean);
  if (set.length) return set;
  const y = Math.max(0, ...custs.map((c) => c._year || 0));
  const m = new Map();
  for (const c of custs) {
    if (c._year !== y) continue;
    for (const p of [c['担当C'], c['担当A']]) if (p) m.set(p, (m.get(p) || 0) + 1);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([p]) => p);
}
// 前の年との差(ポイント)。前の年に件数が無ければ null
export function trend(byYear, years, y) {
  const i = years.indexOf(y);
  if (i <= 0) return null;
  const a = byYear[years[i - 1]];
  if (!a || a.count === 0) return null;
  const b = byYear[y];
  if (!a || !b || a.rate === null || b.rate === null) return null;
  return (b.rate - a.rate) * 100;
}

// ---- 成約率 -----------------------------------------------------
// 成約率 = 成約 ÷ (成約 + 不成約)。年は反響日の年(訪販は反響日・現調日がないので見積日の年)。person が空なら全体。
const leadDate = (l) => l['反響日'] || l['見積日'] || l['現調日'] || null;
export function closingTable(leads, { year = null, person = '' } = {}) {
  const pool = leads.filter((l) => leadDate(l) && (!year || yearOf(leadDate(l)) === year) && (!person || l['担当'] === person));
  const tally = (list) => {
    const win = list.filter((l) => l['結果'] === '成約').length;
    const lose = list.filter((l) => l['結果'] === '不成約').length;
    const pending = list.length - win - lose;
    return { leads: list.length, win, lose, pending, rate: win + lose ? win / (win + lose) : null };
  };
  const order = ['自社', '訪販', 'ポータル'];
  const sections = order.map((sec) => {
    const inSec = pool.filter((l) => l['区分'] === sec);
    const medias = [...new Set(inSec.map((l) => l['媒体'] || '(不明)'))];
    const rows = medias
      .map((m) => ({ media: m, ...tally(inSec.filter((l) => (l['媒体'] || '(不明)') === m)) }))
      .sort((a, b) => b.leads - a.leads);
    return { section: sec, total: tally(inSec), rows };
  }).filter((s) => s.total.leads > 0);
  return { total: tally(pool), sections };
}
export const leadYears = (leads) => [...new Set(leads.map((l) => yearOf(leadDate(l))).filter(Boolean))].sort((a, b) => b - a);
export const leadPersons = (leads) => {
  const m = new Map();
  for (const l of leads) if (l['担当']) m.set(l['担当'], (m.get(l['担当']) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([p]) => p);
};

// ---- 案件: 反響のうち「連絡つかず」「成約」「不成約」以外(まだ残っている案件) ----
export const DEALS_EXCLUDE = ['連絡つかず', '成約', '不成約'];
export function dealsList(leads, { section = '', region = '', person = '', today = todayStr() } = {}) {
  const q = String(region || '').trim();
  const pool = (leads || []).filter((l) => {
    const res = l['結果'] || '';
    if (DEALS_EXCLUDE.includes(res)) return false;
    if (section && l['区分'] !== section) return false;
    if (person && l['担当'] !== person) return false;
    if (q && !String(l['地域'] || '').includes(q)) return false;
    return true;
  });
  const t = utc(today);
  return pool.map((l) => ({
    name: l['邸名'] || '',
    section: l['区分'] || '',
    media: l['媒体'] || '',
    person: l['担当'] || '',
    result: l['結果'] || '(結果待ち)',
    date: leadDate(l),
    region: l['地域'] || '',
  })).sort((a, b) => {
    const da = a.date ? Math.abs(utc(a.date) - t) : Infinity;
    const db = b.date ? Math.abs(utc(b.date) - t) : Infinity;
    return da - db;
  });
}
export function dealsCounts(leads) {
  const base = { 自社: 0, ポータル: 0, 訪販: 0 };
  for (const l of leads || []) {
    const res = l['結果'] || '';
    if (DEALS_EXCLUDE.includes(res)) continue;
    if (l['区分'] in base) base[l['区分']]++;
  }
  return base;
}
// 担当ごとの件数(タブの( )用)。担当が空の反響は数えない
export function dealsPersonCounts(leads) {
  const m = {};
  for (const l of leads || []) {
    const res = l['結果'] || '';
    if (DEALS_EXCLUDE.includes(res)) continue;
    const p = l['担当'];
    if (!p) continue;
    m[p] = (m[p] || 0) + 1;
  }
  return m;
}

// ---- アラート: アフターメンテ / 案件 ---------------------------------
// 完工日の 1年後 / 5年後 / 10年後 が点検の予定日(1件の案件に3回)。
// 実施日は顧客の行の「メンテ1年」「メンテ5年」「メンテ10年」列に入れる。
export const MAINT_KINDS = ['1年', '5年', '10年'];
export const maintCol = (kind) => `メンテ${kind}`;
const pad = (n) => String(n).padStart(2, '0');
export function addMonths(dateStr, n) {
  const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  const idx = y * 12 + (m - 1) + n;
  const ty = Math.floor(idx / 12), tm = (idx % 12) + 1;
  const last = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
  return `${ty}-${pad(tm)}-${pad(Math.min(d, last))}`;
}
export const dueDate = (doneDate, kind) => addMonths(doneDate, kind === '1年' ? 12 : kind === '5年' ? 60 : 120);
const utc = (d) => { const [y, m, dd] = String(d).slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, dd); };
export const daysBetween = (a, b) => Math.round((utc(b) - utc(a)) / 86400000); // a→b の日数
export const todayStr = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// Googleマップのルート案内(目的地=住所)。スマホではマップアプリが開く
export const mapHref = (address) => `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${encodeURIComponent(address)}`;

// 住所をGoogleマップで開く(その場所を表示)。ルート案内は上の mapHref
export const placeHref = (address) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

export function settingValue(data, key) {
  const row = (data['設定'] || []).find((r) => r['項目'] === key);
  const v = row ? row['値(入力)'] : null;
  return v === null || v === undefined || v === '' ? '' : String(v);
}
const settingNum = (data, key, fallback) => { const n = Number(settingValue(data, key)); return Number.isFinite(n) && settingValue(data, key) !== '' ? n : fallback; };

// メンテ: 案件(顧客)ごとに1行。いちばん先の期限超過(なければ予告)の点検を代表にして、3回分の進み具合(steps)も持つ。
export function buildMaintAlerts(data, custs, today, { soonDays = 30 } = {}) {
  const since = settingValue(data, 'メンテ確認の開始日').slice(0, 10);
  const urgent = [], notice = [];
  for (const c of custs) {
    if (c._add || c._sub || !c['完工日']) continue;
    const steps = MAINT_KINDS.map((kind) => {
      const due = dueDate(c['完工日'], kind);
      const doneOn = c[maintCol(kind)] || null;
      const over = daysBetween(due, today); // 正=予定日を過ぎた日数
      let state = 'later';
      if (doneOn) state = 'done';
      else if (since && due < since) state = 'skip';
      else if (over > 0) state = 'overdue';
      else if (-over <= soonDays) state = 'soon';
      return { kind, due, doneOn, state, days: over };
    });
    const base = { custId: c['顧客ID'] || `${c['顧客名']}|${c['契約日']}`, name: String(c['顧客名'] || '').split(/[\s　]/)[0] + '邸', phone: c['電話番号①'] || '', address: c['住所'] || '', finish: c['完工日'], steps };
    const od = steps.filter((x) => x.state === 'overdue');
    if (od.length) urgent.push({ ...base, kind: od[0].kind, due: od[0].due, days: od[0].days, others: od.length - 1 });
    else {
      const sn = steps.find((x) => x.state === 'soon');
      if (sn) notice.push({ ...base, kind: sn.kind, due: sn.due, days: sn.days });
    }
  }
  urgent.sort((a, b) => b.days - a.days);
  notice.sort((a, b) => a.due.localeCompare(b.due));
  return { urgent, notice };
}

// 案件アラート(ポータルの反響のみ。自社は現調時に見積日を決めるので対象外)
//  ・キャンセル忘れ: 紹介日から6日目〜期限(7日)までの間、結果が空欄(何も入力していない)の案件
//  ・見積り忘れ: 現調日から7日たっても見積日が空の案件(結果が成約・不成約のものは除く)
export function buildLeadAlerts(data, today) {
  const win = settingNum(data, '案件アラートの対象期間', 60);
  const cancelDays = settingNum(data, 'ポータルのキャンセル確認日数', 6);
  const deadline = settingNum(data, 'ポータルのキャンセル期限日数', 7);
  const estDays = settingNum(data, '見積り忘れの確認日数', 7);
  const estimate = [], cancel = [];
  // 反響がすでに契約になっているか: IDではなく、同じ苗字で、反響日以後に契約した顧客がいるかで見る
  const sur = (t) => String(t || '').replace(/邸$|様$/, '').split(/[\s　]/)[0];
  const contracts = new Map();
  for (const c of data['顧客'] || []) {
    const k = sur(c['顧客名']); if (!k || !c['契約日']) continue;
    if (!contracts.has(k)) contracts.set(k, []);
    contracts.get(k).push(c['契約日']);
  }
  const converted = (l) => (contracts.get(sur(l['邸名'])) || []).some((d) => d >= l['反響日']);
  for (const l of data['反響'] || []) {
    if (l['区分'] !== 'ポータル') continue;
    const res = l['結果'] || '';
    const base = { id: l['反響ID'] || `${l['邸名']}|${l['反響日']}`, name: String(l['邸名'] || ''), media: l['媒体'] || '', person: l['担当'] || '', result: res };
    if (l['現調日'] && !l['見積日'] && res !== '成約' && res !== '不成約') {
      const d = daysBetween(l['現調日'], today);
      if (d >= estDays && d <= win) estimate.push({ ...base, survey: l['現調日'], days: d });
    }
    if (l['反響日'] && !res && !converted(l)) {
      const d = daysBetween(l['反響日'], today);
      if (d >= cancelDays && d <= deadline) cancel.push({ ...base, referred: l['反響日'], days: d, limit: E_addDays(l['反響日'], deadline), left: deadline - d });
    }
  }
  estimate.sort((a, b) => b.days - a.days);
  cancel.sort((a, b) => b.days - a.days);
  return { estimate, cancel, cancelDays, deadline, estDays, win };
}
const E_addDays = (dateStr, n) => { const t = new Date(utc(dateStr) + n * 86400000); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`; };

// ---- 表示用 -----------------------------------------------------
export const fmtInt = (n) => Math.round(n).toLocaleString('ja-JP');
export const fmtMan = (n, d = 0) => (n === null || n === undefined ? '–' : n.toLocaleString('ja-JP', { minimumFractionDigits: d, maximumFractionDigits: d }));
export const fmtPct = (r, d = 1) => (r === null || r === undefined ? '–' : (r * 100).toFixed(d) + '%');
export const yenToMan = (yen) => yen / 10000;

// ---- 入出金(総未入金・総未出金・案件ごとの残り) ----------------------
// 対象 = 顧客シートで「入金日」が空の案件(工事が終わっていない・入金が済んでいない案件)。
// 入出金シートの「顧客名」は 苗字+邸(同じ苗字の対象が2件あるときだけ サンプル邸(太郎) のように名前つき)。
const splitName = (full) => String(full || '').replace(/　/g, ' ').trim().split(/\s+/);
export function leadingName(full) { // 苗字+邸(すでに邸が付いていればそのまま)
  const first = splitName(full)[0] || '';
  return first ? (first.includes('邸') ? first : first + '邸') : '';
}
// 住所から地域を出す: 「江戸川区東サンプル町5-1-1」→「東サンプル町」(区の後ろ〜最初の数字まで)。区がなければ 県の後ろ(市名から)。
export function regionOf(addr) {
  const a = String(addr || '').trim();
  if (!a) return '';
  let rest;
  if (a.includes('区')) rest = a.slice(a.indexOf('区') + 1);
  else if (a.includes('県') && a.indexOf('県') < 4) rest = a.slice(a.indexOf('県') + 1);
  else rest = a.replace('東京都', '');
  const m = rest.search(/[0-9０-９]/);
  return (m >= 0 ? rest.slice(0, m) : rest).trim();
}
export function cashBook(data) {
  const ledger = (data['入出金'] || []).filter((r) => r['顧客名'] || num(r['金額(円)']));
  const targets = (data['顧客'] || []).filter((c) => c['顧客名'] && !c['入金日']).map((c) => ({ c, key: leadingName(c['顧客名']) }));
  const dup = {};
  targets.forEach((t) => { dup[t.key] = (dup[t.key] || 0) + 1; });
  const cases = targets.map(({ c, key }) => {
    const rest = splitName(c['顧客名']).slice(1).join(' ');
    const name = dup[key] > 1 && rest ? `${key}(${rest})` : key;
    const mine = ledger.filter((r) => r['顧客名'] === name && (!r['日付'] || !c['契約日'] || String(r['日付']) >= String(c['契約日'])));
    const sum = (kind) => mine.filter((r) => r['種別'] === kind).reduce((s, r) => s + num(r['金額(円)']), 0);
    const contract = num(c['契約金額(万円)']) * 10000;
    const ordered = ['足場発注', '職人①発注', '職人②発注', '職人③発注', '職人④発注'].reduce((s, k) => s + num(c[k]), 0);
    const paidIn = sum('入金'), paidOut = sum('出金');
    return {
      name, region: regionOf(c['住所']), contractDate: c['契約日'] || null, start: c['着工日'] || null, done: c['完工日'] || null,
      contract, paidIn, unpaidIn: contract - paidIn, ordered, paidOut, unpaidOut: ordered - paidOut,
      entries: mine,
      settled: contract - paidIn <= 0 && ordered - paidOut <= 0, // 入金も出金も残りなし
    };
  }).sort((a, b) => String(a.contractDate).localeCompare(String(b.contractDate)));
  // 顧客シートにない名前(打ち間違い)を見つける。入金日が入って対象から外れた案件の名前は、間違いではない。
  const known = new Set();
  (data['顧客'] || []).forEach((c) => { const k = leadingName(c['顧客名']); if (k) { known.add(k); const r = splitName(c['顧客名']).slice(1).join(' '); if (r) known.add(`${k}(${r})`); } });
  const unknown = [...new Set(ledger.map((r) => r['顧客名'] || '(顧客名なし)').filter((n) => n === '(顧客名なし)' || !known.has(n)))];
  return {
    cases,
    totalUnpaidIn: cases.reduce((s, c) => s + c.unpaidIn, 0),
    totalUnpaidOut: cases.reduce((s, c) => s + c.unpaidOut, 0),
    ledger, unknown,
  };
}

// ---- インセン ----------------------------------------------------
// インセン = 着地利益 × 歩合率(通常20%、ポータル・リショップ・ヌリカエ・窓口は10%)。
// 配分: 担当C(クロ)と担当A(アポ)がいれば C 40% : A 60%。Cだけなら100%。Aだけなら60%(売上の按分と同じ)。
// 計上月 = 入金日の翌月。予想粗利(手入力)は使わない。「インセン調整」シートの金額はアプリの計算より優先する。
export const INCENTIVE_RATE = 0.2;
export const INCENTIVE_RATE_PORTAL = 0.1;
export const incentiveRate = (c) => (c._group === 'ポータル' || c['集客経路'] === 'ポータル' ? INCENTIVE_RATE_PORTAL : INCENTIVE_RATE);

export function incentiveLines(data, custs) {
  const adj = (data['インセン調整'] || []).filter((r) => r['顧客名'] && String(r['上書きする金額(円)'] ?? '') !== '');
  const lines = [];
  for (const c of custs) {
    if (!c['入金日'] || !c['顧客名']) continue;
    const C = c['担当C'] || '', A = c['担当A'] || '';
    const parts = [];
    if (C && A) parts.push({ who: C, role: 'クロ', share: 0.4 }, { who: A, role: 'アポ', share: 0.6 });
    else if (A) parts.push({ who: A, role: 'アポ', share: 0.6 });
    else if (C) parts.push({ who: C, role: 'クロ', share: 1 });
    if (!parts.length) continue;
    const rate = incentiveRate(c);
    const mine = adj.filter((r) => r['顧客名'] === c['顧客名']);
    const whole = mine.find((r) => !String(r['対象(クロ/アポ)'] || '').trim()); // 対象が空 = 案件全体の金額を上書き
    const base = whole ? num(whole['上書きする金額(円)']) : c._landing * rate; // 配分する前の金額
    for (const p of parts) {
      const own = mine.find((r) => String(r['対象(クロ/アポ)'] || '').trim() === p.role);
      const calc = Math.round(c._landing * rate * p.share);
      const amount = own ? Math.round(num(own['上書きする金額(円)'])) : Math.round(base * p.share);
      const hit = own || whole;
      const warn = [];
      if (!c._costEntered) warn.push('経費が未入力');
      if (!hit && c._landing < 0) warn.push('着地利益がマイナス');
      lines.push({
        person: p.who, role: p.role, share: p.share, rate, name: c['顧客名'], route: c['集客経路'] || '', contractDate: c['契約日'] || '', payDate: c['入金日'],
        month: ymOf(addMonths(c['入金日'], 1)), taxEx: Math.round(c._taxEx), costs: c._costs, landing: Math.round(c._landing),
        calc, amount, adjusted: !!hit, reason: hit ? String(hit['理由'] || '') : '', warn,
      });
    }
  }
  return lines;
}
// インセンの担当者の選択肢: 今いる担当者のうち、設定シートの「インセン対象」(カンマ区切り)があればその人だけ。
// 「インセン対象外の担当」(カンマ区切り)に書いた名前は外す。
export function incentivePersons(data, lines, custs = null, fallbackOnly = []) {
  const list = (k) => settingValue(data, k).split(/[,、，\s]+/).filter(Boolean);
  const skip = new Set(list('インセン対象外の担当'));
  const active = custs ? new Set(activePersons(data, custs)) : null;
  const pick = (only) => {
    const m = new Map();
    for (const l of lines) {
      if (skip.has(l.person)) continue;
      if (only.length ? !only.includes(l.person) : (active && !active.has(l.person))) continue;
      m.set(l.person, (m.get(l.person) || 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([p]) => p);
  };
  const explicit = list('インセン対象'); // 設定シートに書いてあれば、それを必ず優先
  if (explicit.length) return pick(explicit);
  const r = pick(fallbackOnly); // アプリ側の既定(config.js)。該当する人がいなければ、今いる担当者を全員出す
  return r.length || !fallbackOnly.length ? r : pick([]);
}
// 担当者ごとの月別の合計(新しい月が先)
export function incentiveMonths(lines, person) {
  const m = new Map();
  for (const l of lines) {
    if (l.person !== person) continue;
    const x = m.get(l.month) || { month: l.month, count: 0, amount: 0, adjusted: 0 };
    x.count += 1; x.amount += l.amount; if (l.adjusted) x.adjusted += 1;
    m.set(l.month, x);
  }
  return [...m.values()].sort((a, b) => b.month.localeCompare(a.month));
}

// ---- 年間収支 ----------------------------------------------------
// 年別シート(2024・2025…)の升目を、行の見出し(A列・B列)で読む。年によって行の位置が違うため、位置ではなく名前で探す。
//   売上高 / 現場支払 / 入金 / 粗利益 / 固定(項目…) / 変動(項目…) / 合計 / 純利益 / 設備費(項目…) / 合計
// 売上高 = 契約月の合計(顧客シートから自動・税込)。
// 入金・現場支払 = 切替月より前は年別シートの入力値(通帳ベース)、切替月以降は「入出金」シートの日付ベース。切替月が空欄なら全期間、入力値。
// 粗利益 = 入金 − 現場支払。純利益 = 粗利益 − 固定・変動の合計 − 設備費の合計。
// 古い形式の年(合計の行が項目の合計と合わない)は、シートの「純利益」の行の値をそのまま出す。
const monthIndexOf = (grid) => {
  const i = (grid[0] || []).findIndex((v) => String(v).trim() === '1月');
  return i >= 0 ? i : 3;
};
export function annualBook(data, custs, year) {
  const grid = (data['年間収支'] || {})[String(year)];
  if (!Array.isArray(grid) || !grid.length) return null;
  const c0 = monthIndexOf(grid);
  const A = (r) => String((grid[r] || [])[0] ?? '').trim();
  const B = (r) => String((grid[r] || [])[1] ?? '').trim();
  const vals = (r) => Array.from({ length: 12 }, (_, m) => num((grid[r] || [])[c0 + m]));
  const has = (r) => Array.from({ length: 12 }, (_, m) => (grid[r] || [])[c0 + m]).some((v) => v !== null && v !== undefined && v !== '' && num(v) !== 0);
  const rowA = (name) => grid.findIndex((_, r) => r > 0 && A(r) === name);
  const rPaid = rowA('現場支払'), rIn = rowA('入金'), rNet = rowA('純利益'), rCap = rowA('設備費');

  // 固定・変動の項目
  const items = [];
  let group = '', totalRow = -1;
  const startRow = Math.max(rowA('粗利益'), rIn) + 1;
  for (let r = startRow; r < grid.length && r !== rNet; r++) {
    if (A(r) === '固定' || A(r) === '変動') group = A(r);
    if (!group) continue;
    const name = B(r);
    if (name === '合計') { totalRow = r; continue; }
    if (name || has(r)) items.push({ group, name: name || group, values: vals(r) });
  }
  // 設備費の項目
  const capex = [];
  if (rCap >= 0) {
    for (let r = rCap; r < grid.length; r++) {
      if (B(r) === '合計') break;
      const nm = B(r);
      if (nm || has(r)) capex.push({ group: '設備費', name: nm || '設備費', values: vals(r) });
    }
  }
  const sumItems = (list, m) => list.reduce((s, it) => s + it.values[m], 0);
  const sheetTotal = totalRow >= 0 ? vals(totalRow) : null;
  const standard = !!sheetTotal && sheetTotal.every((t, m) => Math.abs(t - sumItems(items, m)) < 2);

  // 売上高(契約月・税込・円)
  const sales = monthlySummary(custs, year).map((r) => r.sales * 10000);
  // 入出金シートの月別
  const ledgerIn = Array(12).fill(0), ledgerOut = Array(12).fill(0);
  for (const r of data['入出金'] || []) {
    const d = String(r['日付'] || '');
    if (!d || Number(d.slice(0, 4)) !== year) continue;
    const m = Number(d.slice(5, 7)) - 1;
    if (r['種別'] === '入金') ledgerIn[m] += num(r['金額(円)']);
    else if (r['種別'] === '出金') ledgerOut[m] += num(r['金額(円)']);
  }
  const switchYm = settingValue(data, '年間収支の切替月').slice(0, 7);
  const typedIn = vals(rIn), typedPaid = vals(rPaid), typedNet = rNet >= 0 ? vals(rNet) : null;
  const pad2 = (n) => String(n).padStart(2, '0');
  const months = Array.from({ length: 12 }, (_, m) => {
    const ym = `${year}-${pad2(m + 1)}`;
    const fromLedger = !!switchYm && ym >= switchYm;
    const income = fromLedger ? ledgerIn[m] : typedIn[m];
    const paid = fromLedger ? ledgerOut[m] : typedPaid[m];
    const gross = income - paid;
    const fixed = sumItems(items.filter((i) => i.group === '固定'), m);
    const variable = sumItems(items.filter((i) => i.group === '変動'), m);
    const cap = sumItems(capex, m);
    const net = standard || !typedNet ? gross - fixed - variable - cap : typedNet[m];
    return { month: m + 1, ym, fromLedger, sales: sales[m], income, paid, gross, fixed, variable, cap, net };
  });
  const total = (key, upto = 12) => months.slice(0, upto).reduce((s, x) => s + x[key], 0);
  return { year, months, items, capex, standard, switchYm, total };
}

// ---- 経費の見直し(何にいくら使ったか / 月ごとの上がり下がり) -----------------
// 今年が途中のとき、今月はまだ途中なので「終わった月」(1月〜先月)で比べる。1月だけは今月を使う。
export function completedMonths(year, today = todayStr()) {
  const ty = Number(today.slice(0, 4)), tm = Number(today.slice(5, 7));
  if (year < ty) return 12;
  if (year > ty) return 0;
  return tm > 1 ? tm - 1 : 1;
}
const sumTo = (values, n) => values.slice(0, n).reduce((s, v) => s + v, 0);
// 固定費・変動費の項目ごとに、期間(1月〜through月)の合計・構成比・前年同期との差を出す。
// 前年のシートにその項目の名前がない場合は、比べない(prev・diff は null)。名前が同じなら、固定・変動が前年と違っても同じ項目として比べる。
export function expenseSummary(data, custs, year, through) {
  const cur = annualBook(data, custs, year);
  if (!cur) return null;
  const prev = annualBook(data, custs, year - 1);
  const prevByKey = new Map(), prevByName = new Map();
  if (prev) for (const it of prev.items) {
    const v = sumTo(it.values, through);
    prevByKey.set(`${it.group}|${it.name}`, (prevByKey.get(`${it.group}|${it.name}`) || 0) + v);
    const n = prevByName.get(it.name) || { sum: 0, groups: new Set() };
    n.sum += v; n.groups.add(it.group); prevByName.set(it.name, n);
  }
  const curNames = new Map();
  cur.items.forEach((it) => curNames.set(it.name, (curNames.get(it.name) || 0) + 1));
  const rows = cur.items.map((it) => {
    const key = `${it.group}|${it.name}`;
    let prevVal = null;
    if (prevByKey.has(key)) prevVal = prevByKey.get(key);
    else if (curNames.get(it.name) === 1 && prevByName.has(it.name) && prevByName.get(it.name).groups.size === 1) prevVal = prevByName.get(it.name).sum; // 固定↔変動を移した項目
    const total = sumTo(it.values, through);
    return { group: it.group, name: it.name, total, prev: prevVal, values: it.values, diff: prevVal === null ? null : total - prevVal };
  }).filter((r) => r.total !== 0);
  const total = rows.reduce((s, r) => s + r.total, 0);
  rows.forEach((r) => { r.share = total ? r.total / total : null; });
  const by = (g) => rows.filter((r) => r.group === g).reduce((s, r) => s + r.total, 0);
  const comparable = rows.filter((r) => r.prev !== null);
  return {
    year, through, hasPrev: !!prev, rows, total, fixed: by('固定'), variable: by('変動'),
    // 前年にもあった項目だけの、今年と前年の合計(合計の比較に使う)
    cmpTotal: comparable.reduce((s, r) => s + r.total, 0), cmpPrev: comparable.reduce((s, r) => s + r.prev, 0), newCount: rows.length - comparable.length,
  };
}
// 1つの項目(名前で探す。固定・変動の両方にあれば合算)の月別・平均・多い月/少ない月・前年の平均
export function expenseSeries(data, custs, year, name, through) {
  const cur = annualBook(data, custs, year);
  if (!cur) return null;
  const pick = (b) => (b ? b.items.filter((i) => i.name === name).reduce((v, it) => v.map((x, m) => x + it.values[m]), Array(12).fill(0)) : null);
  const values = pick(cur);
  const prevBook = annualBook(data, custs, year - 1);
  const prevValues = prevBook && prevBook.items.some((i) => i.name === name) ? pick(prevBook) : null;
  const n = Math.max(1, through);
  const span = values.slice(0, n);
  let max = { month: 1, value: -Infinity }, min = { month: 1, value: Infinity };
  span.forEach((v, i) => { if (v > max.value) max = { month: i + 1, value: v }; if (v < min.value) min = { month: i + 1, value: v }; });
  const avg = span.reduce((s, v) => s + v, 0) / n;
  const prevAvg = prevValues ? prevValues.reduce((s, v) => s + v, 0) / 12 : null;
  return { name, values, prevValues, through: n, avg, max, min, prevAvg, total: sumTo(values, n) };
}
// 項目の名前の一覧(選択肢用)
export const expenseNames = (data, custs, year) => {
  const b = annualBook(data, custs, year);
  return b ? [...new Set(b.items.filter((i) => i.values.some((v) => Math.abs(v) > 0.5)).map((i) => i.name))] : [];
};

// ---- 着工 ---------------------------------------------------------
// 着工月ごとの粗利は personMonthly(custs, 年, '着工日') で出す。ここでは「まだ着工していない契約」を拾う。
//   scheduled = 着工日が今日より後(着工予定)、none = 着工日が入っていない契約
export function startBacklog(custs, today = todayStr()) {
  const row = (c) => ({ name: c['顧客名'], contractDate: c['契約日'], startDate: c['着工日'] || null, sales: c._sales, gross: c._gross, add: c._add, sub: c._sub });
  const scheduled = custs.filter((c) => c['着工日'] && String(c['着工日']).slice(0, 10) > today).map(row).sort((a, b) => a.startDate.localeCompare(b.startDate));
  const none = custs.filter((c) => !c['着工日']).map(row).sort((a, b) => a.contractDate.localeCompare(b.contractDate));
  const sum = (list, k) => list.reduce((t, r) => t + r[k], 0);
  return { scheduled, none, scheduledSales: sum(scheduled, 'sales'), scheduledGross: sum(scheduled, 'gross'), noneSales: sum(none, 'sales'), noneGross: sum(none, 'gross') };
}
export const startYears = (custs) => [...new Set(custs.map((c) => yearOf(c['着工日'])).filter(Boolean))].sort((a, b) => b - a);

// 着工粗利タブのドリルダウン: 指定した年月に着工した案件の一覧(邸名・担当・売上・粗利)。着工日の早い順。
// 粗利は personMonthly の actualIfDone と同じ考え方(完工済みは実際の利益、未完工は予想粗利)。
export function startMonthCustomers(custs, year, month, { actualIfDone = true } = {}) {
  return custs.filter((c) => c['着工日'] && yearOf(c['着工日']) === year && monthOf(c['着工日']) === month)
    .map((c) => ({
      name: c['顧客名'],
      add: c._add,
      sub: c._sub,
      person: [c['担当C'], c['担当A']].filter(Boolean).join('・') || null,
      startDate: c['着工日'],
      sales: c._sales,
      gross: monthlyGross(c, actualIfDone),
    }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.name.localeCompare(b.name));
}


// ---- 売上ボード(年ごとの 担当 × 月。前のマスターシートと同じ見た目用) ----------------
// PH(パーヘッド)= 年間合計 ÷ 月数。月数は、その年の1月(その担当が入った月がそれより後ならその月)から
// 今月まで(過ぎた年は12月まで)。担当の開始月は、いちばん古い契約の月。設定シートの「担当の開始月」に
// 「塩野=2024-08,…」のように書けば、その月から数える。全体は、会社でいちばん古い契約の月から。
const idxOf = (ym) => { const [y, m] = String(ym).slice(0, 7).split('-').map(Number); return y * 12 + (m - 1); };
export function salesBoard(data, custs, year, { today = todayStr(), persons = null } = {}) {
  const names = persons || activePersons(data, custs);
  // 売上タブの契約本数は、担当Cと担当Aの両方がいる案件は担当Aだけに1本を入れる(countBothOnJoint:false)
  const pm = personMonthly(custs, year, '契約日', { countBothOnJoint: false });
  const nowY = Number(today.slice(0, 4)), nowM = Number(today.slice(5, 7));
  const endM = year < nowY ? 12 : year === nowY ? nowM : 0;
  const blank = { sales: 0, gross: 0, count: 0 };
  const startSet = new Map();
  for (const part of settingValue(data, '担当の開始月').split(/[,、，\s]+/)) {
    const [n, ym] = part.split(/[=＝:：]/);
    if (n && /^\d{4}-\d{1,2}$/.test(ym || '')) startSet.set(n, idxOf(ym.replace(/-(\d)$/, '-0$1')));
  }
  const firstIdx = (pred) => custs.filter((c) => c['契約日'] && pred(c)).reduce((m, c) => Math.min(m, idxOf(c['契約日'])), Infinity);
  const blocks = [...names, null].map((name) => {
    const get = (r) => (name === null ? r.all : r.by[name]) || blank;
    let cumS = 0, cumC = 0;
    const months = pm.rows.map((r) => {
      const x = get(r);
      const future = r.month > endM;
      if (!future) { cumS += x.sales; cumC += x.count; }
      return { month: r.month, sales: x.sales, gross: x.gross, count: x.count, future, cumSales: future ? null : cumS, cumCount: future ? null : cumC };
    });
    const total = (name === null ? pm.total.all : pm.total.by[name]) || blank;
    const start = startSet.get(name) ?? (name === null ? firstIdx(() => true) : firstIdx((c) => c['担当C'] === name || c['担当A'] === name));
    const startM = !Number.isFinite(start) ? 13 : Math.floor(start / 12) < year ? 1 : Math.floor(start / 12) === year ? (start % 12) + 1 : 13;
    const n = Math.max(0, endM - startM + 1);
    return { name, label: name === null ? '全体' : name, months, total, ph: n ? { sales: total.sales / n, gross: total.gross / n, count: total.count / n, months: n } : null };
  });
  return { year, endM, blocks, hidden: pm.persons.filter((p) => !names.includes(p) && p !== NO_PERSON) };
}

// ---- 黒字赤字(営業担当ごとの収支) --------------------------------------------
// 「【引き継ぎ】営業担当ごとの収支（赤字／黒字）を社内システムに表示する計算ルール」(2026/10/24)のとおり。
// 取り分の粗利 = 粗利(万円) × 取り分の割合(担当C・担当Aの入り方で100%/40%/60%)。
// 歩合・固定給があるのは塩野だけ。紹介料はポータル管理「ポータル」シートの行数 × 2万円。
// さらに全員、年間収支シートから計算した「一人頭の経費按分」を差し引く。佳人はこれに加えて、
// 役員報酬(年間収支シートの実額)も差し引く。
// 一人頭の経費按分 = (その年の総経費(固定+変動の合計) − 人件費(役員報酬+人件費の2項目の合計)) ÷ 稼働人数(設定シート)。
// 稼働人数が設定されていない年は按分なし(0円)。今年はまだ終わっていない月を除く(completedMonths)。
// 着地(黒字/赤字) = 取り分の粗利 − (歩合+固定給+紹介料) − 一人頭の経費按分 − (佳人のみ)役員報酬の実額。
// 年ごとの集計は契約日の年(固定給・紹介料はそれぞれ対象月・反響日の年)。スプレッドシートは読むだけで、書き換えない。
export const PL_PERSONS = ['塩野', '佳人'];
export const PL_PORTAL_MEDIA = ['ヌリカエ', '窓口', 'リショップ', 'ぬりマッチ', 'プレマスタイル'];
export const isPlPortal = (c) => PL_PORTAL_MEDIA.includes(c['集客経路']);
export const PL_FIXED_PERSON = '塩野'; // 歩合・固定給があるのはこの人だけ
export const PL_FIXED_SALARY_PER_MONTH = 30; // 万円
export const PL_FIXED_SALARY_START = '2024-10'; // この月から数える(今月も1か月として数える)
export const PL_REFERRAL_FEE_PER_LEAD = 2; // 万円(ポータル管理「ポータル」シートの行数 × これ)
export const PL_RATE_PORTAL = 0.1, PL_RATE_OTHER = 0.2; // 歩合率(塩野のみ)
export const PL_DIRECTOR_COMP_PERSON = '佳人'; // 役員報酬(年間収支シートの実額)を直接差し引く対象

// 年間収支シートの指定した名前の項目(固定・変動どちらにあってもよい。同名が複数あれば合算)の、
// 1月〜through月の合計(万円・絶対値)。経費のマイナス/プラスの入れ方が年によって違うため絶対値にする。
function annualItemAbsMan(data, custs, year, name, through = 12) {
  const book = annualBook(data, custs, year);
  if (!book) return 0;
  const yen = book.items.filter((it) => it.name === name).reduce((s, it) => s + sumTo(it.values, through), 0);
  return Math.abs(yen) / 10000;
}
// その年の総経費(万円・絶対値) = 固定+変動の合計(シートの「合計」行と同じ)
function annualTotalExpenseMan(data, custs, year, through = 12) {
  const book = annualBook(data, custs, year);
  if (!book) return 0;
  return Math.abs(book.total('fixed', through) + book.total('variable', through)) / 10000;
}
// その年の人件費(万円) = 役員報酬+人件費(2つの項目名の合計)
function annualPersonnelCostMan(data, custs, year, through = 12) {
  return annualItemAbsMan(data, custs, year, '役員報酬', through) + annualItemAbsMan(data, custs, year, '人件費', through);
}
// 稼働人数(設定シートの「稼働人数」。「2024=2.5,2025=2.5,2026=2」のように書く)。その年の値が無ければnull(按分なし)
export function activeHeadcount(data, year) {
  const raw = settingValue(data, '稼働人数');
  for (const part of raw.split(/[,、，\s]+/)) {
    if (!part) continue;
    const [y, n] = part.split(/[=＝:：]/);
    const num = Number(n);
    if (Number(y) === year && Number.isFinite(num) && num > 0) return num;
  }
  return null;
}
// 一人頭の経費按分(万円) = (総経費−人件費)÷稼働人数。稼働人数が設定されていない年は0(按分なし)
function overheadPerHeadMan(data, custs, year, through = 12) {
  const headcount = activeHeadcount(data, year);
  if (!headcount) return 0;
  return (annualTotalExpenseMan(data, custs, year, through) - annualPersonnelCostMan(data, custs, year, through)) / headcount;
}

// 対象者Xの、その案件の粗利のうち数える割合
export function plShare(c, person) {
  const C = c['担当C'] || '', A = c['担当A'] || '';
  if (C === person) return A ? 0.4 : 1;
  if (A === person) return 0.6;
  return 0;
}
// 固定給の対象月数(年ごと)。開始月(2024-10)より前の年は0、開始年は開始月〜12月、今年は1月〜今月、それ以外は1〜12月。
export function plFixedSalaryMonths(year, today = todayStr()) {
  const [sy, sm] = PL_FIXED_SALARY_START.split('-').map(Number);
  const nowY = Number(today.slice(0, 4)), nowM = Number(today.slice(5, 7));
  if (year < sy || year > nowY) return 0;
  const from = year === sy ? sm : 1;
  const to = year === nowY ? nowM : 12;
  return Math.max(0, to - from + 1);
}
// ポータル管理「ポータル」シートの行(= 反響のうち区分がポータルの行)。反響日が今日以前のものだけ数える。
export function plPortalLeads(data, today = todayStr()) {
  return (data['反響'] || []).filter((l) => l['区分'] === 'ポータル' && l['反響日'] && l['反響日'] <= today);
}
// 対象者Xの、ある年(nullなら年を問わない=累計)の収支
export function plPersonYear(data, custs, portalLeads, person, year, today = todayStr()) {
  const rows = custs.filter((c) => c['契約日'] && c['契約日'] <= today && (year === null || c._year === year) && plShare(c, person) > 0);
  const take = (c) => c._gross * plShare(c, person);
  const portalRows = rows.filter((c) => isPlPortal(c));
  const otherRows = rows.filter((c) => !isPlPortal(c));
  const sum = (list) => list.reduce((s, c) => s + take(c), 0);
  const gross = sum(rows), grossPortal = sum(portalRows), grossOther = sum(otherRows);
  const isFixed = person === PL_FIXED_PERSON;
  const commission = isFixed ? grossPortal * PL_RATE_PORTAL + grossOther * PL_RATE_OTHER : 0;
  const yearsForTotal = () => [...new Set(custs.filter((c) => plShare(c, person) > 0).map((c) => c._year).filter(Boolean))];
  const months = !isFixed ? 0 : year === null ? yearsForTotal().reduce((s, y) => s + plFixedSalaryMonths(y, today), 0) : plFixedSalaryMonths(year, today);
  const fixedSalary = isFixed ? months * PL_FIXED_SALARY_PER_MONTH : 0;
  const leads = portalLeads.filter((l) => l['担当'] === person && (year === null || yearOf(l['反響日']) === year));
  const leadCount = leads.length, referral = leadCount * PL_REFERRAL_FEE_PER_LEAD;
  const isDirector = person === PL_DIRECTOR_COMP_PERSON;
  const overhead = year === null
    ? yearsForTotal().reduce((s, y) => s + overheadPerHeadMan(data, custs, y, completedMonths(y, today)), 0)
    : overheadPerHeadMan(data, custs, year, completedMonths(year, today));
  const directorComp = !isDirector ? 0
    : year === null
      ? yearsForTotal().reduce((s, y) => s + annualItemAbsMan(data, custs, y, '役員報酬', completedMonths(y, today)), 0)
      : annualItemAbsMan(data, custs, year, '役員報酬', completedMonths(year, today));
  const landing = gross - commission - fixedSalary - referral - overhead - directorComp;
  const unDone = rows.filter((c) => !c._done).length;
  return { year, count: rows.length, unDone, gross, grossPortal, grossOther, commission, fixedSalary, months, leadCount, referral, overhead, directorComp, landing };
}
// 対象者が1件でも関わった契約年の一覧(古い順)
export function plPersonYears(custs, person) {
  return [...new Set(custs.filter((c) => plShare(c, person) > 0).map((c) => c._year).filter(Boolean))].sort((a, b) => a - b);
}
// 対象者Xの、年ごとの行+合計行
export function plPersonReport(data, custs, person, today = todayStr()) {
  const portalLeads = plPortalLeads(data, today);
  const years = plPersonYears(custs, person);
  const rows = years.map((y) => plPersonYear(data, custs, portalLeads, person, y, today));
  const total = plPersonYear(data, custs, portalLeads, person, null, today);
  return { person, years, rows, total };
}
export function plAllPersonReports(data, custs, persons = PL_PERSONS, today = todayStr()) {
  return persons.map((p) => plPersonReport(data, custs, p, today));
}

// ---- ポータル: 何社紹介の何番手が決まりやすいか ------------------------------------
// 反響(区分=ポータル)の「紹介数」(何社に紹介されたか)と「番手」(何番目に見積りを出したか)を数字で読み、
// 結果が 成約/不成約 のものから 番手×紹介数 の成約率を出す(結果待ちは分母に入れない)。
const digit = (v) => { const m = String(v ?? '').match(/\d+/); return m ? Number(m[0]) : null; };
export function portalSlots(leads, { year = null, person = '' } = {}) {
  const pool = leads.filter((l) => l['区分'] === 'ポータル' && leadDate(l) && (!year || yearOf(leadDate(l)) === year) && (!person || l['担当'] === person));
  const rows = [];
  let missing = 0;
  for (const l of pool) {
    const n = digit(l['紹介数']), k = digit(l['番手']);
    if (n === null && k === null) { missing++; continue; }
    rows.push({ n, k, win: l['結果'] === '成約', lose: l['結果'] === '不成約' });
  }
  const tally = (list) => {
    const win = list.filter((r) => r.win).length, lose = list.filter((r) => r.lose).length;
    return { win, lose, total: list.length, pending: list.length - win - lose, rate: win + lose ? win / (win + lose) : null };
  };
  const uniq = (key) => [...new Set(rows.map((r) => r[key]).filter((v) => v !== null))].sort((a, b) => a - b);
  const counts = uniq('n'), ranks = uniq('k');
  const cell = (n, k) => tally(rows.filter((r) => (n === undefined || r.n === n) && (k === undefined || r.k === k)));
  return {
    counts, ranks, entered: rows.length, missing, all: tally(rows),
    grid: ranks.map((k) => ({ rank: k, cells: counts.map((n) => cell(n, k)), total: cell(undefined, k) })),
    byCount: counts.map((n) => ({ n, ...cell(n, undefined) })),
  };
}


// ---- 割合(集客経路ごとの契約件数・売上・利益・利益率) ----------------------------------
// 追加工事と下請け(MIRAI)は集客ではないので入れない。year=null は累計。
// 利益 = 着地利益(税抜売上 − 実際の経費)、利益率 = 利益 ÷ 税抜売上。どちらも完工日が入っている案件だけで計算する(経費が確定していないため)。
// by='route' は集客経路そのまま、by='group' は媒体グループ(訪問・ポータル・チラシ…)にまとめる。
export function routeShare(custs, { year = null, by = 'route' } = {}) {
  const pool = custs.filter((c) => c._count && c['契約日'] && (!year || c._year === year));
  const m = new Map();
  const blank = (name) => ({ name, count: 0, sales: 0, doneCount: 0, taxEx: 0, landing: 0 });
  const add = (x, c) => {
    x.count += 1; x.sales += c._sales;
    if (c._done) { x.doneCount += 1; x.taxEx += c._taxEx; x.landing += c._landing; }
  };
  const total = blank('合計');
  for (const c of pool) {
    const key = by === 'group' ? mediaGroup(c['集客経路']) : (String(c['集客経路'] || '').trim() || '(不明)');
    if (!m.has(key)) m.set(key, blank(key));
    add(m.get(key), c); add(total, c);
  }
  const fin = (x, all) => ({ ...x, profit: x.landing / 10000, rate: x.taxEx ? x.landing / x.taxEx : null, shareCount: all.count ? x.count / all.count : 0, shareSales: all.sales ? x.sales / all.sales : 0 });
  const rows = [...m.values()].sort((a, b) => b.count - a.count || b.sales - a.sales).map((r) => fin(r, total));
  return { rows, total: fin(total, total) };
}


// ---- 施工地図(住所を 区市 → 町名 → 丁目 に分けて、邸ごとに完工したかを見る) ---------------
// 住所の書き方: 「江戸川区東小岩3-12-4」「東京都江戸川区南篠崎町4丁目15-10」など。全角の数字・ハイフンも読む。
const PREF = /^(北海道|東京都|(?:京都|大阪)府|[^\d\s]{2,3}県)/;
export function parseAddress(addr) {
  let t = String(addr || '').normalize('NFKC').replace(/[\s　]/g, '').replace(/[‐‑–—−ー]/g, '-');
  t = t.replace(PREF, '');
  const cm = t.match(/^(.+?[区市])(.*)$/);
  if (!cm) return { city: '', town: '', chome: null, key: t };
  const rest = cm[2];
  const tm = rest.match(/^([^\d]+?)(\d+)(丁目|-|$|番|号)?/);
  const town = tm ? tm[1] : rest.replace(/\d.*$/, '');
  // 「西小松川町28-3」のように町名の次が番地のときは丁目ではない(丁目は9まで。「丁目」と書いてあればそのまま)
  const chome = tm && (tm[3] === '丁目' || Number(tm[2]) <= 9) ? Number(tm[2]) : null;
  return { city: cm[1], town, chome, key: cm[1] + rest };
}
const surname = (name) => String(name || '').normalize('NFKC').replace(/邸追?$/, '').split(/[\s　]+/)[0];
// 施工地図の1件 = 1つの邸(住所)。追加工事は同じ住所・同じ名前の邸にまとめる(重複して出さない)。下請け(MIRAI)は出さない。
// 完工(done) = その邸のすべての工事に完工日が入っている(追加工事の完工日が空欄なら未完工)。
export function mapHouses(custs) {
  const houses = [];
  const byKey = new Map();
  const list = custs.filter((c) => !c._sub && c['住所']).sort((a, b) => Number(a._add) - Number(b._add) || String(a['契約日']).localeCompare(String(b['契約日'])));
  for (const c of list) {
    const a = parseAddress(c['住所']);
    const name = surname(c['顧客名']);
    let hs = byKey.get(a.key + '|' + name) || byKey.get(a.key);
    if (c._add && !hs) hs = houses.find((x) => x.name === name && x.city === a.city);
    if (!hs) {
      hs = { name, label: `${name}邸`, city: a.city, town: a.town, chome: a.chome, address: String(c['住所']), members: [], done: true, startDate: null, doneDate: null, hasAdd: false };
      houses.push(hs); byKey.set(a.key + '|' + name, hs); if (!byKey.has(a.key)) byKey.set(a.key, hs);
    }
    hs.members.push(c);
    if (c._add) hs.hasAdd = true;
    if (!c['完工日']) hs.done = false;
    else if (!hs.doneDate || c['完工日'] > hs.doneDate) hs.doneDate = c['完工日'];
    if (c['着工日'] && (!hs.startDate || c['着工日'] > hs.startDate)) hs.startDate = c['着工日'];
  }
  return houses;
}
export function mapCities(houses) {
  const m = new Map();
  for (const x of houses) if (x.city) m.set(x.city, (m.get(x.city) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([city, count]) => ({ city, count }));
}
// city の邸を 町名ごとのかたまり(地域)にする。onlyOpen=true なら未完工の邸だけ。
export function mapBlocks(houses, { city = '江戸川区', onlyOpen = false } = {}) {
  const pool = houses.filter((x) => x.city === city && (!onlyOpen || !x.done));
  const towns = new Map();
  for (const x of pool) {
    const t = x.town || '(町名なし)';
    if (!towns.has(t)) towns.set(t, new Map());
    const cm = towns.get(t);
    const k = x.chome === null ? 0 : x.chome;
    if (!cm.has(k)) cm.set(k, []);
    cm.get(k).push(x);
  }
  const blocks = [...towns.entries()].map(([town, cm]) => {
    const chomes = [...cm.entries()].sort((a, b) => (a[0] || 99) - (b[0] || 99)).map(([chome, items]) => ({
      chome: chome || null, label: chome ? `${chome}丁目` : '丁目なし', items: items.sort((a, b) => Number(a.done) - Number(b.done) || a.label.localeCompare(b.label, 'ja')),
    }));
    const all = chomes.flatMap((c) => c.items);
    return { town, count: all.length, open: all.filter((x) => !x.done).length, chomes };
  });
  return blocks.sort((a, b) => b.count - a.count || a.town.localeCompare(b.town, 'ja'));
}


// ---- 口コミ(何人に1人が書いてくれるか) -------------------------------------------
// 顧客シートの「口コミ」欄に〇(何か入っていれば。×・なし・- は除く)がある契約。追加工事と下請け(MIRAI)は数えない。
const NOT_REVIEW = /^(×|✕|✗|x|-|ー|なし|無|未)$/i;
export const hasReview = (c) => {
  const v = String(c['口コミ'] ?? '').normalize('NFKC').trim();
  return v !== '' && !NOT_REVIEW.test(v);
};
const reviewTally = (list) => {
  const wrote = list.filter(hasReview).length;
  return { total: list.length, wrote, rate: list.length ? wrote / list.length : null, oneIn: wrote ? list.length / wrote : null };
};
// onlyDone=true なら、完工日が入っている契約だけ(まだ工事中の契約は、頼めていないので外す)
export function reviewStats(custs, { onlyDone = false, persons = null } = {}) {
  const pool = custs.filter((c) => c._count && c['契約日'] && (!onlyDone || c._done));
  const group = (keyFn) => {
    const m = new Map();
    for (const c of pool) for (const k of keyFn(c)) { if (!m.has(k)) m.set(k, []); m.get(k).push(c); }
    return m;
  };
  const rows = (m, sort) => [...m.entries()].map(([name, list]) => ({ name, ...reviewTally(list) })).sort(sort);
  const byYear = rows(group((c) => [c._year]), (a, b) => b.name - a.name);
  const byRoute = rows(group((c) => [String(c['集客経路'] || '').trim() || '(不明)']), (a, b) => b.total - a.total);
  const byPerson = rows(group((c) => [c['担当C'], c['担当A']].filter(Boolean)), (a, b) => b.total - a.total).filter((r) => !persons || persons.includes(r.name));
  return { all: reviewTally(pool), byYear, byRoute, byPerson };
}
// 口コミの契約一覧。filter: 'yes'=〇あり / 'no'=〇なし / 'all'。onlyDone=true なら完工した契約だけ。
// 並びは完工日の新しい順(完工日が空のものは後ろで、契約日の新しい順)。追加・下請けは入れない。
export function reviewList(custs, { filter = 'all', onlyDone = false, today = todayStr() } = {}) {
  return custs
    .filter((c) => c._count && c['契約日'] && (!onlyDone || c._done) && (filter === 'all' || (filter === 'yes') === hasReview(c)))
    .sort((a, b) => String(b['完工日'] || '').localeCompare(String(a['完工日'] || '')) || String(b['契約日']).localeCompare(String(a['契約日'])))
    .map((c) => ({
      name: c['顧客名'], contractDate: String(c['契約日']).slice(0, 10), doneDate: c['完工日'] ? String(c['完工日']).slice(0, 10) : '',
      days: c['完工日'] ? daysBetween(String(c['完工日']).slice(0, 10), today) : null, wrote: hasReview(c),
      route: c['集客経路'] || '', person: [c['担当C'], c['担当A']].filter(Boolean).join('・'), address: c['住所'] || '',
    }));
}


// ---- 職人ランキング(塗装職人への発注額。年=契約年) ----------------------------------
// 職人①〜④のうち、職人マスターで種別が「塗装」の会社だけを数える(足場屋・塗装以外は除く)。
// 表記ゆれは、マスターの「正しい名前」に寄せる。マスターにない名前は、職人①なら塗装として数えて「未登録」と知らせる。
const CIRC = ['①', '②', '③', '④']; // 顧客シートの列名(職人①…・外壁①…)
export function craftsmanRanking(data, custs, { year = null } = {}) {
  const master = new Map((data['職人マスター'] || []).map((r) => [String(r['職人名(会社名)'] || '').trim(), r]));
  const canon = (n) => { const r = master.get(n); const c = r && String(r['正しい名前(表記ゆれの場合)'] || '').trim(); return c || n; };
  const typeOf = (n) => { const r = master.get(n) || master.get(canon(n)); return r ? String(r['種別'] || '').trim() : null; };
  const m = new Map();
  const unregistered = new Set();
  for (const c of custs) {
    if (year && c._year !== year) continue;
    const seen = new Set();
    for (let i = 1; i <= 4; i++) {
      const raw = String(c[`職人${CIRC[i - 1]}`] || '').trim();
      if (!raw) continue;
      const name = canon(raw);
      let t = typeOf(name);
      if (t === null) { if (i !== 1) continue; t = '塗装'; unregistered.add(name); }
      if (t !== '塗装') continue;
      const x = m.get(name) || { name, amount: 0, jobs: 0 };
      x.amount += num(c[`職人${CIRC[i - 1]}発注`]);
      if (!seen.has(name)) { x.jobs += 1; seen.add(name); }
      m.set(name, x);
    }
  }
  const rows = [...m.values()].sort((a, b) => b.amount - a.amount || b.jobs - a.jobs);
  const total = rows.reduce((t, r) => t + r.amount, 0);
  return { rows: rows.map((r, i) => ({ ...r, rank: i + 1, share: total ? r.amount / total : 0, avg: r.jobs ? r.amount / r.jobs : 0 })), total, unregistered: [...unregistered] };
}
export const craftsmanYears = (custs) => yearsOfCustomers(custs);

// ---- カラーランキング(外壁色・屋根色・カバー色。年=契約年) ---------------------------
// 外壁色: 外壁①〜④(品番・色名)。艶の指定((艶消)・(3分艶)など)は除いて数える。
// 屋根色: 屋根材が カバー材(スーパーガルテクト / フックシングル / エコグラーニ)なら「カバー色」、それ以外は「屋根色」に数える。
export const COVER_MATERIALS = ['スーパーガルテクト', 'フックシングル', 'エコグラーニ'];
export const isCoverRoof = (c) => COVER_MATERIALS.some((k) => String(c['屋根材'] || '').includes(k));
export function normColor(v) {
  return String(v ?? '').normalize('NFKC')
    .replace(/\([^)]*艶[^)]*\)/g, '')
    .replace(/\s*[0-9]*分?艶(消し?|有り?|あり)?\s*$/, '')
    .replace(/\s+/g, ' ').trim();
}
export function colorRanking(custs, { year = null } = {}) {
  const buckets = { wall: new Map(), roof: new Map(), cover: new Map() };
  const put = (b, name) => { if (name) buckets[b].set(name, (buckets[b].get(name) || 0) + 1); };
  for (const c of custs) {
    if (year && c._year !== year) continue;
    const walls = new Set([1, 2, 3, 4].map((i) => normColor(c[`外壁${CIRC[i - 1]}`])).filter(Boolean));
    walls.forEach((n) => put('wall', n));
    put(isCoverRoof(c) ? 'cover' : 'roof', normColor(c['屋根色']));
  }
  const fin = (m) => {
    const total = [...m.values()].reduce((t, v) => t + v, 0);
    const rows = [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ja')).map(([name, count], i) => ({ name, count, rank: i + 1, share: total ? count / total : 0 }));
    return { rows, total };
  };
  return { wall: fin(buckets.wall), roof: fin(buckets.roof), cover: fin(buckets.cover) };
}


// ---- 顧客一覧(検索・絞り込み・詳細) -------------------------------------------------
// 状態: 着工日が空か先なら「未着工」、着工日が今日以前で完工日が空なら「施工中」、完工日があれば「完工済み」。
export function customerStatus(c, today = todayStr()) {
  if (c['完工日']) return '完工済み';
  if (c['着工日'] && String(c['着工日']).slice(0, 10) <= today) return '施工中';
  return '未着工';
}
export const customerKey = (c) => `${String(c['契約日'] || '').slice(0, 10)}|${c['顧客名'] || ''}|${c['住所'] || ''}`;
const fold = (v) => String(v ?? '').normalize('NFKC').toLowerCase().replace(/[\s　\-‐‑–—ー−]/g, '');
// 顧客の一覧から、選べる区市・集客経路・担当・契約年を拾う(件数の多い順)
export function customerFacets(custs) {
  const count = (list) => { const m = new Map(); for (const v of list) if (v) m.set(v, (m.get(v) || 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, n })); };
  return {
    cities: count(custs.map((c) => parseAddress(c['住所']).city)),
    routes: count(custs.map((c) => String(c['集客経路'] || '').trim())),
    persons: count(custs.flatMap((c) => [c['担当C'], c['担当A']])),
    years: [...new Set(custs.map((c) => c._year).filter(Boolean))].sort((a, b) => b - a),
  };
}
// 検索: q は空白で区切った言葉がすべて含まれるもの(顧客名・住所・電話・工事内容・集客経路・担当・色・材料など、行のすべての文字から探す)
// status: '' | '未着工' | '施工中' | '完工済み' | '入金待ち'(完工済みで入金日が空)
export function customerSearch(custs, { q = '', city = '', route = '', person = '', year = 0, status = '' } = {}, today = todayStr()) {
  const words = fold(q).length ? String(q).normalize('NFKC').split(/[\s　]+/).map(fold).filter(Boolean) : [];
  return custs.filter((c) => {
    if (city && parseAddress(c['住所']).city !== city) return false;
    if (route && String(c['集客経路'] || '').trim() !== route) return false;
    if (person && c['担当C'] !== person && c['担当A'] !== person) return false;
    if (year && c._year !== year) return false;
    if (status) {
      const st = customerStatus(c, today);
      if (status === '入金待ち' ? !(st === '完工済み' && !c['入金日']) : st !== status) return false;
    }
    if (words.length) {
      const hay = fold(Object.entries(c).filter(([k]) => !k.startsWith('_')).map(([, v]) => v).join(' '));
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  }).sort((a, b) => String(b['契約日']).localeCompare(String(a['契約日'])));
}
// 詳細画面用: 顧客の行を見出しごとにまとめる(値が入っているものだけ)。kind: yen | man | date | tel | addr | text
const SECTIONS = [
  ['基本', ['顧客名', '契約日', '集客経路', '担当C', '担当A', '年齢', '性別', '築年数']],
  ['連絡先', ['住所', '電話番号①', '電話番号②']],
  ['工事内容', ['工事内容', '外壁種類', '外壁材', '屋根材', '防水', '外壁①', '外壁②', '外壁③', '外壁④', '屋根色']],
  ['日程', ['着工日', '完工日', '入金日', '口コミ', 'メンテ1年', 'メンテ5年', 'メンテ10年']],
  ['金額(契約)', ['契約金額(万円)', '__gross']],
  ['経費(円)', ['材料費', '足場屋', '足場発注', '職人①', '職人①発注', '職人②', '職人②発注', '職人③', '職人③発注', '職人④', '職人④発注', '駐車場代', '道路使用', '道路占用', '塗板', 'その他']],
];
const YEN_KEYS = new Set(['材料費', '足場発注', '職人①発注', '職人②発注', '職人③発注', '職人④発注', '駐車場代', '道路使用', '道路占用', '塗板', 'その他']);
const isEmpty = (v) => v === null || v === undefined || v === '';
export function customerSections(c) {
  const grossKey = Object.keys(c).find((k) => k.includes('粗利') && !k.startsWith('_'));
  const used = new Set();
  const kindOf = (k, v) => (k === '住所' ? 'addr' : /^電話/.test(k) ? 'tel' : YEN_KEYS.has(k) ? 'yen' : k === '契約金額(万円)' || k === grossKey ? 'man' : /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? 'date' : 'text');
  const out = [];
  for (const [title, keys] of SECTIONS) {
    const rows = [];
    for (const k0 of keys) {
      const k = k0 === '__gross' ? grossKey : k0;
      if (!k || !(k in c) || isEmpty(c[k])) continue;
      used.add(k);
      rows.push({ label: k, value: c[k], kind: kindOf(k, c[k]) });
    }
    if (title === '金額(契約)') {
      rows.push({ label: '税抜金額', value: Math.round(c._taxEx), kind: 'yen' });
      if (c._costEntered) { rows.push({ label: '経費の合計', value: Math.round(c._costs), kind: 'yen' }); rows.push({ label: '着地利益', value: Math.round(c._landing), kind: 'yen' }); }
    }
    if (rows.length) out.push({ title, rows });
  }
  const rest = Object.keys(c).filter((k) => !k.startsWith('_') && !used.has(k) && !isEmpty(c[k]) && !/^顧客ID$/.test(k));
  if (rest.length) out.push({ title: 'その他', rows: rest.map((k) => ({ label: k, value: c[k], kind: kindOf(k, c[k]) })) });
  return out;
}

// ---- チラシ・折込(媒体ごとの予算・枚数・反響・成約) ----------------------------
// 売上・利益・反響件数・成約件数は、結果がまだ出ていない配布は空欄(null)のまま扱う(0円と混同しない)
export function flyerRows(data) {
  return (data['チラシ折込'] || []).map((r) => {
    const budget = num(r['予算(円)']);
    const count = num(r['枚数']);
    const sales = isEmpty(r['売上(円)']) ? null : num(r['売上(円)']);
    const profit = isEmpty(r['利益(円)']) ? null : num(r['利益(円)']);
    const leads = isEmpty(r['反響件数']) ? null : num(r['反響件数']);
    const deals = isEmpty(r['成約件数']) ? null : num(r['成約件数']);
    const net = profit === null ? null : profit - budget; // 正味 = 利益(契約の粗利) − 予算(その配布にかけた広告費)。黒字/赤字はこちらで判定する(利益だけでは広告費が引かれていない)
    return {
      year: Number(r['年']) || 0, month: Number(r['月']) || 0, media: String(r['媒体'] || '').trim(),
      budget, count, sales, profit, net, agency: r['委託業者'] || '', area: r['反響エリア'] || '', leads, deals,
      unit: count ? budget / count : null,
      roi: budget && profit !== null ? profit / budget : null, // ROI = 利益 ÷ 予算(広告費に対してどれだけ利益が出たか)
      marginRate: sales && profit !== null ? profit / sales : null, // 利益率 = 利益 ÷ 売上(売上のうちどれだけ利益が残ったか)
      rate: leads && deals !== null ? deals / leads : null, // 反響があっても成約件数が未入力ならnull(0%と混同しない)
    };
  }).sort((a, b) => (b.year - a.year) || (b.month - a.month) || a.media.localeCompare(b.media, 'ja'));
}
export const flyerYears = (rows) => [...new Set(rows.map((r) => r.year).filter(Boolean))].sort((a, b) => b - a);
// 媒体ごとの集計(年を指定すればその年だけ、指定なければ累計)。売上等はデータがある配布だけで合計する
// チラシ・折込の成約率は、反響シート(自社)の結果から出す(成約 ÷ (成約+不成約))。
// 連絡つかず・返待ち・長期追客・見積り待ちなど、まだ決着がついていない反響は分母に入れない(集客分析の成約率と同じ決め方)。
export function flyerLeadTally(leads, medias, { year = 0 } = {}) {
  const set = new Set([].concat(medias).map((m) => String(m || '').trim()).filter(Boolean));
  const pool = (leads || []).filter((l) => l['区分'] === '自社' && set.has(String(l['媒体'] || '').trim()) && leadDate(l) && (!year || yearOf(leadDate(l)) === year));
  const tally = (list) => {
    const win = list.filter((l) => l['結果'] === '成約').length;
    const lose = list.filter((l) => l['結果'] === '不成約').length;
    return { leads: list.length, win, lose, pending: list.length - win - lose, rate: win + lose ? win / (win + lose) : null };
  };
  const persons = [...new Set(pool.map((l) => l['担当'] || '(担当なし)'))];
  const byPerson = persons.map((p) => ({ name: p, ...tally(pool.filter((l) => (l['担当'] || '(担当なし)') === p)) })).sort((a, b) => b.leads - a.leads);
  return { ...tally(pool), byPerson };
}
export function flyerSummary(rows, { year = 0, leads = null } = {}) {
  const use = year ? rows.filter((r) => r.year === year) : rows;
  const line = (list) => {
    const budget = list.reduce((s, r) => s + r.budget, 0);
    const count = list.reduce((s, r) => s + r.count, 0);
    const withSales = list.filter((r) => r.sales !== null), withProfit = list.filter((r) => r.profit !== null);
    const withLeads = list.filter((r) => r.leads !== null);
    const withBoth = list.filter((r) => r.leads !== null && r.deals !== null); // 成約率は、反響・成約とも入力済みの回だけで数える
    const sales = withSales.length ? withSales.reduce((s, r) => s + r.sales, 0) : null;
    const profit = withProfit.length ? withProfit.reduce((s, r) => s + r.profit, 0) : null;
    const net = profit === null ? null : profit - budget; // 正味 = 利益合計 − 予算合計。黒字/赤字はこちらで判定する
    const leads = withLeads.length ? withLeads.reduce((s, r) => s + r.leads, 0) : null;
    const deals = withBoth.length ? withBoth.reduce((s, r) => s + r.deals, 0) : null;
    const leadsForRate = withBoth.length ? withBoth.reduce((s, r) => s + r.leads, 0) : 0;
    return {
      n: list.length, budget, count, unit: count ? budget / count : null, sales, profit, net,
      roi: budget && profit !== null ? profit / budget : null,
      marginRate: sales && profit !== null ? profit / sales : null,
      leads, deals,
      rate: leadsForRate ? deals / leadsForRate : null,
    };
  };
  const groups = [...new Set(use.map((r) => r.media))];
  // 反響シートにその媒体の反響があれば、反響・成約・成約率は反響シートの結果で出す(手入力の反響件数・成約件数より優先)
  const fromLeads = (base, medias) => {
    if (!leads) return base;
    const t = flyerLeadTally(leads, medias, { year });
    if (!t.leads) return base;
    return { ...base, leads: t.leads, deals: t.win, lose: t.lose, pending: t.pending, rate: t.rate, byPerson: t.byPerson, fromLeads: true };
  };
  const rowsOut = groups.map((g) => ({ name: g, ...fromLeads(line(use.filter((r) => r.media === g)), g) })).sort((a, b) => b.budget - a.budget);
  return { rows: rowsOut, total: { name: '合計', ...fromLeads(line(use), groups) } };
}

// ---- 発注チェック(タスク) -------------------------------------------------
// 契約日と顧客名がそろったら自動で作る項目(Code.gsのTASK_TEMPLATEと同じ並び)。左右裏の挨拶・洗浄挨拶・養生説明は「挨拶」1つにまとめてある
export const TASK_TEMPLATE = ['粗利予想', '顧客名簿', 'スキャン', '4分割', '職人発注', '足場発注', 'DropBox', '年賀状', '地図', 'マップ', 'ドライブ', '見本板発注', '見本板届け', '足場越境', '打ち合せ', '打ち合わせ書職人送信', '塗料発注', '足場現調', '車', '挨拶', 'フェンス', '着手', '完工', 'BeforeAfter'];
const taskKey_ = (name, date) => `${name || ''}|${String(date || '').slice(0, 10)}`;
// 未入金(お金がまだ残っている)案件ごとに、タスクの完了・未完了をまとめる。完工しても入金日が入るまでは対象のまま(完工・完工入金のタスクが残るため)
export function taskBoard(data, { today = todayStr() } = {}) {
  const custs = (data && data['顧客']) || [];
  const open = custs.filter((c) => c['契約日'] && c['顧客名'] && !c['入金日']);
  const byKey = new Map();
  for (const r of (data && data['タスク']) || []) {
    if (!r['顧客名'] || !r['項目']) continue;
    const k = taskKey_(r['顧客名'], r['契約日']);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push({ item: r['項目'], done: !!r['完了日'], doneDate: r['完了日'] || null });
  }
  const list = open.map((c) => {
    const items = byKey.get(taskKey_(c['顧客名'], c['契約日'])) || [];
    return { name: c['顧客名'], contractDate: String(c['契約日']).slice(0, 10), items, doneCount: items.filter((i) => i.done).length, total: items.length };
  });
  list.sort((a, b) => a.contractDate.localeCompare(b.contractDate) || a.name.localeCompare(b.name, 'ja'));
  return list;
}

// ---- 発注タスクの遅れアラート -------------------------------------------------
// 決まった期限までに、決まった項目にチェックが入っていなければホームで知らせる。
// 期限は契約日・着工日から計算する(due が null の案件=基準日が空はスキップ)。
export const TASK_ALERT_STAGES = [
  { key: 'w1', label: '契約して1週間', items: ['粗利予想', '顧客名簿', 'スキャン', '4分割', '職人発注', '足場発注', 'DropBox', '年賀状', '地図', 'マップ', 'ドライブ', '見本板発注'], due: (c) => (c['契約日'] ? E_addDays(c['契約日'], 7) : null) },
  { key: 'w2', label: '契約して2週間', items: ['見本板届け'], due: (c) => (c['契約日'] ? E_addDays(c['契約日'], 14) : null) },
  { key: 'before', label: '着工日の1週間前', items: ['足場越境', '打ち合せ', '打ち合わせ書職人送信', '塗料発注', '足場現調', '車', '挨拶', 'フェンス'], due: (c) => (c['着工日'] ? E_addDays(c['着工日'], -7) : null) },
  { key: 'start1', label: '着工して1週間', items: ['着手'], due: (c) => (c['着工日'] ? E_addDays(c['着工日'], 7) : null) },
  { key: 'startmonth', label: '着工して1か月', items: ['完工', 'BeforeAfter'], due: (c) => (c['着工日'] ? addMonths(c['着工日'], 1) : null) },
];
export function buildSiteTaskAlerts(data, today = todayStr()) {
  const custs = (data && data['顧客']) || [];
  const open = custs.filter((c) => c['契約日'] && c['顧客名'] && !c['入金日']);
  const doneMap = new Map();
  for (const r of (data && data['タスク']) || []) {
    if (!r['顧客名'] || !r['項目']) continue;
    const k = taskKey_(r['顧客名'], r['契約日']);
    if (!doneMap.has(k)) doneMap.set(k, new Set());
    if (r['完了日']) doneMap.get(k).add(r['項目']);
  }
  const byStage = {}; for (const s of TASK_ALERT_STAGES) byStage[s.key] = [];
  for (const c of open) {
    const done = doneMap.get(taskKey_(c['顧客名'], c['契約日'])) || new Set();
    for (const stage of TASK_ALERT_STAGES) {
      const due = stage.due(c);
      if (!due || due > today) continue;
      const missing = stage.items.filter((it) => !done.has(it));
      if (!missing.length) continue;
      byStage[stage.key].push({
        name: String(c['顧客名'] || '').split(/[\s　]/)[0] + '邸',
        contractDate: String(c['契約日']).slice(0, 10),
        startDate: c['着工日'] ? String(c['着工日']).slice(0, 10) : '',
        due, days: daysBetween(due, today), missing,
        person: c['担当C'] || '',
      });
    }
  }
  for (const key in byStage) byStage[key].sort((a, b) => b.days - a.days);
  return TASK_ALERT_STAGES.map((s) => ({ key: s.key, label: s.label, items: s.items, rows: byStage[s.key] }));
}

// ---- 発注タスク(現場タスクシートをそのまま見る・アプリ内操作なし) --------------------
// スプレッドシートの「現場タスク」シートは、邸ごとに2列(チェック・項目名)のペアが横に並ぶ升目。
// 1行目=邸名(2列を結合)、2行目=発注日・担当(結合)、3行目以降がチェック(TRUE/FALSE)と項目名。
// ここではその升目をそのまま読むだけで、チェックの付け外しはスプレッドシート側で行う(アプリからは書き込まない)。
export function siteTaskBoard(data) {
  const grid = (data && data['現場タスク']) || [];
  if (!Array.isArray(grid) || grid.length < 3) return [];
  const nameRow = grid[0] || [];
  const infoRow = grid[1] || [];
  const out = [];
  for (let col = 0; col < nameRow.length; col += 2) {
    const name = String(nameRow[col] || '').trim();
    if (!name) continue;
    const info = String(infoRow[col] || '').trim();
    const [orderDate, person] = info.split(/[\s　]+/).filter(Boolean);
    const items = [];
    for (let r = 2; r < grid.length; r++) {
      const row = grid[r] || [];
      const label = String(row[col + 1] || '').trim();
      if (!label) continue;
      items.push({ item: label, done: row[col] === true });
    }
    if (!items.length) continue;
    const pending = items.filter((i) => !i.done).map((i) => i.item);
    out.push({
      name, orderDate: orderDate || '', person: person || '',
      items, pending, doneCount: items.length - pending.length, total: items.length,
    });
  }
  out.sort((a, b) => (a.orderDate || '').localeCompare(b.orderDate || ''));
  return out;
}

// ---- 年収(基本給・歩合の実績) ------------------------------------
// 「給与データ」シート(対象者・年・月・基本給・歩合)に入れた実際の金額をそのまま表示する。自動計算ではない。
export const salaryPersons = (data) => [...new Set(((data && data['給与データ']) || []).map((r) => r['対象者']).filter(Boolean))];
export const salaryYears = (data, person) => [...new Set(((data && data['給与データ']) || [])
  .filter((r) => r['対象者'] === person).map((r) => Number(r['年'])).filter(Boolean))].sort((a, b) => b - a);
export function salaryYear(data, person, year) {
  const rows = ((data && data['給与データ']) || [])
    .filter((r) => r['対象者'] === person && Number(r['年']) === Number(year))
    .map((r) => ({ month: Number(r['月']), base: num(r['基本給']), commission: num(r['歩合']) }))
    .sort((a, b) => a.month - b.month);
  const totalBase = rows.reduce((sum, r) => sum + r.base, 0);
  const totalCommission = rows.reduce((sum, r) => sum + r.commission, 0);
  return { rows, totalBase, totalCommission, total: totalBase + totalCommission };
}

// ---- 担当別収支(営業担当ごとの、会社に残した利益と給料・役員報酬の比較) --------------------
// 利益 = 契約ごとの着地利益(税抜売上−実際の経費)を、取り分の割合(クロとアポがいる案件はクロ40%・アポ60%、
// どちらか一方だけなら100%)で按分した金額の合計。
// ポータル(ヌリカエ・窓口・リショップ・ぬりマッチ・プレマスタイル)の案件は、成約手数料の目安額(契約金額×ヌリカエ10%・
// リショップ5%。他の媒体は0%)を経費としてあつかい、経費の「その他」が目安額の90%未満のときだけ差額を上乗せで差し引く。
// さらに、紹介料(年間収支シートの「紹介料」の合計を、その年のポータル反響件数の割合で按分)を年ごとに差し引く。
// 追加工事(集客経路が「追加」、または顧客名に「邸追」が入る案件)は、顧客シートの「収支に含める」の列に印がある案件だけを数える。
// ソーラー(集客経路=MIRAIの下請け案件)はそのまま数える(他の集計では除外している「追加・下請け」のうち、下請けのみここでは数える)。
// 給料・役員報酬は、佳人(役員)なら年間収支シートの役員報酬の実額(今年はまだ終わっていない月を除く)、
// 塩野なら給与データシートの基本給+歩合の実額(今月分が未入力の場合は、直近の基本給だけを仮で1か月分足す)。
export const SABETSU_PERSONS = ['佳人', '塩野'];
export const SABETSU_DIRECTOR_PERSON = '佳人';
const SABETSU_COMMISSION_RATE = { ヌリカエ: 0.1, リショップ: 0.05 }; // 他の媒体は0%(差し引きなし)
const SABETSU_NO_FLAG = /^(×|✕|x|-|ー|なし|無|未|false|0)$/i;
// 「収支に含める」列に有効な印があるか(空・×・なしなどは対象外)
export const sabetsuIncludeFlag = (c) => {
  const v = String(c['収支に含める'] ?? '').trim();
  return v !== '' && !SABETSU_NO_FLAG.test(v);
};
const sabetsuCategory = (c) => (c._sub ? 'solar' : c._add ? 'add' : isPlPortal(c) ? 'portal' : 'own');
const sabetsuDealIncluded = (c) => (c._add ? sabetsuIncludeFlag(c) : true);
const sabetsuCommissionEstimate = (c) => c._sales * 10000 * (SABETSU_COMMISSION_RATE[String(c['集客経路'] || '').trim()] || 0);
const sabetsuCommissionTopup = (c) => {
  const est = sabetsuCommissionEstimate(c);
  if (!est) return 0;
  const entered = num(c['その他']);
  return entered < est * 0.9 ? est - entered : 0;
};
// 塩野の給料(基本給+歩合の実額・円)。今年分でまだ今月のデータが入っていなければ、直近の基本給を仮で1か月分足す
function sabetsuSalaryPay(data, person, year, today) {
  const rep = salaryYear(data, person, year);
  const nowY = Number(today.slice(0, 4)), nowM = Number(today.slice(5, 7));
  if (year !== nowY || rep.rows.some((r) => r.month === nowM)) return rep.total;
  const last = rep.rows[rep.rows.length - 1];
  return rep.total + (last ? last.base : 0);
}
// 対象者Xの、ある年(nullなら累計)の収支
export function sabetsuPersonYear(data, custs, portalLeads, person, year, today = todayStr()) {
  const rows = custs.filter((c) => c['契約日'] && c['契約日'] <= today && (year === null || c._year === year) && plShare(c, person) > 0 && sabetsuDealIncluded(c));
  const deals = rows.map((c) => {
    const share = plShare(c, person);
    const category = sabetsuCategory(c);
    const topup = category === 'portal' ? sabetsuCommissionTopup(c) : 0;
    return {
      name: c['顧客名'], contractDate: c['契約日'], route: c['集客経路'] || '', category, share,
      profit: (c._landing - topup) * share, predicted: !c._done, missingCommission: topup > 0,
    };
  });
  const sumCat = (cat) => deals.filter((d) => d.category === cat).reduce((s, d) => s + d.profit, 0);
  const own = sumCat('own'), portalBeforeReferral = sumCat('portal'), solar = sumCat('solar'), add = sumCat('add');
  const addCount = deals.filter((d) => d.category === 'add').length;
  const solarCount = deals.filter((d) => d.category === 'solar').length;
  const years = year === null ? [...new Set(rows.map((c) => c._year).filter(Boolean))] : [year];
  const referral = years.reduce((s, y) => {
    const leads = portalLeads.filter((l) => yearOf(l['反響日']) === y);
    const mine = leads.filter((l) => l['担当'] === person).length;
    if (!leads.length || !mine) return s;
    return s + annualItemAbsMan(data, custs, y, '紹介料', completedMonths(y, today)) * 10000 * (mine / leads.length);
  }, 0);
  const portal = portalBeforeReferral - referral;
  const total = own + portal + solar + add;
  const isDirector = person === SABETSU_DIRECTOR_PERSON;
  const payYears = year === null ? [...new Set(custs.filter((c) => plShare(c, person) > 0).map((c) => c._year).filter(Boolean))] : [year];
  const pay = payYears.reduce((s, y) => s + (isDirector
    ? annualItemAbsMan(data, custs, y, '役員報酬', completedMonths(y, today)) * 10000
    : sabetsuSalaryPay(data, person, y, today)), 0);
  const diff = total - pay;
  return { year, count: rows.length, total, pay, diff, own, portal, portalBeforeReferral, referral, solar, add, addCount, solarCount, deals };
}
// 対象者が1件でも関わった契約年の一覧(古い順)
export function sabetsuPersonYears(custs, person) {
  return [...new Set(custs.filter((c) => plShare(c, person) > 0).map((c) => c._year).filter(Boolean))].sort((a, b) => a - b);
}
// 対象者Xの、年ごとの行+合計行
export function sabetsuPersonReport(data, custs, person, today = todayStr()) {
  const portalLeads = plPortalLeads(data, today);
  const years = sabetsuPersonYears(custs, person);
  const rows = years.map((y) => sabetsuPersonYear(data, custs, portalLeads, person, y, today));
  const total = sabetsuPersonYear(data, custs, portalLeads, person, null, today);
  return { person, years, rows, total };
}
// チラシ・折込シートの予算の合計(円)。会社全体の費用。year が 0/null なら全期間
export function sabetsuFlyerCostYen(data, year) {
  return flyerRows(data).filter((r) => !year || r.year === year).reduce((s, r) => s + r.budget, 0);
}
// 成約手数料が未入力のポータル案件(会社全体・ヌリカエ/リショップだけが対象。経費の「その他」が目安額の90%未満のもの)
export function sabetsuMissingCommissionList(custs, today = todayStr()) {
  const out = [];
  for (const c of custs) {
    if (!c['契約日'] || c['契約日'] > today || !isPlPortal(c)) continue;
    const est = sabetsuCommissionEstimate(c);
    if (!est) continue;
    const entered = num(c['その他']);
    if (entered >= est * 0.9) continue;
    out.push({
      name: c['顧客名'], contractDate: c['契約日'], route: c['集客経路'] || '',
      person: [c['担当C'], c['担当A']].filter(Boolean).join('・'),
      estimate: Math.round(est), entered: Math.round(entered), topup: Math.round(est - entered),
    });
  }
  return out.sort((a, b) => String(b.contractDate).localeCompare(String(a.contractDate)));
}
