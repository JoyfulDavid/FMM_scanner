/* FMM27 선수 스캐너 - 읽기 엔진 (화면 없이 동작하는 순수 함수 모음)
 * 브라우저에서는 window.FMMCore, Node에서는 require()로 사용한다.
 * img = { width, height, data(RGBA) } 형태의 이미지 한 장을 입력으로 받는다.
 * 모든 좌표는 기준 해상도 1972x1248 기준이며 사진 크기에 맞춰 비율로 환산한다.
 */
(function (root) {
  'use strict';

  var BASE_W = 1972, BASE_H = 1248;

  // ---------- 좌표표 (기획서 5장, 실제 사진으로 확인함) ----------
  var ROI = {
    gameDate: [1445, 25, 1665, 125],
    name: [410, 15, 900, 65],
    age: [590, 165, 710, 215],
    dob: [585, 222, 715, 258],
    nationality: [630, 262, 800, 305],
    caps: [630, 315, 800, 347],
    value: [850, 165, 985, 215],
    wage: [1125, 165, 1235, 215],
    contract: [1020, 262, 1210, 305],
    status: [870, 493, 1005, 540],
    type: [200, 480, 490, 525],
    foot: [1560, 530, 1715, 580],
    roleHdr: [215, 615, 570, 660],
    posHdr: [1330, 615, 1945, 660],
    naturalPos: [380, 215, 870, 262],
    recRole: [470, 500, 780, 545],
    viewRole: [495, 660, 760, 697]
  };
  var STAT_Y = [709, 773, 838, 902, 965, 1027, 1089];
  var STAT_X = [[685, 768], [1280, 1362], [1873, 1960]];
  var STAT_HALF_H = 26;
  var BAND_X = [560, 1160, 1700];           // 능력치 이름과 숫자 상자 사이의 빈 곳(파란 띠 확인용)
  var STATE_X = [1500, 1960];               // 3열 4~7번째 줄(컨디션, 사기, 폼, 평균 평점) 값 위치
  var TRAIT_Y = [818, 896, 974];
  var TRAIT_X = [200, 930];
  var STAR_SLOTS = [[268, 297], [298, 329], [330, 359], [360, 391], [392, 420]];
  var STAR_Y = [540, 582];
  var FOOT_PT = { left: [1397, 556], right: [1880, 556] };
  var MAP_X = [1215, 1512, 1808];
  var MAP_Y = [297, 440, 582, 724, 866, 1046];
  var MAP_GRID = [
    [null, 'ST', null],
    ['AML', 'AMC', 'AMR'],
    ['ML', 'MC', 'MR'],
    ['WBL', 'DM', 'WBR'],
    ['DL', 'DC', 'DR'],
    [null, 'GK', null]
  ];

  var STATS_OUTFIELD = [
    ['aerial', 'crossing', 'dribbling', 'passing', 'shooting', 'tackling', 'technique'],
    ['aggression', 'creativity', 'decisions', 'leadership', 'movement', 'positioning', 'teamwork'],
    ['pace', 'stamina', 'strength']
  ];
  var STATS_GK = [
    ['aerial', 'agility', 'communication', 'handling', 'kicking', 'reflexes', 'technique'],
    ['aggression', 'creativity', 'decisions', 'leadership', 'throwing', 'positioning', 'teamwork'],
    ['pace', 'stamina', 'strength']
  ];
  var ALL_STAT_NAMES = ['aerial', 'crossing', 'dribbling', 'passing', 'shooting', 'tackling', 'technique',
    'aggression', 'creativity', 'decisions', 'leadership', 'movement', 'positioning', 'teamwork',
    'pace', 'stamina', 'strength', 'agility', 'communication', 'handling', 'kicking', 'reflexes', 'throwing'];

  // ---------- 색 기준값 (실제 사진에서 측정) ----------
  var STAT_COLORS = { red: [153, 29, 37], orange: [238, 148, 12], blue: [38, 61, 105], green: [75, 130, 0] };
  var STAT_RANGE = { red: [1, 4], orange: [5, 9], blue: [10, 14], green: [15, 20] };
  var FOOT_COLORS = { green: [34, 232, 33], yellow: [248, 205, 48], orange: [238, 155, 63], red: [200, 50, 50] };
  var MAP_COLORS = {
    G1: [0, 232, 0], G: [68, 179, 74], Y: [201, 203, 40], A: [255, 205, 2], O: [238, 152, 31], X: [112, 171, 138]
  };

  // ---------- 기본 도구 ----------
  function sc(img) { return { x: img.width / BASE_W, y: img.height / BASE_H }; }
  function R(v) { return Math.round(v); }
  function box(img, b) {
    var s = sc(img);
    return [R(b[0] * s.x), R(b[1] * s.y), R(b[2] * s.x), R(b[3] * s.y)];
  }
  function median(arr) {
    arr.sort(function (a, b) { return a - b; });
    return arr[arr.length >> 1];
  }
  function dist(a, b) {
    var dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];
    return Math.sqrt(dr * dr + dg * dg + db * db);
  }
  function nearest(rgb, refs, maxDist) {
    var best = null, bd = 1e9;
    for (var k in refs) {
      var d = dist(rgb, refs[k]);
      if (d < bd) { bd = d; best = k; }
    }
    return bd <= maxDist ? best : null;
  }
  // 사각형 안 픽셀의 채널별 중앙값. filter(r,g,b)가 false인 픽셀은 제외
  function medianColor(img, x1, y1, x2, y2, filter) {
    var rs = [], gs = [], bs = [], w = img.width, h = img.height, d = img.data;
    x1 = Math.max(0, x1); y1 = Math.max(0, y1); x2 = Math.min(w - 1, x2); y2 = Math.min(h - 1, y2);
    for (var y = y1; y <= y2; y++) {
      for (var x = x1; x <= x2; x++) {
        var i = (y * w + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2];
        if (filter && !filter(r, g, b)) continue;
        rs.push(r); gs.push(g); bs.push(b);
      }
    }
    if (!rs.length) return null;
    return [median(rs), median(gs), median(bs)];
  }

  // ---------- 화면 종류 구분 ----------
  // 포지션 화면은 오른쪽에 녹색 잔디 지도가 크게 나온다.
  function classifyScreen(img) {
    var s = sc(img);
    var c = medianColor(img, R(1300 * s.x), R(200 * s.y), R(1340 * s.x), R(240 * s.y));
    if (c && c[1] > 120 && c[0] < 90 && c[2] < 120 && c[1] > c[2] + 40) return 'position';
    return 'profile';
  }

  // ---------- 능력치 상자 색 ----------
  function cellBox(img, col, row) {
    var s = sc(img);
    var cy = STAT_Y[row] * s.y, hh = STAT_HALF_H * s.y;
    return [R(STAT_X[col][0] * s.x), R(cy - hh), R(STAT_X[col][1] * s.x), R(cy + hh)];
  }
  function statBoxColor(img, col, row) {
    var b = cellBox(img, col, row);
    var c = medianColor(img, b[0], b[1], b[2], b[3], function (r, g, bl) { return Math.min(r, g, bl) < 150; });
    if (!c) return 'unknown';
    return nearest(c, STAT_COLORS, 70) || 'unknown';
  }

  // ---------- 숫자 글자 읽기 (템플릿 매칭) ----------
  var TW = 12, TH = 20;

  // 숫자 칸에서 흰색 글자(세 색 채널이 모두 밝은 픽셀)를 찾아 글자별로 나눈다.
  function readCellGlyphs(img, col, row) {
    var b = cellBox(img, col, row), s = sc(img);
    var mx = Math.max(1, R(5 * s.x)), my = Math.max(1, R(4 * s.y));
    var w = b[2] - b[0], h = b[3] - b[1], d = img.data, W = img.width;
    var mask = new Uint8Array(w * h), gray = new Uint8Array(w * h);
    for (var y = my; y < h - my; y++) {
      for (var x = mx; x < w - mx; x++) {
        var i = ((b[1] + y) * W + (b[0] + x)) * 4;
        var m = Math.min(d[i], d[i + 1], d[i + 2]);
        if (m > 150) { mask[y * w + x] = 1; gray[y * w + x] = m; }
      }
    }
    var cols = [];
    for (var x2 = 0; x2 < w; x2++) {
      var any = 0;
      for (var y2 = 0; y2 < h; y2++) if (mask[y2 * w + x2]) { any = 1; break; }
      cols.push(any);
    }
    var runs = [], start = -1;
    for (var k = 0; k < w; k++) {
      if (cols[k] && start < 0) start = k;
      if (!cols[k] && start >= 0) { runs.push([start, k - 1]); start = -1; }
    }
    if (start >= 0) runs.push([start, w - 1]);
    var glyphs = [];
    for (var r = 0; r < runs.length; r++) {
      var x0 = runs[r][0], x1 = runs[r][1], top = h, bot = -1;
      for (var yy = 0; yy < h; yy++)
        for (var xx = x0; xx <= x1; xx++) if (mask[yy * w + xx]) { if (yy < top) top = yy; if (yy > bot) bot = yy; }
      var gw = x1 - x0 + 1, gh = bot - top + 1;
      if (gw < 2 || gh < Math.max(6, R(10 * s.y))) continue;   // 잡티 제거
      glyphs.push({ v: resample(gray, w, x0, top, gw, gh), a: gw / gh });
    }
    return glyphs;
  }
  // 글자 영역을 12x20 칸으로 줄여서(쌍선형) 숫자 배열로 만든다
  function resample(gray, stride, x0, y0, gw, gh) {
    var out = new Array(TW * TH);
    for (var ty = 0; ty < TH; ty++) {
      var fy = (ty + 0.5) * gh / TH - 0.5;
      var y1 = Math.floor(fy), wy = fy - y1;
      var ya = Math.min(gh - 1, Math.max(0, y1)), yb = Math.min(gh - 1, Math.max(0, y1 + 1));
      for (var tx = 0; tx < TW; tx++) {
        var fx = (tx + 0.5) * gw / TW - 0.5;
        var x1 = Math.floor(fx), wx = fx - x1;
        var xa = Math.min(gw - 1, Math.max(0, x1)), xb = Math.min(gw - 1, Math.max(0, x1 + 1));
        var p00 = gray[(y0 + ya) * stride + x0 + xa], p01 = gray[(y0 + ya) * stride + x0 + xb];
        var p10 = gray[(y0 + yb) * stride + x0 + xa], p11 = gray[(y0 + yb) * stride + x0 + xb];
        var v = p00 * (1 - wx) * (1 - wy) + p01 * wx * (1 - wy) + p10 * (1 - wx) * wy + p11 * wx * wy;
        out[ty * TW + tx] = Math.round(v);
      }
    }
    return out;
  }
  function normalize(v) {
    var n = v.length, mean = 0, i;
    for (i = 0; i < n; i++) mean += v[i];
    mean /= n;
    var out = new Array(n), ss = 0;
    for (i = 0; i < n; i++) { out[i] = v[i] - mean; ss += out[i] * out[i]; }
    var norm = Math.sqrt(ss) || 1;
    for (i = 0; i < n; i++) out[i] /= norm;
    return out;
  }
  // templates = { "0": [{v:[...], a:0.5}, ...], "1": [...] }
  function matchGlyph(glyph, templates) {
    var gv = normalize(glyph.v), best = null, bestScore = -9;
    for (var digit in templates) {
      var list = templates[digit];
      for (var i = 0; i < list.length; i++) {
        var t = list[i];
        if (!t._n) Object.defineProperty(t, '_n', { value: normalize(t.v), enumerable: false });
        var dot = 0;
        for (var k = 0; k < gv.length; k++) dot += gv[k] * t._n[k];
        var score = dot - 0.5 * Math.abs(glyph.a - t.a);
        if (score > bestScore) { bestScore = score; best = digit; }
      }
    }
    return { digit: best, score: bestScore };
  }
  // 한 칸의 숫자 읽기. 모르는 글자가 있으면 value=null
  var GLYPH_MIN_SCORE = 0.86;   // 시험 결과: 맞는 글자 최저 0.889, 모르는 글자 최고 0.812
  function readNumber(img, col, row, templates) {
    var glyphs = readCellGlyphs(img, col, row);
    var res = { value: null, glyphs: glyphs, minScore: null, reason: '' };
    if (glyphs.length < 1 || glyphs.length > 2) { res.reason = 'glyph-count'; return res; }
    var digits = '', min = 9;
    for (var i = 0; i < glyphs.length; i++) {
      var m = matchGlyph(glyphs[i], templates || {});
      if (m.digit === null) { res.reason = 'no-template'; return res; }
      if (m.score < min) min = m.score;
      digits += m.digit;
    }
    res.minScore = min;
    if (min < GLYPH_MIN_SCORE) { res.reason = 'low-score'; return res; }
    res.value = parseInt(digits, 10);
    return res;
  }

  // ---------- 별, 발, 파란 띠, 선호 플레이, 포지션 지도 ----------
  function readStars(img) {
    var s = sc(img), total = 0;
    var y1 = R(STAR_Y[0] * s.y), y2 = R(STAR_Y[1] * s.y);
    for (var i = 0; i < STAR_SLOTS.length; i++) {
      var x1 = R(STAR_SLOTS[i][0] * s.x), x2 = R(STAR_SLOTS[i][1] * s.x), cols = 0, n = x2 - x1 + 1;
      for (var x = x1; x <= x2; x++) {
        var has = false;
        for (var y = y1; y <= y2 && !has; y++) {
          var p = (y * img.width + x) * 4, r = img.data[p], g = img.data[p + 1], b = img.data[p + 2];
          if (r > 200 && g > 90 && g < 190 && b < 90) has = true;
        }
        if (has) cols++;
      }
      var f = cols / n;
      total += f < 0.25 ? 0 : (f < 0.75 ? 0.5 : 1);
    }
    return total;
  }
  function readFootColors(img) {
    var s = sc(img), out = {};
    ['left', 'right'].forEach(function (side) {
      var cx = R(FOOT_PT[side][0] * s.x), cy = R(FOOT_PT[side][1] * s.y), r = Math.max(4, R(10 * s.x));
      var c = medianColor(img, cx - r, cy - r, cx + r, cy + r);
      out[side] = c ? (nearest(c, FOOT_COLORS, 80) || 'unknown') : 'unknown';
    });
    return out;
  }
  // 파란 띠가 칠해진 줄 = 이 역할의 핵심 능력치. 결과: keyRows[col][row] = true/false
  function readKeyRows(img) {
    var s = sc(img), out = [[], [], []];
    for (var col = 0; col < 3; col++) {
      for (var row = 0; row < 7; row++) {
        var cx = R(BAND_X[col] * s.x), cy = R(STAT_Y[row] * s.y), rx = Math.max(3, R(15 * s.x)), ry = Math.max(3, R(8 * s.y));
        var c = medianColor(img, cx - rx, cy - ry, cx + rx, cy + ry);
        out[col][row] = !!(c && c[2] > 70 && c[1] > 38 && c[2] - c[0] > 50);
      }
    }
    return out;
  }
  // 선호 플레이 줄: 글자가 있는지, 색, 글자 폭(None 구분용)
  function readTraitRows(img) {
    var s = sc(img), rows = [];
    for (var t = 0; t < TRAIT_Y.length; t++) {
      var y1 = R((TRAIT_Y[t] - 24) * s.y), y2 = R((TRAIT_Y[t] + 24) * s.y);
      var x1 = R(TRAIT_X[0] * s.x), x2 = R(TRAIT_X[1] * s.x);
      var rs = 0, gs = 0, bs = 0, n = 0, minX = 1e9, maxX = -1;
      for (var y = y1; y <= y2; y++) {
        for (var x = x1; x <= x2; x++) {
          var p = (y * img.width + x) * 4, r = img.data[p], g = img.data[p + 1], b = img.data[p + 2];
          if (0.299 * r + 0.587 * g + 0.114 * b > 115) {
            rs += r; gs += g; bs += b; n++;
            if (x < minX) minX = x; if (x > maxX) maxX = x;
          }
        }
      }
      var minPx = 15 * s.x * s.y;
      if (n < minPx) { rows.push({ present: false }); continue; }
      var r2 = rs / n, g2 = gs / n, b2 = bs / n, color = 'white';
      if (g2 > r2 + 32 && g2 > b2 + 32) color = 'green';
      else if (r2 > g2 + 42 && r2 > b2 + 42) color = 'red';
      var width = (maxX - minX + 1) / s.x;
      rows.push({ present: true, color: color, width: width, isNone: width < 110,
        box: [minX, y1, maxX, y2] });
    }
    return rows;
  }
  function readMapDots(img) {
    var s = sc(img), tokens = [], map = {};
    for (var r = 0; r < MAP_GRID.length; r++) {
      for (var c = 0; c < 3; c++) {
        var pos = MAP_GRID[r][c];
        if (!pos) continue;
        var cx = R(MAP_X[c] * s.x), cy = R(MAP_Y[r] * s.y), k = Math.max(3, R(6 * s.x));
        var col = medianColor(img, cx - k, cy - k, cx + k, cy + k);
        var code = col ? (nearest(col, MAP_COLORS, 60) || 'X') : 'X';
        map[pos] = code;
        if (code !== 'X') tokens.push(pos + ':' + code);
      }
    }
    return { tokens: tokens, map: map };
  }

  // ---------- 글자 파서 ----------
  var MONTHS = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function parseDate(text) {            // 29/8/2008 -> 2008-08-29 (일/월/연)
    var m = /(\d{1,2})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{4})/.exec(text || '');
    if (!m) return null;
    var d = +m[1], mo = +m[2], y = +m[3];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return y + '-' + pad(mo) + '-' + pad(d);
  }
  function parseGameDate(text) {        // "TUESDAY 21ST JUL 2026" -> 2026-07-21
    var m = /(\d{1,2})\s*(?:ST|ND|RD|TH)?\s+([A-Za-z]{3})[A-Za-z]*\s+(\d{4})/.exec(text || '');
    if (!m) return null;
    var mo = MONTHS[m[2].toUpperCase()];
    if (!mo) return null;
    return m[3] + '-' + pad(mo) + '-' + pad(+m[1]);
  }
  function normalizeMoney(text) {       // 'F4.7M' / '10K' -> '£4.7M' / '£10K'
    var t = String(text || '').replace(/\s+/g, '').replace(/[^£€F\d.KkMm]/g, '');
    t = t.replace(/^[F€]/, '£').toUpperCase().replace('£', '£');
    if (/^\d/.test(t)) t = '£' + t;
    return /^£\d+(\.\d+)?[KM]$/.test(t) ? t : null;
  }
  function moneyToNumber(t) {
    var m = /^£(\d+(?:\.\d+)?)([KM])$/.exec(t || '');
    if (!m) return '';
    return Math.round(parseFloat(m[1]) * (m[2] === 'M' ? 1e6 : 1e3));
  }
  function parseCaps(text) {            // 'Uncapped' / '1 cap / 0 goals'
    var t = String(text || '');
    if (/uncapped/i.test(t)) return { caps: 0, goals: 0 };
    var m = /(\d+)\s*caps?\s*\/\s*(\d+)\s*goals?/i.exec(t);
    return m ? { caps: +m[1], goals: +m[2] } : null;
  }
  function ageOn(dobIso, dateIso) {
    var d = /^(\d{4})-(\d\d)-(\d\d)$/.exec(dobIso || ''), g = /^(\d{4})-(\d\d)-(\d\d)$/.exec(dateIso || '');
    if (!d || !g) return null;
    var age = +g[1] - +d[1];
    if (+g[2] < +d[2] || (+g[2] === +d[2] && +g[3] < +d[3])) age--;
    return age;
  }
  function statNamesFor(isGK) { return isGK ? STATS_GK : STATS_OUTFIELD; }

  var api = {
    BASE_W: BASE_W, BASE_H: BASE_H, ROI: ROI, STAT_Y: STAT_Y, STAT_X: STAT_X, STATE_X: STATE_X,
    STATS_OUTFIELD: STATS_OUTFIELD, STATS_GK: STATS_GK, ALL_STAT_NAMES: ALL_STAT_NAMES,
    STAT_RANGE: STAT_RANGE, MAP_GRID: MAP_GRID, TRAIT_Y: TRAIT_Y, TRAIT_X: TRAIT_X, GLYPH_MIN_SCORE: GLYPH_MIN_SCORE,
    box: box, classifyScreen: classifyScreen, cellBox: cellBox, statBoxColor: statBoxColor,
    readCellGlyphs: readCellGlyphs, matchGlyph: matchGlyph, readNumber: readNumber,
    readStars: readStars, readFootColors: readFootColors, readKeyRows: readKeyRows,
    readTraitRows: readTraitRows, readMapDots: readMapDots,
    parseDate: parseDate, parseGameDate: parseGameDate, normalizeMoney: normalizeMoney,
    moneyToNumber: moneyToNumber, parseCaps: parseCaps, ageOn: ageOn, statNamesFor: statNamesFor
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FMMCore = api;
})(typeof window !== 'undefined' ? window : this);
