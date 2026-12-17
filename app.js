/* FMM27 선수 스캐너 - 앱 로직
 * 읽기 엔진은 scanner-core.js, 화면은 index.html.
 * 모든 처리는 이 기기 안에서만 이루어지고, 데이터는 브라우저 저장소(IndexedDB)에 보관한다.
 */
(function () {
  'use strict';
  var Core = window.FMMCore;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  // ===== 상수 =====
  var CSV_COLUMNS = ['snapshot_id', 'season_label', 'game_date', 'name', 'dob', 'age', 'nationality', 'caps', 'goals',
    'club', 'league', 'squad_status', 'player_type', 'stars', 'value_text', 'value_gbp', 'wage_text', 'wage_gbp',
    'contract_expiry', 'foot', 'foot_left_color', 'foot_right_color', 'natural_pos', 'profile_positions',
    'recommended_role', 'viewed_role', 'positions_map', 'traits', 'key_attrs',
    'aerial', 'crossing', 'dribbling', 'passing', 'shooting', 'tackling', 'technique',
    'aggression', 'creativity', 'decisions', 'leadership', 'movement', 'positioning', 'teamwork',
    'pace', 'stamina', 'strength', 'agility', 'communication', 'handling', 'kicking', 'reflexes', 'throwing',
    'condition_pct', 'morale', 'form', 'avg_rating', 'flags', 'verified', 'source_images'];
  var STAT_KO = {
    aerial: '공중볼', crossing: '크로스', dribbling: '드리블', passing: '패스', shooting: '슈팅', tackling: '태클',
    technique: '테크닉', aggression: '적극성', creativity: '창의성', decisions: '판단력', leadership: '리더십',
    movement: '움직임', positioning: '위치 선정', teamwork: '팀워크', pace: '주력', stamina: '지구력', strength: '몸싸움',
    agility: '민첩성', communication: '소통', handling: '핸들링', kicking: '킥', reflexes: '반사신경', throwing: '던지기'
  };
  var BASIC_FIELDS = [
    ['name', '이름', 'text'], ['age', '나이', 'number'], ['dob', '생년월일 (YYYY-MM-DD)', 'text'], ['game_date', '게임 날짜', 'text'],
    ['nationality', '국적', 'text'], ['caps', '대표팀 경기', 'number'], ['goals', '대표팀 골', 'number'], ['squad_status', '선수단 지위', 'text'],
    ['player_type', '유형 (Wonderkid 등)', 'text'], ['stars', '별 (0.5 단위)', 'number'], ['value_text', '시장 가치', 'text'], ['wage_text', '주급', 'text'],
    ['contract_expiry', '계약 만료 (YYYY-MM-DD)', 'text'], ['foot', '주발', 'text'], ['condition_pct', '컨디션 %', 'number'], ['morale', '사기', 'text'],
    ['form', '폼', 'text'], ['avg_rating', '평균 평점', 'text'], ['natural_pos', '자연 포지션', 'text'], ['profile_positions', '프로필 포지션 표시', 'text'],
    ['recommended_role', '추천 역할', 'text'], ['viewed_role', '현재 보고 있는 역할', 'text'],
    ['positions_map', '포지션 지도 코드 (G1 G Y A O)', 'text'], ['traits', '선호 플레이 (이름[색];...)', 'text']
  ];
  var VARIANTS = [{ s: 2.5, thr: 140 }, { s: 2.5, thr: 0 }, { s: 3, thr: 110 }, { s: 3.5, thr: 170 }];

  // ===== 상태 =====
  var S = { snapshots: [], activeId: null, templates: {} };
  var reviewIndex = 0, imgTab = 'profile', zoomed = false, lastQueue = [];

  // ===== 저장소 (IndexedDB) =====
  var dbp = null;
  function openDB() {
    if (dbp) return dbp;
    dbp = new Promise(function (resolve, reject) {
      var req = indexedDB.open('FMM27ScannerDB', 2);
      req.onupgradeneeded = function (e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains('state')) db.createObjectStore('state', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('snapshots')) db.createObjectStore('snapshots', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'key' });
      };
      req.onsuccess = function (e) { resolve(e.target.result); };
      req.onerror = function (e) { reject(e.target.error); };
    });
    return dbp;
  }
  function tx(store, mode, fn) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(store, mode), st = t.objectStore(store), out = fn(st);
        t.oncomplete = function () { resolve(out && out.result !== undefined ? out.result : undefined); };
        t.onerror = function () { reject(t.error); };
        t.onabort = function () { reject(t.error); };
      });
    });
  }
  function saveSnapshot(snap) { return tx('snapshots', 'readwrite', function (st) { return st.put(JSON.parse(JSON.stringify(snap))); }).catch(warn); }
  function saveTemplates() { return tx('kv', 'readwrite', function (st) { return st.put({ key: 'templates', value: JSON.parse(JSON.stringify(S.templates)) }); }).catch(warn); }
  function saveMeta() { return tx('kv', 'readwrite', function (st) { return st.put({ key: 'meta', value: { activeId: S.activeId } }); }).catch(warn); }
  function deleteSnapshotRow(id) { return tx('snapshots', 'readwrite', function (st) { return st.delete(id); }).catch(warn); }
  function warn(e) { console.warn('저장 오류', e); toast('저장 중 오류가 발생했습니다. 백업 파일을 받아 두세요.', 'warn'); }
  function loadAll() {
    return openDB().then(function (db) {
      function getAll(store) {
        return new Promise(function (res) { var r = db.transaction(store, 'readonly').objectStore(store).getAll(); r.onsuccess = function () { res(r.result || []); }; r.onerror = function () { res([]); }; });
      }
      return Promise.all([getAll('snapshots'), getAll('kv')]);
    }).then(function (r) {
      S.snapshots = r[0];
      r[1].forEach(function (row) {
        if (row.key === 'templates') S.templates = row.value || {};
        if (row.key === 'meta') S.activeId = row.value && row.value.activeId;
      });
    }).catch(function () { /* 저장소를 못 쓰는 환경이면 이번 실행만 임시로 동작 */ });
  }

  // ===== 도구 =====
  function toast(msg, type) {
    var c = $('toast-container'); if (!c) return;
    var colors = { success: 'bg-emerald-900/95 border-emerald-500 text-emerald-100', warn: 'bg-amber-900/95 border-amber-500 text-amber-100', info: 'bg-slate-800/95 border-slate-600 text-slate-100' };
    var el = document.createElement('div');
    el.className = 'px-4 py-3 rounded-xl border text-xs font-semibold shadow-xl ' + (colors[type] || colors.info);
    el.textContent = msg; c.appendChild(el);
    setTimeout(function () { el.style.opacity = '0'; setTimeout(function () { el.remove(); }, 300); }, 3500);
  }
  function activeSnap() {
    var s = S.snapshots.filter(function (x) { return x.id === S.activeId; })[0];
    if (!s && S.snapshots.length) { s = S.snapshots[0]; S.activeId = s.id; }
    return s;
  }
  function lev(a, b) {
    var m = a.length, n = b.length, d = [], i, j;
    for (i = 0; i <= m; i++) { d[i] = [i]; }
    for (j = 0; j <= n; j++) d[0][j] = j;
    for (i = 1; i <= m; i++) for (j = 1; j <= n; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[m][n];
  }
  function nameSim(a, b) {
    a = (a || '').toLowerCase().trim(); b = (b || '').toLowerCase().trim();
    if (!a || !b) return 0;
    return 1 - lev(a, b) / Math.max(a.length, b.length);
  }

  // ===== 사진 열기 / 글자 읽기(OCR) =====
  function decodeFile(file) {
    var p = typeof createImageBitmap === 'function'
      ? createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () { return createImageBitmap(file); })
      : Promise.reject(new Error('createImageBitmap 없음'));
    return p.then(function (bmp) {
      var c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
      var ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0);
      var id = ctx.getImageData(0, 0, c.width, c.height);
      var tw = Math.min(1000, c.width), th = Math.round(c.height * tw / c.width);
      var t = document.createElement('canvas'); t.width = tw; t.height = th;
      t.getContext('2d').drawImage(c, 0, 0, tw, th);
      return { img: { width: c.width, height: c.height, data: id.data }, canvas: c, thumb: t.toDataURL('image/jpeg', 0.72), fileName: file.name };
    });
  }
  var ocrWorker = null, ocrFailed = false;
  function ensureOcr() {
    if (ocrWorker) return Promise.resolve(true);
    if (ocrFailed || typeof Tesseract === 'undefined') { ocrFailed = true; return Promise.resolve(false); }
    return Tesseract.createWorker('eng').then(function (w) { ocrWorker = w; return true; })
      .catch(function () { ocrFailed = true; return false; });
  }
  function prepCrop(canvas, b, scale, thr, mask) {
    var w = Math.max(4, b[2] - b[0]), h = Math.max(4, b[3] - b[1]);
    var tw = Math.round(w * scale), th = Math.round(h * scale);
    var t = document.createElement('canvas'); t.width = tw; t.height = th;
    var tc = t.getContext('2d', { willReadFrequently: true });
    tc.imageSmoothingQuality = 'high';
    tc.drawImage(canvas, b[0], b[1], w, h, 0, 0, tw, th);
    var id = tc.getImageData(0, 0, tw, th), d = id.data;
    for (var i = 0; i < d.length; i += 4) {
      var r = d[i], g = d[i + 1], bl = d[i + 2], v;
      if (mask) v = Math.min(r, g, bl) > 150 ? 0 : 255;            // 흰 글자만 남기고 검은 글씨로 바꿈
      else { var l = 0.299 * r + 0.587 * g + 0.114 * bl; v = thr ? (l > thr ? 0 : 255) : 255 - l; }
      d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
    }
    tc.putImageData(id, 0, 0);
    var o = document.createElement('canvas'); o.width = tw + 40; o.height = th + 40;
    var oc = o.getContext('2d'); oc.fillStyle = '#fff'; oc.fillRect(0, 0, o.width, o.height); oc.drawImage(t, 20, 20);
    return o;
  }
  // 정해진 칸을 여러 방식으로 읽어 보고, 형식 검사를 통과하는 첫 결과를 사용한다
  function ocrField(dec, baseBox, opts) {
    var b = Core.box(dec.img, baseBox), last = '', i = 0;
    function next() {
      if (i >= VARIANTS.length) return Promise.resolve({ text: last, ok: false });
      var v = VARIANTS[i++], cv = prepCrop(dec.canvas, b, v.s, v.thr, !!opts.mask);
      return ocrWorker.setParameters({ tessedit_pageseg_mode: opts.psm || '7', tessedit_char_whitelist: opts.wl || '' })
        .then(function () { return ocrWorker.recognize(cv); })
        .then(function (r) {
          var text = String((r.data && r.data.text) || '').trim().replace(/\s*\n+\s*/g, ' | ');
          if (text) last = text;
          if (!opts.validate || opts.validate(text)) return { text: text, ok: true };
          return next();
        }).catch(function () { return next(); });
    }
    return next();
  }
  function letters(t) { return String(t || '').replace(/[^A-Za-z \-()\/]/g, '').replace(/\s+/g, ' ').trim(); }
  var V = {
    name: function (t) { return /^[\p{L}][\p{L}\-' .]{2,}$/u.test(t); },
    age: function (t) { return /^\d{2}$/.test(t); },
    date: function (t) { return Core.parseDate(t) !== null; },
    word: function (t) { return /^[A-Za-z][A-Za-z \-]{2,}$/.test(t); },
    caps: function (t) { return Core.parseCaps(t) !== null; },
    money: function (t) { return Core.normalizeMoney(t) !== null; },
    role: function (t) { return /^[A-Za-z][A-Za-z()\/ \-]{3,}$/.test(t); },
    gameDate: function (t) { return Core.parseGameDate(t) !== null; },
    cond: function (t) { return /^\d{1,3}%?$/.test(t); }
  };

  // 숫자 칸을 글자 읽기로 한 번 더 시도 (배운 숫자가 없을 때의 대비책)
  function ocrDigitCell(dec, col, row) {
    var cb = Core.cellBox(dec.img, col, row);
    var base = [cb[0] / (dec.img.width / Core.BASE_W), cb[1] / (dec.img.height / Core.BASE_H), cb[2] / (dec.img.width / Core.BASE_W), cb[3] / (dec.img.height / Core.BASE_H)];
    return ocrField(dec, base, { mask: true, wl: '0123456789', validate: function (t) { var n = parseInt(t, 10); return /^\d{1,2}$/.test(t) && n >= 1 && n <= 20; } })
      .then(function (r) { return r.ok ? parseInt(r.text, 10) : null; });
  }

  // ===== 화면 한 장 읽기 =====
  function readProfile(dec, useOcr) {
    var img = dec.img, cells = {}, bad = {}, f = {};
    var keyRows = Core.readKeyRows(img);
    var chain = Promise.resolve();
    [0, 1, 2].forEach(function (col) {
      for (var row = 0; row < (col === 2 ? 3 : 7); row++) (function (col, row) {
        chain = chain.then(function () {
          var id = 'c' + col + 'r' + row, color = Core.statBoxColor(img, col, row);
          var res = Core.readNumber(img, col, row, S.templates);
          var cell = { value: res.value, color: color, src: res.value !== null ? 'glyph' : null, key: !!keyRows[col][row],
            glyphs: res.glyphs.map(function (g) { return { v: g.v, a: g.a }; }) };
          cells[id] = cell;
          if (cell.value === null && useOcr) {
            return ocrDigitCell(dec, col, row).then(function (n) { if (n !== null) { cell.value = n; cell.src = 'ocr'; } });
          }
        });
      })(col, row);
    });
    var stars = Core.readStars(img), foot = Core.readFootColors(img);
    var isGK = null;
    function F(keyOrBox, recKey, opts, apply) {
      chain = chain.then(function () {
        var b = Array.isArray(keyOrBox) ? keyOrBox : Core.ROI[keyOrBox];
        return ocrField(dec, b, opts).then(function (r) { apply(r.text, r.ok); if (!r.ok) bad[recKey] = true; });
      });
    }
    if (useOcr) {
      F('name', 'name', { validate: V.name }, function (t) { f.name = t.replace(/\s+/g, ' ').trim(); });
      F('gameDate', 'game_date', { psm: '6', validate: V.gameDate }, function (t) { f.game_date = Core.parseGameDate(t) || ''; });
      F('age', 'age', { wl: '0123456789', validate: V.age }, function (t) { f.age = (t.match(/\d{1,2}/) || [''])[0]; });
      F('dob', 'dob', { validate: V.date }, function (t) { f.dob = Core.parseDate(t) || ''; });
      F('nationality', 'nationality', { validate: V.word }, function (t) { f.nationality = letters(t); });
      F('caps', 'caps', { validate: V.caps }, function (t) { var c = Core.parseCaps(t); if (c) { f.caps = String(c.caps); f.goals = String(c.goals); } });
      F('value', 'value_text', { wl: '£0123456789.KM', validate: V.money }, function (t) { var m = Core.normalizeMoney(t); f.value_text = m || t; f.value_gbp = m ? Core.moneyToNumber(m) : ''; });
      F('wage', 'wage_text', { wl: '£0123456789.KM', validate: V.money }, function (t) { var m = Core.normalizeMoney(t); f.wage_text = m || t; f.wage_gbp = m ? Core.moneyToNumber(m) : ''; });
      F('contract', 'contract_expiry', { validate: V.date }, function (t) { f.contract_expiry = Core.parseDate(t) || ''; });
      F('status', 'squad_status', { validate: V.word }, function (t) { f.squad_status = letters(t); });
      F('type', 'player_type', {}, function (t) { f.player_type = letters(t); });
      F('foot', 'foot', { validate: V.word }, function (t) { f.foot = letters(t); });
      F('roleHdr', 'viewed_role', { validate: V.role }, function (t) { f.profile_role = letters(t); });
      F('posHdr', 'profile_positions', { validate: V.role }, function (t) { f.profile_positions = letters(t); });
      [[3, 'condition_pct', { wl: '0123456789%', validate: V.cond }, function (t) { f.condition_pct = (t.match(/\d{1,3}/) || [''])[0]; }],
        [4, 'morale', { validate: V.word }, function (t) { f.morale = letters(t); }],
        [5, 'form', { wl: '0123456789.' }, function (t) { f.form = (t.match(/\d+(\.\d+)?/) || [''])[0]; }],
        [6, 'avg_rating', { wl: '0123456789.' }, function (t) { f.avg_rating = (t.match(/\d+(\.\d+)?/) || [''])[0]; }]
      ].forEach(function (st) {
        F([Core.STATE_X[0], Core.STAT_Y[st[0]] - 24, Core.STATE_X[1], Core.STAT_Y[st[0]] + 24], st[1], st[2], st[3]);
      });
    }
    return chain.then(function () {
      if (useOcr) isGK = /goalkeeper/i.test((f.profile_positions || '') + ' ' + (f.profile_role || ''));
      return { fields: f, cells: cells, stars: stars, foot: foot, isGK: isGK, bad: bad };
    });
  }

  function readPosition(dec, useOcr) {
    var img = dec.img, bad = {}, f = {}, traits = [], chain = Promise.resolve();
    var rows = Core.readTraitRows(img), map = Core.readMapDots(img);
    if (useOcr) {
      [['naturalPos', 'natural_pos'], ['recRole', 'recommended_role'], ['viewRole', 'viewed_role']].forEach(function (p) {
        chain = chain.then(function () {
          return ocrField(dec, Core.ROI[p[0]], { validate: V.role }).then(function (r) { f[p[1]] = letters(r.text); if (!r.ok) bad[p[1]] = true; });
        });
      });
      chain = chain.then(function () {
        return ocrField(dec, Core.ROI.name, { validate: V.name }).then(function (r) { f.name = r.text.replace(/\s+/g, ' ').trim(); });
      });
    }
    rows.forEach(function (row, i) {
      if (!row.present || row.isNone) return;
      var item = { name: '', color: row.color };
      traits.push(item);
      chain = chain.then(function () {
        if (!useOcr) { item.name = '선호플레이_' + (i + 1); bad.traits = true; return; }
        var base = [Core.TRAIT_X[0], Core.TRAIT_Y[i] - 24, Core.TRAIT_X[1], Core.TRAIT_Y[i] + 24];
        return ocrField(dec, base, { validate: function (t) { return /^[A-Za-z][A-Za-z ]{3,}$/.test(t); } }).then(function (r) {
          item.name = letters(r.text) || '선호플레이_' + (i + 1); if (!r.ok) bad.traits = true;
        });
      });
    });
    return chain.then(function () {
      return { fields: f, traits: traits, map: map, isGK: map.map.GK === 'G1', bad: bad };
    });
  }

  // ===== 선수 기록 =====
  function newRecord(snap, name) {
    var r = {};
    CSV_COLUMNS.forEach(function (c) { r[c] = ''; });
    r.snapshot_id = snap.id; r.season_label = snap.season_label; r.game_date = snap.game_date;
    r.name = name; r.club = 'Notts County'; r.league = 'Sky Bet League One'; r.verified = 'false';
    r._isGK = false; r._hasProfile = false; r._hasPosition = false; r._cells = {}; r._colors = {}; r._src = {};
    r._bad = {}; r._suspect = {}; r._flags = [];
    return r;
  }
  function cellId(rec, statName) {
    var set = Core.statNamesFor(rec._isGK);
    for (var c = 0; c < 3; c++) { var r = set[c].indexOf(statName); if (r >= 0) return 'c' + c + 'r' + r; }
    return null;
  }
  // 칸 번호별로 읽은 값을 능력치 이름(골키퍼/필드)에 맞춰 옮긴다
  function applyCells(rec) {
    Core.ALL_STAT_NAMES.forEach(function (n) { rec[n] = ''; });
    rec._colors = {}; rec._src = {};
    var set = Core.statNamesFor(rec._isGK), keys = [];
    for (var c = 0; c < 3; c++) for (var r = 0; r < set[c].length; r++) {
      var cell = rec._cells['c' + c + 'r' + r], name = set[c][r];
      if (!cell) continue;
      rec[name] = cell.value !== null && cell.value !== undefined ? String(cell.value) : '';
      rec._colors[name] = cell.color; rec._src[name] = cell.src;
      if (cell.key) keys.push(name);
    }
    rec.key_attrs = keys.join(';');
  }
  function applyProfile(rec, d, dec) {
    var f = d.fields;
    Object.keys(f).forEach(function (k) { if (f[k] !== '' && f[k] !== undefined && k !== 'profile_role') rec[k] = f[k]; });
    if (f.profile_role && !rec.viewed_role) rec.viewed_role = f.profile_role;
    rec._cells = d.cells; rec._hasProfile = true; rec._thumbProfile = dec.thumb; rec._srcProfile = dec.fileName;
    rec.stars = d.stars; rec.foot_left_color = d.foot.left; rec.foot_right_color = d.foot.right;
    if (d.isGK !== null) rec._isGK = d.isGK;
    Object.keys(d.bad).forEach(function (k) { rec._bad[k] = true; });
    applyCells(rec);
  }
  function applyPosition(rec, d, dec) {
    var f = d.fields;
    ['natural_pos', 'recommended_role', 'viewed_role'].forEach(function (k) { if (f[k]) rec[k] = f[k]; });
    rec.traits = d.traits.map(function (t) { return t.name + '[' + t.color + ']'; }).join(';');
    rec.positions_map = d.map.tokens.join(';');
    rec._hasPosition = true; rec._thumbPosition = dec.thumb; rec._srcPosition = dec.fileName;
    if (d.isGK) { rec._isGK = true; }
    Object.keys(d.bad).forEach(function (k) { rec._bad[k] = true; });
    if (rec._hasProfile) applyCells(rec);
  }

  // ===== 자동 검증 (기획서 3-3) =====
  function validateRecord(rec, snap) {
    var flags = [], sus = {}, rng = Core.STAT_RANGE;
    var set = Core.statNamesFor(rec._isGK);
    set.forEach(function (col) { col.forEach(function (n) {
      var v = parseInt(rec[n], 10), color = rec._colors && rec._colors[n], label = STAT_KO[n];
      if (rec[n] === '' || isNaN(v)) { flags.push(label + ': 비어 있음'); sus[n] = true; return; }
      if (v < 1 || v > 20) { flags.push(label + ': 1~20 범위 밖 (' + v + ')'); sus[n] = true; return; }
      if (color && rng[color] && (v < rng[color][0] || v > rng[color][1])) { flags.push(label + ': 값 ' + v + '이 상자 색(' + color + ')과 맞지 않음'); sus[n] = true; return; }
      if (rec._src && rec._src[n] === 'ocr') { flags.push(label + ': 글자 읽기로 얻은 값 (확인 필요)'); sus[n] = true; }
    }); });
    var gd = rec.game_date || (snap && snap.game_date), age = Core.ageOn(rec.dob, gd);
    if (age !== null && rec.age !== '' && age !== parseInt(rec.age, 10)) { flags.push('나이 ' + rec.age + '세와 생년월일(' + rec.dob + ') 기준 ' + age + '세가 다름'); sus.age = true; sus.dob = true; }
    var st = parseFloat(rec.stars);
    if (isNaN(st) || st < 0 || st > 5 || (st * 2) % 1 !== 0) { flags.push('별 점수가 0.5 단위가 아님'); sus.stars = true; }
    if (rec.dob && !Core.parseDate(rec.dob.split('-').reverse().join('/'))) { flags.push('생년월일 형식 확인'); sus.dob = true; }
    ['value_text', 'wage_text'].forEach(function (k) { if (rec[k] && Core.normalizeMoney(rec[k]) === null) { flags.push((k === 'value_text' ? '시장 가치' : '주급') + ' 형식 확인'); sus[k] = true; } });
    if (!rec._hasProfile || !rec._hasPosition) flags.push('사진 짝이 덜 맞음 (프로필 ' + (rec._hasProfile ? 'O' : '없음') + ', 포지션 ' + (rec._hasPosition ? 'O' : '없음') + ')');
    Object.keys(rec._bad || {}).forEach(function (k) { sus[k] = true; flags.push('글자 읽기 의심: ' + k); });
    if (snap && rec.game_date && snap.game_date && rec.game_date !== snap.game_date) flags.push('사진의 게임 날짜(' + rec.game_date + ')가 스냅샷 날짜(' + snap.game_date + ')와 다름');
    rec._flags = flags; rec._suspect = sus;
    return flags;
  }

  // ===== 숫자 학습 =====
  function learnFromRecord(rec) {
    var n = 0, set = Core.statNamesFor(rec._isGK);
    for (var c = 0; c < 3; c++) for (var r = 0; r < set[c].length; r++) {
      var cell = rec._cells['c' + c + 'r' + r], v = String(rec[set[c][r]]);
      if (!cell || !/^\d{1,2}$/.test(v) || cell.glyphs.length !== v.length) continue;
      for (var i = 0; i < v.length; i++) {
        var d = v[i], list = S.templates[d] = S.templates[d] || [], g = cell.glyphs[i];
        if (list.length) { var t = {}; t[d] = list; if (Core.matchGlyph(g, t).score > 0.97) continue; }
        if (list.length >= 8) list.shift();
        list.push({ v: g.v, a: g.a }); n++;
      }
    }
    return n;
  }
  // 새로 배운 숫자로, 아직 확인 안 한 선수의 빈 칸을 다시 채운다
  function rematchUnknown(snap) {
    var filled = 0;
    snap.players.forEach(function (rec) {
      if (rec.verified === 'true') return;
      Object.keys(rec._cells || {}).forEach(function (id) {
        var cell = rec._cells[id];
        if (!(cell.value === null || cell.value === undefined || cell.src === 'ocr') || !cell.glyphs.length || cell.glyphs.length > 2) return;
        var digits = '', min = 9;
        for (var i = 0; i < cell.glyphs.length; i++) {
          var m = Core.matchGlyph(cell.glyphs[i], S.templates);
          if (m.digit === null) return;
          digits += m.digit; if (m.score < min) min = m.score;
        }
        if (min >= Core.GLYPH_MIN_SCORE) { cell.value = parseInt(digits, 10); cell.src = 'glyph'; filled++; }
      });
      applyCells(rec); validateRecord(rec, snap);
    });
    return filled;
  }

  // ===== 가져오기: 사진 여러 장 -> 선수별 짝 -> 기록 =====
  function importDecoded(decs, useOcr, onProgress) {
    var snap = activeSnap(), results = [], chain = Promise.resolve();
    decs.forEach(function (dec, i) {
      chain = chain.then(function () {
        if (onProgress) onProgress(i, decs.length, dec.fileName);
        var type = Core.classifyScreen(dec.img);
        var job = type === 'profile' ? readProfile(dec, useOcr) : readPosition(dec, useOcr);
        return job.then(function (d) { results.push({ type: type, dec: dec, d: d, name: (d.fields && d.fields.name) || '' }); });
      });
    });
    return chain.then(function () {
      var groups = [];
      function find(type, name) {
        var last = groups[groups.length - 1];
        if (last && !last[type]) {
          var o = last.profile || last.position;
          if (!name || !o.name || nameSim(name, o.name) >= 0.75) return last;
        }
        if (name) for (var g = groups.length - 1; g >= 0; g--) {
          var grp = groups[g], oth = grp.profile || grp.position;
          if (!grp[type] && oth.name && nameSim(name, oth.name) >= 0.75) return grp;
        }
        return null;
      }
      results.forEach(function (r) {
        var grp = find(r.type, r.name);
        if (!grp) { grp = {}; groups.push(grp); }
        grp[r.type] = r;
      });
      var recs = [], before = snap.players.length;
      groups.forEach(function (grp, gi) {
        var name = (grp.profile && grp.profile.name) || (grp.position && grp.position.name) || ('선수_' + (before + gi + 1));
        var rec = snap.players.filter(function (p) { return nameSim(p.name, name) >= 0.9; })[0];
        if (!rec) { rec = newRecord(snap, name); snap.players.push(rec); }
        else rec.verified = 'false';
        if (grp.profile) applyProfile(rec, grp.profile.d, grp.profile.dec);
        if (grp.position) applyPosition(rec, grp.position.d, grp.position.dec);
        rec.name = rec.name || name;
        validateRecord(rec, snap);
        recs.push(rec);
      });
      if (before === 0 && recs.length) {
        var dates = recs.map(function (r) { return r.game_date; }).filter(Boolean);
        if (dates.length && dates.every(function (x) { return x === dates[0]; })) {
          snap.game_date = dates[0]; recs.forEach(function (r) { r.game_date = dates[0]; });
        }
      }
      recs.forEach(function (r) { validateRecord(r, snap); });
      return saveSnapshot(snap).then(function () { return recs; });
    });
  }
  function importFiles(files) {
    var useOcr = false;
    var bar = $('import-progress'), txt = $('import-progress-text'), pct = $('import-progress-pct'), fill = $('import-progress-bar');
    files = Array.prototype.slice.call(files).sort(function (a, b) { return a.name.localeCompare(b.name, undefined, { numeric: true }); });
    bar.classList.remove('hidden'); txt.textContent = '준비 중...';
    var wantOcr = $('chk-ocr').checked;
    return (wantOcr ? ensureOcr() : Promise.resolve(false)).then(function (ok) {
      useOcr = ok;
      if (wantOcr && !ok) toast('글자 읽기(OCR)를 불러오지 못했어요. 인터넷을 확인해 주세요. 숫자와 색만 읽고, 글자 칸은 직접 입력해야 해요.', 'warn');
      var decs = [], chain = Promise.resolve();
      files.forEach(function (f) { chain = chain.then(function () { return decodeFile(f).then(function (d) { decs.push(d); }).catch(function () { toast(f.name + ' 파일을 열 수 없습니다.', 'warn'); }); }); });
      return chain.then(function () {
        return importDecoded(decs, useOcr, function (i, n, name) {
          var p = Math.round(i / n * 100); txt.textContent = '(' + (i + 1) + '/' + n + ') ' + name + ' 읽는 중...'; pct.textContent = p + '%'; fill.style.width = p + '%';
        });
      });
    }).then(function (recs) {
      txt.textContent = '완료!'; pct.textContent = '100%'; fill.style.width = '100%';
      lastQueue = recs; renderQueue(); refresh();
      var missing = recs.filter(function (r) { return !r._hasProfile || !r._hasPosition; }).length;
      toast(recs.length + '명을 읽었어요.' + (missing ? ' 사진 짝이 안 맞는 선수 ' + missing + '명이 있어요.' : ''), missing ? 'warn' : 'success');
      if (recs.length) { reviewIndex = activeSnap().players.indexOf(recs[0]); }
    }).catch(function (e) { console.error(e); toast('읽는 중 오류가 발생했습니다: ' + (e && e.message), 'warn'); });
  }

  // ===== CSV =====
  function csvEscape(v) { var s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  function recordToRow(rec, snap) {
    return CSV_COLUMNS.map(function (c) {
      var v;
      if (c === 'snapshot_id') v = snap.id;
      else if (c === 'season_label') v = snap.season_label;
      else if (c === 'flags') v = rec.verified === 'true' ? '' : (rec._flags || []).join(' | ');
      else if (c === 'source_images') v = [rec._srcProfile, rec._srcPosition].filter(Boolean).join(';');
      else v = rec[c];
      return csvEscape(v);
    }).join(',');
  }
  function generateCSV(snap) {
    if (!snap) return '';
    return [CSV_COLUMNS.join(',')].concat(snap.players.map(function (p) { return recordToRow(p, snap); })).join('\n');
  }
  function exportName(snap) {
    return 'FMM27_Notts_' + String(snap.season_label || 'snapshot').replace(/\s+/g, '_') + '_' + (snap.game_date || '') + '.csv';
  }
  function download(name, text, mime) {
    var blob = new Blob([text], { type: mime }), url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  // ===== 화면 그리기 =====
  var VIEWS = ['home', 'import', 'review', 'squad', 'export'];
  function navigate(view) {
    VIEWS.forEach(function (v) { $('view-' + v).classList.toggle('hidden', v !== view); });
    document.querySelectorAll('.nav-btn').forEach(function (b) {
      var on = b.getAttribute('data-nav') === view;
      b.className = 'nav-btn relative flex flex-col items-center py-2 rounded-xl ' + (on ? 'text-emerald-400 bg-slate-800/80' : 'text-slate-400');
    });
    if (view === 'review') renderReview();
    if (view === 'squad') renderSquad();
    if (view === 'export') renderExport();
    window.scrollTo(0, 0);
  }
  function refresh() {
    var snap = activeSnap(), pending = snap ? snap.players.filter(function (p) { return p.verified !== 'true'; }).length : 0;
    $('header-subtitle').textContent = snap ? snap.season_label + ' · ' + snap.players.length + '명' : '사진은 이 기기 밖으로 나가지 않아요';
    $('import-target').textContent = snap ? snap.season_label + ' (' + snap.game_date + ')' : '-';
    $('home-pending').textContent = pending + '명';
    $('learned-count').textContent = Object.keys(S.templates).filter(function (k) { return S.templates[k].length; }).length;
    $('nav-dot').classList.toggle('hidden', pending === 0);
    renderSnapshots(); renderReview(); renderSquad(); renderExport();
  }
  function renderSnapshots() {
    $('snapshot-list').innerHTML = S.snapshots.map(function (s) {
      var on = s.id === S.activeId, ok = s.players.filter(function (p) { return p.verified === 'true'; }).length;
      return '<div data-snap="' + esc(s.id) + '" class="p-3.5 rounded-xl border cursor-pointer flex items-center justify-between ' + (on ? 'bg-emerald-950/30 border-emerald-500/70' : 'bg-slate-950/60 border-slate-800') + '">' +
        '<div><div class="flex items-center gap-2"><span class="font-bold text-sm text-white">' + esc(s.season_label) + '</span>' + (on ? '<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-600 text-white">선택됨</span>' : '') + '</div>' +
        '<div class="text-xs text-slate-400 mt-0.5">게임 날짜 ' + esc(s.game_date) + ' · 선수 ' + s.players.length + '명 (확인 완료 ' + ok + '명)</div></div>' +
        '<button data-del-snap="' + esc(s.id) + '" class="px-2 py-1 rounded bg-rose-950 text-rose-300 text-[11px]">삭제</button></div>';
    }).join('');
  }
  function renderQueue() {
    var box = $('queue-list'), btn = $('btn-go-review');
    if (!lastQueue.length) { box.textContent = '아직 올린 사진이 없습니다.'; btn.classList.add('hidden'); return; }
    btn.classList.remove('hidden');
    box.innerHTML = lastQueue.map(function (p) {
      return '<div class="p-2.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between"><div><span class="font-bold text-white">' + esc(p.name) +
        '</span><span class="text-slate-400 ml-2">프로필 ' + (p._hasProfile ? 'O' : 'X') + ' / 포지션 ' + (p._hasPosition ? 'O' : 'X') + '</span></div><span class="text-amber-300 font-semibold">의심 ' + (p._flags || []).length + '건</span></div>';
    }).join('');
  }
  function inferColor(v) { var n = parseInt(v, 10); if (isNaN(n)) return 'unknown'; return n <= 4 ? 'red' : n <= 9 ? 'orange' : n <= 14 ? 'blue' : 'green'; }
  function renderReview() {
    var snap = activeSnap(), empty = $('review-empty'), body = $('review-body');
    if (!snap || !snap.players.length) { empty.classList.remove('hidden'); body.classList.add('hidden'); $('review-title').textContent = '선수 없음'; $('review-counter').textContent = '0 / 0명'; return; }
    empty.classList.add('hidden'); body.classList.remove('hidden');
    if (reviewIndex >= snap.players.length) reviewIndex = 0;
    if (reviewIndex < 0) reviewIndex = snap.players.length - 1;
    var p = snap.players[reviewIndex], flags = validateRecord(p, snap);
    var pending = snap.players.filter(function (x) { return x.verified !== 'true'; }).length;
    $('review-title').textContent = p.name || '이름 미상';
    $('review-counter').textContent = (reviewIndex + 1) + ' / ' + snap.players.length + '명 (남은 검수 ' + pending + '명)';
    var badge = $('review-badge');
    if (p.verified === 'true') { badge.textContent = '✓ 확인 완료'; badge.className = 'px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/20 text-emerald-300'; }
    else { badge.textContent = '검수 필요 (의심 ' + flags.length + '건)'; badge.className = 'px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/20 text-amber-300'; }
    var src = imgTab === 'profile' ? p._thumbProfile : p._thumbPosition;
    var html = '<div class="bg-slate-900 border border-slate-800 rounded-2xl p-3"><div class="flex items-center justify-between mb-2"><div class="flex gap-1.5">' +
      '<button data-imgtab="profile" class="px-3 py-1.5 rounded-lg text-xs font-semibold ' + (imgTab === 'profile' ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300') + '">프로필 화면</button>' +
      '<button data-imgtab="position" class="px-3 py-1.5 rounded-lg text-xs font-semibold ' + (imgTab === 'position' ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300') + '">포지션 화면</button></div>' +
      '<button data-zoom="1" class="px-2.5 py-1 rounded-lg bg-slate-800 text-xs text-slate-300">🔍 확대/축소</button></div>' +
      '<div class="w-full overflow-auto max-h-64 sm:max-h-80 rounded-xl bg-slate-950 border border-slate-800">' +
      (src ? '<img src="' + src + '" class="h-auto" style="width:' + (zoomed ? '165%' : '100%') + ';max-width:none" alt="원본 스크린샷" />' : '<div class="py-10 text-center text-xs text-slate-500">이 화면의 사진이 없습니다.</div>') + '</div></div>';
    if (flags.length) html += '<div class="bg-amber-500/10 border border-amber-500/40 rounded-2xl p-3.5"><div class="text-xs font-bold text-amber-300 mb-1">⚠ 자동 검증 의심 항목 (노란색 칸을 확인해 주세요)</div><ul class="list-disc list-inside text-xs text-amber-200/90 space-y-0.5">' + flags.map(function (f) { return '<li>' + esc(f) + '</li>'; }).join('') + '</ul></div>';
    html += '<div class="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3"><div class="flex items-center justify-between border-b border-slate-800 pb-2"><h3 class="text-sm font-bold text-white">1. 기본 정보 · 포지션 · 선호 플레이</h3>' +
      '<label class="inline-flex items-center gap-1.5 text-xs text-sky-300 font-semibold"><input type="checkbox" data-gk="1" ' + (p._isGK ? 'checked' : '') + ' /> 골키퍼 능력치</label></div><div class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">';
    BASIC_FIELDS.forEach(function (f) {
      var wide = /positions_map|traits|recommended_role|viewed_role|profile_positions|natural_pos/.test(f[0]);
      html += '<div class="' + (wide ? 'col-span-2' : '') + '"><label class="block text-slate-400 mb-1">' + f[1] + '</label><input data-field="' + f[0] + '" type="' + f[2] + '" ' + (f[2] === 'number' ? 'step="any" ' : '') +
        'value="' + esc(p[f[0]]) + '" class="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white ' + (p._suspect[f[0]] ? 'suspect-cell' : '') + '" /></div>';
    });
    ['left', 'right'].forEach(function (side) {
      var k = 'foot_' + side + '_color';
      html += '<div><label class="block text-slate-400 mb-1">' + (side === 'left' ? '왼발' : '오른발') + ' 아이콘 색</label><select data-field="' + k + '" class="w-full px-2 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white">' +
        ['green', 'yellow', 'orange', 'red', 'unknown'].map(function (c) { return '<option value="' + c + '" ' + (p[k] === c ? 'selected' : '') + '>' + c + '</option>'; }).join('') + '</select></div>';
    });
    html += '</div></div>';
    var set = Core.statNamesFor(p._isGK), titles = p._isGK ? ['골키핑', '정신', '신체'] : ['기술', '정신', '신체'], keys = (p.key_attrs || '').split(';');
    html += '<div class="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3"><div class="border-b border-slate-800 pb-2"><h3 class="text-sm font-bold text-white">2. 능력치 (상자 색으로 교차 검증)</h3>' +
      '<p class="text-[11px] text-slate-400">빨강 1~4, 주황 5~9, 파랑 10~14, 초록 15~20. 왼쪽 체크 = 역할 핵심 능력치(파란 띠). “OCR” 표시는 글자 읽기로 얻은 값이라 꼭 확인하세요.</p></div><div class="grid grid-cols-1 sm:grid-cols-3 gap-3">';
    set.forEach(function (col, ci) {
      html += '<div class="space-y-1.5"><div class="text-[11px] font-bold text-slate-400 px-1">' + titles[ci] + '</div>';
      col.forEach(function (n) {
        var v = p[n], color = (p._colors && p._colors[n]) || inferColor(v), isKey = keys.indexOf(n) >= 0, sus = p._suspect[n];
        html += '<div class="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-950/80 border ' + (isKey ? 'border-sky-600/80' : 'border-slate-800') + ' ' + (sus ? 'suspect-cell' : '') + '">' +
          '<label class="flex items-center gap-1.5 text-xs text-slate-200 truncate"><input type="checkbox" data-key="' + n + '" ' + (isKey ? 'checked' : '') + ' /><span class="truncate">' + STAT_KO[n] + '</span>' +
          (p._src && p._src[n] === 'ocr' ? '<span class="text-[9px] text-amber-300">OCR</span>' : '') + '</label>' +
          '<input type="number" min="1" max="20" data-stat="' + n + '" value="' + esc(v) + '" class="w-14 text-center py-1 rounded-lg font-bold text-xs stat-' + color + '" /></div>';
      });
      html += '</div>';
    });
    html += '</div></div>';
    body.innerHTML = html;
  }
  function renderSquad() {
    var snap = activeSnap(), tb = $('squad-body'); if (!snap) return;
    var kw = ($('squad-search').value || '').toLowerCase(), by = $('squad-sort').value;
    var list = snap.players.filter(function (p) { return [p.name, p.natural_pos, p.recommended_role].join(' ').toLowerCase().indexOf(kw) >= 0; });
    list.sort(function (a, b) {
      if (by === 'stars') return (parseFloat(b.stars) || 0) - (parseFloat(a.stars) || 0);
      if (by === 'age') return (parseInt(a.age, 10) || 99) - (parseInt(b.age, 10) || 99);
      if (by === 'verified') return (a.verified === 'true' ? 1 : 0) - (b.verified === 'true' ? 1 : 0);
      return (a.name || '').localeCompare(b.name || '');
    });
    $('squad-count').textContent = list.length;
    tb.innerHTML = list.length ? list.map(function (p) {
      var ok = p.verified === 'true', idx = snap.players.indexOf(p);
      return '<tr data-open="' + idx + '" class="cursor-pointer"><td class="p-3"><span class="px-2 py-0.5 rounded-full text-[11px] font-semibold ' + (ok ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300') + '">' + (ok ? '완료' : '대기') + '</span></td>' +
        '<td class="p-3 font-bold text-white">' + esc(p.name) + '</td><td class="p-3 text-slate-300">' + esc(p.age || '-') + '</td><td class="p-3 text-slate-300">' + esc(p.natural_pos || '-') + '</td>' +
        '<td class="p-3 text-sky-300">' + esc(p.recommended_role || '-') + '</td><td class="p-3 text-amber-400 font-bold">★ ' + esc(p.stars || '-') + '</td><td class="p-3 text-slate-300">' + esc(p.value_text || '-') + '</td>' +
        '<td class="p-3 text-right"><button data-del-player="' + idx + '" class="px-2 py-1 rounded bg-rose-950 text-rose-300 text-[11px]">삭제</button></td></tr>';
    }).join('') : '<tr><td colspan="8" class="p-6 text-center text-slate-500">표시할 선수가 없습니다.</td></tr>';
  }
  function renderExport() {
    var snap = activeSnap(); if (!snap) return;
    $('export-filename').textContent = exportName(snap); $('csv-preview').value = generateCSV(snap);
  }

  // ===== 동작 =====
  function updateField(key, value) {
    var snap = activeSnap(), p = snap && snap.players[reviewIndex]; if (!p) return;
    p[key] = value;
    if (key === 'value_text') { var m = Core.normalizeMoney(value); if (m) { p.value_text = m; p.value_gbp = Core.moneyToNumber(m); } }
    if (key === 'wage_text') { var w = Core.normalizeMoney(value); if (w) { p.wage_text = w; p.wage_gbp = Core.moneyToNumber(w); } }
    if (p._bad) delete p._bad[key];
    p.verified = 'false'; saveSnapshot(snap); renderReview(); refreshBadges();
  }
  function updateStat(name, value) {
    var snap = activeSnap(), p = snap && snap.players[reviewIndex]; if (!p) return;
    var id = cellId(p, name), n = parseInt(value, 10);
    if (id) { p._cells[id] = p._cells[id] || { glyphs: [], color: 'unknown' }; p._cells[id].value = isNaN(n) ? null : n; p._cells[id].src = 'user'; }
    p[name] = isNaN(n) ? '' : String(n); p._src[name] = 'user';
    p.verified = 'false'; saveSnapshot(snap); renderReview(); refreshBadges();
  }
  function toggleKey(name, on) {
    var snap = activeSnap(), p = snap && snap.players[reviewIndex], id = p && cellId(p, name); if (!id) return;
    p._cells[id].key = on; applyCells(p); saveSnapshot(snap); renderReview();
  }
  function toggleGK(on) {
    var snap = activeSnap(), p = snap && snap.players[reviewIndex]; if (!p) return;
    p._isGK = on; applyCells(p); p.verified = 'false'; saveSnapshot(snap); renderReview();
  }
  function confirmCurrent() {
    var snap = activeSnap(), p = snap && snap.players[reviewIndex]; if (!p) return;
    p.verified = 'true';
    var learned = learnFromRecord(p), filled = rematchUnknown(snap);
    validateRecord(p, snap);
    Promise.all([saveSnapshot(snap), saveTemplates()]).then(function () {
      toast(p.name + ' 확인 완료!' + (learned ? ' (숫자 모양 ' + learned + '개 학습)' : '') + (filled ? ' 다른 선수 ' + filled + '칸 자동 채움' : ''), 'success');
      var nx = -1;
      for (var i = 1; i <= snap.players.length; i++) { var k = (reviewIndex + i) % snap.players.length; if (snap.players[k].verified !== 'true') { nx = k; break; } }
      if (nx >= 0) reviewIndex = nx;
      refresh();
    });
  }
  function refreshBadges() {
    var snap = activeSnap(), pending = snap ? snap.players.filter(function (p) { return p.verified !== 'true'; }).length : 0;
    $('home-pending').textContent = pending + '명'; $('nav-dot').classList.toggle('hidden', pending === 0);
  }
  var delTimer = null, delArmed = null;
  function deletePlayer(idx) {
    var snap = activeSnap(); if (!snap) return;
    if (delArmed !== 'p' + idx) { delArmed = 'p' + idx; toast('한 번 더 누르면 삭제됩니다.', 'warn'); clearTimeout(delTimer); delTimer = setTimeout(function () { delArmed = null; }, 3000); return; }
    delArmed = null; var r = snap.players.splice(idx, 1);
    saveSnapshot(snap).then(function () { refresh(); toast((r[0] && r[0].name) + ' 삭제됨', 'info'); });
  }
  function deleteSnapshot(id) {
    if (delArmed !== 's' + id) { delArmed = 's' + id; toast('한 번 더 누르면 스냅샷이 삭제됩니다.', 'warn'); clearTimeout(delTimer); delTimer = setTimeout(function () { delArmed = null; }, 3000); return; }
    delArmed = null;
    S.snapshots = S.snapshots.filter(function (s) { return s.id !== id; });
    if (!S.snapshots.length) S.snapshots.push(makeSnapshot('2026-27 시작', '2026-07-21'));
    if (S.activeId === id) S.activeId = S.snapshots[0].id;
    Promise.all([deleteSnapshotRow(id), saveSnapshot(activeSnap()), saveMeta()]).then(refresh);
  }
  function makeSnapshot(label, date) { return { id: 'snap-' + Date.now(), season_label: label, game_date: date, players: [] }; }
  function shareCSV() {
    var snap = activeSnap(); if (!snap || !snap.players.length) return toast('내보낼 선수가 없습니다.', 'warn');
    var name = exportName(snap), file = new File(['\uFEFF' + generateCSV(snap)], name, { type: 'text/csv' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) navigator.share({ title: name, files: [file] }).catch(function () {});
    else download(name, '\uFEFF' + generateCSV(snap), 'text/csv;charset=utf-8');
  }
  function backupAll() {
    download('FMM27_Scanner_Backup_' + new Date().toISOString().slice(0, 10) + '.json',
      JSON.stringify({ version: 2, exportedAt: new Date().toISOString(), snapshots: S.snapshots, templates: S.templates }), 'application/json');
    toast('백업 파일을 저장했습니다.', 'success');
  }
  function restoreBackup(file) {
    var rd = new FileReader();
    rd.onload = function () {
      try {
        var o = JSON.parse(rd.result);
        if (!Array.isArray(o.snapshots)) throw new Error('형식 오류');
        S.snapshots = o.snapshots; S.templates = o.templates || {}; S.activeId = S.snapshots[0] ? S.snapshots[0].id : null;
        if (!S.snapshots.length) S.snapshots.push(makeSnapshot('2026-27 시작', '2026-07-21'));
        S.activeId = S.snapshots[0].id;
        Promise.all(S.snapshots.map(saveSnapshot).concat([saveTemplates(), saveMeta()])).then(function () { reviewIndex = 0; refresh(); toast('백업을 복원했습니다.', 'success'); });
      } catch (e) { toast('올바르지 않은 백업 파일입니다.', 'warn'); }
    };
    rd.readAsText(file);
  }

  // ===== 이벤트 연결 =====
  function bind() {
    document.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target : e.target.parentElement; if (!t) return;
      var el;
      if ((el = t.closest('[data-nav]'))) return navigate(el.getAttribute('data-nav'));
      if ((el = t.closest('[data-go]'))) return navigate(el.getAttribute('data-go'));
      if ((el = t.closest('[data-del-snap]'))) { e.stopPropagation(); return deleteSnapshot(el.getAttribute('data-del-snap')); }
      if ((el = t.closest('[data-snap]'))) { S.activeId = el.getAttribute('data-snap'); reviewIndex = 0; saveMeta(); return refresh(); }
      if ((el = t.closest('[data-del-player]'))) { e.stopPropagation(); return deletePlayer(+el.getAttribute('data-del-player')); }
      if ((el = t.closest('[data-open]'))) { reviewIndex = +el.getAttribute('data-open'); return navigate('review'); }
      if ((el = t.closest('[data-imgtab]'))) { imgTab = el.getAttribute('data-imgtab'); return renderReview(); }
      if (t.closest('[data-zoom]')) { zoomed = !zoomed; return renderReview(); }
    });
    document.addEventListener('change', function (e) {
      var t = e.target, v;
      if ((v = t.getAttribute('data-field'))) return updateField(v, t.value);
      if ((v = t.getAttribute('data-stat'))) return updateStat(v, t.value);
      if ((v = t.getAttribute('data-key'))) return toggleKey(v, t.checked);
      if (t.getAttribute('data-gk')) return toggleGK(t.checked);
    });
    $('btn-new-snapshot').onclick = function () { $('modal-snapshot').classList.remove('hidden'); };
    $('modal-cancel').onclick = function () { $('modal-snapshot').classList.add('hidden'); };
    $('modal-create').onclick = function () {
      var s = makeSnapshot($('modal-label').value.trim() || '새 스냅샷', $('modal-date').value.trim() || '2026-07-21');
      S.snapshots.unshift(s); S.activeId = s.id; reviewIndex = 0;
      Promise.all([saveSnapshot(s), saveMeta()]).then(function () { $('modal-snapshot').classList.add('hidden'); refresh(); toast('스냅샷을 만들었습니다.', 'success'); });
    };
    $('file-input').addEventListener('change', function (e) { if (e.target.files.length) { importFiles(e.target.files); e.target.value = ''; } });
    $('btn-go-review').onclick = function () { navigate('review'); };
    $('btn-prev').onclick = function () { reviewIndex--; renderReview(); };
    $('btn-next').onclick = function () { reviewIndex++; renderReview(); };
    $('btn-confirm').onclick = confirmCurrent;
    $('squad-search').oninput = renderSquad; $('squad-sort').onchange = renderSquad;
    $('btn-csv-download').onclick = function () {
      var snap = activeSnap(); if (!snap || !snap.players.length) return toast('내보낼 선수가 없습니다.', 'warn');
      download(exportName(snap), '\uFEFF' + generateCSV(snap), 'text/csv;charset=utf-8'); toast('CSV를 저장했습니다.', 'success');
    };
    $('btn-csv-share').onclick = shareCSV;
    $('btn-csv-copy').onclick = function () {
      var txt = $('csv-preview').value;
      (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(function () { toast('복사했습니다.', 'success'); })
        .catch(function () { $('csv-preview').select(); document.execCommand('copy'); toast('복사했습니다.', 'success'); });
    };
    $('btn-backup').onclick = backupAll;
    $('backup-input').addEventListener('change', function (e) { if (e.target.files[0]) restoreBackup(e.target.files[0]); e.target.value = ''; });
  }

  // ===== 설치 / 오프라인 / 공유로 받기 =====
  function setupPWA() {
    var badge = $('net-badge');
    function net() { badge.textContent = navigator.onLine ? '● 온라인' : '● 오프라인'; badge.className = 'px-2.5 py-1 rounded-full text-[11px] font-medium bg-slate-800 border border-slate-700 ' + (navigator.onLine ? 'text-emerald-400' : 'text-amber-300'); }
    net(); window.addEventListener('online', net); window.addEventListener('offline', net);
    var deferred = null;
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault(); deferred = e; var b = $('btn-install'); b.classList.remove('hidden');
      b.onclick = function () { deferred.prompt(); deferred.userChoice.then(function () { deferred = null; b.classList.add('hidden'); }); };
    });
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(function () {});
  }
  function receiveShared() {
    if (!/[?&]shared=1/.test(location.search) || !window.caches) return Promise.resolve();
    return caches.open('fmm27-shared').then(function (cache) {
      return cache.keys().then(function (keys) {
        return Promise.all(keys.map(function (k) {
          return cache.match(k).then(function (res) { return res.blob(); }).then(function (blob) {
            var name = decodeURIComponent(k.url.split('/').pop());
            return cache.delete(k).then(function () { return new File([blob], name, { type: blob.type || 'image/jpeg' }); });
          });
        }));
      });
    }).then(function (files) {
      history.replaceState(null, '', location.pathname);
      if (files.length) { navigate('import'); return importFiles(files); }
    }).catch(function () {});
  }

  // ===== 시작 =====
  function init() {
    bind(); setupPWA();
    return loadAll().then(function () {
      if (!S.snapshots.length) { var s = makeSnapshot('2026-27 시작', '2026-07-21'); S.snapshots.push(s); S.activeId = s.id; saveSnapshot(s); saveMeta(); }
      S.snapshots.forEach(function (sn) { sn.players.forEach(function (p) { if (!p._bad) p._bad = {}; if (!p._suspect) p._suspect = {}; }); });
      navigate('home'); refresh(); return receiveShared();
    });
  }
  // 시험용 입구 (화면 없이 읽기·학습·CSV를 검사할 때 사용)
  window.FMMApp = { S: S, importDecoded: importDecoded, confirmAt: function (i) { reviewIndex = i; confirmCurrent(); }, generateCSV: generateCSV, activeSnap: activeSnap,
    updateStat: function (i, n, v) { reviewIndex = i; updateStat(n, v); }, updateField: function (i, k, v) { reviewIndex = i; updateField(k, v); }, init: init, CSV_COLUMNS: CSV_COLUMNS };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
