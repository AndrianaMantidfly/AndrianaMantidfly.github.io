/* PS1-style "sealed archive" screen: drawn at ~240 lines into a canvas and blown up with hard
 * pixels, like a PlayStation memory-card error. Standalone (no three.js needed), ~12 fps. */
(function () {
  'use strict';
  var cv = null, ctx = null, W = 320, H = 240, bg = null, txtCache = {}, raf = 0, last = 0, t0 = 0;

  function bayer(x, y) {
    var m = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    return m[(y & 3) * 4 + (x & 3)] / 16 - 0.5;
  }
  function q5(v, d) { return Math.max(0, Math.min(255, Math.floor((v / 255) * 31 + 0.5 + d) / 31 * 255)); }

  function buildBg() {
    bg = ctx.createImageData(W, H);
    var d = bg.data, cx = W / 2, cy = H * 0.42;
    for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
      var dx = (x - cx) / W, dy = (y - cy) / H, r = Math.sqrt(dx * dx + dy * dy);
      var k = Math.max(0, 1 - r * 1.6);
      var b = bayer(x, y), i = (y * W + x) * 4;
      d[i] = q5(8 + 46 * k * k, b);
      d[i + 1] = q5(2 + 6 * k * k, b);
      d[i + 2] = q5(10 + 14 * k * k, b);
      d[i + 3] = 255;
      if ((y & 1) === 1) { d[i] *= 0.82; d[i + 1] *= 0.82; d[i + 2] *= 0.82; }
    }
  }

  // crisp bitmap text: draw with the 2D API, then threshold alpha (no anti-aliasing)
  function text(str, px, color, shadow) {
    var key = str + '|' + px + '|' + color;
    var c = txtCache[key];
    if (!c) {
      c = document.createElement('canvas');
      var g = c.getContext('2d');
      var font = '900 ' + px + 'px "Arial Black", Arial, sans-serif';
      g.font = font;
      var w = Math.ceil(g.measureText(str).width) + 4, h = Math.ceil(px * 1.4) + 4;
      c.width = w; c.height = h;
      g.font = font; g.textBaseline = 'middle'; g.fillStyle = '#fff';
      g.fillText(str, 2, h / 2);
      var im = g.getImageData(0, 0, w, h), d = im.data;
      var col = [parseInt(color.slice(1, 3), 16), parseInt(color.slice(3, 5), 16), parseInt(color.slice(5, 7), 16)];
      var sh = shadow ? [parseInt(shadow.slice(1, 3), 16), parseInt(shadow.slice(3, 5), 16), parseInt(shadow.slice(5, 7), 16)] : null;
      var mask = new Uint8Array(w * h);
      for (var i = 0; i < w * h; i++) mask[i] = d[i * 4 + 3] > 120 ? 1 : 0;
      for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
        var j = y * w + x, o = j * 4;
        if (mask[j]) { d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = 255; }
        else if (sh && x > 0 && y > 0 && mask[j - w - 1]) { d[o] = sh[0]; d[o + 1] = sh[1]; d[o + 2] = sh[2]; d[o + 3] = 255; }
        else d[o + 3] = 0;
      }
      g.putImageData(im, 0, 0);
      txtCache[key] = c;
    }
    return c;
  }
  function center(str, px, color, y, shadow, jx) {
    var c = text(str, px, color, shadow);
    ctx.drawImage(c, Math.round(W / 2 - c.width / 2 + (jx || 0)), Math.round(y - c.height / 2));
    return c;
  }
  // 5x7 bitmap font (uppercase Latin + Cyrillic + digits) — PS1 BIOS / memory-card menu look
  var G = {};
  (function () {
    var src = {
      'A': '.###.#...##...#######...##...##...#', 'B': '####.#...##...#####.#...##...#####.', 'C': '.###.#...##....#....#....#...#.###.',
      'D': '####.#...##...##...##...##...#####.', 'E': '######....#....####.#....#....#####', 'F': '######....#....####.#....#....#....',
      'G': '.###.#...##....#.####...##...#.###.', 'H': '#...##...##...#######...##...##...#', 'I': '.###...#....#....#....#....#...###.',
      'J': '..###...#....#....#.#..#.#..#..##..', 'K': '#...##..#.#.#..##...#.#..#..#.#...#', 'L': '#....#....#....#....#....#....#####',
      'M': '#...###.###.#.##.#.##...##...##...#', 'N': '#...##...###..##.#.##..###...##...#', 'O': '.###.#...##...##...##...##...#.###.',
      'P': '####.#...##...#####.#....#....#....', 'Q': '.###.#...##...##...##.#.##..#..##.#', 'R': '####.#...##...#####.#.#..#..#.#...#',
      'S': '.#####....#.....###.....#....#####.', 'T': '#####..#....#....#....#....#....#..', 'U': '#...##...##...##...##...##...#.###.',
      'V': '#...##...##...##...##...#.#.#...#..', 'W': '#...##...##...##.#.##.#.##.#.#.#.#.', 'X': '#...##...#.#.#...#...#.#.#...##...#',
      'Y': '#...##...#.#.#...#....#....#....#..', 'Z': '#####....#...#...#...#...#....#####',
      'Б': '######....#....####.#...##...#####.', 'Г': '######....#....#....#....#....#....', 'Д': '..##..#.#..#.#..#.#..#.#.######...#',
      'Ж': '#.#.##.#.#.###...#...###.#.#.##.#.#', 'З': '.###.#...#....#..##.....##...#.###.', 'И': '#...##...##..###.#.###..##...##...#',
      'Й': '..#..#...##..###.#.###..##...##...#', 'Л': '..###.#..#.#..#.#..#.#..#.#..##...#', 'П': '######...##...##...##...##...##...#',
      'У': '#...##...##...#.####....##...#.###.', 'Ф': '..#...###.#.#.##.#.##.#.#.###...#..', 'Ц': '#..#.#..#.#..#.#..#.#..#.#####....#',
      'Ч': '#...##...##...#.####....#....#....#', 'Ш': '#.#.##.#.##.#.##.#.##.#.##.#.######', 'Щ': '#.#.##.#.##.#.##.#.##.#.######....#',
      'Ъ': '##....#....#....###..#..#.#..#.###.', 'Ы': '#...##...##...###..##.#.##.#.###..#', 'Ь': '#....#....#....####.#...##...#####.',
      'Э': '.###.#...#....#..###....##...#.###.', 'Ю': '#..#.#.#.##.#.####.##.#.##.#.##..#.', 'Я': '.#####...##...#.####..#.#.#..##...#',
      '0': '.###.#...##..###.#.###..##...#.###.', '1': '..#...##....#....#....#....#...###.', '2': '.###.#...#....#...#...#...#...#####',
      '3': '####.....#....#.###.....#....#####.', '4': '...#...##..#.#.#..#.#####...#....#.', '5': '######....####.....#....##...#.###.',
      '6': '.###.#....#....####.#...##...#.###.', '7': '#####....#...#...#...#....#....#...', '8': '.###.#...##...#.###.#...##...#.###.',
      '9': '.###.#...##...#.####....#....#.###.',
      '.': '..............................#....', ',': '.........................#...#.....', ':': '.......#..........#................',
      '!': '..#....#....#....#....#.........#..', '?': '.###.#...#....#...#...#.........#..', '/': '....#....#...#...#...#...#....#....',
      '_': '..............................#####', '-': '...............###.................', '[': '.###..#....#....#....#....#....###.',
      ']': '.###....#....#....#....#....#..###.', '(': '...#...#...#....#....#.....#.....#.', ')': '.#.....#.....#....#....#...#...#...'
    };
    var alias = { 'А': 'A', 'В': 'B', 'Е': 'E', 'Ё': 'E', 'К': 'K', 'М': 'M', 'Н': 'H', 'О': 'O', 'Р': 'P', 'С': 'C', 'Т': 'T', 'Х': 'X' };
    for (var k in src) G[k] = src[k];
    for (var a in alias) G[a] = src[alias[a]];
  })();
  function bitmap(str, scale, color, shadow) {
    var key = 'B|' + str + '|' + scale + '|' + color;
    if (txtCache[key]) return txtCache[key];
    str = str.toUpperCase();
    var adv = 6, w = (str.length * adv + 1) * scale + scale, h = 8 * scale + scale;
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    var g = c.getContext('2d');
    for (var pass = 0; pass < 2; pass++) {
      if (pass === 0 && !shadow) continue;
      g.fillStyle = pass === 0 ? shadow : color;
      var off = pass === 0 ? scale : 0;
      for (var i = 0; i < str.length; i++) {
        var gl = G[str[i]];
        if (!gl) continue;
        for (var p = 0; p < 35; p++) if (gl[p] === '#') g.fillRect((i * adv + (p % 5)) * scale + off, Math.floor(p / 5) * scale + off, scale, scale);
      }
    }
    txtCache[key] = c;
    return c;
  }
  function small(str, scale, color, y, shadow, jx) {
    var c = bitmap(str, scale, color, shadow || '#000000');
    ctx.drawImage(c, Math.round(W / 2 - c.width / 2 + (jx || 0)), Math.round(y - c.height / 2));
  }

  function rect(x, y, w, h, col) { ctx.fillStyle = col; ctx.fillRect(Math.round(x), Math.round(y), w, h); }

  // broken memory card icon (pixel art)
  function card(cx, cy, t) {
    var x = cx - 14, y = cy - 18;
    rect(x - 1, y - 1, 30, 38, '#1a1418');
    rect(x, y, 28, 36, '#8a8492');
    rect(x + 2, y + 2, 24, 14, '#b8b2c0');
    rect(x + 4, y + 4, 20, 10, '#2a2836');
    for (var i = 0; i < 6; i++) rect(x + 3 + i * 4, y + 30, 2, 5, '#c8a040');
    rect(x + 6, y + 19, 16, 7, '#6a6472');
    // crack
    var cr = [[14, 0], [12, 6], [16, 11], [11, 17], [15, 23], [10, 29], [13, 36]];
    for (var k = 0; k < cr.length - 1; k++) {
      var a = cr[k], b = cr[k + 1], n = 6;
      for (var s = 0; s <= n; s++) rect(x + a[0] + (b[0] - a[0]) * s / n, y + a[1] + (b[1] - a[1]) * s / n, 1, 1, '#100c10');
    }
    // blinking red X
    if (Math.floor(t * 2.2) % 2 === 0) {
      for (var j = 0; j < 9; j++) { rect(cx + 12 + j, cy - 22 + j, 2, 2, '#ff3828'); rect(cx + 20 - j, cy - 22 + j, 2, 2, '#ff3828'); }
    }
  }

  function draw(now) {
    raf = requestAnimationFrame(draw);
    if (!document.body.classList.contains('game-sealed')) return;
    if (now - last < 80) return;            // ~12 fps is plenty and nearly free
    last = now;
    var t = (now - t0) / 1000;
    ctx.putImageData(bg, 0, 0);
    var s = Math.min(W, H) / 240;           // layout scale (portrait / landscape)
    var cy = H / 2;
    var glitch = (Math.sin(t * 1.7) > 0.93) || (Math.random() < 0.025);
    var jx = glitch ? (Math.random() * 6 - 3) | 0 : 0;

    card(W / 2, cy - 72 * s, t);
    var bs = Math.max(1, Math.round(s));
    small('FATAL EXCEPTION', bs, '#ff4a3a', cy - 40 * s, '#300808');
    center('АРХИВ ЗАПЕЧАТАН', Math.round(19 * s), '#ffd8cc', cy - 19 * s, '#5a0a0a', jx);
    small('Клиент больше не отвечает.', bs, '#b89a9a', cy + 6 * s);
    small('Протокол GLEB RUN завершён.', bs, '#b89a9a', cy + 18 * s);
    small('Повторный запуск невозможен.', bs, '#b89a9a', cy + 30 * s);
    var err = Math.floor(t * 0.5) % 2 === 1;
    var chk = err ? 'ОШИБКА ЧТЕНИЯ [СЛОТ 1]' : 'ПРОВЕРКА КАРТЫ ПАМЯТИ' + '...'.slice(0, 1 + (Math.floor(t * 3) % 3));
    small(chk, bs, err ? '#ff5a3a' : '#8a80a8', cy + 52 * s);
    small('ERR_SECRET_CONSUMED // 0XB1LL', bs, '#7a3a3a', cy + 68 * s);

    // PS1-ish glitch: shear a few rows and a coloured tear line
    if (glitch) {
      var gy = (Math.random() * H) | 0, gh = 2 + (Math.random() * 10 | 0);
      var strip = ctx.getImageData(0, gy, W, Math.min(gh, H - gy));
      ctx.putImageData(strip, (Math.random() * 16 - 8) | 0, gy);
      rect(0, (Math.random() * H) | 0, W, 1, Math.random() < 0.5 ? '#ff2a5a' : '#2affd0');
    }
    // vertical sync roll band
    var band = ((t * 22) % (H + 30)) - 15;
    ctx.fillStyle = 'rgba(255,255,255,0.035)';
    ctx.fillRect(0, band | 0, W, 10);
  }

  function resize() {
    var w = window.innerWidth || 640, h = window.innerHeight || 480;
    var sc = 240 / Math.min(w, h);
    W = Math.max(160, Math.round(w * sc)); H = Math.max(160, Math.round(h * sc));
    cv.width = W; cv.height = H;
    ctx.imageSmoothingEnabled = false;
    buildBg();
    last = 0;
  }

  function start() {
    var host = document.getElementById('broken');
    if (!host || cv) return;
    cv = document.createElement('canvas');
    cv.className = 'broken-psx';
    host.insertBefore(cv, host.firstChild);
    ctx = cv.getContext('2d');
    host.classList.add('psx-on');
    t0 = performance.now();
    resize();
    window.addEventListener('resize', resize);
    raf = requestAnimationFrame(draw);
  }

  function check() { if (document.body.classList.contains('game-sealed')) start(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', check); else check();
  // the archive can also get sealed live (end of the secret scene)
  try { new MutationObserver(check).observe(document.body, { attributes: true, attributeFilter: ['class'] }); } catch (e) {}
})();
