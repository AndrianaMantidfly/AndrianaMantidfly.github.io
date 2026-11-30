/* PSX — PlayStation-1 rendering kit for GLEB RUN (global THREE r134, no modules).
 *
 *  1. Shader patches (global ShaderChunk edits, cost nothing per frame):
 *     - vertex snapping to the low-res pixel grid  (the PS1 "wobble")
 *     - affine (non perspective-correct) texture mapping (the PS1 "swim")
 *     - 15-bit colour (5 bits / channel) with the PS1 4x4 ordered dither
 *  2. A 512x512 procedural pixel-art texture atlas (64 tiles of 64x64, nearest filter).
 *  3. Kit: build models out of primitives, then BAKE them into one BufferGeometry with
 *     vertex colours + atlas tiles. Environment pieces are pre-lit at bake time (PS1 games
 *     shipped pre-lit vertex colours), so the whole world draws with an unlit material:
 *     one draw call per module instead of dozens, no per-pixel lighting at all.
 */
(function () {
  'use strict';
  if (typeof THREE === 'undefined') return;
  var T = THREE;
  var PSX = window.PSX = {};

  // ------------------------------------------------------------------ 1. shaders
  PSX.patched = false;
  PSX.patch = function (snapW, snapH, levels) {
    if (PSX.patched) return;
    PSX.patched = true;
    var C = T.ShaderChunk;
    var sx = (Math.max(64, snapW || 320) * 1.0).toFixed(1);
    var sy = (Math.max(64, snapH || 240) * 1.0).toFixed(1);
    var lv = (levels || 31).toFixed(1);

    C.dithering_pars_fragment = [
      'float psxBayer2(vec2 a){ a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }',
      'float psxBayer4(vec2 a){ return psxBayer2(0.5 * a) * 0.25 + psxBayer2(a); }',
      'vec3 psxQuant(vec3 c){',
      '  float d = (psxBayer4(gl_FragCoord.xy) - 0.5) * 0.7;',
      '  return clamp(floor(c * ' + lv + ' + 0.5 + d) / ' + lv + ', 0.0, 1.0);',
      '}'
    ].join('\n');
    C.dithering_fragment = 'gl_FragColor.rgb = psxQuant(gl_FragColor.rgb);';

    var psxVaryV = [
      '#if defined( USE_UV ) && ! defined( UVS_VERTEX_ONLY )',
      '  #define PSX_HAS_VUV',
      '  #ifdef USE_MAP',
      '    varying float vAffW;',
      '    varying vec2 vUvP;',
      '  #endif',
      '#endif',
      '#ifdef PSX_TILED',
      '  attribute vec4 psxTile;',
      '  varying vec4 vTile;',
      '#endif'
    ].join('\n');
    var psxVaryF = [
      '#if defined( USE_UV ) && ! defined( UVS_VERTEX_ONLY )',
      '  #define PSX_HAS_VUV',
      '  #ifdef USE_MAP',
      '    varying float vAffW;',
      '    varying vec2 vUvP;',
      '  #endif',
      '#endif',
      '#ifdef PSX_TILED',
      '  varying vec4 vTile;',
      '#endif'
    ].join('\n');
    C.uv_pars_vertex = C.uv_pars_vertex + '\n' + psxVaryV;
    C.uv_pars_fragment = C.uv_pars_fragment + '\n' + psxVaryF;
    C.uv_vertex = C.uv_vertex + [
      '',
      '#if defined( PSX_HAS_VUV ) && defined( USE_MAP )',
      '  vAffW = 1.0;',
      '  vUvP = vUv;',
      '#endif',
      '#ifdef PSX_TILED',
      '  vTile = psxTile;',
      '#endif'
    ].join('\n');
    C.project_vertex = C.project_vertex + [
      '',
      'if ( gl_Position.w > 0.0 ) {',
      '  vec2 psxR = vec2( ' + sx + ', ' + sy + ' );',
      '  gl_Position.xy = floor( gl_Position.xy / gl_Position.w * psxR + 0.5 ) / psxR * gl_Position.w;',
      '}',
      '#if defined( PSX_HAS_VUV ) && defined( USE_MAP )',
      '  vUv *= gl_Position.w;',
      '  vAffW = gl_Position.w;',
      '#endif'
    ].join('\n');
    C.map_fragment = [
      '#ifdef USE_MAP',
      '  #ifdef PSX_HAS_VUV',
      '    vec2 psxUv = mix( vUvP, vUv / vAffW, 0.22 );',
      '  #else',
      '    vec2 psxUv = vUv;',
      '  #endif',
      '  #ifdef PSX_TILED',
      '    vec2 psxRaw = psxUv;',
      '    psxUv = vTile.xy + fract( psxUv ) * vTile.zw;',
      '    #if __VERSION__ >= 300',
      '      vec2 psxGx = dFdx( psxRaw ) * vTile.zw, psxGy = dFdy( psxRaw ) * vTile.zw;',
      '      psxGx *= min( 1.0, 0.0156 / max( 1e-6, length( psxGx ) ) );',
      '      psxGy *= min( 1.0, 0.0156 / max( 1e-6, length( psxGy ) ) );',
      '      vec4 texelColor = textureGrad( map, psxUv, psxGx, psxGy );',
      '      // far away / grazing: fade to the tile average (atlas mip 6 = 1 texel per tile) -> no shimmer',
      '      float psxLod = log2( max( length( dFdx( psxRaw ) * vTile.zw ), length( dFdy( psxRaw ) * vTile.zw ) ) * 512.0 + 1e-6 );',
      '      vec4 psxAvg = textureLod( map, vTile.xy + vTile.zw * 0.5, 6.0 );',
      '      if ( !( psxAvg.r - psxAvg.g > 0.3 && psxAvg.b - psxAvg.g > 0.3 ) ) texelColor = mix( texelColor, psxAvg, smoothstep( 1.6, 3.4, psxLod ) );',
      '    #else',
      '      vec4 texelColor = texture2D( map, psxUv );',
      '    #endif',
      '  #else',
      '    vec4 texelColor = texture2D( map, psxUv );',
      '  #endif',
      '  #ifdef PSX_TILED',
      '    if ( texelColor.r - texelColor.g > 0.3 && texelColor.b - texelColor.g > 0.3 && abs( texelColor.r - texelColor.b ) < 0.35 ) discard;  // PS1 colour-key (incl. mip blends)',
      '  #endif',
      '  texelColor = mapTexelToLinear( texelColor );',
      '  diffuseColor *= texelColor;',
      '#endif'
    ].join('\n');
  };

  // ------------------------------------------------------------------ helpers
  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  PSX.rng = rng;
  function hexRgb(h) { return [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]; }
  PSX.hexRgb = hexRgb;

  // ------------------------------------------------------------------ 2. atlas
  var GRID = 8, TS = 64, SIZE = GRID * TS;
  var TILE_NAMES = [
    'white', 'concrete', 'metroTile', 'brick', 'metal', 'grate', 'hazard', 'gravel',
    'wood', 'crate', 'trainSide', 'trainDoor', 'trainRib', 'rust', 'trainCab', 'freightEnd',
    'poster0', 'poster1', 'poster2', 'poster3', 'poster4', 'poster5', 'graffiti0', 'graffiti1',
    'signMetro', 'signName', 'signExit', 'fluoro', 'cables', 'tactile', 'cardboard', 'sandbag',
    'fur', 'furStripe', 'faceGleb', 'faceBuddy', 'glow', 'coin', 'chevron', 'warn',
    'leaves', 'faceMinder', 'poop', 'stencil', 'glass', 'signal', 'vent', 'ceiling',
    'skyline', 'roofMetal', 'ramp', 'marble', 'redWhite', 'dirt', 'wallLow', 'cone',
    'faceMind', 'coat', 'signName2', 'poster6', 'poster7', 'tunnelRib', 'ballastDark', 'blank'
  ];
  var TILE = {};
  (function () {
    var inset = 0.5 / SIZE;
    for (var i = 0; i < TILE_NAMES.length; i++) {
      var c = i % GRID, r = Math.floor(i / GRID);
      // CanvasTexture.flipY = true: canvas row r maps to v in [1-(r+1)/8, 1-r/8]
      TILE[TILE_NAMES[i]] = [c / GRID + inset, 1 - (r + 1) / GRID + inset, 1 / GRID - 2 * inset, 1 / GRID - 2 * inset];
    }
  })();
  PSX.TILE = TILE;

  function Painter(ctx) {
    this.ctx = ctx;
    this.img = ctx.createImageData(SIZE, SIZE);
    this.d = this.img.data;
    for (var i = 0; i < this.d.length; i += 4) { this.d[i] = this.d[i + 1] = this.d[i + 2] = 255; this.d[i + 3] = 255; }
  }
  Painter.prototype.px = function (x, y, r, g, b, a) {
    x |= 0; y |= 0;
    if (x < this.x0 || y < this.y0 || x >= this.x0 + TS || y >= this.y0 + TS) return;
    var i = (y * SIZE + x) * 4, d = this.d;
    if (a == null || a >= 1) { d[i] = r; d[i + 1] = g; d[i + 2] = b; }
    else { d[i] += (r - d[i]) * a; d[i + 1] += (g - d[i + 1]) * a; d[i + 2] += (b - d[i + 2]) * a; }
  };
  Painter.prototype.rect = function (x, y, w, h, r, g, b, a) {
    for (var yy = 0; yy < h; yy++) for (var xx = 0; xx < w; xx++) this.px(this.x0 + x + xx, this.y0 + y + yy, r, g, b, a);
  };
  Painter.prototype.fill = function (r, g, b) { this.rect(0, 0, TS, TS, r, g, b); };
  Painter.prototype.noise = function (amt, rnd, gray) {
    for (var y = 0; y < TS; y++) for (var x = 0; x < TS; x++) {
      var i = ((this.y0 + y) * SIZE + this.x0 + x) * 4, d = this.d;
      var n = (rnd() - 0.5) * amt;
      if (gray === false) { d[i] += (rnd() - 0.5) * amt; d[i + 1] += (rnd() - 0.5) * amt; d[i + 2] += (rnd() - 0.5) * amt; }
      else { d[i] += n; d[i + 1] += n; d[i + 2] += n; }
    }
  };
  Painter.prototype.get = function (x, y) {
    var i = ((this.y0 + (y & 63)) * SIZE + this.x0 + (x & 63)) * 4;
    return [this.d[i], this.d[i + 1], this.d[i + 2]];
  };
  Painter.prototype.at = function (name) {
    var idx = TILE_NAMES.indexOf(name);
    this.x0 = (idx % GRID) * TS; this.y0 = Math.floor(idx / GRID) * TS;
    return this;
  };

  function paintAtlas(P, R) {
    var x, y, i, k, v;
    // white: pure (vertex colour only)
    P.at('white').fill(255, 255, 255);
    P.at('blank').fill(255, 255, 255);

    // concrete: mottled, cracks, stains
    P.at('concrete').fill(200, 200, 200); P.noise(46, R);
    for (k = 0; k < 7; k++) { x = R() * 64; y = R() * 64; var len = 8 + R() * 18; for (i = 0; i < len; i++) { P.px(P.x0 + x, P.y0 + y, 120, 120, 120); x += R() * 2 - 0.6; y += R() * 2 - 1; } }
    for (k = 0; k < 4; k++) { x = R() * 56; y = R() * 40; P.rect(x | 0, y | 0, 6 + R() * 6 | 0, 10 + R() * 14 | 0, 150, 150, 150, 0.35); }
    P.rect(0, 31, 64, 1, 150, 150, 150, 0.6);

    // metro ceramic tiles: cream rectangles w/ grout + chips
    P.at('metroTile').fill(110, 110, 104);
    for (y = 0; y < 4; y++) for (x = 0; x < 2; x++) {
      var ox = x * 32 + ((y & 1) ? 16 : 0);
      for (var xx = 0; xx < 31; xx++) for (var yy = 0; yy < 15; yy++) {
        v = 236 - yy * 1.5 + (R() - 0.5) * 14 + (yy === 0 ? 14 : 0);
        P.px(P.x0 + ((ox + xx) & 63), P.y0 + y * 16 + yy, v, v, v - 8);
      }
    }
    for (k = 0; k < 6; k++) P.rect(R() * 62 | 0, R() * 62 | 0, 2, 2, 90, 90, 86);

    // brick
    P.at('brick').fill(70, 60, 56);
    for (y = 0; y < 8; y++) for (x = 0; x < 4; x++) {
      var bx = x * 16 + ((y & 1) ? 8 : 0);
      var shade = 0.75 + R() * 0.35;
      for (var by = 0; by < 7; by++) for (var bxx = 0; bxx < 15; bxx++) {
        v = (R() - 0.5) * 22;
        P.px(P.x0 + ((bx + bxx) & 63), P.y0 + y * 8 + by, (190 + v) * shade, (176 + v) * shade, (168 + v) * shade);
      }
    }

    // metal panel, rivets
    P.at('metal').fill(170, 172, 176); P.noise(18, R);
    P.rect(0, 0, 64, 1, 220, 222, 226); P.rect(0, 63, 64, 1, 90, 92, 96); P.rect(0, 0, 1, 64, 210, 212, 216); P.rect(63, 0, 1, 64, 90, 92, 96);
    P.rect(0, 31, 64, 1, 100, 102, 106); P.rect(0, 32, 64, 1, 210, 212, 216);
    for (i = 0; i < 8; i++) { P.rect(3 + i * 8, 3, 2, 2, 230, 230, 234); P.rect(3 + i * 8, 59, 2, 2, 230, 230, 234); P.rect(3 + i * 8, 28, 2, 2, 230, 230, 234); P.rect(3 + i * 8, 35, 2, 2, 230, 230, 234); }

    // grate
    P.at('grate').fill(40, 40, 42);
    for (y = 0; y < 64; y += 6) P.rect(0, y, 64, 3, 150, 150, 154);
    for (x = 0; x < 64; x += 16) P.rect(x, 0, 2, 64, 120, 120, 124);
    P.noise(20, R);

    // hazard stripes (yellow / black diagonal)
    P.at('hazard');
    for (y = 0; y < 64; y++) for (x = 0; x < 64; x++) {
      var s = ((x + y) >> 4) & 1;
      v = (R() - 0.5) * 18;
      if (s) P.px(P.x0 + x, P.y0 + y, 250 + v, 196 + v, 30); else P.px(P.x0 + x, P.y0 + y, 30 + v, 28 + v, 26);
    }

    // gravel
    P.at('gravel').fill(120, 116, 110);
    for (i = 0; i < 520; i++) { x = R() * 64; y = R() * 64; v = 60 + R() * 150; P.rect(x | 0, y | 0, 2, 2, v, v * 0.97, v * 0.92); }

    // wood planks
    P.at('wood');
    for (y = 0; y < 64; y++) for (x = 0; x < 64; x++) {
      var plank = (y >> 4);
      var grain = Math.sin(x * 0.35 + plank * 7 + Math.sin(y * 0.6 + plank) * 2) * 14;
      v = 170 + grain + (R() - 0.5) * 16 - ((y & 15) === 15 ? 70 : 0);
      P.px(P.x0 + x, P.y0 + y, v, v * 0.72, v * 0.46);
    }

    // crate: wood + frame + X brace + stencil
    P.at('crate');
    for (y = 0; y < 64; y++) for (x = 0; x < 64; x++) {
      v = 160 + Math.sin(x * 0.4 + (y >> 3) * 3) * 10 + (R() - 0.5) * 16 - ((y & 7) === 7 ? 40 : 0);
      P.px(P.x0 + x, P.y0 + y, v, v * 0.7, v * 0.42);
    }
    P.rect(0, 0, 64, 6, 120, 82, 48); P.rect(0, 58, 64, 6, 120, 82, 48); P.rect(0, 0, 6, 64, 120, 82, 48); P.rect(58, 0, 6, 64, 120, 82, 48);
    for (i = 0; i < 52; i++) { P.rect(6 + i, 6 + i, 4, 3, 128, 88, 52); }
    for (i = 0; i < 4; i++) { P.rect(2, 2 + i * 18, 2, 2, 60, 60, 60); P.rect(60, 2 + i * 18, 2, 2, 60, 60, 60); }

    // passenger train side: lower panel, window band, roof edge
    P.at('trainSide');
    P.fill(214, 214, 218); P.noise(10, R);
    P.rect(0, 0, 64, 5, 160, 162, 168);
    P.rect(0, 50, 64, 14, 180, 182, 188);
    P.rect(0, 44, 64, 4, 255, 255, 255);              // accent stripe (tinted by vertex colour)
    for (x = 0; x < 2; x++) {
      var wx = 6 + x * 32;
      P.rect(wx - 1, 11, 22, 26, 70, 72, 78);
      for (yy = 0; yy < 24; yy++) for (xx = 0; xx < 20; xx++) {
        var refl = ((xx + yy * 0.6) % 14) < 3 ? 60 : 0;
        P.px(P.x0 + wx + xx, P.y0 + 12 + yy, 28 + refl + yy, 40 + refl + yy, 60 + refl + yy * 1.4);
      }
      P.rect(wx + 9, 12, 2, 24, 90, 92, 98);
    }

    // passenger door
    P.at('trainDoor');
    P.fill(200, 200, 206); P.noise(10, R);
    P.rect(2, 0, 60, 64, 120, 122, 130);
    P.rect(4, 0, 27, 64, 196, 198, 204); P.rect(33, 0, 27, 64, 196, 198, 204);
    for (k = 0; k < 2; k++) {
      var dx = 7 + k * 29;
      for (yy = 0; yy < 22; yy++) for (xx = 0; xx < 21; xx++) {
        var r2 = ((xx + yy * 0.5) % 12) < 2 ? 50 : 0;
        P.px(P.x0 + dx + xx, P.y0 + 10 + yy, 30 + r2, 44 + r2, 64 + r2 + yy);
      }
    }
    P.rect(31, 0, 2, 64, 60, 60, 66);
    P.rect(4, 44, 56, 4, 255, 255, 255);

    // freight corrugated ribs
    P.at('trainRib');
    for (y = 0; y < 64; y++) for (x = 0; x < 64; x++) {
      v = 150 + Math.sin(x / 64 * Math.PI * 2 * 6) * 40 + (R() - 0.5) * 20;
      P.px(P.x0 + x, P.y0 + y, v, v, v);
    }
    for (k = 0; k < 9; k++) { x = R() * 64; y = R() * 30; P.rect(x | 0, y | 0, 2, 10 + R() * 30 | 0, 110, 70, 40, 0.5); }

    // rust
    P.at('rust').fill(150, 92, 60); P.noise(60, R, false);
    for (k = 0; k < 30; k++) P.rect(R() * 60 | 0, R() * 60 | 0, 3 + R() * 6 | 0, 2 + R() * 5 | 0, 90 + R() * 60, 50 + R() * 30, 30, 0.6);

    // train cab front: two windows, dest sign, headlights, coupler shadow
    P.at('trainCab');
    P.fill(210, 210, 216); P.noise(10, R);
    P.rect(4, 6, 24, 22, 40, 50, 66); P.rect(36, 6, 24, 22, 40, 50, 66);
    for (i = 0; i < 18; i++) { P.rect(6 + i, 8 + (i >> 1), 2, 1, 120, 140, 170); P.rect(38 + i, 8 + (i >> 1), 2, 1, 120, 140, 170); }
    P.rect(20, 30, 24, 7, 20, 20, 20);
    P.rect(22, 32, 20, 3, 255, 170, 40);
    P.rect(4, 44, 56, 4, 255, 255, 255);
    P.rect(6, 50, 10, 7, 60, 60, 60); P.rect(48, 50, 10, 7, 60, 60, 60);
    P.rect(7, 51, 8, 5, 255, 250, 220); P.rect(49, 51, 8, 5, 255, 250, 220);
    P.rect(26, 54, 12, 10, 40, 40, 44);

    // freight end: ladder + hazard plate
    P.at('freightEnd');
    P.fill(150, 150, 150); P.noise(30, R);
    P.rect(26, 0, 2, 64, 70, 70, 70); P.rect(36, 0, 2, 64, 70, 70, 70);
    for (y = 4; y < 64; y += 8) P.rect(26, y, 12, 2, 80, 80, 80);
    for (y = 52; y < 60; y++) for (x = 4; x < 60; x++) { var hs = ((x + y) >> 2) & 1; P.px(P.x0 + x, P.y0 + y, hs ? 250 : 30, hs ? 200 : 30, hs ? 30 : 30); }
    P.rect(4, 6, 6, 6, 255, 60, 40); P.rect(54, 6, 6, 6, 255, 60, 40);

    // ceiling fluorescent panel
    P.at('fluoro'); P.fill(70, 70, 74);
    P.rect(4, 6, 56, 52, 200, 200, 200); P.rect(8, 10, 48, 44, 255, 255, 255);
    for (y = 14; y < 54; y += 8) P.rect(8, y, 48, 1, 225, 225, 225);

    // cable bundle (horizontal)
    P.at('cables');
    for (y = 0; y < 64; y++) {
      var cl = (y >> 3) & 7;
      var base = [60, 40, 80, 50, 70, 30, 55, 45][cl];
      var hl = ((y & 7) === 2) ? 50 : ((y & 7) === 6 ? -20 : 0);
      for (x = 0; x < 64; x++) P.px(P.x0 + x, P.y0 + y, base + hl, base + hl, base + hl + 4);
    }
    for (x = 8; x < 64; x += 20) P.rect(x, 0, 3, 64, 120, 110, 60);

    // tactile platform edge: yellow bumps
    P.at('tactile'); P.fill(238, 196, 36); P.noise(16, R);
    for (y = 3; y < 64; y += 8) for (x = 3; x < 64; x += 8) { P.rect(x, y, 3, 3, 255, 228, 90); P.rect(x + 1, y + 3, 3, 1, 160, 120, 10); }

    // cardboard
    P.at('cardboard'); P.fill(196, 156, 100); P.noise(18, R);
    P.rect(0, 30, 64, 4, 170, 130, 80); P.rect(30, 0, 4, 64, 170, 130, 80);
    P.rect(8, 8, 14, 10, 90, 70, 50, 0.5);

    // sandbag
    P.at('sandbag'); P.fill(170, 156, 120); P.noise(26, R);
    for (y = 0; y < 64; y++) for (x = 0; x < 64; x++) if (((x * 3 + y * 5) % 11) === 0) P.px(P.x0 + x, P.y0 + y, 130, 118, 90);
    P.rect(0, 0, 64, 2, 120, 108, 80); P.rect(0, 62, 64, 2, 120, 108, 80);

    // fur: soft grey noise with strands (multiplied by vertex colour)
    P.at('fur'); P.fill(215, 215, 215);
    for (i = 0; i < 700; i++) { x = R() * 64; y = R() * 64; v = 160 + R() * 95; for (k = 0; k < 4; k++) P.px(P.x0 + x, P.y0 + y + k, v, v, v); }
    P.at('furStripe'); P.fill(220, 220, 220);
    for (y = 0; y < 64; y++) for (x = 0; x < 64; x++) {
      var st = Math.sin((y + Math.sin(x * 0.2) * 3) * 0.35);
      v = st > 0.45 ? 120 : 215; v += (R() - 0.5) * 30;
      P.px(P.x0 + x, P.y0 + y, v, v, v);
    }

    // Gleb face (front of head): big eyes, nose, mouth — on white so vertex colour tints fur
    P.at('faceGleb'); P.fill(225, 225, 225); P.noise(24, R);
    P.rect(10, 18, 16, 18, 250, 255, 250); P.rect(38, 18, 16, 18, 250, 255, 250);
    P.rect(15, 21, 8, 14, 16, 30, 18); P.rect(43, 21, 8, 14, 16, 30, 18);
    P.rect(16, 22, 3, 3, 255, 255, 255); P.rect(44, 22, 3, 3, 255, 255, 255);
    P.rect(28, 40, 8, 5, 255, 140, 170);
    P.rect(24, 48, 6, 2, 40, 60, 40); P.rect(34, 48, 6, 2, 40, 60, 40); P.rect(30, 46, 4, 2, 40, 60, 40);

    // Buddy face: black, slit red eyes, jagged mouth
    P.at('faceBuddy'); P.fill(20, 18, 20); P.noise(10, R);
    for (i = 0; i < 14; i++) { P.rect(8 + i, 20 + (i > 7 ? 14 - i : i) * 0.4, 2, 6, 255, 30, 30); P.rect(40 + i, 20 + (i > 7 ? i - 7 : 7 - i) * 0.4, 2, 6, 255, 30, 30); }
    for (i = 0; i < 12; i++) { P.rect(10 + i * 4, 44, 3, 3 + (i & 1) * 3, 230, 220, 200); }
    P.rect(10, 50, 44, 2, 80, 0, 0);

    // soft radial glow (additive halos) — dithered rings for the PS1 look
    P.at('glow');
    for (y = 0; y < 64; y++) for (x = 0; x < 64; x++) {
      var dd = Math.sqrt((x - 31.5) * (x - 31.5) + (y - 31.5) * (y - 31.5)) / 32;
      v = Math.max(0, 1 - dd); v = v * v * 255;
      var dth = (((x & 1) ^ (y & 1)) ? 6 : -6);
      v = Math.max(0, Math.min(255, v + dth));
      P.px(P.x0 + x, P.y0 + y, v, v, v);
    }

    // coin face: gold with embossed "G" star
    P.at('coin'); P.fill(255, 214, 80);
    for (y = 0; y < 64; y++) for (x = 0; x < 64; x++) {
      var cd = Math.sqrt((x - 31.5) * (x - 31.5) + (y - 31.5) * (y - 31.5));
      if (cd > 29) P.px(P.x0 + x, P.y0 + y, 180, 120, 30);
      else if (cd > 25) P.px(P.x0 + x, P.y0 + y, 255, 236, 140);
    }
    P.rect(22, 18, 20, 5, 200, 140, 30); P.rect(18, 22, 5, 20, 200, 140, 30); P.rect(22, 41, 20, 5, 200, 140, 30);
    P.rect(37, 31, 5, 12, 200, 140, 30); P.rect(30, 31, 10, 4, 200, 140, 30);

    // chevrons (boost)
    P.at('chevron'); P.fill(30, 60, 40);
    for (k = 0; k < 2; k++) for (i = 0; i < 16; i++) { P.rect(8 + i, 6 + k * 30 + i, 6, 3, 160, 255, 180); P.rect(50 - i, 6 + k * 30 + i, 6, 3, 160, 255, 180); }

    // warning sign: triangle + !
    P.at('warn'); P.fill(30, 30, 30);
    for (y = 6; y < 58; y++) { var hw = (y - 6) * 0.55; P.rect(32 - hw | 0, y, hw * 2 | 0, 1, 250, 200, 30); }
    P.rect(29, 24, 6, 20, 30, 30, 30); P.rect(29, 48, 6, 6, 30, 30, 30);

    // leaves
    P.at('leaves'); P.fill(90, 150, 70);
    for (i = 0; i < 260; i++) { x = R() * 64; y = R() * 64; v = R(); P.rect(x | 0, y | 0, 3, 2, 40 + v * 90, 90 + v * 110, 30 + v * 50); }

    // Minder face: white disc face pixel art (red eyes, mouth, teeth)
    P.at('faceMinder'); P.fill(242, 242, 244);
    P.rect(14, 16, 12, 14, 14, 14, 18); P.rect(38, 16, 12, 14, 14, 14, 18);
    P.rect(17, 19, 7, 9, 230, 20, 36); P.rect(41, 19, 7, 9, 230, 20, 36);
    P.rect(16, 38, 32, 12, 14, 14, 18); P.rect(18, 40, 28, 8, 120, 8, 16); P.rect(18, 40, 28, 3, 255, 255, 255);

    // poop swirl texture
    P.at('poop'); P.fill(120, 70, 30);
    for (y = 0; y < 64; y++) for (x = 0; x < 64; x++) {
      v = Math.sin(y * 0.4 + Math.sin(x * 0.15) * 2) * 26 + (R() - 0.5) * 20;
      P.px(P.x0 + x, P.y0 + y, 120 + v, 70 + v * 0.6, 30 + v * 0.3);
    }

    // stencil numbers / text block (generic signage)
    P.at('stencil'); P.fill(200, 200, 200); P.noise(20, R);

    // dark glass
    P.at('glass'); P.fill(30, 40, 56);
    for (i = 0; i < 64; i++) { P.rect(i, (i * 0.7) | 0, 3, 1, 110, 130, 160); P.rect(i, (i * 0.7 + 20) | 0, 1, 1, 80, 100, 130); }

    // signal head: 3 lamps on black
    P.at('signal'); P.fill(20, 20, 22);
    P.rect(22, 4, 20, 16, 255, 40, 30); P.rect(22, 24, 20, 16, 70, 60, 20); P.rect(22, 44, 20, 16, 30, 90, 40);

    // vent louvres
    P.at('vent'); P.fill(90, 92, 96);
    for (y = 4; y < 60; y += 7) { P.rect(4, y, 56, 4, 30, 30, 34); P.rect(4, y + 4, 56, 1, 160, 162, 166); }

    // ceiling panels
    P.at('ceiling'); P.fill(170, 170, 172); P.noise(16, R);
    P.rect(0, 0, 64, 2, 110, 110, 112); P.rect(0, 0, 2, 64, 110, 110, 112);

    // night skyline window grid (glow tile, black background)
    P.at('skyline'); P.fill(12, 12, 16);
    for (y = 2; y < 64; y += 6) for (x = 2; x < 64; x += 5) {
      if (R() < 0.42) { v = R(); P.rect(x, y, 3, 3, 255, 200 + v * 50, 110 + v * 100); }
    }

    // roof metal (anti-slip lines)
    P.at('roofMetal'); P.fill(150, 152, 156); P.noise(16, R);
    for (y = 0; y < 64; y += 8) for (x = (y & 8) ? 4 : 0; x < 64; x += 8) P.rect(x, y, 4, 1, 200, 202, 206);

    // ramp: diamond-plate steel with yellow edges
    P.at('ramp'); P.fill(140, 142, 146);
    for (y = 0; y < 64; y += 6) for (x = ((y / 6) & 1) * 3; x < 64; x += 6) { P.rect(x, y, 3, 1, 210, 212, 216); P.rect(x + 1, y + 1, 1, 1, 80, 80, 84); }
    for (y = 0; y < 64; y++) for (x = 0; x < 6; x++) { var hz = ((x + y) >> 2) & 1; P.px(P.x0 + x, P.y0 + y, hz ? 250 : 30, hz ? 200 : 30, 30); P.px(P.x0 + 63 - x, P.y0 + y, hz ? 250 : 30, hz ? 200 : 30, 30); }

    // marble (station pilasters)
    P.at('marble'); P.fill(230, 226, 220);
    for (k = 0; k < 9; k++) { x = R() * 64; y = 0; for (i = 0; i < 70; i++) { P.px(P.x0 + x, P.y0 + y, 170, 160, 160); x += R() * 2 - 1; y += 1; if (y >= 64) break; } }
    P.noise(12, R);

    // red/white warning stripes
    P.at('redWhite');
    for (y = 0; y < 64; y++) for (x = 0; x < 64; x++) { var rw = ((x + y) >> 3) & 1; P.px(P.x0 + x, P.y0 + y, rw ? 240 : 220, rw ? 240 : 30, rw ? 240 : 30); }

    // dirt
    P.at('dirt'); P.fill(90, 80, 66); P.noise(40, R);

    // low retaining wall w/ drain stains
    P.at('wallLow'); P.fill(170, 168, 160); P.noise(30, R);
    for (x = 0; x < 64; x += 16) for (y = 0; y < 64; y++) P.px(P.x0 + x + (R() * 3 | 0), P.y0 + y, 110, 106, 100, 0.6 * (1 - y / 64));
    P.rect(0, 0, 64, 3, 210, 208, 200);

    // cone stripes
    P.at('cone'); P.fill(255, 110, 20);
    P.rect(0, 14, 64, 10, 250, 250, 250); P.rect(0, 36, 64, 10, 250, 250, 250); P.noise(14, R);

    // MIND2 face
    P.at('faceMind'); P.fill(120, 70, 30);
    P.rect(10, 12, 18, 18, 10, 10, 12); P.rect(36, 12, 18, 18, 10, 10, 12);
    P.rect(14, 16, 10, 10, 255, 30, 30); P.rect(40, 16, 10, 10, 255, 30, 30);
    P.rect(12, 38, 40, 14, 10, 10, 12);
    for (i = 0; i < 5; i++) P.rect(15 + i * 7, 38, 5, 6, 255, 248, 240);

    // coat cloth
    P.at('coat'); P.fill(60, 58, 64);
    for (y = 0; y < 64; y++) for (x = 0; x < 64; x++) { v = ((x + y * 2) % 5 === 0) ? -16 : 0; v += (R() - 0.5) * 18; P.px(P.x0 + x, P.y0 + y, 60 + v, 58 + v, 64 + v); }

    // tunnel ribs (concrete segment rings)
    P.at('tunnelRib'); P.fill(150, 150, 150); P.noise(30, R);
    P.rect(0, 0, 64, 4, 90, 90, 90); P.rect(0, 60, 64, 4, 200, 200, 200);
    for (k = 0; k < 5; k++) P.rect(R() * 60 | 0, 10 + R() * 40 | 0, 2, 2, 60, 60, 60);

    P.at('ballastDark'); P.fill(70, 66, 62);
    for (i = 0; i < 380; i++) { x = R() * 64; y = R() * 64; v = 40 + R() * 90; P.rect(x | 0, y | 0, 2, 2, v, v, v * 0.95); }

    P.at('graffiti0').fill(255, 0, 255);   // magenta = transparent key
    P.at('graffiti1').fill(255, 0, 255);
    for (i = 0; i < 8; i++) { P.at('poster' + i); }
    P.at('signMetro').fill(255, 255, 255);
    P.at('signName').fill(255, 255, 255);
    P.at('signName2').fill(255, 255, 255);
    P.at('signExit').fill(255, 255, 255);
  }

  // text / art tiles drawn with the 2D API after the pixel pass
  function paintTextTiles(ctx, R) {
    function at(name) { var i = TILE_NAMES.indexOf(name); return [(i % GRID) * TS, Math.floor(i / GRID) * TS]; }
    function box(name, bg) { var p = at(name); ctx.fillStyle = bg; ctx.fillRect(p[0], p[1], TS, TS); return p; }
    function txt(p, s, x, y, size, col, font) {
      ctx.font = (font || '900 ') + size + 'px Arial Black, Arial, sans-serif';
      ctx.fillStyle = col; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(s, p[0] + x, p[1] + y);
    }
    var p;
    // posters (portrait 64x64 tiles are applied to ~1.2 x 1.6 frames)
    p = box('poster0', '#12324a'); ctx.fillStyle = '#3ecf6a'; ctx.fillRect(p[0] + 18, p[1] + 14, 28, 26);
    ctx.fillStyle = '#12324a'; ctx.fillRect(p[0] + 23, p[1] + 21, 6, 6); ctx.fillRect(p[0] + 35, p[1] + 21, 6, 6);
    ctx.fillStyle = '#3ecf6a'; ctx.fillRect(p[0] + 18, p[1] + 8, 7, 8); ctx.fillRect(p[0] + 39, p[1] + 8, 7, 8);
    txt(p, 'GLEB', 32, 49, 13, '#ffe14d'); txt(p, 'RUN', 32, 59, 9, '#ffffff');
    p = box('poster1', '#4a0d16'); txt(p, 'BBH', 32, 22, 18, '#ff4d4d'); txt(p, 'НЕ', 32, 40, 10, '#ffffff'); txt(p, 'ОБОРАЧИВАЙСЯ', 32, 52, 6, '#ffffff');
    ctx.fillStyle = '#ff2020'; ctx.fillRect(p[0] + 22, p[1] + 6, 6, 3); ctx.fillRect(p[0] + 36, p[1] + 6, 6, 3);
    p = box('poster2', '#e8e0c8'); txt(p, 'МЕТРО', 32, 14, 11, '#c0182a'); ctx.fillStyle = '#c0182a';
    ctx.beginPath(); ctx.moveTo(p[0] + 14, p[1] + 50); ctx.lineTo(p[0] + 22, p[1] + 24); ctx.lineTo(p[0] + 32, p[1] + 40); ctx.lineTo(p[0] + 42, p[1] + 24); ctx.lineTo(p[0] + 50, p[1] + 50); ctx.lineTo(p[0] + 44, p[1] + 50); ctx.lineTo(p[0] + 41, p[1] + 36); ctx.lineTo(p[0] + 32, p[1] + 50); ctx.lineTo(p[0] + 23, p[1] + 36); ctx.lineTo(p[0] + 20, p[1] + 50); ctx.fill();
    p = box('poster3', '#101018'); ctx.fillStyle = '#ff2a6a'; ctx.fillRect(p[0] + 6, p[1] + 6, 52, 4);
    txt(p, 'ГЛЕБ', 32, 26, 14, '#7dff9a'); txt(p, 'РАЗЫСКИВАЕТСЯ', 32, 40, 6, '#ffffff'); txt(p, '????', 32, 52, 10, '#ffcc33');
    p = box('poster4', '#ffcc33'); txt(p, 'ВЫХОДА', 32, 22, 9, '#111111'); txt(p, 'НЕТ', 32, 40, 18, '#111111');
    p = box('poster5', '#1a2a1a'); ctx.fillStyle = '#7dff9a'; for (var i = 0; i < 6; i++) ctx.fillRect(p[0] + 8 + i * 8, p[1] + 50 - i * 6, 6, 6 + i * 6);
    txt(p, '130 BPM', 32, 12, 9, '#7dff9a');
    p = box('poster6', '#2a0a14'); txt(p, 'MIND', 32, 22, 15, '#ff6688'); txt(p, '2.EXE', 32, 40, 11, '#ffaa55'); txt(p, 'RUN', 32, 54, 8, '#ffffff');
    p = box('poster7', '#0c1a2c'); ctx.fillStyle = '#63ddff'; ctx.beginPath(); ctx.arc(p[0] + 32, p[1] + 26, 14, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#0c1a2c'; ctx.beginPath(); ctx.arc(p[0] + 38, p[1] + 22, 12, 0, Math.PI * 2); ctx.fill(); txt(p, 'НОЧЬ', 32, 52, 12, '#ffffff');
    // graffiti (transparent-ish on white: tinted by wall colour where drawn)
    p = at('graffiti0'); ctx.save(); ctx.translate(p[0] + 32, p[1] + 32); ctx.rotate(-0.15);
    ctx.font = '900 20px Arial Black, Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 5; ctx.strokeStyle = '#101018'; ctx.strokeText('GLEB', 0, 0); ctx.fillStyle = '#ff9a1a'; ctx.fillText('GLEB', 0, 0);
    ctx.restore();
    p = at('graffiti1'); ctx.save(); ctx.translate(p[0] + 32, p[1] + 32); ctx.rotate(0.12);
    ctx.font = '900 17px Arial Black, Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 5; ctx.strokeStyle = '#101018'; ctx.strokeText('BUDDY', 0, -6); ctx.fillStyle = '#63ddff'; ctx.fillText('BUDDY', 0, -6);
    ctx.font = '900 11px Arial Black, Arial'; ctx.fillStyle = '#ffe14d'; ctx.fillText('ЗДЕСЬ', 0, 14);
    ctx.restore();
    // metro "M" sign (round)
    p = box('signMetro', '#101010'); ctx.fillStyle = '#e2202e'; ctx.beginPath(); ctx.arc(p[0] + 32, p[1] + 32, 28, 0, Math.PI * 2); ctx.fill();
    txt(p, 'М', 32, 34, 34, '#ffffff');
    // station name plates (wide: will be stretched 4:1 on the wall, so draw condensed tall)
    p = box('signName', '#14181f'); ctx.fillStyle = '#c9a54a'; ctx.fillRect(p[0] + 2, p[1] + 2, 60, 2); ctx.fillRect(p[0] + 2, p[1] + 60, 60, 2);
    ctx.save(); ctx.translate(p[0] + 32, p[1] + 32); ctx.scale(0.42, 1.6); ctx.font = '900 22px Arial Black, Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#f0e2b0'; ctx.fillText('ПЛОЩАДЬ ГЛЕБА', 0, 0); ctx.restore();
    p = box('signName2', '#1f0a10'); ctx.fillStyle = '#ff5c3a'; ctx.fillRect(p[0] + 2, p[1] + 2, 60, 2); ctx.fillRect(p[0] + 2, p[1] + 60, 60, 2);
    ctx.save(); ctx.translate(p[0] + 32, p[1] + 32); ctx.scale(0.42, 1.6); ctx.font = '900 22px Arial Black, Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#ffcfa0'; ctx.fillText('MIND.EXE ДЕПО', 0, 0); ctx.restore();
    // exit sign (green w/ arrow)
    p = box('signExit', '#0c5a2a'); txt(p, 'ВЫХОД', 32, 22, 12, '#ffffff');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(p[0] + 14, p[1] + 40, 28, 6);
    ctx.beginPath(); ctx.moveTo(p[0] + 40, p[1] + 32); ctx.lineTo(p[0] + 52, p[1] + 43); ctx.lineTo(p[0] + 40, p[1] + 54); ctx.fill();
  }

  // 15-bit posterize so every texel is a valid PS1 colour
  function posterize(ctx) {
    var im = ctx.getImageData(0, 0, SIZE, SIZE), d = im.data;
    ['graffiti0', 'graffiti1'].forEach(function (nm) {
      var ti = TILE_NAMES.indexOf(nm), tx = (ti % GRID) * TS, ty = Math.floor(ti / GRID) * TS;
      for (var yy = 0; yy < TS; yy++) for (var xx = 0; xx < TS; xx++) {
        var o = ((ty + yy) * SIZE + tx + xx) * 4;
        // anti-aliased fringe between the magenta key and the text: magenta-ish -> key, darker blends -> outline colour
        var mg = Math.min(d[o], d[o + 2]) - d[o + 1];
        if (mg > 90 && Math.abs(d[o] - d[o + 2]) < 90) {
          if (d[o] > 140) { d[o] = 255; d[o + 1] = 0; d[o + 2] = 255; }
          else { d[o] = 16; d[o + 1] = 16; d[o + 2] = 24; }
        }
      }
    });
    for (var i = 0; i < d.length; i += 4) { d[i] = d[i] & 0xF8; d[i + 1] = d[i + 1] & 0xF8; d[i + 2] = d[i + 2] & 0xF8; d[i + 3] = 255; }
    ctx.putImageData(im, 0, 0);
  }

  PSX.atlas = null;
  PSX.buildAtlas = function () {
    if (PSX.atlas) return PSX.atlas;
    var cv = document.createElement('canvas');
    cv.width = cv.height = SIZE;
    var ctx = cv.getContext('2d');
    var P = new Painter(ctx);
    var R = rng(1337);
    paintAtlas(P, R);
    ctx.putImageData(P.img, 0, 0);
    try { paintTextTiles(ctx, R); } catch (e) {}
    posterize(ctx);
    var tex = new T.CanvasTexture(cv);
    // near: hard PS1 texels; far: mip-mapped so distant walls/ballast don't shimmer
    tex.magFilter = T.NearestFilter;
    tex.minFilter = T.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 1;
    tex.wrapS = tex.wrapT = T.ClampToEdgeWrapping;
    PSX.atlas = tex;
    PSX.atlasCanvas = cv;
    return tex;
  };

  // A small standalone pixel texture (nearest, repeat) painted with a callback
  PSX.pixelTexture = function (w, h, paint, repeat) {
    var cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    var ctx = cv.getContext('2d');
    paint(ctx, w, h);
    var im = ctx.getImageData(0, 0, w, h), d = im.data;
    for (var i = 0; i < d.length; i += 4) { d[i] &= 0xF8; d[i + 1] &= 0xF8; d[i + 2] &= 0xF8; }
    ctx.putImageData(im, 0, 0);
    var tex = new T.CanvasTexture(cv);
    tex.magFilter = T.NearestFilter;
    var pot = (w & (w - 1)) === 0 && (h & (h - 1)) === 0;
    tex.minFilter = pot ? T.LinearMipmapLinearFilter : T.NearestFilter;
    tex.generateMipmaps = pot;
    if (repeat) { tex.wrapS = tex.wrapT = T.RepeatWrapping; }
    return tex;
  };

  // ------------------------------------------------------------------ materials
  PSX.mats = null;
  PSX.buildMats = function () {
    if (PSX.mats) return PSX.mats;
    var atlas = PSX.buildAtlas();
    function tag(m) { m.defines = { PSX_TILED: '' }; m.userData.shared = true; return m; }
    PSX.mats = {
      prelit: tag(new T.MeshBasicMaterial({ map: atlas, vertexColors: true })),
      lit: tag(new T.MeshLambertMaterial({ map: atlas, vertexColors: true })),
      halo: tag(new T.MeshBasicMaterial({
        map: atlas, vertexColors: true, transparent: true, depthWrite: false,
        blending: T.AdditiveBlending
      })),
      shadow: (function () {
        var m = new T.MeshBasicMaterial({ map: atlas, color: 0x000000, transparent: true, opacity: 0.55, depthWrite: false });
        m.defines = { PSX_TILED: '' }; m.userData.shared = true;
        // shadow uses the glow tile as an alpha falloff: alpha = texel luminance
        m.onBeforeCompile = function (s) {
          s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>',
            '#include <map_fragment>\n diffuseColor.a = opacity * texelColor.r; diffuseColor.rgb = diffuse;');
        };
        m.customProgramCacheKey = function () { return 'psx-shadow'; };
        return m;
      })()
    };
    return PSX.mats;
  };

  // ------------------------------------------------------------------ 3. kit
  var _v = new T.Vector3(), _n = new T.Vector3(), _m3 = new T.Matrix3();
  var _e = new T.Euler(), _q = new T.Quaternion(), _s = new T.Vector3(), _p = new T.Vector3();

  function Kit() { this.parts = []; this.lights = []; }
  PSX.Kit = Kit;
  PSX.kit = function () { return new Kit(); };

  Kit.prototype.add = function (geo, o) {
    o = o || {};
    var m = new T.Matrix4();
    _p.set(o.x || 0, o.y || 0, o.z || 0);
    _e.set(o.rx || 0, o.ry || 0, o.rz || 0, o.order || 'XYZ');
    _q.setFromEuler(_e);
    var sc = o.s;
    if (typeof sc === 'number') _s.set(sc, sc, sc);
    else if (sc) _s.set(sc[0], sc[1], sc[2]);
    else _s.set(1, 1, 1);
    m.compose(_p, _q, _s);
    if (o.parent) m.premultiply(o.parent);
    this.parts.push({
      geo: geo, m: m,
      c: hexRgb(o.c != null ? o.c : 0xffffff),
      c2: o.c2 != null ? hexRgb(o.c2) : null,       // second colour blended by normal direction
      c2dir: o.c2dir || [0, 0, 1], c2k: o.c2k != null ? o.c2k : 0.35,
      t: TILE[o.t || 'white'] || TILE.white,
      map: o.map || (geo.type === 'BoxGeometry' ? 'box' : 'uv'),
      ts: o.ts || 1, rep: o.rep || [1, 1], off: o.off || [0, 0],
      glow: !!o.glow, halo: !!o.halo,
      gi: o.gi != null ? o.gi : 1,                  // glow intensity multiplier
      grad: o.grad || null,                         // [bottomMul, topMul] by local y
      flip: !!o.flip,
      inside: !!o.inside                            // render the inner surface (tunnel arch)
    });
    return this;
  };
  function segs(len, step) { return step ? Math.max(1, Math.min(10, Math.ceil(len / step))) : 1; }
  Kit.prototype.box = function (w, h, d, o) {
    o = o || {};
    var st = o.seg;
    return this.add(new T.BoxGeometry(w, h, d, segs(w, st), segs(h, st), segs(d, st)), o);
  };
  Kit.prototype.cyl = function (rt, rb, h, n, o) {
    o = o || {};
    if (this.lowPoly) n = Math.min(n || 8, o.segCap || 6);
    return this.add(new T.CylinderGeometry(rt, rb, h, n || 8, o.hs || 1, !!o.open, o.ts0 || 0, o.tl || Math.PI * 2), o);
  };
  Kit.prototype.cone = function (r, h, n, o) { return this.add(new T.ConeGeometry(r, h, n || 8), o); };
  Kit.prototype.sphere = function (r, ws, hs, o) {
    ws = ws || 8; hs = hs || 6;
    if (this.lowPoly) { ws = Math.min(ws, (o && o.segCap) || 6); hs = Math.min(hs, 4); }
    return this.add(new T.SphereGeometry(r, ws, hs), o);
  };
  Kit.prototype.ico = function (r, det, o) { return this.add(new T.IcosahedronGeometry(r, det || 0), o); };
  Kit.prototype.plane = function (w, h, o) {
    o = o || {};
    return this.add(new T.PlaneGeometry(w, h, segs(w, o.seg), segs(h, o.seg)), o);
  };
  Kit.prototype.torus = function (r, tube, rs, ts, o) {
    rs = rs || 6; ts = ts || 12;
    if (this.lowPoly) { rs = Math.min(rs, 3); ts = Math.min(ts, 6); }
    return this.add(new T.TorusGeometry(r, tube, rs, ts), o);
  };
  // ramp wedge: footprint w x d, rises from 0 at +z end to h at -z end
  Kit.prototype.wedge = function (w, h, d, o) {
    var g = new T.BufferGeometry();
    var x = w / 2, z = d / 2;
    var P = [
      // slope (top)  +z low -> -z high
      -x, 0, z, x, 0, z, x, h, -z, -x, 0, z, x, h, -z, -x, h, -z,
      // back (-z) vertical face
      -x, 0, -z, -x, h, -z, x, h, -z, -x, 0, -z, x, h, -z, x, 0, -z,
      // left side
      -x, 0, z, -x, h, -z, -x, 0, -z,
      // right side
      x, 0, z, x, 0, -z, x, h, -z,
      // bottom
      -x, 0, z, -x, 0, -z, x, 0, -z, -x, 0, z, x, 0, -z, x, 0, z
    ];
    var U = [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1, 0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0, 0, 0, 1, 1, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0];
    g.setAttribute('position', new T.Float32BufferAttribute(P, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(U, 2));
    g.computeVertexNormals();
    return this.add(g, o);
  };
  // light used only by the pre-lit bake
  Kit.prototype.light = function (x, y, z, color, radius, intensity) {
    this.lights.push({ p: [x, y, z], c: hexRgb(color), r: radius || 4, i: intensity != null ? intensity : 1 });
    return this;
  };
  // additive halo quad (faces +z, i.e. towards the chase camera) — cheap fake bloom
  Kit.prototype.halo = function (x, y, z, size, color, o) {
    o = o || {};
    return this.add(new T.PlaneGeometry(size, size * (o.aspect || 1)), {
      x: x, y: y, z: z, rx: o.rx || 0, ry: o.ry || 0, c: color, t: 'glow', map: 'uv', halo: true, gi: o.gi != null ? o.gi : 1
    });
  };

  // env: { amb:[r,g,b], top:[..], bot:[..], dir:[x,y,z], dirC:[..] }
  function shade(out, alb, px, py, pz, nx, ny, nz, env, lights) {
    var h = ny * 0.5 + 0.5;
    var r = env.amb[0] + env.bot[0] + (env.top[0] - env.bot[0]) * h;
    var g = env.amb[1] + env.bot[1] + (env.top[1] - env.bot[1]) * h;
    var b = env.amb[2] + env.bot[2] + (env.top[2] - env.bot[2]) * h;
    if (env.dir) {
      var dl = Math.max(0, nx * env.dir[0] + ny * env.dir[1] + nz * env.dir[2]);
      r += env.dirC[0] * dl; g += env.dirC[1] * dl; b += env.dirC[2] * dl;
    }
    for (var i = 0; i < lights.length; i++) {
      var L = lights[i];
      var dx = L.p[0] - px, dy = L.p[1] - py, dz = L.p[2] - pz;
      var d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d >= L.r) continue;
      var att = 1 - d / L.r; att *= att;
      var ndl = d > 1e-4 ? (nx * dx + ny * dy + nz * dz) / d : 1;
      ndl = Math.max(0, (ndl + 0.3) / 1.3);
      var k = att * ndl * L.i;
      r += L.c[0] * k; g += L.c[1] * k; b += L.c[2] * k;
    }
    out[0] = Math.min(1, alb[0] * r); out[1] = Math.min(1, alb[1] * g); out[2] = Math.min(1, alb[2] * b);
  }
  var DEFAULT_ENV = { amb: [0.25, 0.25, 0.28], top: [0.5, 0.5, 0.55], bot: [0.12, 0.12, 0.14], dir: null, dirC: [0, 0, 0] };

  function mergeList(list, prelit, env, lights) {
    if (!list.length) return null;
    var nv = 0, ni = 0, i, j;
    for (i = 0; i < list.length; i++) {
      var g0 = list[i].geo;
      nv += g0.attributes.position.count;
      ni += g0.index ? g0.index.count : g0.attributes.position.count;
    }
    var pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
    var col = new Float32Array(nv * 3), tile = new Float32Array(nv * 4);
    var idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
    var vo = 0, io = 0, out = [0, 0, 0], alb = [0, 0, 0];
    for (i = 0; i < list.length; i++) {
      var p = list[i], g = p.geo;
      var P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv;
      if (!N) { g.computeVertexNormals(); N = g.attributes.normal; }
      _m3.getNormalMatrix(p.m);
      var ymin = 0, yspan = 1;
      if (p.grad) {
        if (!g.boundingBox) g.computeBoundingBox();
        ymin = g.boundingBox.min.y; yspan = Math.max(1e-4, g.boundingBox.max.y - ymin);
      }
      var flipW = (p.m.determinant() < 0) !== p.inside;
      var nsg = p.inside ? -1 : 1;
      for (j = 0; j < P.count; j++) {
        var ly = P.getY(j);
        _v.fromBufferAttribute(P, j).applyMatrix4(p.m);
        _n.fromBufferAttribute(N, j).applyMatrix3(_m3).normalize().multiplyScalar(nsg);
        var o3 = (vo + j) * 3, o2 = (vo + j) * 2, o4 = (vo + j) * 4;
        pos[o3] = _v.x; pos[o3 + 1] = _v.y; pos[o3 + 2] = _v.z;
        nor[o3] = _n.x; nor[o3 + 1] = _n.y; nor[o3 + 2] = _n.z;
        if (p.map === 'box') {
          var ax = Math.abs(_n.x), ay = Math.abs(_n.y), az = Math.abs(_n.z), u, w;
          if (ax >= ay && ax >= az) { u = _v.z * (_n.x > 0 ? -1 : 1); w = _v.y; }
          else if (ay >= az) { u = _v.x; w = _v.z * (_n.y > 0 ? -1 : 1); }
          else { u = _v.x * (_n.z > 0 ? 1 : -1); w = _v.y; }
          uv[o2] = u / p.ts + p.off[0]; uv[o2 + 1] = w / p.ts + p.off[1];
        } else if (U) {
          uv[o2] = U.getX(j) * p.rep[0] + p.off[0];
          uv[o2 + 1] = U.getY(j) * p.rep[1] + p.off[1];
          if (p.flip) uv[o2] = p.rep[0] - uv[o2];
        } else { uv[o2] = 0.5; uv[o2 + 1] = 0.5; }
        // clamp single-repeat uvs a hair inside so fract() never wraps to the opposite edge
        if (p.map !== 'box' && p.rep[0] === 1 && p.rep[1] === 1) {
          uv[o2] = Math.min(0.999, Math.max(0.001, uv[o2]));
          uv[o2 + 1] = Math.min(0.999, Math.max(0.001, uv[o2 + 1]));
        }
        alb[0] = p.c[0]; alb[1] = p.c[1]; alb[2] = p.c[2];
        if (p.c2) {
          var dd = _n.x * p.c2dir[0] + _n.y * p.c2dir[1] + _n.z * p.c2dir[2];
          var tk = Math.max(0, Math.min(1, (dd - p.c2k) / 0.25));
          alb[0] += (p.c2[0] - alb[0]) * tk; alb[1] += (p.c2[1] - alb[1]) * tk; alb[2] += (p.c2[2] - alb[2]) * tk;
        }
        if (p.grad) {
          var gt = (ly - ymin) / yspan, gm = p.grad[0] + (p.grad[1] - p.grad[0]) * gt;
          alb[0] *= gm; alb[1] *= gm; alb[2] *= gm;
        }
        if (p.glow || p.halo) {
          col[o3] = Math.min(1, alb[0] * p.gi); col[o3 + 1] = Math.min(1, alb[1] * p.gi); col[o3 + 2] = Math.min(1, alb[2] * p.gi);
        } else if (prelit) {
          shade(out, alb, _v.x, _v.y, _v.z, _n.x, _n.y, _n.z, env, lights);
          col[o3] = out[0]; col[o3 + 1] = out[1]; col[o3 + 2] = out[2];
        } else {
          col[o3] = alb[0]; col[o3 + 1] = alb[1]; col[o3 + 2] = alb[2];
        }
        tile[o4] = p.t[0]; tile[o4 + 1] = p.t[1]; tile[o4 + 2] = p.t[2]; tile[o4 + 3] = p.t[3];
      }
      if (g.index) {
        var I = g.index.array;
        if (flipW) { for (j = 0; j < I.length; j += 3) { idx[io++] = I[j] + vo; idx[io++] = I[j + 2] + vo; idx[io++] = I[j + 1] + vo; } }
        else for (j = 0; j < I.length; j++) idx[io++] = I[j] + vo;
      } else {
        if (flipW) { for (j = 0; j < P.count; j += 3) { idx[io++] = vo + j; idx[io++] = vo + j + 2; idx[io++] = vo + j + 1; } }
        else for (j = 0; j < P.count; j++) idx[io++] = vo + j;
      }
      vo += P.count;
    }
    var bg = new T.BufferGeometry();
    bg.setAttribute('position', new T.BufferAttribute(pos, 3));
    bg.setAttribute('normal', new T.BufferAttribute(nor, 3));
    bg.setAttribute('uv', new T.BufferAttribute(uv, 2));
    bg.setAttribute('color', new T.BufferAttribute(col, 3));
    bg.setAttribute('psxTile', new T.BufferAttribute(tile, 4));
    bg.setIndex(new T.BufferAttribute(idx, 1));
    bg.computeBoundingSphere();
    bg.userData.shared = true;
    return bg;
  }

  // mode 'prelit': { solid, halo }    mode 'lit': { lit, glow, halo }
  Kit.prototype.bake = function (mode, env) {
    var prelit = mode === 'prelit';
    env = env || DEFAULT_ENV;
    var a = [], b = [], c = [];
    for (var i = 0; i < this.parts.length; i++) {
      var p = this.parts[i];
      if (p.halo) c.push(p);
      else if (!prelit && p.glow) b.push(p);
      else a.push(p);
    }
    var res = prelit
      ? { solid: mergeList(a, true, env, this.lights), halo: mergeList(c, false, env, this.lights) }
      : { lit: mergeList(a, false, env, this.lights), glow: mergeList(b, false, env, this.lights), halo: mergeList(c, false, env, this.lights) };
    // free the temporary primitive geometries
    for (var k = 0; k < this.parts.length; k++) { try { this.parts[k].geo.dispose(); } catch (e) {} }
    this.parts = [];
    return res;
  };

  // Turn baked geometries into meshes (shared geometry + shared materials: free to clone)
  PSX.meshes = function (baked, target) {
    var M = PSX.buildMats();
    var grp = target || new T.Group();
    function add(geo, mat, order) {
      if (!geo) return null;
      var me = new T.Mesh(geo, mat);
      if (order) me.renderOrder = order;
      grp.add(me);
      return me;
    }
    if (baked.solid !== undefined) {
      add(baked.solid, M.prelit);
      add(baked.halo, M.halo, 5);
    } else {
      add(baked.lit, M.lit);
      add(baked.glow, M.prelit);
      add(baked.halo, M.halo, 5);
    }
    return grp;
  };
  // convenience: kit -> group in one call
  Kit.prototype.build = function (mode, env, target) { return PSX.meshes(this.bake(mode, env), target); };

  // blob shadow quad
  PSX.blobShadow = function (size) {
    var M = PSX.buildMats();
    var g = new T.PlaneGeometry(size, size);
    // map uv onto glow tile
    var t = TILE.glow, U = g.attributes.uv;
    var tl = new Float32Array(U.count * 4);
    for (var i = 0; i < U.count; i++) { tl[i * 4] = t[0]; tl[i * 4 + 1] = t[1]; tl[i * 4 + 2] = t[2]; tl[i * 4 + 3] = t[3]; }
    g.setAttribute('psxTile', new T.BufferAttribute(tl, 4));
    g.userData.shared = true;
    var me = new T.Mesh(g, M.shadow);
    me.rotation.x = -Math.PI / 2;
    me.renderOrder = 2;
    return me;
  };
})();
