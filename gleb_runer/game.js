/* GLEB RUN — classic script (global THREE), no ES modules */
(function () {
  'use strict';

  function showErr(msg) {
    var el = document.getElementById('loadErr');
    if (el) {
      el.textContent = msg;
      el.classList.remove('hidden');
    }
    console.error(msg);
  }

  if (typeof THREE === 'undefined') {
    showErr('Three.js не загрузился. Нужен интернет или CDN.');
    return;
  }

  var LANES = [-2.2, 0, 2.2];
  // Jump height design (feet Y):
  //   normal peak ≈ 1.75 — low/box/roof OK
  //   JUMP power ≈ 3.4  — high coin arcs and tall route pieces YES
  //   JET hover 1.3..3.1 — air highways YES
  var GRAVITY = -36;
  var JUMP_V = 12.8; // stronger Subway-style jump arc
  var JUMP_PWR_MULT = 1.65;
  var JET_JUMP_MULT = 1.12;
  var SLIDE_T = 0.32; // SS-tight roll
  var LANE_LERP = 11.5; // snappier lane glide (closer to SS, still not teleport)
  var H_LOW = 0.7;
  var H_BOX = 1.25;
  var H_BAR = 1.75;       // slide under
  var H_ROOF = 1.65;      // roof surface
  var RAMP_LEN = 2.6; // SS-style long front ramp you run up     // length of the sloped front on a trainRoof car — run onto it, no jump needed
  var H_COIN_GROUND = 0.95;
  var H_COIN_ARC = 1.7;   // normal jump reaches
  var H_COIN_ARC_HI = 2.55; // needs jump power
  var H_COIN_JET = 2.85;


  var canvas = document.getElementById('c');
  var el = {
    title: document.getElementById('title'),
    over: document.getElementById('over'),
    pause: document.getElementById('pause'),
    btnResume: document.getElementById('btnResume'),
    btnExit: document.getElementById('btnExit'),
    btnExitOver: document.getElementById('btnExitOver'),
    btnStart130: document.getElementById('btnStart130'),
    btnStart150: document.getElementById('btnStart150'),
    btnSecret: document.getElementById('btnSecret'),
    hud: document.getElementById('hud'),
    score: document.getElementById('score'),
    combo: document.getElementById('combo'),
    dist: document.getElementById('dist'),
    levelNum: document.getElementById('levelNum'),
    levelProg: document.getElementById('levelProg'),
    levelBanner: document.getElementById('levelBanner'),
    levelBannerText: document.getElementById('levelBannerText'),
    levelBannerSub: document.getElementById('levelBannerSub'),
    overStats: document.getElementById('overStats'),
    warn: document.getElementById('warn'),
    beatFx: document.getElementById('beatFx'),
    touch: document.getElementById('touch'),
    btnStart: document.getElementById('btnStart'),
    btnRetry: document.getElementById('btnRetry'),
    powers: document.getElementById('powers'),
    meterWrap: document.getElementById('meterWrap'),
    coinMeter: document.getElementById('coinMeter'),
    btnMonkey: document.getElementById('btnMonkey'),
    btnPause: document.getElementById('btnPause')
  };

  var renderer, scene, camera;
  var gleb, buddy, trackGroup, propGroup, sceneryGroup;
  var sceneryPieces = [];
  var scenerySeed = 0;
  // Track dressing (ties, edge markers, wall pipes) that must scroll with the world.
  var trackScroll = [];
  // Camera shake impulse (bumps / board break). Lives at closure scope so
  // changeLane()/sideBumpFrom() can actually reach it — it used to be a local
  // `var` inside update(), so every `typeof shake !== 'undefined'` check failed.
  var shake = 0;

  // Free GPU resources of a removed subtree. Without this every restart
  // rebuilt ~hundreds of meshes/canvas textures and leaked them.
  function disposeTree(root) {
    if (!root) return;
    root.traverse(function (n) {
      if (n.geometry && n.geometry.dispose && !(n.geometry.userData && n.geometry.userData.shared)) n.geometry.dispose();
      var m = n.material;
      if (m) {
        var list = Array.isArray(m) ? m : [m];
        for (var i = 0; i < list.length; i++) {
          if (list[i].userData && list[i].userData.shared) continue;
          if (list[i].map && list[i].map.dispose) list[i].map.dispose();
          if (list[i].dispose) list[i].dispose();
        }
      }
    });
  }
  var groundTex, laneLines = [];
  var dustPoints, dustCount = 64; // real values are set right after PERF is built (below)
  var rainPoints, rainCount = 120;
  var fovCur = 65;

  // ===== PERFORMANCE: quality tier + adaptive resolution =====================
  // tier: 'low' (weak phones/laptops) | 'mid' (typical phones) | 'high' (desktop).
  // Override with ?quality=low|mid|high. The tier is also learned: if a device
  // can't hold the frame rate even at minimum resolution, 'low' is remembered.
  var LS_QUALITY = 'gleb_run_quality_v1';
  var PERF = (function () {
    var tier = null;
    try {
      var m = /[?&]quality=(low|mid|high)\b/.exec(location.search);
      if (m) tier = m[1];
    } catch (e0) {}
    if (!tier) {
      try { if (localStorage.getItem(LS_QUALITY) === 'low') tier = 'low'; } catch (e1) {}
    }
    if (!tier) {
      var touch = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
      var cores = navigator.hardwareConcurrency || 8;
      var mem = navigator.deviceMemory || 8;
      var weak = cores <= 2 || mem <= 2 || (touch && (cores <= 4 || mem <= 3));
      tier = weak ? 'low' : (touch ? 'mid' : 'high');
    }
    // PS1 pipeline: the scene is rendered at a low internal resolution ("res" = pixels on the
    // SHORT side of the screen, ~240 like a real PS1) and upscaled with nearest-neighbour by CSS.
    // That is the look AND the main speed-up: 20-40x fewer pixels than a 1080p/retina canvas.
    var caps = {
      low:  { res: 200, max: 232, min: 150 },
      mid:  { res: 240, max: 270, min: 168 },
      high: { res: 270, max: 320, min: 200 }
    }[tier];
    return {
      tier: tier, low: tier === 'low', max: caps.max, min: caps.min, aa: false,
      shadows: false, shadowSize: 0,
      ratio: caps.res, ema: 16.7, slowMs: 0, fastMs: 0, coolMs: 3000, raiseBlockMs: 0,
      floorMs: 0, floorSaved: false, bootLockMs: 0
    };
  })();
  dustCount = PERF.low ? 24 : (PERF.tier === 'mid' ? 40 : 64);
  rainCount = PERF.low ? 40 : (PERF.tier === 'mid' ? 80 : 120);

  // Gouraud (per-vertex) lighting everywhere: authentic PS1 shading and far cheaper than PBR.
  // Must run before any mesh is built.
  function useLambertMaterials() {
    var Std = THREE.MeshStandardMaterial;
    if (!Std || Std.__lambertSwap) return;
    var Lam = THREE.MeshLambertMaterial;
    var swapped = function (params) {
      var p = {};
      if (params) {
        for (var k in params) {
          if (k === 'roughness' || k === 'metalness' || k === 'envMapIntensity' || k === 'flatShading') continue;
          p[k] = params[k];
        }
      }
      return new Lam(p);
    };
    swapped.__lambertSwap = true;
    THREE.MeshStandardMaterial = swapped;
  }

  // Scenery pieces only ever move as a whole (position.z of the piece / top-level
  // child). Their inner meshes never change, so stop recomputing their local
  // matrices every frame — thousands of compose() calls per frame on the CPU.
  function freezeStaticScenery() {
    if (!sceneryPieces || !sceneryPieces.length) return;
    var movers = new Set(sceneryPieces);
    function freezeNode(n) {
      if (movers.has(n)) return;
      n.updateMatrix();
      n.matrixAutoUpdate = false;
    }
    for (var i = 0; i < sceneryPieces.length; i++) {
      var scp = sceneryPieces[i];
      if (!scp) continue;
      var tops = scp.children;
      for (var j = 0; j < tops.length; j++) {
        var top = tops[j];
        if (scp.userData && scp.userData.segmentedScenery) {
          for (var k = 0; k < top.children.length; k++) top.children[k].traverse(freezeNode);
        } else {
          top.traverse(freezeNode);
        }
      }
    }
  }

  // internal render size for a given "res" (short-side pixel count)
  function internalSize(res) {
    var w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    var s = Math.min(1, (res || PERF.ratio) / Math.min(w, h));
    return { w: Math.max(16, Math.round(w * s)), h: Math.max(16, Math.round(h * s)) };
  }
  function applyInternalRes() {
    if (!renderer) return;
    var sz = internalSize(PERF.ratio);
    renderer.setPixelRatio(1);
    renderer.setSize(sz.w, sz.h, false); // CSS keeps the canvas full-screen, image-rendering: pixelated
  }
  function applyRenderRatio(r) {
    if (!renderer) return;
    r = Math.round(r);
    if (Math.abs((PERF.ratio || 240) - r) < 6) return; // ignore tiny steps
    PERF.ratio = r;
    applyInternalRes();
    try { if (scene && camera) renderer.render(scene, camera); } catch (eR) {}
  }

  function dropShadowsNow() { /* PS1 pipeline: no shadow maps at all (blob shadows instead) */ }

  // Dynamic resolution: called once per real frame with the raw frame time (ms).
  function adaptQuality(rawMs) {
    if (!renderer || rawMs > 250 || !running || paused || dying) return;
    if (PERF.bootLockMs > 0) { PERF.bootLockMs -= rawMs; return; }
    if (rawMs > 40 && PERF.ema < 20) return;           // single spikes (GC / audio spin-up)
    PERF.ema += (rawMs - PERF.ema) * 0.08;
    if (PERF.raiseBlockMs > 0) PERF.raiseBlockMs -= rawMs;
    if (PERF.coolMs > 0) { PERF.coolMs -= rawMs; return; }
    if (PERF.ema > 24) {                                // below ~42 fps
      PERF.fastMs = 0;
      PERF.slowMs += rawMs;
      if (PERF.slowMs > 1200) {
        PERF.slowMs = 0;
        if (PERF.ratio > PERF.min + 2) {
          if (PERF.justRaised) { PERF.max = Math.max(PERF.min, PERF.ratio - 16); PERF.justRaised = false; }
          applyRenderRatio(Math.max(PERF.min, PERF.ratio - 24));
          PERF.raiseBlockMs = 15000;
          PERF.coolMs = 1500;
        } else {
          PERF.floorMs += 1200;
          if (PERF.floorMs >= 3600 && !PERF.floorSaved) {
            PERF.floorSaved = true;
            try { localStorage.setItem(LS_QUALITY, 'low'); } catch (e2) {}
          }
        }
      }
    } else if (PERF.ema < 17.8 && PERF.ratio < PERF.max - 2 && PERF.raiseBlockMs <= 0) {
      PERF.slowMs = 0; PERF.floorMs = 0;
      PERF.fastMs += rawMs;
      if (PERF.fastMs > 6000) {
        PERF.fastMs = 0;
        PERF.justRaised = true;
        applyRenderRatio(Math.min(PERF.max, PERF.ratio + 16));
        PERF.coolMs = 1500;
      }
    } else {
      PERF.slowMs = Math.max(0, PERF.slowMs - rawMs);
      PERF.fastMs = 0;
      if (PERF.ema < 20) PERF.floorMs = 0;
    }
  }

  // HUD / meter DOM writes only when the value actually changed
  var _hudCache = { score: -1, combo: -1, dist: -1, stage: -1, prog: '', warn: '' };
  var _meterCache = { h: -1, ready: null, dis: null, txt: '' };
  function resetUiCaches() {
    _hudCache.score = _hudCache.combo = _hudCache.dist = _hudCache.stage = -1;
    _hudCache.prog = ''; _hudCache.warn = '';
    _closeCallPrev = null;
    _meterCache.h = -1; _meterCache.ready = null; _meterCache.dis = null; _meterCache.txt = '';
  }

  // ----- tiny pooled particle bursts (coin sparkle, landing dust) -----
  var fxPool = [];
  var FX_MAX = 48;
  var fxGeo = null;
  function fxBurst(x, y, z, color, n, spd) {
    if (!scene) return;
    if (!fxGeo) fxGeo = new THREE.BoxGeometry(0.09, 0.09, 0.09);
    for (var k = 0; k < n; k++) {
      var f = null;
      for (var q = 0; q < fxPool.length; q++) if (fxPool[q].life <= 0) { f = fxPool[q]; break; }
      if (!f) {
        if (fxPool.length >= FX_MAX) return;
        var m = new THREE.Mesh(fxGeo, new THREE.MeshBasicMaterial({ color: color, transparent: true }));
        scene.add(m);
        f = { m: m, life: 0, max: 0.45, vx: 0, vy: 0, vz: 0 };
        fxPool.push(f);
      }
      f.m.material.color.setHex(color);
      f.m.position.set(x, y, z);
      f.m.visible = true;
      f.life = f.max = 0.35 + Math.random() * 0.2;
      f.vx = (Math.random() - 0.5) * spd;
      f.vy = Math.random() * spd * 0.9 + 0.5;
      f.vz = (Math.random() - 0.5) * spd * 0.6;
    }
  }
  function updateFx(dt, dz) {
    for (var i = 0; i < fxPool.length; i++) {
      var f = fxPool[i];
      if (f.life <= 0) continue;
      f.life -= dt;
      if (f.life <= 0) { f.m.visible = false; continue; }
      f.vy -= 9 * dt;
      f.m.position.x += f.vx * dt;
      f.m.position.y = Math.max(0.03, f.m.position.y + f.vy * dt);
      f.m.position.z += f.vz * dt + dz;   // stay in world space while the track scrolls
      var u = f.life / f.max;
      f.m.material.opacity = u;
      f.m.scale.set(u, u, u);
    }
  }
  function clearFx() {
    for (var i = 0; i < fxPool.length; i++) { fxPool[i].life = 0; fxPool[i].m.visible = false; }
  }

  var visualTime = 0;
  var _lastStepPh = 0;
  var running = false;
  var gameOver = false;
  var paused = false;
  var dying = false;
  var minderFx = []; // gas + poop particles for Minder
  var dieT = 0;
  var deathReason = 'crash';
  var ragdoll = [];
  var lane = 1;
  var prevLane = 1;
  var laneX = 0;
  var laneInputLock = 0;
  var lastLaneSwitchT = 0;
  var laneSwitchStreak = 0;
  // Collision/pickup logic should use the character's actual X while the
  // lane switch animation is in progress, not the discrete target lane.
  // This prevents the classic SS-feel bug where the model visibly moved off
  // a train but the old lane index still killed it.
  var LANE_HIT_HALF = 0.68; // ~31% of lane gap — fair, less double-lane snags
  function inLaneX(laneIdx, x) {
    return Math.abs(LANES[laneIdx] - x) <= LANE_HIT_HALF;
  }
  var y = 0, vy = 0;
  var wasAirborne = false;
  var sliding = false, slideT = 0;
  var coyoteT = 0;      // SS-feel: brief jump after leaving ground/roof
  var jumpBufferT = 0;  // press jump slightly early
  var speed = 19;
  var dist = 0;
  var score = 0;
  var combo = 1;
  var spawnZ = -20;
  var lastT = 0;
  var threat = 0;
  var nearMissCd = 0;
  var invuln = 0;
  var coins = 0;
  var obstacles = [];
  var pickups = [];
  var boosts = [];
  var powerups = [];
  var boostTimer = 0;      // remaining boost time
  var laneSlowT = 0;       // SS slowdown when swiping into train lane
  // Subway-like powers (seconds remaining)
  var pwr = { magnet: 0, x2: 0, board: 0, jump: 0, jet: 0 };
  var boardHits = 0; // hoverboard absorbs 1 crash while active
  var coinMeter = 0; // 0..100
  var METER_MAX = 100;
  var monkeyTimer = 0; // rampage seconds
  var MONKEY_DUR = 3.5;
  var monkeyCooldown = 0;
  var MONKEY_CD = 14;
  var MONKEY_MIN_DIST = 40; // can activate after short warm-up
  var monkeyReady = false;


  var gap = 12;            // distance to Buddy — 0 = caught
  var GAP_MAX = 16;
  var GAP_MIN_CATCH = 1.5;
  var distSinceBoostSpawn = 0;
  var lastBoostDist = 0;
  // Phrase director: keeps the track varied like Subway Surfers instead of
  // letting the procedural RNG repeat the same threat shape back-to-back.
  var lastPatternBucket = -1;
  var safeLaneHint = 1;
  var patternStreak = 0;
  var sessionSeed = 0;
  var actionStreak = 0;
  var actionStreakT = 0;



  // ----- Web Audio: seamless loops, crossfade, pitch/rate, metronome -----
  var BPM_CLASSIC = 150;
  var BPM_CHILL = 130;
  var METRO_NATIVE_BPM = 150;
  var BPM = BPM_CLASSIC;
  var BEAT = 60 / BPM;
  var musicSet = 1; // default menu track: 130 BPM
  var LEVEL_SCORE = 24000; // legacy (HUD progress uses unlock scores)
  var UNLOCK_SCORE_2 = 12000; // clear challenge on stage 1 to unlock stage 2
  var UNLOCK_SCORE_SECRET = 18000; // stage 2 challenge unlocks «Узнать тайну»
  var LS_SEALED = 'gleb_run_archive_sealed_v1';
  var activeStage = 1; // 1 / 2 / 3 — fixed for the run
  var level = 1;
  var levelBannerT = 0;
  var LS_UNLOCK = 'gleb_run_unlock_v1';
  var audioCtx = null;
  var musicReady = false;
  var musicStarted = false;
  var bufRun = null, bufBoost = null, bufMetro = null;
  var srcRun = null, srcBoost = null, srcMetro = null;
  var gainRun = null, gainBoost = null, gainMetro = null;
  var volRun = 1, volBoost = 0, volMetro = 0;
  var musicRate = 1;
  var beatClock = 0; // seconds into song continuum
  var beatIndex = 0; // integer beat count (quarter notes)
  var lastBeatIndex = -1;
  var spawnBeatCursor = 8; // next beat index to place content ahead
  var spawnFillBeatCursor = 9; // off-beat coin accents (odd beats), offset from the obstacle grid
  var lastRollBeat = -99;
  var lastRollLanes = [];
  var lastCommitObstacleBeat = -99;
  var lastCommitObstacleKind = '';
  var lastCommitObstacleZ = 0;
  var onRoof = false;
  var wasOnRoof = false;
  var roofContact = false;
  var roofJumpLock = 0;
  var roofUntilZ = 0; // world-relative: while current roof obstacle still overlapping
  // grace window (seconds) that survives a single bad frame at the seam
  // between chained roof pieces (train->bridge->train): without this,
  // a large per-frame dz (lag spike, boost, monkey rampage) can skip clean
  // over the thin overlap zone between two roof meshes and drop onRoof to
  // false mid-run, sending the player through the bridge into the next car.
  var roofGrace = 0;
  var propScrubT = 0;
  var roofHop = false;    // current airtime began on a train roof (or within coyote time of one)
  var yPrevFrame = 0;     // feet height at the start of this frame (swept roof landing)
  var sinceRoof = 99;     // seconds since the feet last touched a train roof

  function ensureAudioCtx() {
    if (audioCtx) return audioCtx;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    audioCtx = new AC();
    return audioCtx;
  }

  // ===== PS1 AUDIO ==========================================================
  // Every sound goes through a SPU-flavoured chain: low-passed ("срез верхов"),
  // bit-crushed and sent into a long, dark hall reverb. Sample-rate/bit reduction of
  // decoded buffers is done ONCE at load (psxCrushBuffer) — zero runtime cost.
  // Music gets a milder treatment than SFX so the embedded tracks stay intact.
  var PSX_MUSIC_FX = true;      // false = music bypasses the PS1 chain completely
  var psxBus = null;
  var LS_VOLUME = 'gleb_run_volume_v1';
  var masterVol = 0.8;
  try { var _mv = parseFloat(localStorage.getItem(LS_VOLUME)); if (!isNaN(_mv)) masterVol = Math.max(0, Math.min(1, _mv)); } catch (eV) {}
  function applyMasterVolume() {
    if (psxBus && psxBus.out && audioCtx) {
      try { psxBus.out.gain.setTargetAtTime(masterVol * masterVol, audioCtx.currentTime, 0.03); } catch (e) {}
    }
    document.body.classList.toggle('is-muted', masterVol <= 0.001);
  }
  function psxMakeIR(ctx, seconds) {
    var rate = ctx.sampleRate, n = Math.max(1, Math.floor(rate * seconds));
    var ir = ctx.createBuffer(2, n, rate);
    var e1 = Math.floor(rate * 0.013), e2 = Math.floor(rate * 0.029), e3 = Math.floor(rate * 0.047);
    for (var ch = 0; ch < 2; ch++) {
      var d = ir.getChannelData(ch), lp = 0, seed = ch ? 7919 : 104729;
      for (var i = 0; i < n; i++) {
        seed = (seed * 16807) % 2147483647;
        var white = seed / 1073741823.5 - 1;
        lp += (white - lp) * 0.32;                    // darker tail
        var t = i / n;
        var env = Math.pow(1 - t, 2.6);
        // a few discrete early reflections like the PS1 hall/studio presets
        if (i === e1 || i === e2 || i === e3) lp += ch ? 0.55 : 0.6;
        d[i] = lp * env * (i < rate * 0.008 ? i / (rate * 0.008) : 1);
      }
    }
    return ir;
  }
  function psxCrushCurve(bits) {
    var n = 4096, c = new Float32Array(n), steps = Math.pow(2, bits - 1);
    for (var i = 0; i < n; i++) {
      var x = i / (n - 1) * 2 - 1;
      c[i] = Math.round(x * steps) / steps;
    }
    return c;
  }
  function ensurePsxAudio() {
    if (psxBus || !audioCtx) return psxBus;
    var ctx = audioCtx, out = ctx.destination;
    var master = ctx.createDynamicsCompressor();
    try {
      master.threshold.value = -10; master.knee.value = 8; master.ratio.value = 3.5;
      master.attack.value = 0.004; master.release.value = 0.18;
    } catch (eC) {}
    var outG = ctx.createGain();            // master volume (settings slider)
    outG.gain.value = masterVol * masterVol;
    master.connect(outG); outG.connect(out);
    var conv = ctx.createConvolver();
    conv.normalize = true;
    conv.buffer = psxMakeIR(ctx, PERF.low ? 1.4 : 2.3);
    var revHp = ctx.createBiquadFilter(); revHp.type = 'highpass'; revHp.frequency.value = 180;
    var revLp = ctx.createBiquadFilter(); revLp.type = 'lowpass'; revLp.frequency.value = 3800;
    var revOut = ctx.createGain(); revOut.gain.value = 0.9;
    conv.connect(revHp); revHp.connect(revLp); revLp.connect(revOut); revOut.connect(master);
    function bus(lpHz, wet, crushBits, dry) {
      var inp = ctx.createGain();
      var node = inp;
      if (crushBits) {
        var ws = ctx.createWaveShaper();
        ws.curve = psxCrushCurve(crushBits);
        ws.oversample = 'none';
        node.connect(ws); node = ws;
      }
      var hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 32;
      var lp1 = ctx.createBiquadFilter(); lp1.type = 'lowpass'; lp1.frequency.value = lpHz; lp1.Q.value = 0.55;
      var lp2 = ctx.createBiquadFilter(); lp2.type = 'lowpass'; lp2.frequency.value = lpHz * 1.15; lp2.Q.value = 0.7;
      node.connect(hp); hp.connect(lp1); lp1.connect(lp2);
      var dryG = ctx.createGain(); dryG.gain.value = dry != null ? dry : 1;
      lp2.connect(dryG); dryG.connect(master);
      var send = ctx.createGain(); send.gain.value = wet;
      lp2.connect(send); send.connect(conv);
      return inp;
    }
    psxBus = {
      out: outG,
      master: master,
      music: PSX_MUSIC_FX ? bus(12500, 0.08, 0, 1) : master,
      sfx: bus(7600, 0.2, 10, 0.42),
      amb: bus(5200, 0.25, 0, 0.32)
    };
    return psxBus;
  }
  function psxOut(kind) {
    ensureAudioCtx();
    if (!audioCtx) return null;
    var b = ensurePsxAudio();
    return (b && b[kind]) || audioCtx.destination;
  }
  // Offline PS1 treatment of a decoded buffer: sample-and-hold decimation + bit reduction.
  function psxCrushBuffer(buf, hold, bits) {
    if (!buf || !audioCtx) return buf;
    try {
      var steps = Math.pow(2, bits - 1);
      var out = audioCtx.createBuffer(buf.numberOfChannels, buf.length, buf.sampleRate);
      for (var ch = 0; ch < buf.numberOfChannels; ch++) {
        var src = buf.getChannelData(ch), dst = out.getChannelData(ch);
        var held = 0, lp = 0;
        for (var i = 0; i < src.length; i++) {
          if (i % hold === 0) held = Math.round(src[i] * steps) / steps;
          lp += (held - lp) * 0.6;                       // soften the stair-step a touch
          dst[i] = lp;
        }
      }
      return out;
    } catch (e) { return buf; }
  }

  // ----- sampled SFX (ElevenLabs pack in sfx_embed.js) — synth fallback when missing -----
  var sfxBufs = Object.create(null);
  var sfxLoading = false;
  function loadSfxPack() {
    if (sfxLoading || !audioCtx) return;
    sfxLoading = true;
    var pack = window.GLEB_SFX || {};
    Object.keys(pack).forEach(function (name) {
      try {
        var bin = atob(pack[name]);
        var u8 = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        audioCtx.decodeAudioData(u8.buffer, function (b) {
          sfxBufs[name] = normalizeLoudness(psxCrushBuffer(b, 2, 11), /Amb|Drone|Hum/.test(name) ? 0.07 : 0.12);
          if (name === 'tunnelAmb' && ambWantTunnel > 0) setTunnelAmbience(ambWantTunnel);
          if (name === 'menuAmb' && ambWant && ambMode !== 'off') { var m0 = ambMode; ambMode = 'off'; startAmbient(m0); }
        }, function () {});
      } catch (e) {}
    });
  }
  // scale a buffer so its ACTIVE part (ignoring silence) has a fixed RMS; peak-limited
  function normalizeLoudness(buf, target) {
    try {
      var d = buf.getChannelData(0), sum = 0, n = 0, peak = 0, i;
      for (i = 0; i < d.length; i++) { var a = Math.abs(d[i]); if (a > peak) peak = a; if (a > 0.01) { sum += d[i] * d[i]; n++; } }
      if (!n || peak <= 0) return buf;
      var g = Math.max(0.15, Math.min(1.6, target / Math.sqrt(sum / n)));
      g = Math.min(g, 0.97 / peak);
      for (var ch = 0; ch < buf.numberOfChannels; ch++) { var c = buf.getChannelData(ch); for (i = 0; i < c.length; i++) c[i] *= g; }
    } catch (e) {}
    return buf;
  }
  // name may have numbered variants: "step_1".."step_3" -> pick one at random
  function pickSfx(name) {
    if (sfxBufs[name]) return sfxBufs[name];
    var list = [];
    for (var i = 1; i <= 6; i++) if (sfxBufs[name + '_' + i]) list.push(sfxBufs[name + '_' + i]);
    return list.length ? list[(Math.random() * list.length) | 0] : null;
  }
  function playSample(name, gain, rate, busName) {
    if (!audioCtx) return false;
    var buf = pickSfx(name);
    if (!buf) return false;
    try {
      var src = audioCtx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = (rate || 1) * (0.96 + Math.random() * 0.08);
      var g = audioCtx.createGain();
      g.gain.value = gain != null ? gain : 0.8;
      src.connect(g);
      g.connect(psxOut(busName || 'sfx'));
      src.start();
      return true;
    } catch (e) { return false; }
  }
  var sampleLoops = {}, ambWantTunnel = 0;
  function setLoop(name, vol) {
    if (!audioCtx) return false;
    var L = sampleLoops[name];
    if (!L) {
      var buf = sfxBufs[name];
      if (!buf) return false;
      if (vol <= 0.0001) return true;
      try {
        var src = audioCtx.createBufferSource();
        src.buffer = buf; src.loop = true;
        var g = audioCtx.createGain(); g.gain.value = 0.0001;
        src.connect(g); g.connect(psxOut('amb'));
        src.start();
        L = sampleLoops[name] = { src: src, g: g };
      } catch (e) { return false; }
    }
    try { L.g.gain.setTargetAtTime(Math.max(0.0001, vol), audioCtx.currentTime, 0.4); } catch (e2) {}
    return true;
  }
  function setTunnelAmbience(vol) { ambWantTunnel = vol; setLoop('tunnelAmb', vol); }

  // ----- Lightweight synthesized SFX ----------------------------------
  // The embed only ships 3 music loops (run/boost/metro) — no one-shot
  // sounds for jump/coin/crash/etc. Subway Surfers leans hard on punchy
  // per-action SFX for game feel; here every action was silent, which
  // reads as flat next to it. Rather than needing new audio assets,
  // synthesize short blips with WebAudio — and since this is a rhythm
  // game, pick their pitches from a minor-pentatonic scale so pickups
  // sound musical (rising with combo) instead of arbitrary beeps.
  var gainSfx = null;
  var PENTA = [220.00, 261.63, 293.66, 329.63, 392.00, 440.00, 523.25, 587.33, 659.25, 783.99, 880.00, 987.77];
  function ensureSfxBus() {
    if (gainSfx) return gainSfx;
    ensureAudioCtx();
    if (!audioCtx) return null;
    gainSfx = audioCtx.createGain();
    gainSfx.gain.value = 0.55;
    gainSfx.connect(psxOut('sfx'));
    loadSfxPack();
    return gainSfx;
  }
  function sfxTone(freq, dur, opts) {
    var bus = ensureSfxBus();
    if (!bus) return;
    opts = opts || {};
    var t0 = audioCtx.currentTime;
    var osc = audioCtx.createOscillator();
    osc.type = opts.type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (opts.slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.slideTo), t0 + dur);
    var g = audioCtx.createGain();
    var peak = opts.gain != null ? opts.gain : 0.3;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + (opts.attack || 0.012));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(bus);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }
  function sfxThud(dur, opts) {
    var bus = ensureSfxBus();
    if (!bus) return;
    opts = opts || {};
    var t0 = audioCtx.currentTime;
    var n = Math.max(1, Math.floor(audioCtx.sampleRate * dur));
    var buf = audioCtx.createBuffer(1, n, audioCtx.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2);
    var src = audioCtx.createBufferSource();
    src.buffer = buf;
    var filt = audioCtx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.value = opts.freq || 220;
    var g = audioCtx.createGain();
    g.gain.setValueAtTime(opts.gain || 0.5, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filt);
    filt.connect(g);
    g.connect(bus);
    src.start(t0);
  }
  function sfxCoin(combo) {
    if (playSample('coin', 0.55, 1 + Math.min(0.5, (combo - 1) * 0.06))) return;
    var idx = Math.max(0, Math.min(PENTA.length - 1, Math.floor((combo - 1) * 1.4)));
    sfxTone(PENTA[idx], 0.16, { type: 'triangle', gain: 0.22 });
  }
  function sfxJump() {
    var minder = gleb && gleb.userData && gleb.userData.isMinder;
    if (playSample(minder ? 'jumpMinder' : 'jump', 0.7)) return;
    if (minder) { sfxTone(520, 0.1, { type: 'square', slideTo: 900, gain: 0.12 }); return; }
    sfxTone(380, 0.12, { type: 'sine', slideTo: 720, gain: 0.2 });
    sfxTone(190, 0.08, { type: 'triangle', slideTo: 120, gain: 0.1 });
  }
  // Wake the audio graph once (inaudible) so the first gameplay jump doesn't hitch
  var _sfxPrimed = false;
  function primeSfx() {
    if (_sfxPrimed || !audioCtx) return;
    _sfxPrimed = true;
    try {
      var t0 = audioCtx.currentTime;
      var o = audioCtx.createOscillator();
      var g = audioCtx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(t0); o.stop(t0 + 0.05);
      sfxTone(440, 0.04, { type: 'sine', gain: 0.0001 });
      sfxThud(0.04, { freq: 100, gain: 0.0001 });
    } catch (e) {}
  }
  function sfxSlide() {
    if (playSample('slide', 0.75)) return;
    sfxThud(0.1, { freq: 220, gain: 0.18 });
    sfxTone(240, 0.14, { type: 'sawtooth', slideTo: 70, gain: 0.12 });
  }
  function sfxLand() {
    if (playSample('land', 0.6)) return;
    sfxThud(0.07, { freq: 140, gain: 0.22 });
    sfxTone(160, 0.06, { type: 'triangle', slideTo: 80, gain: 0.1 });
  }
  function sfxLane() {
    if (playSample('lane', 0.45)) return;
    sfxTone(480, 0.05, { type: 'sine', slideTo: 320, gain: 0.1 });
  }
  function sfxRoof() {
    if (playSample('roof', 0.7)) return;
    sfxTone(520, 0.09, { type: 'triangle', slideTo: 400, gain: 0.12 });
    sfxThud(0.05, { freq: 200, gain: 0.12 });
  }
  function sfxNearMiss() {
    if (playSample('nearMiss', 0.7)) return;
    sfxTone(880, 0.06, { type: 'square', slideTo: 1200, gain: 0.1 });
    setTimeout(function () { sfxTone(1320, 0.05, { type: 'sine', gain: 0.08 }); }, 40);
  }
  function sfxWhoosh() {
    if (Math.random() < 0.35) playSample('trainHorn', 0.45); if (playSample('whoosh', 0.85)) return;
    sfxThud(0.18, { freq: 90, gain: 0.2 });
    sfxTone(180, 0.2, { type: 'sawtooth', slideTo: 60, gain: 0.08 });
  }
  function sfxCaught() {
    if (playSample('caught', 1.0)) return;
    sfxThud(0.4, { freq: 80, gain: 0.5 });
    sfxTone(120, 0.35, { type: 'sawtooth', slideTo: 40, gain: 0.18 });
  }
  function sfxMonkey() {
    if (playSample('monkey', 0.9)) return;
    sfxTone(110, 0.25, { type: 'sawtooth', slideTo: 55, gain: 0.16 });
    setTimeout(function () { sfxTone(90, 0.3, { type: 'square', slideTo: 40, gain: 0.12 }); }, 80);
    sfxThud(0.2, { freq: 70, gain: 0.28 });
  }
  // menu sounds go on the music bus so they sit at a clear, constant level
  function uiSound(name) {
    ensureAudioCtx();
    if (audioCtx && audioCtx.state === 'suspended') { try { audioCtx.resume(); } catch (e) {} }
    loadSfxPack();
    if (playSample(name, name === 'uiMove' ? 0.55 : 0.95, 1, 'sfx')) return;
    if (name !== 'uiMove') sfxUi();
  }
  function sfxUi() {
    if (playSample('ui', 0.5)) return;
    sfxTone(660, 0.05, { type: 'sine', gain: 0.12 });
  }
  function sfxPower() {
    if (playSample('power', 0.75)) return;
    sfxTone(523.25, 0.12, { type: 'square', gain: 0.15 });
    setTimeout(function () { sfxTone(783.99, 0.16, { type: 'square', gain: 0.15 }); }, 65);
    setTimeout(function () { sfxTone(1046.5, 0.12, { type: 'triangle', gain: 0.1 }); }, 130);
  }
  function sfxBoost() { if (playSample('boost', 0.8)) return; sfxTone(220, 0.35, { type: 'sawtooth', slideTo: 880, gain: 0.14 }); }
  function sfxBeatTick(perfect) { if (playSample(perfect ? 'beatPerfect' : 'beatHit', 0.6)) return; sfxTone(perfect ? 987.77 : 659.25, 0.08, { type: 'triangle', gain: 0.16 }); }
  function sfxCrash() {
    if (playSample('crash', 1.0)) return;
    sfxThud(0.28, { freq: 140, gain: 0.5 });
    sfxTone(100, 0.25, { type: 'sawtooth', slideTo: 35, gain: 0.2 });
  }

  function decodeDataUri(uri) {
    return fetch(uri).then(function (r) { return r.arrayBuffer(); })
      .then(function (ab) { return audioCtx.decodeAudioData(ab.slice(0)); });
  }

  function initMusic() {
    if (musicReady) return Promise.resolve();
    if (!window.BBH_AUDIO_RUN || !window.BBH_AUDIO_BOOST) {
      console.warn('audio embed missing');
      return Promise.resolve();
    }
    ensureAudioCtx();
    if (!audioCtx) return Promise.resolve();
    gainRun = audioCtx.createGain();
    gainBoost = audioCtx.createGain();
    gainMetro = audioCtx.createGain();
    gainRun.gain.value = 1;
    gainBoost.gain.value = 0;
    gainMetro.gain.value = 0;
    gainRun.connect(psxOut('music'));
    gainBoost.connect(psxOut('music'));
    gainMetro.connect(psxOut('music'));
    loadSfxPack();
    var jobs = [
      decodeDataUri(window.BBH_AUDIO_RUN),
      decodeDataUri(window.BBH_AUDIO_BOOST)
    ];
    if (window.BBH_AUDIO_METRO) jobs.push(decodeDataUri(window.BBH_AUDIO_METRO));
    if (window.BBH_AUDIO_WALK) jobs.push(decodeDataUri(window.BBH_AUDIO_WALK));
    if (window.BBH_AUDIO_RUN130) jobs.push(decodeDataUri(window.BBH_AUDIO_RUN130));
    return Promise.all(jobs).then(function (bufs) {
      if (PSX_MUSIC_FX) bufs = bufs.map(function (b) { return psxCrushBuffer(b, 2, 13); });
      bufRun = bufs[0];
      bufBoost = bufs[1];
      var idx = 2;
      if (window.BBH_AUDIO_METRO) { bufMetro = bufs[idx++] || null; }
      if (window.BBH_AUDIO_WALK) { window.__bufWalk = bufs[idx++] || null; }
      if (window.BBH_AUDIO_RUN130) { window.__bufRun130 = bufs[idx++] || null; }
      // store classic pair
      window.__bufRunClassic = bufRun;
      window.__bufBoostClassic = bufBoost;
      musicReady = true;
      applyMusicSet(false);
    }).catch(function (e) { console.warn('decode', e); });
  }

  // Per-stage look. The environment itself is pre-lit at bake time (see STAGE_PAL);
  // these lights only shade the moving things: runner, chaser, trains, props.
  function applyStageTheme(stage) {
    if (!scene) return;
    var hemi = scene.userData.hemi;
    var amb = scene.userData.amb;
    var dir = scene.userData.dir;
    var fill = scene.userData.fill;
    var green = scene.userData.fillGreen;
    var pal = STAGE_PAL[stage === 2 ? 2 : 1];
    scene.fog = new THREE.Fog(pal.fog, pal.fogNear, pal.fogFar);
    renderer.setClearColor(pal.fog, 1);
    if (stage === 2) {
      if (hemi) { hemi.color.setHex(0xff9a8a); hemi.groundColor.setHex(0x2a0a0a); hemi.intensity = 0.85; }
      if (amb) { amb.color.setHex(0x3a1416); amb.intensity = 0.45; }
      if (dir) { dir.color.setHex(0xffb070); dir.intensity = 0.95; }
      if (fill) { fill.color.setHex(0xff3a50); fill.intensity = 0.7; }
      if (green) { green.color.setHex(0xff5030); green.intensity = 0.25; }
    } else {
      if (hemi) { hemi.color.setHex(0xa8c4ff); hemi.groundColor.setHex(0x141c26); hemi.intensity = 0.8; }
      if (amb) { amb.color.setHex(0x1c2434); amb.intensity = 0.45; }
      if (dir) { dir.color.setHex(0xffe2c0); dir.intensity = 0.8; }
      if (fill) { fill.color.setHex(0x4a8aff); fill.intensity = 0.7; }
      if (green) { green.color.setHex(0x40a0ff); green.intensity = 0.2; }
    }
    rebuildSky(stage);
    restyleGround(stage);
  }

  function rebuildSky(stage) {
    var top, mid, low, bot;
    if (stage === 2) {
      top = '#1a0208'; mid = '#3a0a18'; low = '#6a1830'; bot = '#a02840';
    } else if (stage === 3) {
      top = '#04040c'; mid = '#0c0c20'; low = '#1a1840'; bot = '#2a2860';
    } else {
      top = '#02060c'; mid = '#0a1524'; low = '#143048'; bot = '#1a4060';
    }
    var w = 4, h = 256;
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var ctx = c.getContext('2d');
    var grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, top);
    grad.addColorStop(0.45, mid);
    grad.addColorStop(0.78, low);
    grad.addColorStop(1, bot);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    // faint stars / sparks
    ctx.fillStyle = stage === 2 ? 'rgba(255,180,120,0.35)' : 'rgba(180,220,255,0.4)';
    for (var i = 0; i < 40; i++) {
      ctx.fillRect(Math.random() * w, Math.random() * h * 0.55, 1, 1);
    }
    var tex = new THREE.CanvasTexture(c);
    if (scene.userData.skyMesh) {
      scene.userData.skyMesh.material.map = tex;
      scene.userData.skyMesh.material.needsUpdate = true;
    } else {
      var sky = new THREE.Mesh(
        new THREE.SphereGeometry(90, 16, 12),
        new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false, depthWrite: false })
      );
      scene.add(sky);
      scene.userData.skyMesh = sky;
    }
  }


  function applyMusicSet(restart) {
    BPM = musicSet === 1 ? BPM_CHILL : BPM_CLASSIC;
    BEAT = 60 / BPM;
    if (musicSet === 1 && window.__bufWalk && window.__bufRun130) {
      bufRun = window.__bufWalk;
      bufBoost = window.__bufRun130;
    } else {
      bufRun = window.__bufRunClassic || bufRun;
      bufBoost = window.__bufBoostClassic || bufBoost;
    }
    // metronome: file is 150bpm → rate scales to current BPM
    var metroRate = BPM / METRO_NATIVE_BPM;
    if (srcMetro) {
      try { srcMetro.playbackRate.value = metroRate * (musicRate || 1); } catch (e) {}
    }
    if (srcRun) {
      try { srcRun.playbackRate.value = musicRate || 1; } catch (e) {}
    }
    if (srcBoost) {
      try { srcBoost.playbackRate.value = musicRate || 1; } catch (e) {}
    }
    if (restart && musicStarted) {
      startMusic();
    }
  }


  function makeLoopSource(buffer, gainNode) {
    var src = audioCtx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    // seamless if file is authored seamless; no pause between loops
    src.loopStart = 0;
    src.loopEnd = buffer.duration;
    src.playbackRate.value = 1;
    src.connect(gainNode);
    return src;
  }

  function startMusic() {
    ensureAudioCtx();
    if (!audioCtx) return;
    if (audioCtx.state === 'suspended') {
      try { audioCtx.resume(); } catch (eR) {}
    }
    initMusic().then(function () {
      if (!musicReady) {
        console.warn('[GLEB] music not ready — check audio_embed.js');
        return;
      }
      if (!bufRun) {
        console.warn('[GLEB] bufRun missing');
        return;
      }
      stopMusicSourcesOnly();
      var t0 = audioCtx.currentTime + 0.02;
      if (!gainRun) {
        gainRun = audioCtx.createGain();
        gainRun.connect(psxOut('music'));
      }
      if (!gainBoost) {
        gainBoost = audioCtx.createGain();
        gainBoost.connect(psxOut('music'));
      }
      if (!gainMetro) {
        gainMetro = audioCtx.createGain();
        gainMetro.connect(psxOut('music'));
      }
      setTunnelAmbience(0.035);
      srcRun = makeLoopSource(bufRun, gainRun);
      srcBoost = makeLoopSource(bufBoost || bufRun, gainBoost);
      srcRun.start(t0);
      srcBoost.start(t0);
      if (bufMetro) {
        srcMetro = makeLoopSource(bufMetro, gainMetro);
        srcMetro.start(t0);
      }
      // sync gains
      gainRun.gain.setValueAtTime(1, t0);
      gainBoost.gain.setValueAtTime(0.0001, t0);
      if (gainMetro) gainMetro.gain.setValueAtTime(0.0001, t0);
      volRun = 1; volBoost = 0; volMetro = 0;
      // kick context in case browser suspended it mid-decode
      try { if (audioCtx.state === 'suspended') audioCtx.resume(); } catch (eK) {}
      musicRate = 1;
      var wasStarted = musicStarted;
      musicStarted = true;
      // NEVER reset beat grid mid-run — kills spawn cursors on level/track switch
      if (!wasStarted) beatClock = 0;
      applyMusicSet(false);
      if (srcMetro) {
        try { srcMetro.playbackRate.value = BPM / METRO_NATIVE_BPM; } catch (e) {}
      }
    });
  }

  function stopMusicSourcesOnly() {
    try { if (srcRun) srcRun.stop(); } catch (e) {}
    try { if (srcBoost) srcBoost.stop(); } catch (e) {}
    try { if (srcMetro) srcMetro.stop(); } catch (e) {}
    srcRun = srcBoost = srcMetro = null;
  }

  
function stopMusic() {
    stopMusicSourcesOnly();
    musicStarted = false;
  }

  // ----- Menu / pause / game-over ambient bed -----
  // Soft dark pad (WebAudio synth) so menu always has sound even without extra OGG.
  // Optionally layers the chill walk loop underneath at low volume when decoded.
  var ambGain = null;
  var ambNodes = [];
  var ambSrcLoop = null;
  var ambMode = 'off'; // off | menu | pause | over
  var ambWant = false;

  function stopAmbient() {
    ambWant = false;
    ambMode = 'off';
    try {
      for (var i = 0; i < ambNodes.length; i++) {
        try { ambNodes[i].stop(); } catch (e1) {}
        try { ambNodes[i].disconnect(); } catch (e2) {}
      }
    } catch (e3) {}
    ambNodes = [];
    try { if (ambSrcLoop) ambSrcLoop.stop(); } catch (e4) {}
    ambSrcLoop = null;
    if (ambGain) {
      try { ambGain.gain.setValueAtTime(0.0001, audioCtx ? audioCtx.currentTime : 0); } catch (e5) {}
    }
  }

  function ensureAmbGain() {
    ensureAudioCtx();
    if (!audioCtx) return null;
    if (!ambGain) {
      ambGain = audioCtx.createGain();
      ambGain.gain.value = 0.0001;
      ambGain.connect(psxOut('amb'));
    }
    return ambGain;
  }

  function startAmbient(mode) {
    // mode: menu | pause | over
    ensureAudioCtx();
    if (!audioCtx) return;
    loadSfxPack();
    setTunnelAmbience(mode === 'pause' ? 0.14 : 0.3);
    try { if (audioCtx.state === 'suspended') audioCtx.resume(); } catch (eR) {}
    var g = ensureAmbGain();
    if (!g) return;

    var same = (ambMode === mode && ambNodes.length > 0);
    ambMode = mode || 'menu';
    ambWant = true;
    if (same) {
      // just retarget volume
      var target = mode === 'pause' ? 0.22 : (mode === 'over' ? 0.28 : 0.32);
      try { g.gain.linearRampToValueAtTime(target, audioCtx.currentTime + 0.35); } catch (eT) {}
      return;
    }

    stopAmbient();
    ambMode = mode || 'menu';
    ambWant = true;
    g = ensureAmbGain();
    var t0 = audioCtx.currentTime;
    var target = mode === 'pause' ? 0.22 : (mode === 'over' ? 0.28 : 0.32);
    if (setLoop('menuAmb', mode === 'pause' ? 0.35 : (mode === 'over' ? 0.45 : 0.6))) {
      ambNodes.push({ stop: function () { setLoop('menuAmb', 0); }, disconnect: function () {} });
      return;
    }

    // dark detuned pad
    var freqs = mode === 'over'
      ? [55, 82.5, 110, 164.8]
      : (mode === 'pause' ? [65.4, 98, 130.8] : [73.4, 110, 146.8, 220]);
    for (var fi = 0; fi < freqs.length; fi++) {
      var osc = audioCtx.createOscillator();
      osc.type = fi % 2 === 0 ? 'sine' : 'triangle';
      osc.frequency.value = freqs[fi];
      osc.detune.value = (fi - 1.5) * 8;
      var og = audioCtx.createGain();
      og.gain.value = (0.12 + (fi === 0 ? 0.08 : 0)) / freqs.length;
      var filt = audioCtx.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.value = mode === 'over' ? 420 : 700;
      filt.Q.value = 0.7;
      osc.connect(og);
      og.connect(filt);
      filt.connect(g);
      osc.start(t0);
      ambNodes.push(osc);
    }
    // slow pulse LFO on master amb gain
    try {
      g.gain.cancelScheduledValues(t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(target, t0 + 0.6);
    } catch (eG) {}

    // ambient only: no level tracks layered into menu / pause / game over
  }

  function duckGameMusic(on) {
    if (!audioCtx) return;
    var now = audioCtx.currentTime;
    var runV = on ? 0.0001 : Math.max(0.0001, volRun);
    var boostV = on ? 0.0001 : Math.max(0.0001, volBoost);
    try {
      if (gainRun) gainRun.gain.linearRampToValueAtTime(runV, now + 0.2);
      if (gainBoost) gainBoost.gain.linearRampToValueAtTime(boostV, now + 0.2);
      if (gainMetro) gainMetro.gain.linearRampToValueAtTime(on ? 0.0001 : Math.max(0.0001, volMetro), now + 0.2);
    } catch (eD) {}
  }



  function updateMusic(dt) {
    if (!musicReady || !musicStarted || !audioCtx) return;
    var now = audioCtx.currentTime;
    // crossfade targets
    var targetBoost = boostTimer > 0.05 ? 1 : 0;
    var targetRun = 1 - targetBoost;
    // smooth ~0.9s
    var k = 1 - Math.exp(-dt * 2.2);
    volBoost += (targetBoost - volBoost) * k;
    volRun += (targetRun - volRun) * k;
    // metronome only when Buddy close
    var targetMetro = Math.max(0, Math.min(1, (threat - 0.35) / 0.55));
    volMetro += (targetMetro - volMetro) * k;

    gainRun.gain.setTargetAtTime(Math.max(0.0001, volRun), now, 0.05);
    gainBoost.gain.setTargetAtTime(Math.max(0.0001, volBoost), now, 0.05);
    gainMetro.gain.setTargetAtTime(Math.max(0.0001, volMetro), now, 0.05);

    // Boost pad only crossfades boost loop — NO pitch/tempo change
    var targetRate = 1 - threat * 0.32;
    targetRate = Math.max(0.7, Math.min(1, targetRate));
    if (monkeyTimer > 0) targetRate = Math.max(targetRate, 1.35);
    targetRate = Math.min(1.5, targetRate);
    musicRate += (targetRate - musicRate) * Math.min(1, dt * 3);
    try {
      if (srcRun) srcRun.playbackRate.setTargetAtTime(musicRate, now, 0.08);
      if (srcBoost) srcBoost.playbackRate.setTargetAtTime(musicRate, now, 0.08);
      // metronome.ogg is 150 BPM native — scale to current track BPM * threat rate
      if (srcMetro) srcMetro.playbackRate.setTargetAtTime((BPM / METRO_NATIVE_BPM) * musicRate, now, 0.08);
    } catch (e) {}
  }

  function beatDistUnits() {
    // world units traveled during one quarter-note at current speed
    return Math.max(5.5, speed * BEAT);
  }

  function zOnBeat(beatsAhead) {
    // player sits near z=2; content moves +Z toward him. Spawn further at more negative Z.
    var bd = beatDistUnits();
    return 2 - beatsAhead * bd;
  }

  function snapBeatsAhead(z) {
    var bd = beatDistUnits();
    var ahead = (2 - z) / bd;
    return Math.max(1, Math.round(ahead));
  }



  // --- Rhythm as reward, not as latency ---------------------------------
  // Original design queued every lane/jump/slide input and only applied it
  // on the next 8th-note edge (up to ~200ms after the keypress). Compared
  // to Subway Surfers' instant swipe response, that made dodges feel
  // laggy and, at top speed, could eat the entire reaction window before
  // an obstacle's collision zone — a death the player did nothing "wrong"
  // to deserve. Actions now fire the instant you press them (SS-style),
  // and hitting them close to the beat instead grants a score/combo
  // bonus + on-screen feedback, so the 150 BPM track stays part of the
  // feel without ever taxing your reflexes.
  var beatFxTimer = 0;
  var keyHeld = Object.create(null);
  var beatBonusCd = 0;

  function beatBonusCheck() {
    if (!musicStarted) return;
    if (beatBonusCd > 0) return;
    var eighth = BEAT * 0.5;
    var phase = beatClock % eighth;
    var distToEdge = Math.min(phase, eighth - phase);
    var acc = 1 - distToEdge / (eighth * 0.5);
    if (acc < 0.78) return;
    var perfect = acc > 0.93;
    var bonus = Math.round(6 + acc * 12) * (pwr.x2 > 0 ? 2 : 1);
    score += bonus;
    combo = Math.min(9, combo + 0.03);
    showBeatFx(perfect ? 'ИДЕАЛЬНО!' : 'В РИТМ!', perfect);
    sfxBeatTick(perfect);
    beatBonusCd = 0.4;
  }

  function showBeatFx(text, perfect) {
    if (!el.beatFx) return;
    el.beatFx.textContent = text;
    el.beatFx.classList.toggle('perfect', !!perfect);
    // restart CSS animation even if it's already mid-flight
    el.beatFx.classList.remove('show');
    void el.beatFx.offsetWidth;
    el.beatFx.classList.add('show');
    beatFxTimer = 0.5;
  }

  var visualQuality = { low: false };
  // Shared materials: hundreds of props used to each allocate their own
  // MeshStandardMaterial. Caching by key cuts GPU program switches hard.
  var _matCache = Object.create(null);
  function mat(color, opts) {
    opts = opts || {};
    var rough = opts.roughness != null ? opts.roughness : 0.68;
    var metal = opts.metalness != null ? opts.metalness : 0.08;
    var em = opts.emissive != null ? opts.emissive : 0x000000;
    var ei = opts.ei != null ? opts.ei : 0;
    var flat = opts.flat ? 1 : 0;
    // non-cacheable flags (transparent etc.) fall through to unique mats
    if (opts.transparent || opts.map || opts.opacity != null) {
      var mu = new THREE.MeshStandardMaterial({
        color: color, roughness: rough, metalness: metal,
        emissive: em, emissiveIntensity: ei, flatShading: !!flat,
        transparent: !!opts.transparent, opacity: opts.opacity != null ? opts.opacity : 1,
        map: opts.map || null
      });
      return mu;
    }
    var key = (color >>> 0) + '_' + rough + '_' + metal + '_' + (em >>> 0) + '_' + ei + '_' + flat;
    var hit = _matCache[key];
    if (hit) return hit;
    var m = new THREE.MeshStandardMaterial({
      color: color, roughness: rough, metalness: metal,
      emissive: em, emissiveIntensity: ei, flatShading: !!flat
    });
    m.userData.shared = true; // disposeTree must not kill shared mats
    _matCache[key] = m;
    return m;
  }







  // --- V12 ART PASS: reusable stylized industrial / subway props ---------






  function init() {
    if (isArchiveSealed()) { sealForever(); return; }
    try {
      useLambertMaterials();
      renderer = new THREE.WebGLRenderer({
        canvas: canvas, antialias: false, stencil: false, alpha: false,
        powerPreference: 'high-performance'
      });
      var isz0 = internalSize(PERF.ratio);
      // vertex-snap grid = internal pixel grid (the PS1 wobble), 15-bit colour + ordered dither
      if (window.PSX) PSX.patch(isz0.w, isz0.h, 31);
      applyInternalRes();
      renderer.setClearColor(0x070708, 1);
      try { renderer.domElement.style.background = '#070708'; } catch (eWarm) {}
      renderer.shadowMap.enabled = false;
      // PS1 had no tone mapping or gamma-correct output: colours go to the screen as authored
      if ('outputEncoding' in renderer) renderer.outputEncoding = THREE.LinearEncoding;
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.physicallyCorrectLights = false;
      if (window.PSX) { PSX.buildAtlas(); PSX.buildMats(); }

      scene = new THREE.Scene();
      scene.fog = new THREE.Fog(0x080c16, 20, 105);

      // far=112: fog is fully opaque by ~105, anything beyond is wasted draw work
      camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.3, 112);
      camera.position.set(0, 5.2, 9);

      // soft gradient fill (sky-ish top / ground-ish bottom) instead of flat ambient
      var hemi = new THREE.HemisphereLight(0x9aa9d6, 0x100a13, 0.95);
      scene.add(hemi);
      scene.userData.hemi = hemi;
      var amb = new THREE.AmbientLight(0x161a29, 0.15);
      scene.add(amb);
      scene.userData.amb = amb;
      var dir = new THREE.DirectionalLight(0xffd6b0, 1.30);
      dir.position.set(4, 12, 6);
      dir.castShadow = false;
      scene.add(dir);
      scene.userData.dir = dir;
      // cool rim light from behind for silhouette depth
      var fill = new THREE.DirectionalLight(0x5479d0, 0.55);
      fill.position.set(-6, 5, -14);
      scene.add(fill);
      scene.userData.fill = fill;
      var red = new THREE.PointLight(0xff355f, 0.60, 34);
      red.position.set(0, 3.5, -10);
      scene.add(red);
      scene.userData.chaseLight = red;
      // soft fill only — not a path lantern
      // (skipped on the low tier: every extra light costs every lit pixel)
      if (!PERF.low) {
        var green = new THREE.PointLight(0x274a55, 0.05, 18);
        green.position.set(0, 5.5, 6);
        scene.add(green);
        scene.userData.fillGreen = green;
      }

      buildSky();

      trackGroup = new THREE.Group();
      scene.add(trackGroup);
      propGroup = new THREE.Group();
      // Every obstacle/coin/pad owns its own geometries + materials. They were only
      // detached when they scrolled away, never disposed, so GPU buffers piled up
      // for the whole run (heavy on phones). Dispose on every removal.
      (function (grp) {
        var origRemove = grp.remove;
        grp.remove = function (obj) {
          var res = origRemove.apply(this, arguments);
          for (var ri = 0; ri < arguments.length; ri++) {
            try { disposeTree(arguments[ri]); } catch (eDisp) {}
          }
          return res;
        };
      })(propGroup);
      scene.add(propGroup);
      sceneryGroup = new THREE.Group();
      scene.add(sceneryGroup);

      buildTrack();
      buildWorldScenery();
      freezeStaticScenery();
      buildDust();
      buildRain();
      gleb = buildGleb();
      scene.add(gleb);
      buddy = buildBuddy();
      scene.add(buddy);
      buildBlobShadows();
      applyStageTheme(1);
      queuePrewarm(1);
      queuePrewarm(2);

      window.addEventListener('resize', onResize);
      window.addEventListener('keydown', onKey);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', function () { keyHeld = Object.create(null); });
      setupTouch();

      function bindBtn(node, fn) {
        if (!node) return;
        node.addEventListener('mouseenter', function () { if (!node.disabled) uiSound('uiMove'); });
        // single handler only — click+pointerup fired twice and broke pause toggle
        node.addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          // drop focus: otherwise a later Space (jump) fires another "click"
          // on this still-focused button when the key is released
          try { node.blur(); } catch (eB) {}
          if (node !== el.btnPause && node !== el.btnResume) uiSound(node.classList.contains('btn-ghost') ? 'uiBack' : 'ui');
          fn();
        }, true);
      }
      setupSysButtons();
      bindBtn(el.btnPause, function () { togglePause(); });
      bindBtn(el.btnResume, function () { if (paused) togglePause(); });
      bindBtn(el.btnExit, function () { exitToMenu(); });
      bindBtn(el.btnStart130, function () { startGame(1); });
      bindBtn(el.btnStart150, function () { startGame(0); });
      bindBtn(el.btnSecret, function () { openBillSecret(); });
      if (isArchiveSealed()) sealForever();
      else {
        refreshMenuLocks();
        // menu bed starts on first pointer/key (browser autoplay policy)
        var armMenuMusic = function () {
          startAmbient('menu');
          window.removeEventListener('pointerdown', armMenuMusic);
          window.removeEventListener('keydown', armMenuMusic);
        };
        window.addEventListener('pointerdown', armMenuMusic, { once: true });
        window.addEventListener('keydown', armMenuMusic, { once: true });
      }
      // legacy single start if present
      if (el.btnStart) {
        el.btnStart.addEventListener('click', function (e) {
          e.preventDefault();
          startGame();
        });
      }
      [el.btnRetry, el.btnExitOver, el.btnMonkey].forEach(function (nb) {
        if (nb) nb.addEventListener('mouseenter', function () { if (!nb.disabled) uiSound('uiMove'); });
      });
      if (el.btnRetry) {
        el.btnRetry.addEventListener('click', function (e) {
          e.preventDefault();
          uiSound('ui');
          // retry same stage: 1→opt 1, 2→opt 0, 3→opt 2
          var opt = activeStage === 1 ? 1 : (activeStage === 3 ? 2 : 0);
          startGame(opt);
        });
      }
      if (el.btnExitOver) {
        el.btnExitOver.addEventListener('click', function (e) {
          e.preventDefault();
          uiSound('uiBack');
          exitToMenu();
        });
      }
      if (el.btnMonkey) {
        el.btnMonkey.addEventListener('click', function (e) {
          e.preventDefault();
          try { el.btnMonkey.blur(); } catch (eB) {}
          activateMonkey();
        });
      }
      // Auto-pause when the tab/app goes to background (music kept playing and
      // the run silently resumed mid-obstacle when you came back).
      document.addEventListener('visibilitychange', function () {
        if (document.hidden && running && !paused && !dying && !gameOver) togglePause();
      });

      lastT = performance.now();
      initMusic();
      requestAnimationFrame(loop);
    } catch (err) {
      showErr('Ошибка инициализации: ' + (err && err.message ? err.message : err));
    }
  }

  // ---- fullscreen + master volume buttons (bottom-right, shown on menus / pause / game over) ----
  var _sysOn = null, _volTickT = 0;
  function setupSysButtons() {
    var bF = document.getElementById('btnFull'), bV = document.getElementById('btnVol');
    var panel = document.getElementById('volPanel'), track = document.getElementById('volTrack');
    var fill = document.getElementById('volFill'), knob = document.getElementById('volKnob'), val = document.getElementById('volVal');
    if (!bF || !bV) return;
    function volUI() {
      var pc = Math.round(masterVol * 100);
      if (fill) fill.style.height = 'calc(' + pc + '% - 4px)';
      if (knob) knob.style.bottom = pc + '%';
      if (val) val.textContent = String(pc);
      applyMasterVolume();
    }
    function stop(e) { e.preventDefault(); e.stopPropagation(); }
    bF.addEventListener('click', function (e) {
      stop(e); try { bF.blur(); } catch (e1) {}
      uiSound('ui');
      var d = document, de = d.documentElement;
      var isFull = d.fullscreenElement || d.webkitFullscreenElement;
      try {
        if (!isFull) { (de.requestFullscreen || de.webkitRequestFullscreen).call(de); }
        else { (d.exitFullscreen || d.webkitExitFullscreen).call(d); }
      } catch (e2) {}
    }, true);
    function onFs() { document.body.classList.toggle('is-full', !!(document.fullscreenElement || document.webkitFullscreenElement)); setTimeout(onResize, 60); }
    document.addEventListener('fullscreenchange', onFs);
    document.addEventListener('webkitfullscreenchange', onFs);
    bV.addEventListener('click', function (e) {
      stop(e); try { bV.blur(); } catch (e1) {}
      var open = panel.classList.contains('hidden');
      panel.classList.toggle('hidden', !open);
      bV.classList.toggle('on', open);
      uiSound(open ? 'ui' : 'uiBack');
    }, true);
    var dragging = false;
    function setFromY(clientY) {
      var r = track.getBoundingClientRect();
      masterVol = Math.max(0, Math.min(1, 1 - (clientY - r.top) / Math.max(1, r.height)));
      volUI();
      var now = performance.now();
      if (now - _volTickT > 90) { _volTickT = now; uiSound('uiMove'); }
    }
    track.addEventListener('pointerdown', function (e) {
      stop(e); dragging = true;
      try { track.setPointerCapture(e.pointerId); } catch (e1) {}
      setFromY(e.clientY);
    });
    track.addEventListener('pointermove', function (e) { if (dragging) { stop(e); setFromY(e.clientY); } });
    function end(e) { if (!dragging) return; dragging = false; try { localStorage.setItem(LS_VOLUME, String(masterVol)); } catch (e1) {} }
    track.addEventListener('pointerup', end);
    track.addEventListener('pointercancel', end);
    panel.addEventListener('wheel', function (e) {
      stop(e);
      masterVol = Math.max(0, Math.min(1, masterVol + (e.deltaY < 0 ? 0.05 : -0.05)));
      volUI(); try { localStorage.setItem(LS_VOLUME, String(masterVol)); } catch (e1) {}
    }, { passive: false });
    [panel, bF, bV].forEach(function (n) { n.addEventListener('pointerdown', function (e) { e.stopPropagation(); }); });
    [bF, bV].forEach(function (n) { n.addEventListener('mouseenter', function () { if (document.body.classList.contains('sys-on')) uiSound('uiMove'); }); });
    volUI();
  }
  function syncSysButtons() {
    var want = (!running || paused || gameOver) && !dying && !billRenderer && !document.body.classList.contains('game-sealed');
    if (want === _sysOn) return;
    _sysOn = want;
    document.body.classList.toggle('sys-on', want);
    if (!want) {
      var panel = document.getElementById('volPanel'), bV = document.getElementById('btnVol');
      if (panel) panel.classList.add('hidden');
      if (bV) bV.classList.remove('on');
    }
  }

  function onResize() {
    if (!camera || !renderer) return;
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    applyInternalRes();
  }

  // --- lightweight procedural texture helpers (no network / asset files) ---
  var _glowTex = null;
  function glowTexture() {
    if (_glowTex) return _glowTex;
    var c = document.createElement('canvas');
    c.width = c.height = 64;
    var ctx = c.getContext('2d');
    var g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.32)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    _glowTex = new THREE.CanvasTexture(c);
    return _glowTex;
  }

  // additive glow halo behind a pickup/powerup, cheap stand-in for real bloom.
  // Additive alpha SUMS when sprites overlap on screen (perspective packs
  // repeating tunnel decor close together), so opacity has to stay modest or
  // a handful of them stack into a solid white blob — which is exactly what
  // was happening with signs/portals/coins all using 0.85 opacity at once.

    function buildSky() {
    // initial sky — applyStageTheme/rebuildSky swaps palette per stage
    rebuildSky(activeStage || 1);
  }

  // ======================================================================
  //  PS1 WORLD — modular metro corridor, pre-lit at bake time.
  //  Each 12-unit module is ONE unlit mesh (+ one additive halo mesh). Modules
  //  recycle as whole pieces and pick a new layout when they wrap, driven by a
  //  tiny sequencer: tunnel stretches with stations / service bays, portals,
  //  open-air cuttings with a night skyline.
  // ======================================================================
  var STAGE_PAL = {
    1: {
      fog: 0x0b131d, fogNear: 26, fogFar: 104,
      tile: 0xc9d3d4, tileLow: 0x5a96a6, band: 0x23505e, concrete: 0x9ca1a8, ceil: 0x8a9098, rib: 0x8e949c,
      floor: 0x8a8d92, edge: 0xffc038, metal: 0x9aa3ae, dark: 0x2c3036, marble: 0xe8e2d8, gold: 0xd8b060,
      lamp: 0xfff0d0, lampLight: 0xffd4a0, neon: 0x60d0ff, neon2: 0xff5c8a, emergency: 0xff3a24,
      wallLow: 0xa9aaa2, ground: 0x4a4c40, skyline: 0xffe2a8, building: 0x2a3040, pipe: 0x8a7a6a,
      posters: ['poster0', 'poster1', 'poster2', 'poster3', 'poster4', 'poster5', 'poster7'], nameTile: 'signName',
      env: { amb: [0.13, 0.15, 0.19], top: [0.26, 0.30, 0.38], bot: [0.05, 0.05, 0.07], dir: [0.3, 0.8, 0.5], dirC: [0.06, 0.07, 0.09] },
      envOpen: { amb: [0.14, 0.16, 0.22], top: [0.30, 0.36, 0.52], bot: [0.05, 0.05, 0.07], dir: [0.4, 0.7, 0.6], dirC: [0.10, 0.12, 0.18] },
      ballast: [104, 100, 94], tie: [92, 74, 58], tieHi: [130, 108, 86], gap: [58, 56, 54]
    },
    2: {
      fog: 0x1c070b, fogNear: 22, fogFar: 96,
      tile: 0xa8786a, tileLow: 0x7a3030, band: 0x3a1010, concrete: 0x8a6a62, ceil: 0x6a4440, rib: 0x7a5a52,
      floor: 0x7a6662, edge: 0xff6a20, metal: 0x9a8a84, dark: 0x2a1a1a, marble: 0xd8b0a0, gold: 0xe08a40,
      lamp: 0xffb070, lampLight: 0xff8a50, neon: 0xff3a6a, neon2: 0xffaa40, emergency: 0xff2010,
      wallLow: 0x9a7a70, ground: 0x4a2a24, skyline: 0xff8a60, building: 0x301818, pipe: 0x9a5a3a,
      posters: ['poster6', 'poster1', 'poster3', 'poster4', 'poster6'], nameTile: 'signName2',
      env: { amb: [0.18, 0.09, 0.08], top: [0.34, 0.18, 0.15], bot: [0.07, 0.03, 0.03], dir: [0.3, 0.8, 0.5], dirC: [0.09, 0.05, 0.04] },
      envOpen: { amb: [0.18, 0.08, 0.08], top: [0.40, 0.16, 0.14], bot: [0.06, 0.02, 0.02], dir: [0.4, 0.7, 0.6], dirC: [0.14, 0.06, 0.05] },
      ballast: [96, 76, 70], tie: [84, 54, 44], tieHi: [120, 80, 62], gap: [52, 36, 34]
    }
  };
  var MOD_L = 12, MOD_N = 11;
  var ARCH_RX = 4.7, ARCH_RY = 3.3, ARCH_Y0 = 5.2;
  function archY(x) { var u = Math.min(1, Math.abs(x) / ARCH_RX); return ARCH_Y0 + ARCH_RY * Math.sqrt(1 - u * u); }

  // simple quad list -> geometry (all quads facing normal n)
  function quadGeo(quads, n) {
    var pos = [], nor = [], uv = [];
    for (var i = 0; i < quads.length; i++) {
      var q = quads[i]; // [x0,y0,z0, x1,y1,z1, x2,y2,z2, x3,y3,z3] ccw
      var tri = [0, 1, 2, 0, 2, 3];
      for (var t = 0; t < 6; t++) {
        var k = tri[t] * 3;
        pos.push(q[k], q[k + 1], q[k + 2]); nor.push(n[0], n[1], n[2]); uv.push(q[k] * 0.25, q[k + 1] * 0.25);
      }
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    return g;
  }

  function wallPlaneOpts(side, x, y, z, extra) {
    var o = { x: side * x, y: y, z: z, ry: -side * Math.PI / 2, map: 'uv' };
    if (extra) for (var k in extra) o[k] = extra[k];
    return o;
  }

  // walkway + platform edge (both sides), local z range [z0,z1]
  function sceneWalkway(k, P, z0, z1) {
    var L = z1 - z0, zc = (z0 + z1) / 2;
    for (var side = -1; side <= 1; side += 2) {
      k.box(1.3, 0.3, L, { x: side * 4.05, y: 0.15, z: zc, t: 'concrete', c: P.floor, ts: 2, seg: 2 });
      k.box(0.34, 0.025, L, { x: side * 3.6, y: 0.312, z: zc, t: 'tactile', ts: 0.7, seg: 2 });
      for (var mz = z0 + 1.5; mz < z1; mz += 3) {
        k.box(0.1, 0.05, 0.34, { x: side * 3.44, y: 0.32, z: mz, glow: true, c: P.edge });
      }
    }
  }
  // tunnel walls + arch + ribs + cables, local z range
  function sceneTunnel(k, P, z0, z1, o) {
    o = o || {};
    var L = z1 - z0, zc = (z0 + z1) / 2, side;
    for (side = -1; side <= 1; side += 2) {
      k.box(0.6, 2.3, L, { x: side * 5.0, y: 1.45, z: zc, t: o.lowTile || 'metroTile', c: o.lowC || P.tileLow, ts: 1, seg: 1 });
      k.box(0.7, 0.24, L, { x: side * 5.0, y: 2.72, z: zc, c: P.band, seg: 2 });
      k.box(0.6, 2.4, L, { x: side * 5.0, y: 4.04, z: zc, t: o.upTile || 'metroTile', c: o.upC || P.tile, ts: o.upTs || 1, seg: 1 });
    }
    k.cyl(1, 1, L, 14, {
      hs: Math.max(1, Math.round(L / 2)), open: true, ts0: Math.PI / 2, tl: Math.PI, rx: Math.PI / 2,
      s: [ARCH_RX, 1, ARCH_RY], x: 0, y: ARCH_Y0, z: zc, inside: true,
      t: o.archTile || 'tunnelRib', c: o.archC || P.ceil, rep: [4, Math.max(1, Math.round(L / 3))]
    });
    if (!o.noRibs) {
      for (var rz = z0 + 3; rz < z1; rz += 6) {
        k.cyl(1, 1, 0.55, 14, { open: true, ts0: Math.PI / 2, tl: Math.PI, rx: Math.PI / 2, s: [ARCH_RX - 0.16, 1, ARCH_RY - 0.16], y: ARCH_Y0, z: rz, inside: true, c: P.rib, t: 'concrete', rep: [4, 1] });
        for (side = -1; side <= 1; side += 2) {
          k.box(0.26, 4.9, 0.55, { x: side * 4.6, y: 2.75, z: rz, t: 'concrete', c: P.rib, ts: 1.5 });
        }
      }
    }
    if (!o.noCables) {
      for (side = -1; side <= 1; side += 2) {
        k.cyl(0.12, 0.12, L, 6, { rx: Math.PI / 2, x: side * 4.55, y: 4.3, z: zc, t: 'cables', rep: [1, Math.max(1, Math.round(L / 1.5))], c: 0x9a9a9a });
        k.cyl(0.05, 0.05, L, 5, { rx: Math.PI / 2, x: side * 4.6, y: 3.95, z: zc, c: P.dark });
      }
    }
  }
  function sceneCeilingLamps(k, P, zs, o) {
    o = o || {};
    for (var i = 0; i < zs.length; i++) {
      var z = zs[i];
      for (var side = -1; side <= 1; side += 2) {
        var x = side * 1.75, yy = archY(x) - 0.12;
        k.box(0.38, 0.08, 2.0, { x: x, y: yy, z: z, rz: side * 0.27, glow: true, t: 'fluoro', map: 'uv', c: o.c || P.lamp });
        k.halo(x, yy - 0.1, z + 1.02, 1.3, o.c || P.lamp, { gi: 0.35 });
        k.light(x, yy - 0.5, z, o.lc || P.lampLight, 7.5, o.i || 0.85);
        // light pool on the ballast below
        k.add(new THREE.PlaneGeometry(2.4, 3.4), { rx: -Math.PI / 2, x: side * 1.1, y: 0.035, z: z, t: 'glow', map: 'uv', halo: true, c: o.lc || P.lampLight, gi: 0.16 });
      }
    }
  }
  function sceneSconce(k, P, side, z, col) {
    col = col || P.lamp;
    k.box(0.14, 0.42, 0.3, { x: side * 4.62, y: 3.3, z: z, c: P.dark, t: 'metal' });
    k.box(0.16, 0.22, 0.22, { x: side * 4.5, y: 3.3, z: z, glow: true, c: col });
    k.halo(side * 4.45, 3.3, z + 0.12, 1.1, col, { gi: 0.45 });
    k.light(side * 4.2, 3.3, z, col, 5.2, 1.1);
  }
  function scenePoster(k, P, side, z, y, tile, w, h) {
    w = w || 1.15; h = h || 1.5;
    k.box(0.08, h + 0.16, w + 0.16, { x: side * 4.65, y: y, z: z, c: P.dark, t: 'metal' });
    k.plane(w, h, wallPlaneOpts(side, 4.55, y, z, { t: tile }));
  }
  // open-air cutting: low walls, terrain, fence, skyline (local z range)
  function sceneOpen(k, P, z0, z1, seed) {
    var L = z1 - z0, zc = (z0 + z1) / 2, side, R = PSX.rng(seed);
    for (side = -1; side <= 1; side += 2) {
      k.box(0.6, 2.2, L, { x: side * 5.0, y: 1.1, z: zc, t: 'wallLow', c: P.wallLow, ts: 2.2, seg: 2 });
      k.box(0.86, 0.14, L, { x: side * 5.0, y: 2.27, z: zc, t: 'concrete', c: P.concrete, ts: 2 });
      k.box(40, 0.2, L, { x: side * 25.3, y: 2.1, z: zc, t: 'dirt', c: P.ground, ts: 3, seg: 4 });
      for (var fz = z0 + 1; fz < z1; fz += 3) k.cyl(0.035, 0.035, 1.3, 4, { x: side * 5.1, y: 2.95, z: fz, c: P.dark });
      k.box(0.05, 0.05, L, { x: side * 5.1, y: 3.55, z: zc, c: P.metal });
      k.box(0.04, 0.04, L, { x: side * 5.1, y: 2.95, z: zc, c: P.metal });
      if (R() < 0.6) k.plane(2.4, 1.2, wallPlaneOpts(side, 4.64, 1.2, zc + (R() - 0.5) * (L - 3), { t: R() < 0.5 ? 'graffiti0' : 'graffiti1' }));
      // skyline blocks
      var bz = z0;
      while (bz < z1 - 1) {
        var d = Math.min(z1 - bz, 3 + R() * 6), w = 4 + R() * 7, h = 7 + R() * 20, bx = side * (13 + R() * 18 + w / 2);
        var bzc = bz + d / 2;
        k.box(w, h, d * 0.96, { x: bx, y: 2.2 + h / 2, z: bzc, c: P.building, t: 'concrete', ts: 4, seg: 4, grad: [0.6, 1.0] });
        k.plane(d * 0.9, h * 0.92, { x: bx - side * (w / 2 + 0.1), y: 2.2 + h * 0.5, z: bzc, ry: -side * Math.PI / 2, t: 'skyline', map: 'uv', glow: true, c: P.skyline, gi: 0.85, rep: [Math.max(1, Math.round(d / 3)), Math.max(1, Math.round(h / 3))], seg: 3 });
        if (R() < 0.5) {
          k.box(0.25, 0.25, 0.25, { x: bx, y: 2.2 + h + 0.15, z: bzc, glow: true, c: 0xff3020 });
          k.halo(bx, 2.2 + h + 0.15, bzc + 0.2, 1.5, 0xff3020, { gi: 0.5 });
        }
        bz += d;
      }
    }
  }
  function sceneStreetLamp(k, P, side, z) {
    k.cyl(0.07, 0.09, 6.4, 6, { x: side * 4.45, y: 3.5, z: z, c: P.dark, t: 'metal' });
    k.box(0.95, 0.09, 0.09, { x: side * 4.0, y: 6.65, z: z, c: P.dark });
    k.box(0.5, 0.12, 0.3, { x: side * 3.6, y: 6.55, z: z, c: P.dark });
    k.box(0.4, 0.05, 0.24, { x: side * 3.6, y: 6.48, z: z, glow: true, c: P.lamp });
    k.halo(side * 3.6, 6.4, z + 0.2, 2.2, P.lampLight, { gi: 0.45 });
    k.light(side * 3.7, 5.6, z, P.lampLight, 8.5, 1.15);
    k.add(new THREE.PlaneGeometry(3.6, 3.6), { rx: -Math.PI / 2, x: side * 2.4, y: 0.035, z: z, t: 'glow', map: 'uv', halo: true, c: P.lampLight, gi: 0.2 });
  }
  function sceneGantry(k, P, z) {
    for (var side = -1; side <= 1; side += 2) k.box(0.22, 7.3, 0.22, { x: side * 4.5, y: 3.95, z: z, c: P.metal, t: 'metal' });
    k.box(9.3, 0.26, 0.26, { x: 0, y: 7.45, z: z, c: P.metal, t: 'metal' });
    for (var li = 0; li < 3; li++) {
      k.box(0.04, 0.04, MOD_L, { x: LANES[li], y: 6.7, z: 0, c: 0x202024 });
      k.box(0.05, 0.75, 0.05, { x: LANES[li], y: 7.05, z: z, c: P.dark });
    }
  }
  function scenePortalFacade(k, P, faceZ) {
    // the facade stands clear of the tunnel walls' end faces (they used to share the z=0 plane and z-fought)
    faceZ += 0.1;
    var quads = [], N = 14, top = 16, W = 30;
    quads.push([-W, 0, faceZ, -ARCH_RX, 0, faceZ, -ARCH_RX, top, faceZ, -W, top, faceZ]);
    quads.push([ARCH_RX, 0, faceZ, W, 0, faceZ, W, top, faceZ, ARCH_RX, top, faceZ]);
    for (var i = 0; i < N; i++) {
      var xa = -ARCH_RX + 2 * ARCH_RX * i / N, xb = -ARCH_RX + 2 * ARCH_RX * (i + 1) / N;
      quads.push([xa, archY(xa), faceZ, xb, archY(xb), faceZ, xb, top, faceZ, xa, top, faceZ]);
    }
    k.add(quadGeo(quads, [0, 0, 1]), { map: 'box', t: 'concrete', c: P.concrete, ts: 3, grad: [0.75, 1.0] });
    // arch moulding
    k.cyl(1, 1, 0.5, 14, { open: true, ts0: Math.PI / 2, tl: Math.PI, rx: Math.PI / 2, s: [ARCH_RX + 0.35, 1, ARCH_RY + 0.35], y: ARCH_Y0, z: faceZ + 0.3, c: P.rib, t: 'concrete' });
    k.plane(1.8, 1.8, { x: 0, y: 10.4, z: faceZ + 0.2, t: 'signMetro', glow: true, gi: 0.95 });
    k.halo(0, 10.4, faceZ + 0.1, 4.2, 0xff4030, { gi: 0.4 });
    k.plane(6, 1.0, { x: 0, y: 12.2, z: faceZ + 0.2, t: P.nameTile, gi: 0.9, glow: true });
    for (var side = -1; side <= 1; side += 2) {
      k.box(0.3, 0.3, 0.3, { x: side * 6, y: 6.2, z: faceZ + 0.2, glow: true, c: P.lamp });
      k.halo(side * 6, 6.2, faceZ + 0.4, 2.6, P.lampLight, { gi: 0.5 });
      k.light(side * 6, 6.2, faceZ + 1.5, P.lampLight, 9, 1.2);
    }
  }

  function buildSceneVariant(id, P, stage) {
    var k = PSX.kit(), R = PSX.rng(id.charCodeAt(0) * 131 + id.charCodeAt(1) * 7 + stage * 977), side, z;
    var H = MOD_L / 2;
    var env = P.env;
    if (id === 'T1') {
      sceneWalkway(k, P, -H, H);
      sceneTunnel(k, P, -H, H);
      sceneCeilingLamps(k, P, [-1.5, 4.5]);
      for (side = -1; side <= 1; side += 2) {
        sceneSconce(k, P, side, side > 0 ? -4.5 : 1.5);
        k.cyl(0.07, 0.07, 4.6, 6, { x: side * 4.6, y: 2.6, z: side > 0 ? 1.2 : -4.2, c: P.pipe, t: 'rust' });
        k.box(0.3, 0.6, 0.5, { x: side * 4.55, y: 1.5, z: side > 0 ? 4.5 : -1.2, c: P.metal, t: 'metal' });
        k.plane(2.2, 1.1, wallPlaneOpts(side, 4.64, 1.5, side > 0 ? 1.5 : -3.6, { t: R() < 0.5 ? 'graffiti0' : 'graffiti1' }));
        k.box(0.1, 0.1, 0.1, { x: side * 4.62, y: 2.2, z: side > 0 ? 4.5 : -1.2, glow: true, c: R() < 0.5 ? 0x40ff60 : 0xff3020 });
      }
    } else if (id === 'T2') {
      // station: marble pylons, posters, name plate, chandeliers, benches
      sceneWalkway(k, P, -H, H);
      sceneTunnel(k, P, -H, H, { noRibs: true, archTile: 'ceiling', archC: P.ceil, upC: P.tile, lowC: P.tileLow });
      for (side = -1; side <= 1; side += 2) {
        for (z = -4; z <= 4; z += 4) {
          k.box(0.42, 4.7, 0.75, { x: side * 4.55, y: 2.65, z: z, t: 'marble', c: P.marble, ts: 1.2 });
          k.box(0.6, 0.26, 0.95, { x: side * 4.5, y: 5.05, z: z, c: P.gold, t: 'metal' });
          k.box(0.56, 0.2, 0.9, { x: side * 4.5, y: 0.42, z: z, c: P.gold, t: 'metal' });
        }
        scenePoster(k, P, side, -2, 1.75, P.posters[(stage * 3 + (side > 0 ? 1 : 4)) % P.posters.length]);
        scenePoster(k, P, side, 2, 1.75, P.posters[(stage * 5 + (side > 0 ? 2 : 0)) % P.posters.length]);
        k.box(0.08, 0.62, 3.2, { x: side * 4.65, y: 3.55, z: 0, c: P.dark });
        k.plane(3.0, 0.5, wallPlaneOpts(side, 4.55, 3.55, 0, { t: P.nameTile, glow: true, gi: 0.8 }));
        k.plane(0.55, 0.55, wallPlaneOpts(side, 4.6, 3.55, side * -1.95, { t: 'signMetro', glow: true, gi: 0.9 }));
        // bench
        var bz = side > 0 ? 2 : -2;
        k.box(0.42, 0.07, 1.5, { x: side * 4.2, y: 0.72, z: bz, t: 'wood', c: 0xc89060, ts: 0.6 });
        k.box(0.06, 0.4, 1.5, { x: side * 4.42, y: 0.98, z: bz, t: 'wood', c: 0xc89060, ts: 0.6 });
        k.box(0.36, 0.42, 0.06, { x: side * 4.2, y: 0.5, z: bz - 0.62, c: P.dark });
        k.box(0.36, 0.42, 0.06, { x: side * 4.2, y: 0.5, z: bz + 0.62, c: P.dark });
        // chandeliers (hang outside the playable lanes)
        for (z = -3; z <= 3; z += 6) {
          var cx = side * 3.35, top = archY(cx);
          k.cyl(0.025, 0.025, top - 6.5, 4, { x: cx, y: (top + 6.5) / 2, z: z, c: P.gold });
          k.cyl(0.32, 0.12, 0.18, 8, { x: cx, y: 6.42, z: z, c: P.gold, t: 'metal' });
          k.sphere(0.2, 8, 6, { x: cx, y: 6.22, z: z, glow: true, c: P.lamp });
          k.halo(cx, 6.2, z + 0.25, 1.7, P.lampLight, { gi: 0.5 });
          k.light(cx, 6.0, z, P.lampLight, 8, 1.05);
        }
      }
      sceneCeilingLamps(k, P, [0], { i: 0.7 });
    } else if (id === 'T3') {
      // service bay: pipes, hazard paint, maintenance door, signal, cabinets
      sceneWalkway(k, P, -H, H);
      sceneTunnel(k, P, -H, H, { lowTile: 'concrete', lowC: P.concrete, upTile: 'concrete', upC: P.rib, upTs: 2 });
      sceneCeilingLamps(k, P, [1.5], { c: 0xffe0b0, lc: 0xffc880, i: 0.6 });
      for (side = -1; side <= 1; side += 2) {
        for (var pi = 0; pi < 3; pi++) {
          k.cyl(0.085, 0.085, MOD_L, 6, { rx: Math.PI / 2, x: side * 4.56, y: 0.95 + pi * 0.26, z: 0, c: pi === 1 ? P.pipe : P.metal, t: pi === 1 ? 'rust' : 'metal', rep: [1, 6] });
        }
        k.plane(3.0, 0.42, wallPlaneOpts(side, 4.64, 0.55, -1.5, { t: 'hazard', rep: [6, 1] }));
        k.plane(1.6, 0.9, wallPlaneOpts(side, 4.64, 3.4, 3.2, { t: 'vent', rep: [2, 1] }));
      }
      // maintenance door (right) with red lamp
      k.box(0.1, 2.1, 1.2, { x: 4.66, y: 1.35, z: 1.2, c: P.dark, t: 'metal' });
      k.plane(1.0, 1.95, wallPlaneOpts(1, 4.56, 1.3, 1.2, { t: 'metal', c: 0x8a9060 }));
      k.plane(0.7, 0.3, wallPlaneOpts(1, 4.55, 2.55, 1.2, { t: 'warn', glow: true, gi: 0.8, rep: [2, 1] }));
      k.box(0.14, 0.16, 0.2, { x: 4.55, y: 2.85, z: 1.2, glow: true, c: P.emergency });
      k.halo(4.5, 2.85, 1.35, 1.3, P.emergency, { gi: 0.55 });
      k.light(4.3, 2.8, 1.2, P.emergency, 5.5, 1.3);
      // cabinets (left)
      k.box(0.6, 1.25, 0.95, { x: -4.25, y: 0.92, z: -2.2, c: P.metal, t: 'vent', ts: 0.9 });
      k.box(0.06, 0.06, 0.06, { x: -3.93, y: 1.35, z: -2.0, glow: true, c: 0x40ff60 });
      k.box(0.6, 1.0, 0.7, { x: -4.25, y: 0.8, z: -3.3, c: P.dark, t: 'metal' });
      // signal post (left walkway)
      k.cyl(0.05, 0.05, 2.5, 5, { x: -3.95, y: 1.55, z: 3.6, c: P.dark });
      k.box(0.3, 0.7, 0.18, { x: -3.95, y: 3.0, z: 3.6, c: 0x141416 });
      k.plane(0.26, 0.66, { x: -3.95, y: 3.0, z: 3.7, t: 'signal', glow: true, gi: 0.95 });
      k.halo(-3.95, 3.2, 3.8, 1.2, 0xff3020, { gi: 0.6 });
      k.light(-3.9, 3.1, 3.9, 0xff3020, 4, 0.9);
    } else if (id === 'O1' || id === 'O2') {
      env = P.envOpen;
      sceneWalkway(k, P, -H, H);
      sceneOpen(k, P, -H, H, id === 'O1' ? 11 : 23);
      if (id === 'O1') { sceneStreetLamp(k, P, -1, 0); sceneStreetLamp(k, P, 1, 0); sceneGantry(k, P, -4); }
      else { sceneStreetLamp(k, P, -1, -3); sceneStreetLamp(k, P, 1, 3); sceneGantry(k, P, 2); }
    } else if (id === 'POUT') {
      // tunnel (near half) -> open air (far half)
      sceneWalkway(k, P, -H, H);
      sceneTunnel(k, P, 0, H);
      sceneCeilingLamps(k, P, [3]);
      sceneOpen(k, P, -H, 0, 37);
      sceneStreetLamp(k, P, -1, -3.5);
      env = P.env;
    } else if (id === 'PIN') {
      // open air (near half) -> portal facade -> tunnel (far half)
      sceneWalkway(k, P, -H, H);
      sceneOpen(k, P, 0, H, 53);
      sceneStreetLamp(k, P, 1, 3.5);
      sceneTunnel(k, P, -H, 0);
      sceneCeilingLamps(k, P, [-3]);
      scenePortalFacade(k, P, 0);
      env = P.envOpen;
    }
    return k.bake('prelit', env);
  }

  var sceneVariantGeo = {};   // stage -> id -> baked
  var sceneSeq = { mode: 'tunnel', left: 9, station: 2 };
  function nextSceneVariant() {
    var r = Math.random();
    if (sceneSeq.mode === 'tunnel') {
      if (sceneSeq.left <= 0) { sceneSeq.mode = 'open'; sceneSeq.left = 3 + (Math.random() * 4 | 0); return 'POUT'; }
      sceneSeq.left--;
      if (sceneSeq.station > 0) { sceneSeq.station--; return 'T2'; }
      if (r < 0.16) { sceneSeq.station = 1 + (Math.random() * 2 | 0); return 'T2'; }
      return r < 0.64 ? 'T1' : 'T3';
    }
    if (sceneSeq.left <= 0) { sceneSeq.mode = 'tunnel'; sceneSeq.left = 7 + (Math.random() * 7 | 0); return 'PIN'; }
    sceneSeq.left--;
    return r < 0.5 ? 'O1' : 'O2';
  }
  function sceneGeo(stage, id) {
    var st = stage === 2 ? 2 : 1;
    var bank = sceneVariantGeo[st] || (sceneVariantGeo[st] = {});
    if (!bank[id]) bank[id] = buildSceneVariant(id, STAGE_PAL[st], st);
    return bank[id];
  }
  function setModuleVariant(mod, id) {
    var b = sceneGeo(activeStage || 1, id);
    mod.userData.variant = id;
    var solid = mod.children[0], halo = mod.children[1];
    solid.geometry = b.solid;
    if (b.halo) { halo.geometry = b.halo; halo.visible = true; } else halo.visible = false;
  }

  var _prewarm = [];
  function queuePrewarm(stage) {
    var st = stage === 2 ? 2 : 1, i, l, v;
    var props = ['box', 'barrier', 'cone', 'low', 'fence', 'high', 'pillar', 'bush', 'curb'];
    var trains = ['train', 'trainLong', 'trainMega', 'trainRoof', 'trainRoofLong', 'trainRoofMega'];
    ['T1', 'T2', 'T3', 'O1', 'O2', 'PIN', 'POUT'].forEach(function (id) { _prewarm.push(function () { sceneGeo(st, id); }); });
    for (i = 0; i < props.length; i++) (function (kd) { _prewarm.push(function () { obstacleVisual(kd, 0, 0, st); }); })(props[i]);
    for (i = 0; i < trains.length; i++) for (l = 0; l < 3; l++) for (v = 0; v < 2; v++)
      (function (kd, ll, vv) { _prewarm.push(function () { obstacleVisual(kd, ll, vv, st); }); })(trains[i], l, v);
    Object.keys(POWER_DEFS).forEach(function (pk) { _prewarm.push(function () { powerParts(pk); }); });
  }
  function runPrewarm(budgetMs) {
    var t0 = performance.now();
    while (_prewarm.length && performance.now() - t0 < budgetMs) {
      try { _prewarm.shift()(); } catch (e) {}
    }
  }
  function flushPrewarm() { while (_prewarm.length) { try { _prewarm.shift()(); } catch (e) {} } }

  // ---- very rare station poster (a face that shouldn't be there) ----
  var rarePoster = null, rareLastDist = -1e9, rareStung = false;
  var RARE_CHANCE = 0.03, RARE_COOLDOWN = 700;     // per station module that comes into view / metres
  function buildRarePoster() {
    if (rarePoster || !window.GLEB_RARE_FACE) return;
    var cv = document.createElement('canvas'); cv.width = 128; cv.height = 160;
    var ctx = cv.getContext('2d');
    var tex = new THREE.CanvasTexture(cv);
    tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false;
    var img = new Image();
    img.onload = function () {
      ctx.fillStyle = '#1c1612'; ctx.fillRect(0, 0, 128, 160);
      for (var i = 0; i < 900; i++) { var v = (Math.random() * 40) | 0; ctx.fillStyle = 'rgba(' + v + ',' + v + ',' + v + ',.35)'; ctx.fillRect(Math.random() * 128 | 0, Math.random() * 160 | 0, 2, 2); }
      ctx.fillStyle = '#d8ccb0'; ctx.fillRect(4, 4, 120, 2); ctx.fillRect(4, 154, 120, 2); ctx.fillRect(4, 4, 2, 152); ctx.fillRect(122, 4, 2, 152);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 64 - 52, 12, 104, 107);
      ctx.font = '900 12px "Arial Black", Arial, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#000'; ctx.fillText('ТЫ ЕГО ВИДЕЛ?', 65, 137);
      ctx.fillStyle = '#f0e2b0'; ctx.fillText('ТЫ ЕГО ВИДЕЛ?', 64, 136);
      var im = ctx.getImageData(0, 0, 128, 160), d = im.data;
      for (var k = 0; k < d.length; k += 4) { d[k] &= 0xF8; d[k + 1] &= 0xF8; d[k + 2] &= 0xF8; d[k + 3] = 255; }
      ctx.putImageData(im, 0, 0);
      tex.needsUpdate = true;
    };
    img.src = window.GLEB_RARE_FACE;
    var g = new THREE.Group();
    var frame = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.82, 1.5), mat(0x2a2420));
    frame.position.set(0.06, 0, 0);
    var face = new THREE.Mesh(new THREE.PlaneGeometry(1.34, 1.68, 2, 2), new THREE.MeshBasicMaterial({ map: tex, color: 0xd8d8d8 }));
    face.rotation.y = -Math.PI / 2;
    face.position.set(-0.03, 0, 0);
    g.add(frame, face);
    g.visible = false;
    rarePoster = g;
  }
  function maybeRarePoster(mod) {
    if (!rarePoster) return;
    if (rarePoster.parent === mod) { mod.remove(rarePoster); rarePoster.visible = false; }
    if (!running || mod.userData.variant !== 'T2' || rarePoster.parent) return;
    if (dist - rareLastDist < RARE_COOLDOWN || Math.random() > RARE_CHANCE) return;
    rareLastDist = dist; rareStung = false;
    var side = Math.random() < 0.5 ? -1 : 1;
    rarePoster.position.set(side * 4.5, 1.78, 2);     // covers the station poster slot
    rarePoster.rotation.set(0, side > 0 ? 0 : Math.PI, 0);
    rarePoster.visible = true;
    mod.add(rarePoster);
  }
  function tickRarePoster() {
    if (!rarePoster || !rarePoster.visible || !rarePoster.parent || rareStung) return;
    if (rarePoster.parent.position.z + rarePoster.position.z > -9) { rareStung = true; playSample('billGlitch', 0.18); }
  }

  function buildWorldScenery() {
    if (!window.PSX) return;
    var M = PSX.buildMats();
    buildRarePoster();
    if (rarePoster && rarePoster.parent) { rarePoster.parent.remove(rarePoster); rarePoster.visible = false; }
    sceneSeq = { mode: 'tunnel', left: 8 + (Math.random() * 4 | 0), station: 2 };
    for (var i = 0; i < MOD_N; i++) {
      var mod = new THREE.Group();
      mod.userData.scenery = true;
      mod.userData.wrapPeriod = MOD_N * MOD_L;
      var solid = new THREE.Mesh(new THREE.BufferGeometry(), M.prelit);
      var halo = new THREE.Mesh(new THREE.BufferGeometry(), M.halo);
      halo.renderOrder = 5;
      mod.add(solid, halo);
      mod.position.z = 14 - i * MOD_L;
      setModuleVariant(mod, i === 0 ? 'T2' : nextSceneVariant());
      mod.userData.onWrap = function () { setModuleVariant(this, nextSceneVariant()); maybeRarePoster(this); };
      sceneryGroup.add(mod);
      sceneryPieces.push(mod);
    }
  }
  // the old multi-pass scenery builders are folded into buildWorldScenery()
  function buildCinematicScenery() {}
  function buildPremiumEnvironment() {}
  function buildTrackHeroDetails() {}
  function buildVisualPolish() {}

  // ballast + sleepers, painted per stage; scrolls via texture offset
  var TIE_SPACING = 1.25;
  function paintBallast(ctx, w, h, P) {
    var R = PSX.rng(99), x, y, v;
    ctx.fillStyle = 'rgb(' + P.ballast.join(',') + ')';
    ctx.fillRect(0, 0, w, h);
    var img = ctx.getImageData(0, 0, w, h), d = img.data;
    function px(xx, yy, r, g, b) { xx = (xx + w) % w; yy = (yy + h) % h; var i = (yy * w + xx) * 4; d[i] = r; d[i + 1] = g; d[i + 2] = b; }
    for (var i = 0; i < w * h * 0.7; i++) {
      x = R() * w | 0; y = R() * h | 0; v = 0.5 + R() * 0.62;
      px(x, y, P.ballast[0] * v, P.ballast[1] * v, P.ballast[2] * v);
      if (R() < 0.4) px(x + 1, y, P.ballast[0] * v * 0.8, P.ballast[1] * v * 0.8, P.ballast[2] * v * 0.8);
    }
    // sleepers per lane (ground spans x -3.6..3.6 over the texture width)
    for (var li = 0; li < 3; li++) {
      var cx = (LANES[li] + 3.6) / 7.2 * w, hw = 1.05 / 7.2 * w;
      for (y = 4; y < 4 + h * 0.3; y++) for (x = Math.round(cx - hw); x < Math.round(cx + hw); x++) {
        var top = (y === 4) ? 1.25 : (y > 4 + h * 0.3 - 2 ? 0.6 : 1);
        v = (0.85 + R() * 0.3) * top;
        px(x, y, P.tie[0] * v, P.tie[1] * v, P.tie[2] * v);
      }
      // bolts / tie plates under the rails
      for (var s = -1; s <= 1; s += 2) {
        var rx = Math.round(cx + s * 0.48 / 7.2 * w);
        for (y = 6; y < 4 + h * 0.3 - 2; y++) { px(rx - 1, y, 60, 60, 64); px(rx, y, 80, 80, 84); px(rx + 1, y, 60, 60, 64); }
      }
    }
    // darker gutters between lanes
    for (var g = 0; g < 2; g++) {
      var gx = Math.round(((LANES[g] + LANES[g + 1]) / 2 + 3.6) / 7.2 * w);
      for (y = 0; y < h; y++) for (x = gx - 1; x <= gx + 1; x++) { var o = (((y + h) % h) * w + ((x + w) % w)) * 4; d[o] = P.gap[0]; d[o + 1] = P.gap[1]; d[o + 2] = P.gap[2]; }
    }
    ctx.putImageData(img, 0, 0);
  }
  function makeGroundTexture() {
    var tex = PSX.pixelTexture(64, 32, function (ctx, w, h) { paintBallast(ctx, w, h, STAGE_PAL[1]); }, true);
    tex.repeat.set(1, 200 / TIE_SPACING);
    return tex;
  }
  function restyleGround(stage) {
    if (!groundTex || !groundTex.image) return;
    var cv = groundTex.image, ctx = cv.getContext('2d');
    paintBallast(ctx, cv.width, cv.height, STAGE_PAL[stage === 2 ? 2 : 1]);
    var im = ctx.getImageData(0, 0, cv.width, cv.height), d = im.data;
    for (var i = 0; i < d.length; i += 4) { d[i] &= 0xF8; d[i + 1] &= 0xF8; d[i + 2] &= 0xF8; }
    ctx.putImageData(im, 0, 0);
    groundTex.needsUpdate = true;
    // rails take the stage tint too
    if (trackGroup && trackGroup.userData.railsStage !== stage) buildRails(stage);
  }
  function buildRails(stage) {
    var P = STAGE_PAL[stage === 2 ? 2 : 1];
    if (trackGroup.userData.rails) { trackGroup.remove(trackGroup.userData.rails); }
    var k = PSX.kit();
    for (var li = 0; li < 3; li++) {
      for (var s = -1; s <= 1; s += 2) {
        var x = LANES[li] + s * 0.48;
        k.box(0.13, 0.13, 220, { x: x, y: 0.065, z: -70, c: 0x5a5e66 });
        k.box(0.09, 0.012, 220, { x: x, y: 0.136, z: -70, c: stage === 2 ? 0x9a7a70 : 0x8a96a4 });
      }
    }
    var grp = k.build('prelit', P.env);
    trackGroup.add(grp);
    trackGroup.userData.rails = grp;
    trackGroup.userData.railsStage = stage;
  }

  function buildRain() {
    var geo = new THREE.BufferGeometry();
    var p = new Float32Array(rainCount * 6);
    for (var i = 0; i < rainCount; i++) {
      var x = (Math.random() - 0.5) * 16;
      var y0 = 1.5 + Math.random() * 7.5;
      var z = -Math.random() * 95;
      var len = 0.16 + Math.random() * 0.34;
      p[i*6] = x; p[i*6+1] = y0; p[i*6+2] = z;
      p[i*6+3] = x + 0.05; p[i*6+4] = y0 - len; p[i*6+5] = z + 0.2;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
    var matl = new THREE.LineBasicMaterial({ color: 0x90a8c0, transparent: true, opacity: 0.18 });
    rainPoints = new THREE.LineSegments(geo, matl);
    scene.add(rainPoints);
  }

  function buildDust() {
    var geo = new THREE.BufferGeometry();
    var pos = new Float32Array(dustCount * 3);
    for (var i = 0; i < dustCount; i++) {
      // bias to sides — avoid a glowing blob in the middle of the path
      var side = Math.random() < 0.5 ? -1 : 1;
      pos[i * 3] = side * (2.8 + Math.random() * 4.5);
      pos[i * 3 + 1] = 0.2 + Math.random() * 5.5;
      pos[i * 3 + 2] = -Math.random() * 85;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    var mtl = new THREE.PointsMaterial({
      size: 0.05, map: glowTexture(), color: 0xc8b090, transparent: true,
      opacity: 0.22, blending: THREE.NormalBlending, depthWrite: false, sizeAttenuation: true
    });
    dustPoints = new THREE.Points(geo, mtl);
    scene.add(dustPoints);
  }

  function buildTrack() {
    groundTex = makeGroundTexture();
    var ground = new THREE.Mesh(
      new THREE.PlaneGeometry(7.2, 200, 3, 60),
      new THREE.MeshLambertMaterial({ map: groundTex, color: 0x5c5c5c })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, 0, -60);
    trackGroup.add(ground);
    [-1.1, 1.1].forEach(function (x) {
      var line = new THREE.Mesh(
        new THREE.PlaneGeometry(0.16, 200),
        mat(0x24282e, { emissive: 0x1a5aa0, ei: 0.2 })
      );
      line.rotation.x = -Math.PI / 2;
      line.position.set(x, 0.012, -60);
      trackGroup.add(line);
      laneLines.push(line);
    });
    buildRails(activeStage || 1);
  }

  function attachPowerGear(g) {
    // Jetpack on the back
    var jet = new THREE.Group();
    jet.position.set(0, 1.15, -0.42);
    var tankL = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.55, 8), mat(0x4a5568, { metalness: 0.7, roughness: 0.35 }));
    tankL.position.set(-0.16, 0, 0); jet.add(tankL);
    var tankR = tankL.clone(); tankR.position.x = 0.16; jet.add(tankR);
    var strap = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.08, 0.06), mat(0x222228));
    strap.position.set(0, 0.15, 0.12); jet.add(strap);
    var nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 0.2, 8), mat(0x333340, { metalness: 0.6, roughness: 0.4 }));
    nozzle.position.set(0, -0.35, 0); jet.add(nozzle);
    var flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.14, 0.45, 8),
      mat(0x66ccff, { emissive: 0x2288ff, ei: 1.5, roughness: 0.3 })
    );
    flame.rotation.x = Math.PI; flame.position.set(0, -0.6, 0); jet.add(flame);
    var flame2 = new THREE.Mesh(
      new THREE.ConeGeometry(0.08, 0.28, 6),
      mat(0xffeeaa, { emissive: 0xffaa44, ei: 2.0, roughness: 0.2 })
    );
    flame2.rotation.x = Math.PI; flame2.position.set(0, -0.55, 0); jet.add(flame2);
    jet.visible = false;
    g.add(jet);
    g.userData.jetpack = jet;
    g.userData.jetFlame = flame;
    g.userData.jetFlame2 = flame2;

    // Magnet: orbiting cyan rings
    var mag = new THREE.Group();
    for (var i = 0; i < 3; i++) {
      var ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.7 + i * 0.15, 0.03, 6, 20),
        mat(0x44ffaa, { emissive: 0x22cc88, ei: 1.2, roughness: 0.3 })
      );
      ring.rotation.x = Math.PI / 2 + i * 0.3;
      ring.rotation.y = i * 0.5;
      mag.add(ring);
    }
    mag.position.set(0, 1.1, 0);
    mag.visible = false;
    g.add(mag);
    g.userData.magnetFx = mag;

    // Jump boots glow
    // jump boots: one shoe per foot bone (Gleb feet / Minder shins), driven by the pose layer
    var boots = new THREE.Object3D();      // visibility proxy toggled by updatePowerAnims()
    boots.visible = false;
    var bootMat = mat(0xff66aa, { emissive: 0xff2288, ei: 0.9, roughness: 0.35 });
    var bootGeo = new THREE.BoxGeometry(0.3, 0.16, 0.44);
    var holders = g.userData.feet ? g.userData.feet : (g.userData.legData ? g.userData.legData.map(function (L) { return L.knee; }) : []);
    var bootMeshes = holders.map(function (h) {
      var b = new THREE.Mesh(bootGeo, bootMat);
      if (g.userData.feet) b.position.set(0, -0.01, 0.05); else b.position.set(0, -0.41, 0.06);
      b.visible = false;
      h.add(b);
      return b;
    });
    g.userData.jumpBoots = boots;
    g.userData.bootMeshes = bootMeshes;

    // x2 golden aura disc
    var aura = new THREE.Mesh(
      new THREE.TorusGeometry(0.85, 0.05, 6, 24),
      mat(0xffd700, { emissive: 0xffaa00, ei: 1.3, roughness: 0.25 })
    );
    aura.rotation.x = Math.PI / 2;
    aura.position.y = 0.15;
    aura.visible = false;
    g.add(aura);
    g.userData.x2Aura = aura;
  }

  // ===== PS1 CHARACTERS =====================================================
  // Same bone hierarchy / pivots as before (the animation code drives them by name),
  // but every rigid bone is now one baked low-poly mesh with vertex colours + pixel
  // textures. ~12-20 draw calls per character instead of ~40.
  function bakePart(parent, fn) {
    var k = PSX.kit();
    k.lowPoly = true;   // PS1 character budgets: 6-sided limbs, 6x4 spheres
    fn(k);
    PSX.meshes(k.bake('lit'), parent);
    return parent;
  }

  function buildGleb() {
    var g = new THREE.Group();
    var FUR = 0x46d672, DARK = 0x27934a, BELLY = 0xc6f6ce, PINK = 0xff9ab4, SCARF = 0xe23a3a, SCARF2 = 0xffd23a;
    var s;

    // torso (animation writes torso.position = (0, 1.15, 0))
    var torso = new THREE.Group();
    torso.position.y = 1.15;
    g.add(torso);
    bakePart(torso, function (k) {
      k.cyl(0.27, 0.3, 0.72, 8, { s: [1, 1, 0.82], t: 'furStripe', c: FUR, c2: BELLY, c2dir: [0, 0, 1], c2k: 0.5, rep: [2, 1] });
      k.sphere(0.29, 8, 4, { y: -0.34, s: [1, 0.5, 0.82], t: 'fur', c: FUR, c2: BELLY, c2dir: [0, 0, 1], c2k: 0.5 });
      k.sphere(0.28, 8, 4, { y: 0.34, s: [1.05, 0.45, 0.82], t: 'fur', c: FUR });
      // scarf collar
      k.torus(0.25, 0.075, 6, 10, { y: 0.4, rx: Math.PI / 2, s: [1, 0.85, 1], c: SCARF, t: 'fur' });
      k.torus(0.25, 0.02, 4, 10, { y: 0.44, rx: Math.PI / 2, s: [1.02, 0.87, 1], c: SCARF2 });
    });
    // scarf tails fluttering behind (animated in animateGlebExtra)
    var scarf = [];
    var scarfRoot = new THREE.Group();
    scarfRoot.position.set(0.1, 0.38, -0.2);
    torso.add(scarfRoot);
    var sp = scarfRoot;
    for (var si0 = 0; si0 < 3; si0++) {
      var seg = new THREE.Group();
      if (si0 > 0) seg.position.set(0, 0, -0.2);
      bakePart(seg, function (k) {
        k.box(0.15, 0.04, 0.22, { z: -0.1, c: SCARF, t: 'fur' });
        k.box(0.152, 0.042, 0.03, { z: -0.19, c: SCARF2 });
      });
      sp.add(seg); scarf.push(seg); sp = seg;
    }

    // head: big round cat head (chibi proportions read well from behind)
    var head = new THREE.Group();
    head.position.y = 1.92;
    g.add(head);
    bakePart(head, function (k) {
      k.sphere(0.4, 10, 8, { s: [1.05, 0.9, 0.94], t: 'furStripe', c: FUR, c2: BELLY, c2dir: [0, -0.35, 0.94], c2k: 0.72, rep: [3, 1] });
      k.sphere(0.17, 8, 6, { y: -0.1, z: 0.28, s: [1.3, 0.78, 0.9], c: BELLY, t: 'fur' });
      k.sphere(0.055, 6, 4, { y: -0.03, z: 0.43, s: [1.2, 0.8, 0.8], c: PINK });
      for (s = -1; s <= 1; s += 2) {
        k.sphere(0.11, 8, 6, { x: s * 0.16, y: 0.07, z: 0.29, s: [1, 1.25, 0.6], c: 0xf4fff4 });
        k.sphere(0.06, 6, 6, { x: s * 0.165, y: 0.06, z: 0.345, s: [0.8, 1.4, 0.5], c: 0x0c1a10 });
        k.box(0.03, 0.03, 0.02, { x: s * 0.145, y: 0.12, z: 0.365, glow: true, c: 0xffffff });
        k.box(0.16, 0.035, 0.05, { x: s * 0.16, y: 0.21, z: 0.3, rz: -s * 0.25, c: DARK });
        // big ears + inner pink + fur tuft
        k.cone(0.19, 0.42, 4, { x: s * 0.24, y: 0.4, z: -0.04, rz: -s * 0.3, ry: Math.PI / 4, c: FUR, t: 'fur' });
        k.cone(0.1, 0.26, 4, { x: s * 0.232, y: 0.37, z: 0.03, rz: -s * 0.3, ry: Math.PI / 4, c: PINK });
        k.cone(0.04, 0.12, 4, { x: s * 0.31, y: 0.63, z: -0.04, rz: -s * 0.3, c: DARK });
        k.ico(0.13, 0, { x: s * 0.36, y: -0.1, z: 0.06, s: [0.8, 1, 1], c: FUR, t: 'fur' });
        k.ico(0.08, 0, { x: s * 0.44, y: -0.17, z: 0.02, c: DARK, t: 'fur' });
        for (var wsk = 0; wsk < 2; wsk++) k.box(0.28, 0.012, 0.012, { x: s * 0.32, y: -0.09 - wsk * 0.05, z: 0.32, rz: s * (0.14 - wsk * 0.2), c: 0xe8ffe8 });
      }
      k.box(0.12, 0.02, 0.02, { y: -0.17, z: 0.4, c: 0x204a2a });
      // dark stripes on the back of the head (the camera mostly sees this side)
      for (var bs = -1; bs <= 1; bs++) k.box(0.06, 0.05, 0.3, { x: bs * 0.12, y: 0.3, z: -0.18, rx: 0.5, c: DARK });
    });

    // arms: shoulder -> upper -> forearm -> paw
    function makeArm(side) {
      var root = new THREE.Group();
      root.position.set(side * 0.38, 1.45, 0);
      var upper = new THREE.Group();
      root.add(upper);
      bakePart(upper, function (k) {
        k.sphere(0.12, 8, 6, { c: FUR, t: 'fur' });
        k.cyl(0.1, 0.085, 0.42, 7, { y: -0.21, c: FUR, t: 'fur' });
      });
      var fore = new THREE.Group();
      fore.position.y = -0.42;
      upper.add(fore);
      bakePart(fore, function (k) {
        k.sphere(0.09, 6, 5, { c: DARK, t: 'fur' });
        k.cyl(0.085, 0.075, 0.34, 7, { y: -0.16, c: DARK, t: 'furStripe', rep: [2, 1] });
      });
      var paw = new THREE.Group();
      paw.position.y = -0.34;
      fore.add(paw);
      bakePart(paw, function (k) {
        k.sphere(0.12, 8, 6, { y: -0.04, z: 0.03, s: [1, 0.78, 1.15], c: BELLY, t: 'fur' });
        for (var ti = -1; ti <= 1; ti++) k.sphere(0.035, 5, 4, { x: ti * 0.06, y: -0.08, z: 0.13, c: PINK });
      });
      upper.rotation.x = 0.25;
      upper.rotation.z = side * 0.12;
      fore.rotation.x = 0.2;
      return { root: root, upper: upper, fore: fore, paw: paw };
    }
    var armL = makeArm(-1), armR = makeArm(1);
    g.add(armL.root, armR.root);

    // legs: hip pivot stays at y=0.38 (animation contract), now with a real knee
    function makeLeg(side) {
      // hip joint pivot (y=0.68): the whole leg hangs from it, so swinging never pulls the
      // top of the thigh out of the pelvis (the old mid-thigh pivot made the legs look skewed)
      var leg = new THREE.Group();
      leg.position.set(side * 0.17, 0.68, 0);
      bakePart(leg, function (k) {
        k.sphere(0.16, 8, 6, { c: FUR, t: 'fur' });
        k.cyl(0.15, 0.12, 0.34, 7, { y: -0.17, c: FUR, t: 'furStripe', rep: [2, 1] });
      });
      var shin = new THREE.Group();
      shin.position.y = -0.34;
      leg.add(shin);
      bakePart(shin, function (k) {
        k.sphere(0.12, 7, 5, { c: DARK, t: 'fur' });
        k.cyl(0.11, 0.09, 0.3, 7, { y: -0.15, c: DARK, t: 'fur' });
      });
      var foot = new THREE.Group();
      foot.position.set(0, -0.27, 0.04);
      shin.add(foot);
      bakePart(foot, function (k) {
        k.sphere(0.15, 8, 6, { z: 0.03, s: [0.95, 0.55, 1.4], c: FUR, t: 'fur' });
        for (var ti = -1; ti <= 1; ti++) k.sphere(0.042, 5, 4, { x: ti * 0.065, y: -0.02, z: 0.22, c: BELLY });
      });
      return { leg: leg, shin: shin, foot: foot };
    }
    var L1 = makeLeg(-1), L2 = makeLeg(1);
    g.add(L1.leg, L2.leg);

    // tail: bone chain with a fluffy tip
    var tailBones = [];
    var tailRoot = new THREE.Group();
    tailRoot.position.set(0, 0.98, -0.24);
    g.add(tailRoot);
    var segLens = [0.32, 0.3, 0.28];
    var segRads = [0.1, 0.085, 0.07];
    var parent = tailRoot;
    for (var si = 0; si < 3; si++) {
      var bone = new THREE.Group();
      if (si > 0) bone.position.set(0, -segLens[si - 1] * 0.15, -segLens[si - 1] * 0.85);
      (function (si2) {
        bakePart(bone, function (k) {
          k.cyl(segRads[si2], segRads[Math.min(si2 + 1, 2)] * 0.95, segLens[si2], 6, { rx: Math.PI / 2, z: -segLens[si2] * 0.5, c: si2 === 2 ? DARK : FUR, t: 'furStripe' });
          k.sphere(segRads[si2] * 1.05, 6, 4, { c: si2 === 2 ? DARK : FUR, t: 'fur' });
          if (si2 === 2) {
            k.ico(0.15, 0, { z: -segLens[2] - 0.05, c: DARK, t: 'fur' });
            k.ico(0.11, 0, { z: -segLens[2] - 0.15, y: 0.03, c: BELLY, t: 'fur' });
          }
        });
      })(si);
      parent.add(bone);
      tailBones.push(bone);
      parent = bone;
    }
    var tailTip = new THREE.Object3D();
    tailTip.position.set(0, 0, -segLens[2] - 0.02);
    tailBones[2].add(tailTip);
    tailBones[0].rotation.x = 0.55; tailBones[1].rotation.x = 0.35; tailBones[2].rotation.x = 0.25;

    g.userData.legs = [L1.leg, L2.leg];
    g.userData.shins = [L1.shin, L2.shin];
    g.userData.feet = [L1.foot, L2.foot];
    g.userData.torso = torso;
    g.userData.head = head;
    g.userData.scarf = scarf;
    g.userData.tailBones = tailBones;
    g.userData.tailTip = tailTip;
    g.userData.arms = [armL, armR];
    g.userData.feetBaseRot = [0, 0];
    g.userData.junkRoot = null;
    g.userData.shaftBones = null;

    var board = new THREE.Group();
    bakePart(board, function (k) {
      k.box(0.62, 0.07, 1.15, { t: 'metal', c: 0xc890ff });
      k.box(0.66, 0.025, 1.2, { y: -0.045, glow: true, c: 0xb070ff });
      k.box(0.5, 0.01, 0.9, { y: 0.04, t: 'hazard', ts: 0.3, c: 0xe0c0ff });
      k.halo(0, -0.05, 0.62, 1.2, 0xa060ff, { gi: 0.45, aspect: 0.4 });
    });
    board.position.set(0, -0.06, 0.05);
    board.visible = false;
    g.add(board);
    g.userData.board = board;
    attachPowerGear(g);

    g.position.set(0, 0, 2);
    g.rotation.y = Math.PI;   // faces down the tunnel, back to the camera
    return g;
  }

  function buildMinder() {
    // white-black-red mascot with a proper body: hoodie, shorts, sneakers, gloves
    var g = new THREE.Group();
    var WHITE = 0xf2f2f4, BLACK = 0x1a1a22, RED = 0xe01424, GREY = 0xb8b8c4, s;

    var pelvis = new THREE.Group();
    pelvis.position.set(0, 0.92, 0);
    var hipsMesh = new THREE.Group();
    bakePart(hipsMesh, function (k) {
      k.cyl(0.25, 0.27, 0.3, 8, { y: -0.04, s: [1, 1, 0.72], c: BLACK, t: 'coat' });
      k.box(0.52, 0.06, 0.38, { y: 0.1, c: RED });
    });
    pelvis.add(hipsMesh);

    function makeLeg(side) {
      var hip = new THREE.Group();
      hip.position.set(side * 0.14, 0, 0);
      bakePart(hip, function (k) {
        k.cyl(0.12, 0.1, 0.3, 7, { y: -0.12, c: BLACK, t: 'coat' });       // shorts leg
        k.cyl(0.085, 0.075, 0.22, 7, { y: -0.34, c: WHITE, t: 'white' });    // thigh
      });
      var knee = new THREE.Group();
      knee.position.y = -0.44;
      hip.add(knee);
      bakePart(knee, function (k) {
        k.sphere(0.085, 7, 5, { c: WHITE });
        k.cyl(0.075, 0.065, 0.32, 7, { y: -0.17, c: WHITE, t: 'white' });
        k.cyl(0.08, 0.08, 0.08, 7, { y: -0.31, c: RED });                  // sock band
        k.box(0.17, 0.11, 0.3, { y: -0.41, z: 0.05, c: RED, t: 'metal' });   // sneaker
        k.box(0.18, 0.04, 0.32, { y: -0.47, z: 0.05, c: WHITE });
        k.box(0.12, 0.03, 0.1, { y: -0.35, z: 0.14, c: WHITE });
      });
      return { hip: hip, knee: knee };
    }
    var legL = makeLeg(-1), legR = makeLeg(1);
    pelvis.add(legL.hip); pelvis.add(legR.hip);
    g.add(pelvis);

    var torso = new THREE.Group();
    torso.position.set(0, 1.28, 0);
    bakePart(torso, function (k) {
      k.cyl(0.29, 0.31, 0.66, 8, { s: [1, 1, 0.7], c: WHITE, t: 'white', grad: [0.85, 1.05] });
      k.box(0.18, 0.18, 0.05, { y: 0.08, z: 0.22, glow: true, c: RED });          // emblem
      k.box(0.3, 0.12, 0.06, { y: -0.2, z: 0.21, c: GREY });                       // hoodie pocket
      k.torus(0.2, 0.06, 5, 10, { y: 0.32, rx: Math.PI / 2, c: BLACK });           // collar
      k.sphere(0.22, 8, 5, { y: 0.26, z: -0.2, s: [1.1, 0.75, 0.6], c: WHITE, t: 'white' }); // hood (back)
      k.box(0.6, 0.07, 0.4, { y: -0.31, c: BLACK });                              // hem
      k.box(0.66, 0.12, 0.36, { y: 0.27, c: 0xe8e8ee, t: 'white' });                // shoulder line
    });
    function makeArm(side) {
      var shoulder = new THREE.Group();
      shoulder.position.set(side * 0.34, 0.24, 0);
      bakePart(shoulder, function (k) {
        k.sphere(0.075, 7, 5, { c: WHITE, t: 'white' });
        k.cyl(0.07, 0.062, 0.34, 7, { y: -0.17, c: WHITE, t: 'white' });
      });
      var elbow = new THREE.Group();
      elbow.position.y = -0.34;
      shoulder.add(elbow);
      bakePart(elbow, function (k) {
        k.cyl(0.068, 0.06, 0.26, 7, { y: -0.13, c: WHITE, t: 'white' });
        k.cyl(0.07, 0.07, 0.05, 7, { y: -0.25, c: RED });
        k.sphere(0.085, 7, 5, { y: -0.33, s: [1, 0.9, 1.05], c: BLACK });         // glove
      });
      return { shoulder: shoulder, elbow: elbow };
    }
    var armL = makeArm(-1), armR = makeArm(1);
    torso.add(armL.shoulder); torso.add(armR.shoulder);
    g.add(torso);

    // head: the white disc mascot face, a bit smaller so the body shows
    var head = new THREE.Group();
    head.position.set(0, 1.88, 0);
    bakePart(head, function (k) {
      k.cyl(0.44, 0.44, 0.1, 8, { rx: Math.PI / 2, ry: Math.PI / 8, z: -0.02, c: BLACK, segCap: 8 });
      k.cyl(0.39, 0.39, 0.12, 8, { rx: Math.PI / 2, ry: Math.PI / 8, c: WHITE, segCap: 8 });
      k.add(new THREE.SphereGeometry(0.35, 8, 2, Math.PI / 8, Math.PI * 2, 0, Math.PI * 0.55), { rx: Math.PI / 2, z: 0.02, c: WHITE });
      k.add(new THREE.SphereGeometry(0.37, 8, 2, Math.PI / 8, Math.PI * 2, 0, Math.PI * 0.5), { rx: -Math.PI / 2, z: -0.06, s: [1, 0.7, 1], c: WHITE, c2: 0xd0d0d8, c2dir: [0, -1, 0], c2k: 0.2 });
      k.box(0.5, 0.06, 0.06, { y: 0.0, z: -0.3, c: BLACK });                       // back seam stripe
      k.cyl(0.07, 0.09, 0.14, 6, { y: -0.42, c: BLACK });                          // neck
      for (s = -1; s <= 1; s += 2) {
        k.box(0.14, 0.18, 0.05, { x: s * 0.12, y: 0.07, z: 0.37, c: BLACK });
        k.box(0.09, 0.12, 0.05, { x: s * 0.12, y: 0.07, z: 0.395, glow: true, c: RED });
      }
      k.box(0.3, 0.14, 0.05, { y: -0.12, z: 0.37, c: BLACK });
      k.box(0.24, 0.09, 0.05, { y: -0.12, z: 0.395, c: 0x7a0810 });
      k.box(0.2, 0.03, 0.05, { y: -0.09, z: 0.405, c: 0xffffff });
    });
    g.add(head);

    var board = new THREE.Group();
    bakePart(board, function (k) {
      k.box(0.62, 0.07, 1.15, { t: 'metal', c: 0xff6680 });
      k.box(0.66, 0.025, 1.2, { y: -0.045, glow: true, c: 0xff3050 });
    });
    board.position.set(0, 0.02, 0.05);
    board.visible = false;
    g.add(board);

    g.userData.head = head;
    g.userData.torso = torso;
    g.userData.pelvis = pelvis;
    g.userData.hips = hipsMesh;
    g.userData.butt = null;
    g.userData.buttCheeks = null;
    g.userData.legData = [legL, legR];
    g.userData.armData = [armL, armR];
    g.userData.legs = [legL.hip, legR.hip];
    g.userData.arms = [
      { upper: armL.shoulder, fore: armL.elbow, paw: armL.elbow },
      { upper: armR.shoulder, fore: armR.elbow, paw: armR.elbow }
    ];
    g.userData.board = board;
    g.userData.junkRoot = null;
    g.userData.shaftBones = null;
    g.userData.isMinder = true;
    attachPowerGear(g);
    g.position.set(0, 0, 2);
    g.rotation.y = Math.PI;
    return g;
  }

  function buildBuddy() {
    // Buddy Horror: tall gaunt black figure, open coat with blood-red lining,
    // burning eyes, a pale glowing grin, long clawed arms reaching at the camera.
    var b = new THREE.Group();
    var SKIN = 0x1c1a20, COAT = 0x3a3642, DEEP = 0x0c0b0e, LINING = 0x7a1018, BONE = 0xe8e0d0, s;
    var R = PSX.rng(666);

    var legs = [];
    for (s = -1; s <= 1; s += 2) {
      var hip = new THREE.Group();
      hip.position.set(s * 0.22, 1.05, 0);
      bakePart(hip, function (k) {
        k.cyl(0.13, 0.09, 1.0, 7, { y: -0.5, c: SKIN, t: 'coat' });
        k.box(0.22, 0.14, 0.46, { y: -0.98, z: 0.1, c: DEEP, t: 'metal' });
      });
      b.add(hip); legs.push(hip);
    }

    var body = new THREE.Group();
    body.position.y = 1.0;
    b.add(body);
    bakePart(body, function (k) {
      // thin ribbed torso inside an open coat
      k.cyl(0.26, 0.3, 1.2, 7, { y: 0.66, s: [1, 1, 0.65], c: SKIN, t: 'coat' });
      for (var r = 0; r < 5; r++) k.box(0.34, 0.03, 0.03, { y: 1.05 - r * 0.12, z: 0.2, c: 0x5a5058 });
      for (s = -1; s <= 1; s += 2) {
        // coat panels: dark outside, red lining facing forward at the open edge
        k.box(0.28, 1.45, 0.06, { x: s * 0.3, y: 0.5, z: 0.18, ry: -s * 0.35, c: COAT, t: 'coat' });
        k.box(0.06, 1.42, 0.02, { x: s * 0.2, y: 0.5, z: 0.24, ry: -s * 0.35, glow: true, c: LINING });
        k.box(0.36, 1.45, 0.06, { x: s * 0.32, y: 0.5, z: -0.12, ry: s * 0.25, c: COAT, t: 'coat' });
      }
      k.box(0.62, 1.45, 0.06, { y: 0.5, z: -0.26, c: COAT, t: 'coat' });
      // torn hem
      for (var i = 0; i < 10; i++) {
        var a = (i / 10) * Math.PI * 2, hl = 0.25 + R() * 0.35;
        k.box(0.16, hl, 0.04, { x: Math.sin(a) * 0.42, y: -0.22 - hl / 2 + 0.05, z: Math.cos(a) * 0.26, ry: a, rx: (R() - 0.5) * 0.3, c: COAT, t: 'coat' });
      }
      // high spiked collar + shoulders
      k.box(1.05, 0.2, 0.46, { y: 1.28, c: COAT, t: 'coat' });
      for (var cs = -2; cs <= 2; cs++) k.cone(0.07, 0.32, 4, { x: cs * 0.12, y: 1.5, z: -0.12, rx: -0.25, c: DEEP });
    });
    body.rotation.x = 0.16;

    var head = new THREE.Group();
    head.position.set(0, 2.55, 0.24);
    b.add(head);
    bakePart(head, function (k) {
      k.sphere(0.34, 10, 8, { s: [0.92, 1.25, 0.95], c: SKIN, c2: 0x34303a, c2dir: [0, 1, 0], c2k: 0.5 });
      k.box(0.46, 0.2, 0.3, { y: -0.34, z: 0.1, c: DEEP });
      // wide glowing grin
      k.box(0.44, 0.11, 0.04, { y: -0.2, z: 0.32, glow: true, c: 0x500606 });
      for (var t = -4; t <= 4; t++) {
        k.cone(0.026, 0.09, 4, { x: t * 0.048, y: -0.155, z: 0.335, rx: Math.PI, glow: true, c: BONE, gi: 0.95 });
        k.cone(0.024, 0.08, 4, { x: t * 0.048 + 0.024, y: -0.245, z: 0.335, glow: true, c: BONE, gi: 0.85 });
      }
      k.box(0.6, 0.08, 0.15, { y: 0.14, z: 0.26, rx: 0.25, c: DEEP });
      for (s = -1; s <= 1; s += 2) {
        k.sphere(0.11, 6, 4, { x: s * 0.14, y: 0.04, z: 0.26, s: [1.3, 0.75, 0.5], c: 0x000000 });
        k.halo(s * 0.14, 0.04, 0.42, 1.0, 0xff2020, { gi: 0.7 });
        // spiky hair silhouette
        for (var hs = 0; hs < 4; hs++) k.cone(0.06, 0.4 + R() * 0.25, 4, { x: s * (0.06 + hs * 0.08), y: 0.36, z: -0.08 - hs * 0.04, rz: -s * (0.3 + hs * 0.2), rx: -0.5, c: DEEP });
      }
      k.halo(0, -0.2, 0.4, 0.9, 0xff6040, { gi: 0.25, aspect: 0.4 });
      // curved demon horns: 3 tapering segments each, sweeping out, up and back
      for (s = -1; s <= 1; s += 2) {
        var hx = s * 0.2, hy = 0.3, hz = 0.02, ang = 0.5;
        var rad = [0.13, 0.095, 0.06], len = [0.34, 0.3, 0.28];
        for (var hn = 0; hn < 3; hn++) {
          var rz = -s * (0.9 - hn * 0.45), rx = -0.25 - hn * 0.35;
          k.cyl(rad[hn] * 0.7, rad[hn], len[hn], 5, { x: hx, y: hy + len[hn] / 2, z: hz, rz: rz, rx: rx, c: hn === 2 ? 0x8a1010 : 0x2a1a14, t: 'coat' });
          hx += -Math.sin(rz) * len[hn] * 0.9; hy += Math.cos(rz) * Math.cos(rx) * len[hn] * 0.9; hz += Math.sin(rx) * len[hn] * 0.9;
        }
        k.cone(0.035, 0.12, 4, { x: hx, y: hy + 0.05, z: hz, rz: -s * 0.1, rx: -1.0, glow: true, c: 0xc02020 });
      }
    });
    var eyeMat = new THREE.MeshLambertMaterial({ color: 0xff2020, emissive: 0xff0000, emissiveIntensity: 1.4 });
    var coreMat = new THREE.MeshLambertMaterial({ color: 0xffe0e0, emissive: 0xff5050, emissiveIntensity: 1.8 });
    var e1 = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.07, 0.04), eyeMat);
    e1.position.set(-0.14, 0.05, 0.32); e1.rotation.z = 0.22;
    var e2 = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.07, 0.04), eyeMat);
    e2.position.set(0.14, 0.05, 0.32); e2.rotation.z = -0.22;
    var c1 = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.03), coreMat);
    c1.position.set(-0.14, 0.05, 0.345);
    var c2 = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.03), coreMat);
    c2.position.set(0.14, 0.05, 0.345);
    head.add(e1, e2, c1, c2);

    var arms = [];
    for (s = -1; s <= 1; s += 2) {
      var sh = new THREE.Group();
      sh.position.set(s * 0.56, 2.28, 0.16);
      bakePart(sh, function (k) {
        k.sphere(0.15, 8, 6, { c: COAT, t: 'coat' });
        k.cyl(0.11, 0.09, 0.78, 7, { y: -0.39, c: COAT, t: 'coat' });
        k.box(0.2, 0.34, 0.04, { y: -0.68, z: -0.06, c: COAT, t: 'coat' });
      });
      var el = new THREE.Group();
      el.position.y = -0.78;
      sh.add(el);
      bakePart(el, function (k) {
        k.cyl(0.075, 0.06, 0.7, 7, { y: -0.35, c: SKIN });
        k.sphere(0.1, 6, 5, { y: -0.72, s: [1.1, 0.75, 1.3], c: SKIN });
        for (var f = 0; f < 4; f++) k.cone(0.022, 0.34, 4, { x: (f - 1.5) * 0.05, y: -0.92, z: 0.08, rx: 0.5, c: BONE });
      });
      b.add(sh);
      arms.push({ sh: sh, el: el, side: s });
    }

    // spade tail: bone chain from the small of the back (sways in tick)
    var tail = [];
    var tparent = new THREE.Group();
    tparent.position.set(0, 1.1, -0.28);
    b.add(tparent);
    var tp = tparent;
    for (var ti = 0; ti < 5; ti++) {
      var tb = new THREE.Group();
      if (ti > 0) tb.position.set(0, 0, -0.26);
      (function (ti2) {
        bakePart(tb, function (k) {
          k.cyl(0.085 - ti2 * 0.01, 0.095 - ti2 * 0.01, 0.28, 5, { rx: Math.PI / 2, z: -0.13, c: SKIN, t: 'coat' });
          if (ti2 === 4) {
            k.cone(0.16, 0.3, 4, { z: -0.38, rx: -Math.PI / 2, s: [1, 1, 0.35], c: 0x2a1418 });
            k.cone(0.1, 0.12, 4, { z: -0.22, rx: Math.PI / 2, s: [1, 1, 0.35], c: 0x2a1418 });
          }
        });
      })(ti);
      tp.add(tb); tail.push(tb); tp = tb;
    }
    b.userData.eyes = [e1, e2, c1, c2];
    b.userData.tick = function (t, threat) {
      for (var tj = 0; tj < tail.length; tj++) {
        tail[tj].rotation.x = (tj === 0 ? 0.55 : -0.12) + Math.sin(t * 4 - tj * 0.7) * 0.12;
        tail[tj].rotation.y = Math.sin(t * 5.5 - tj * 0.9) * (0.25 + tj * 0.06);
      }
      var run = t * 9.5;
      for (var li = 0; li < legs.length; li++) legs[li].rotation.x = Math.sin(run + li * Math.PI) * 0.6;
      for (var ai = 0; ai < arms.length; ai++) {
        var A = arms[ai];
        A.sh.rotation.x = -1.0 - threat * 0.5 + Math.sin(run + ai * Math.PI) * 0.25;
        A.sh.rotation.z = A.side * (0.2 + Math.sin(t * 3.1 + ai) * 0.07);
        A.el.rotation.x = -0.3 - Math.max(0, Math.sin(t * 6 + ai * 2)) * 0.45;
      }
      body.rotation.x = 0.16 + Math.sin(run * 2) * 0.035;
      body.position.y = 1.0 + Math.abs(Math.sin(run)) * 0.05;
      head.position.y = 2.55 + Math.abs(Math.sin(run)) * 0.05;
      // the twitchy, wrong-looking head tilt gets worse as he closes in
      head.rotation.z = Math.sin(t * 13) * 0.05 * (0.3 + threat) + (Math.sin(t * 0.7) > 0.8 ? 0.35 : 0);
      head.rotation.x = -0.1 + Math.sin(t * 2.3) * 0.06;
    };
    b.position.set(0, 0, 14);
    b.scale.setScalar(1.25);
    b.rotation.y = Math.PI;   // chasing: faces the runner (-Z), back to the camera
    return b;
  }

  // ---- extra animation layer for Gleb: bob, torso twist, knees, scarf, ears ----
  var _glebPrevAir = false, _glebLand = 0;
  function animateGlebExtra(gdt, runCycle, jumping, sliding, legPhase) {
    var ud = gleb && gleb.userData;
    if (!ud || ud.isMinder || dying || monkeyTimer > 0) return;
    var tnow = performance.now() * 0.001;
    // landing squash
    if (_glebPrevAir && !jumping && !sliding) _glebLand = 1;
    _glebPrevAir = jumping;
    _glebLand = Math.max(0, _glebLand - gdt * 6);
    if (runCycle) {
      var bob = Math.abs(Math.sin(legPhase));
      gleb.position.y += bob * 0.09;
      if (ud.torso) { ud.torso.rotation.y = Math.sin(legPhase) * 0.14; ud.torso.rotation.x = 0.12 + bob * 0.04; }
      if (ud.head) { ud.head.rotation.y = -Math.sin(legPhase) * 0.1; ud.head.position.y = 1.92 - bob * 0.03; ud.head.rotation.x = -0.06; }
    } else {
      if (ud.torso) ud.torso.rotation.y = 0;
      if (ud.head) ud.head.rotation.y = 0;
    }
    if (_glebLand > 0 && !sliding) {
      var sq = _glebLand * 0.14;
      gleb.scale.set(1 + sq * 0.6, 1 - sq, 1 + sq * 0.6);
    }
    if (ud.shins) {
      for (var i = 0; i < 2; i++) {
        var ph = legPhase + i * Math.PI;
        var bend;
        if (runCycle) bend = 0.15 + Math.max(0, -Math.cos(ph)) * 1.15;
        else if (jumping) bend = i ? 1.05 : 0.85;
        else if (sliding) bend = 0.9;
        else bend = 0.1;
        ud.shins[i].rotation.x += (bend - ud.shins[i].rotation.x) * Math.min(1, gdt * 18);
        // foot stays roughly level with the ground instead of following the shin
        if (ud.feet && ud.feet[i]) {
          var legRot = ud.legs ? ud.legs[i].rotation.x : 0;
          ud.feet[i].rotation.x = -(legRot + ud.shins[i].rotation.x) * 0.75 + (runCycle ? Math.sin(ph) * 0.15 : 0);
        }
      }
    }
    if (ud.scarf) {
      var fl = 0.8 + Math.min(1, speed / 25) * 0.6;
      for (var s2 = 0; s2 < ud.scarf.length; s2++) {
        ud.scarf[s2].rotation.x = (s2 === 0 ? 0.55 : 0.12) - (jumping ? 0.35 : 0) + Math.sin(tnow * 14 - s2 * 1.3) * 0.18 * fl;
        ud.scarf[s2].rotation.y = Math.sin(tnow * 9 - s2 * 1.1) * 0.22 * fl;
      }
    }
  }
  // Minder: bob + counter-twist on top of animateMinder
  function animateMinderExtra(runCycle, legPhase) {
    var ud = gleb && gleb.userData;
    if (!ud || !ud.isMinder || dying || monkeyTimer > 0) return;
    if (!runCycle) { if (ud.torso) ud.torso.rotation.y = 0; if (ud.head) ud.head.rotation.y = 0; return; }
    var bob = Math.abs(Math.sin(legPhase));
    gleb.position.y += bob * 0.08;
    if (ud.torso) ud.torso.rotation.y = Math.sin(legPhase) * 0.16;
    if (ud.pelvis) ud.pelvis.rotation.y = -Math.sin(legPhase) * 0.1;
    if (ud.head) { ud.head.rotation.y = -Math.sin(legPhase) * 0.08; ud.head.position.y = 1.88 - bob * 0.03; }
  }

  function buildMind2Exe() {
    // MIND2.exe — brown spiral chaser with big red eyes + teeth
    var b = new THREE.Group();
    var POOP = 0x7a4420, MID = 0x96552a, LIGHT = 0xb06a34;
    var body = new THREE.Group();
    var layers = [
      { y: 0.45, r: 0.95, s: 1.2, z: 0.1 },
      { y: 0.95, r: 1.05, s: 1.15, z: 0.0 },
      { y: 1.45, r: 0.95, s: 1.1, z: -0.05 },
      { y: 1.9, r: 0.7, s: 1.0, z: -0.1 },
      { y: 2.25, r: 0.45, s: 0.9, z: -0.05 }
    ];
    var blobs = [];
    for (var i = 0; i < layers.length; i++) {
      var L = layers[i];
      var blob = new THREE.Group();
      (function (Li, ii) {
        bakePart(blob, function (k) {
          k.sphere(Li.r, 12, 8, { s: [Li.s, 0.75, Li.s * 0.95], t: 'poop', c: ii % 2 ? MID : POOP, rep: [3, 1], grad: [0.7, 1.15] });
        });
      })(L, i);
      blob.position.set(Math.sin(i * 0.7) * 0.15, L.y, L.z);
      body.add(blob);
      blobs.push(blob);
    }
    bakePart(body, function (k) {
      for (var n = 0; n < 4; n++) {
        var ang = n * Math.PI * 0.5 + 0.3;
        k.ico(0.32, 0, { x: Math.cos(ang) * 0.85, y: 0.7 + (n % 2) * 0.4, z: Math.sin(ang) * 0.5, c: LIGHT, t: 'poop' });
      }
      k.cone(0.16, 0.4, 6, { y: 2.6, z: -0.05, rz: 0.4, c: LIGHT, t: 'poop' });
    });
    b.add(body);

    var face = new THREE.Group();
    face.position.set(0, 1.55, 1.0);
    var eyes = [];
    var pupilMat = new THREE.MeshLambertMaterial({ color: 0xff1820, emissive: 0xff0000, emissiveIntensity: 1.5 });
    bakePart(face, function (k) {
      for (var s2 = -1; s2 <= 1; s2 += 2) {
        k.box(0.42, 0.46, 0.14, { x: s2 * 0.4, y: 0.28, c: 0x0a0a0c });
        k.halo(s2 * 0.4, 0.28, 0.2, 0.9, 0xff2020, { gi: 0.5 });
      }
      k.box(0.72, 0.3, 0.12, { y: -0.15, z: 0.05, c: 0x0a0a0c });
      k.box(0.6, 0.12, 0.05, { y: -0.2, z: 0.1, glow: true, c: 0x500808 });
      for (var t = -2; t <= 2; t++) k.box(0.1, 0.16, 0.08, { x: t * 0.12, y: -0.05, z: 0.12, c: 0xfff8f0 });
      for (var t2 = -2; t2 <= 1; t2++) k.box(0.09, 0.12, 0.08, { x: t2 * 0.12 + 0.06, y: -0.25, z: 0.12, c: 0xf0e8e0 });
    });
    for (var side = -1; side <= 1; side += 2) {
      var pupil = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.3, 0.12), pupilMat);
      pupil.position.set(side * 0.4, 0.28, 0.06);
      face.add(pupil);
      eyes.push(pupil);
    }
    b.add(face);
    bakePart(b, function (k) { k.box(0.95, 0.2, 0.06, { y: 0.28, z: 1.05, c: 0x2a1408, t: 'stencil' }); });

    b.userData.eyes = eyes;
    b.userData.isMind2 = true;
    b.userData.body = body;
    b.userData.face = face;
    b.userData.blobs = blobs;
    b.position.set(0, 0, 18);
    b.scale.setScalar(0.8);
    b.rotation.y = Math.PI;   // faces the runner
    return b;
  }

  // ===== RUNNER POSE LAYER =================================================
  // One place that owns the final pose of Gleb / Minder every frame (runs last, after the old
  // per-state code). Each state has a full-body target; joints blend smoothly on state changes
  // and stay crisp inside a state. States: run, air (rise/fall, super-jump flip), roll (slide),
  // monkey gallop, jet "superman", hoverboard surf stance, menu idle.
  function runnerRig(g) {
    var ud = g.userData;
    if (ud._rig) return ud._rig;
    var r = { root: g, torso: ud.torso, head: ud.head, armU: [], armF: [], legU: [], legL: [], foot: [], minder: !!ud.isMinder };
    if (ud.isMinder) {
      for (var i = 0; i < 2; i++) {
        r.armU.push(ud.armData[i].shoulder); r.armF.push(ud.armData[i].elbow);
        r.legU.push(ud.legData[i].hip); r.legL.push(ud.legData[i].knee); r.foot.push(null);
      }
      r.pelvis = ud.pelvis;
      r.ballC = 1.0; r.ballDrop = 0.28; r.flipC = 1.15;
    } else {
      for (var j = 0; j < 2; j++) {
        r.armU.push(ud.arms[j].upper); r.armF.push(ud.arms[j].fore);
        r.legU.push(ud.legs[j]); r.legL.push(ud.shins ? ud.shins[j] : null); r.foot.push(ud.feet ? ud.feet[j] : null);
      }
      r.ballC = 0.9; r.ballDrop = 0.32; r.flipC = 1.0;
    }
    ud._rig = r;
    return r;
  }
  var _poseK = 1;
  function poseRot(o, x, y, z) {
    if (!o) return;
    var p = o.userData._pp || (o.userData._pp = [x, y, z]);
    p[0] += (x - p[0]) * _poseK; p[1] += (y - p[1]) * _poseK; p[2] += (z - p[2]) * _poseK;
    o.rotation.set(p[0], p[1], p[2]);
  }
  function lerpN(a, b, t) { return a + (b - a) * t; }
  var _runState = { st: '', since: 0, airT: 0, flip: false, wasAir: false, land: 0, rollA: 0 };

  function poseRunner(gdt, menuIdle) {
    if (!gleb || dying || !gleb.userData || !gleb.userData.torso) return;
    var R = runnerRig(gleb), S = _runState, ud = gleb.userData;
    var t = performance.now() * 0.001;
    var grounded = y < 0.05 || (onRoof && vy <= 0.01);
    var st = menuIdle ? 'idle'
      : monkeyTimer > 0 ? 'monkey'
      : pwr.jet > 0 ? 'jet'
      : sliding ? 'roll'
      : !grounded ? 'air'
      : (pwr.board > 0 && boardHits > 0) ? 'board' : 'run';
    if (st !== S.st) { S.st = st; S.since = 0; if (st === 'roll') S.rollA = 0; }
    if (grounded || st === 'jet' || st === 'monkey') S.flip = false;
    S.since += gdt;
    if (S.wasAir && grounded && st !== 'roll') S.land = 1;
    S.wasAir = !grounded && st === 'air';
    S.land = Math.max(0, S.land - gdt * 5);
    // blend fast during the first moments of a state, then lock to the exact pose
    _poseK = S.since < 0.16 ? 1 - Math.exp(-gdt * 18) : 1;

    var ph = dist * 0.45, sides = [-1, 1], i, side, a;
    var rootRX = 0, rootRY = Math.PI, rootRZ = 0, rootDY = 0, rootDZ = 0, sc = [1, 1, 1];
    var tor = [0, 0, 0], hd = [0, 0, 0], pel = [0, 0, 0];
    var aU = [[0, 0, 0], [0, 0, 0]], aF = [0, 0], lU = [[0, 0, 0], [0, 0, 0]], lL = [0, 0], ft = [0, 0];
    var m = R.minder;

    if (st === 'run' || st === 'board' && false) {
      var bob = Math.abs(Math.sin(ph));
      for (i = 0; i < 2; i++) {
        var p = ph + i * Math.PI;
        lU[i] = [Math.sin(p) * (m ? 0.5 : 0.62), 0, 0];
        lL[i] = 0.15 + Math.max(0, -Math.cos(p)) * (m ? 1.0 : 1.15);
        ft[i] = -(lU[i][0] + lL[i]) * 0.75 + Math.sin(p) * 0.15;
        aU[i] = [-Math.sin(p) * 0.62 + 0.05, 0, sides[i] * 0.14];
        aF[i] = -0.45 - Math.max(0, Math.sin(p)) * 0.4;
      }
      tor = [0.12 + bob * 0.05, Math.sin(ph) * 0.15, 0];
      hd = [-0.08 - bob * 0.03, -Math.sin(ph) * 0.11, 0];
      pel = [0, -Math.sin(ph) * 0.1, 0];
      rootRX = -0.05; rootRZ = Math.sin(ph) * 0.03; rootDY = bob * (m ? 0.08 : 0.09);
    } else if (st === 'air') {
      S.airT += gdt;
      if (S.flip) {
        // super-jump: forward somersault in a tight tuck over the whole arc
        var T = 2 * JUMP_V * JUMP_PWR_MULT / -GRAVITY;
        var u = Math.min(1, S.airT / (T * 0.85));
        u = u * u * (3 - 2 * u);
        a = -Math.PI * 2 * u;
        rootRX = a;
        rootDY = R.flipC - R.flipC * Math.cos(a); rootDZ = -R.flipC * Math.sin(a);
        var open = u > 0.85 ? (u - 0.85) / 0.15 : 0;
        for (i = 0; i < 2; i++) {
          lU[i] = [lerpN(-1.5, -0.4, open), 0, sides[i] * 0.1];
          lL[i] = lerpN(2.0, 0.5, open);
          aU[i] = [lerpN(-1.1, -1.4, open), 0, sides[i] * lerpN(0.25, 1.0, open)];
          aF[i] = lerpN(-1.6, -0.2, open);
        }
        tor = [lerpN(0.8, 0.1, open), 0, 0]; hd = [lerpN(0.6, 0.1, open), 0, 0];
      } else {
        var k = Math.max(0, Math.min(1, (vy + 3) / 9));           // 1 = rising hard, 0 = falling
        for (i = 0; i < 2; i++) {
          lU[i] = [lerpN(i ? -0.25 : -0.35, i ? -0.45 : -1.0, k), 0, sides[i] * 0.08];
          lL[i] = lerpN(i ? 0.35 : 0.5, i ? 0.65 : 1.6, k);
          aU[i] = [lerpN(-1.25, -2.5, k), 0, sides[i] * lerpN(1.05, 0.3, k)];
          aF[i] = lerpN(-0.25, -0.35, k);
        }
        tor = [lerpN(0.12, -0.12, k), 0, 0]; hd = [lerpN(0.14, -0.18, k), 0, 0];
        rootRX = lerpN(-0.08, 0.04, k);
        if (S.airT < 0.08 && vy > 6) sc = [0.94, 1.08, 0.94];   // take-off stretch
      }
      for (i = 0; i < 2; i++) ft[i] = -(lU[i][0] + lL[i]) * 0.6;
    } else if (st === 'roll') {
      // forward roll in a ball (Subway roll) instead of a squashed pancake
      var u2 = Math.max(0, Math.min(1, 1 - slideT / SLIDE_T));
      a = -Math.PI * 2 * (u2 * u2 * (3 - 2 * u2));
      rootRX = a;
      rootDY = -R.ballDrop + R.ballC - R.ballC * Math.cos(a);
      rootDZ = -R.ballC * Math.sin(a);
      for (i = 0; i < 2; i++) {
        lU[i] = [-1.55, 0, sides[i] * 0.12]; lL[i] = 2.1; ft[i] = 0.5;
        aU[i] = [-1.05, 0, sides[i] * 0.3]; aF[i] = -1.7;
      }
      tor = [0.95, 0, 0]; hd = [0.65, 0, 0];
    } else if (st === 'monkey') {
      // rampage: frantic four-legged gallop, bounding, shaking with fury
      var fp = t * 17;
      var bound = Math.abs(Math.sin(fp));
      rootRX = -0.95 + Math.sin(fp) * 0.08;
      rootRZ = Math.sin(fp * 0.5) * 0.12 + (Math.random() - 0.5) * 0.06;
      rootDY = (m ? -0.06 : -0.2) + bound * 0.32;
      for (i = 0; i < 2; i++) {
        var gp = fp + i * 0.7;
        lU[i] = [Math.sin(gp) * 1.0 + 0.25, 0, sides[i] * 0.12];
        lL[i] = 0.4 + Math.max(0, -Math.cos(gp)) * 1.3;
        ft[i] = -(lU[i][0] + lL[i]) * 0.5;
        aU[i] = [-0.95 + Math.sin(gp + Math.PI) * 1.05, 0, sides[i] * 0.28];
        aF[i] = -0.25 - Math.max(0, Math.sin(gp + Math.PI)) * 0.5;
      }
      tor = [0.22, Math.sin(fp * 0.5) * 0.12, 0];
      hd = [-0.95 + Math.sin(fp * 2) * 0.12, Math.sin(fp * 0.9) * 0.25, (Math.random() - 0.5) * 0.15];
    } else if (st === 'jet') {
      // superman flight: body flat, leading arm forward, legs streamlined
      rootRX = -1.05 + Math.sin(t * 3) * 0.05;
      rootRZ = Math.sin(t * 2.2) * 0.16;
      rootDY = 0.25;
      lU = [[0.22, 0, -0.08], [0.12, 0, 0.08]]; lL = [0.25, 0.45];
      ft = [0.6, 0.55];
      aU = [[0.45, 0, -0.2], [-2.85, 0, 0.12]]; aF = [-0.15, -0.05];
      tor = [0.05, 0, 0]; hd = [-0.85, 0, 0];
    } else if (st === 'board') {
      // surf stance: side-on, knees bent, arms out for balance
      var sw = Math.sin(t * 3.2);
      rootRY = Math.PI - 0.6; rootRZ = sw * 0.07; rootDY = -0.06;
      lU = [[-0.45, 0, -0.32], [0.35, 0, 0.32]]; lL = [0.75, 0.7];
      ft = [-0.3 + 0.45 - 0.75 * 0.5, -0.35 - 0.7 * 0.5];
      aU = [[-0.35, 0, -1.25 + sw * 0.12], [-0.2, 0, 1.2 + sw * 0.12]]; aF = [-0.3, -0.3];
      tor = [0.22, 0.4, sw * 0.05]; hd = [-0.05, 0.45, 0];
    } else {
      // menu idle: breathing, looking around
      var br = Math.sin(t * 2.1);
      for (i = 0; i < 2; i++) { lU[i] = [0, 0, sides[i] * 0.04]; lL[i] = 0.05; ft[i] = -0.05; aU[i] = [0.08 + br * 0.03, 0, sides[i] * 0.16]; aF[i] = -0.2; }
      tor = [0.03 + br * 0.02, 0, 0];
      hd = [Math.sin(t * 0.9) * 0.08, Math.sin(t * 0.55) * 0.45, Math.sin(t * 0.7) * 0.06];
      rootDY = 0;
    }

    // landing squash
    if (S.land > 0 && st !== 'roll' && st !== 'air') {
      var l = S.land * 0.16;
      sc = [1 + l * 0.6, 1 - l, 1 + l * 0.6];
      rootDY -= S.land * 0.05;
    }

    gleb.rotation.set(rootRX, rootRY, rootRZ);
    gleb.scale.set(sc[0], sc[1], sc[2]);
    gleb.position.y += rootDY;
    gleb.position.z += rootDZ;
    poseRot(R.torso, tor[0], tor[1], tor[2]);
    poseRot(R.head, hd[0], hd[1], hd[2]);
    if (R.pelvis) poseRot(R.pelvis, pel[0], pel[1], pel[2]);
    for (i = 0; i < 2; i++) {
      poseRot(R.legU[i], lU[i][0], lU[i][1], lU[i][2]);
      poseRot(R.legL[i], lL[i], 0, 0);
      if (R.foot[i]) poseRot(R.foot[i], ft[i], 0, 0);
      poseRot(R.armU[i], aU[i][0], aU[i][1], aU[i][2]);
      poseRot(R.armF[i], aF[i], 0, 0);
    }
    // body part positions stay at their rest offsets (old code moved them around per state)
    if (!m) {
      R.torso.position.set(0, 1.15, 0); R.head.position.set(0, 1.92, 0);
      R.legU[0].position.set(-0.17, 0.68, 0); R.legU[1].position.set(0.17, 0.68, 0);
      R.torso.scale.set(1, 1, 1);
    } else {
      R.torso.position.set(0, 1.28, 0); R.head.position.set(0, 1.88, 0); R.pelvis.position.set(0, 0.92, 0);
    }
    // Gleb extras: scarf flutter + tail (whips in a frenzy, propeller on the board)
    if (!m) {
      if (ud.scarf) {
        var fl = st === 'jet' ? 1.8 : (st === 'monkey' ? 1.6 : 0.8 + Math.min(1, speed / 25) * 0.6);
        for (var s2 = 0; s2 < ud.scarf.length; s2++) {
          ud.scarf[s2].rotation.x = (s2 === 0 ? 0.55 : 0.12) - (st === 'air' ? 0.35 : 0) + Math.sin(t * 14 - s2 * 1.3) * 0.18 * fl;
          ud.scarf[s2].rotation.y = Math.sin(t * 9 - s2 * 1.1) * 0.22 * fl;
        }
      }
      if (ud.tailBones && (st === 'monkey' || st === 'idle' || st === 'air' || st === 'roll')) {
        for (var tb = 0; tb < ud.tailBones.length; tb++) {
          var B = ud.tailBones[tb];
          if (st === 'monkey') { B.rotation.x = 0.4 - tb * 0.1; B.rotation.z = Math.sin(t * 30 - tb * 0.9) * 0.9; }
          else if (st === 'idle') { B.rotation.x = 0.55 - tb * 0.15; B.rotation.z = Math.sin(t * 2.2 - tb * 0.7) * 0.35; }
          else if (st === 'air') { B.rotation.x = (vy > 0 ? 0.9 : 0.2) - tb * 0.1; B.rotation.z = Math.sin(t * 8 - tb) * 0.2; }
          else { B.rotation.x = 1.2; B.rotation.z = 0; }
        }
      }
    }
  }

  // ----- blob shadows (PS1 games faked them; no shadow maps anywhere) -----
  var shadowGleb = null, shadowBuddy = null;
  function buildBlobShadows() {
    if (!window.PSX) return;
    if (!shadowGleb) { shadowGleb = PSX.blobShadow(1.3); scene.add(shadowGleb); }
    if (!shadowBuddy) { shadowBuddy = PSX.blobShadow(2.0); scene.add(shadowBuddy); }
  }
  function updateBlobShadows() {
    if (shadowGleb && gleb) {
      var onDeck = (onRoof || roofGrace > 0.05 || roofContact) && y > H_ROOF * 0.6;
      var base = onDeck ? H_ROOF + 0.03 : 0.03;
      var hgt = Math.max(0, y - (onDeck ? H_ROOF + 0.08 : 0));
      var sc = Math.max(0.35, 1 - hgt * 0.22);
      shadowGleb.position.set(gleb.position.x, base, 2.05);
      shadowGleb.scale.set(sc, sc, sc);
      shadowGleb.visible = gleb.visible && pwr.jet <= 0;
    }
    if (shadowBuddy && buddy) {
      shadowBuddy.position.set(buddy.position.x, 0.03, buddy.position.z - 0.1);
      var bs = buddy.scale.x || 1;
      shadowBuddy.scale.set(bs, bs, bs);
    }
  }

  function groundPropKind(seed) {
    var pool = ['box', 'cone', 'pillar', 'bush', 'barrier', 'curb'];
    var s = Math.abs(seed | 0);
    return pool[s % pool.length];
  }


  // ----- segmented train cars (Subway-style consists) -----------------------
  // One car = body + windows/doors + roof details + dark end plates so the seams
  // between neighbouring cars read clearly. Several cars joined by gangways make
  // one long train instead of a single stretched box.
  var CAR_GAP = 0.3;
  var CAR_COLORS_P = [0x2a4558, 0x3a2a48, 0x2a4038];
  var CAR_COLORS_C = [0x4a3228, 0x3a3830, 0x4a2a2a];

  // Place several cars flush against each other in one lane as ONE long train.
  // zFront = world z of the car nearest the player. Only the first car may be
  // climbable (ramp); the following cars are flat-roofed so you run along the roof.
  var CONSIST_D = { train: 4.6, trainLong: 9.5, trainMega: 13.5, trainRoof: 5.4, trainRoofLong: 10.5, trainRoofMega: 14.5 };
  // Seeded unit random in [0,1). Same beat+salt → same value within a run; sessionSeed varies runs.
  function beatRand(beat, salt) {
    var x = ((sessionSeed | 0) ^ ((beat * 2654435761) >>> 0) ^ ((salt * 1597334677) >>> 0)) >>> 0;
    x = (x * 1103515245 + 12345) >>> 0;
    return (x % 10000) / 10000;
  }
  function pickSolidKind(dens, beat, salt) {
    var r = beatRand(beat, salt + 11);
    if (dens > 0.35 && r < 0.18) return 'trainMega';
    if (dens > 0.12 && r < 0.45) return 'trainLong';
    return 'train';
  }
  function pickRoofKind(dens, beat, salt) {
    var r = beatRand(beat, salt + 29);
    if (dens > 0.28 && r < 0.35) return 'trainRoofLong';
    if (dens > 0.5 && r < 0.12) return 'trainRoofMega';
    return 'trainRoof';
  }
  // Build a joined consist: lead car at zFront (player-facing end), more cars trail behind (-Z).
  function placeConsist(laneIdx, zFront, kinds, opts) {
    opts = opts || {};
    if (!kinds || !kinds.length) return false;
    var total = 0, i;
    for (i = 0; i < kinds.length; i++) total += (CONSIST_D[kinds[i]] || 4.6);
    // block-check the full envelope
    if (laneBlocked(laneIdx, zFront - total * 0.5, total + 0.4, kinds[0])) return false;
    // one visual family for the whole consist
    var variant = opts.variant != null
      ? opts.variant
      : ((laneIdx * 17 + Math.floor(Math.abs(zFront) * 3) + (sessionSeed & 7)) % 2);
    var acc = 0, placed = 0;
    for (i = 0; i < kinds.length; i++) {
      var d = CONSIST_D[kinds[i]] || 4.6;
      // center of car i, measuring from the front tip backward
      var zc = zFront - acc - d * 0.5;
      var g = makeObstacle(kinds[i], laneIdx, zc, {
        variant: variant,
        noApproach: true, // multi-car consists never approach (reads as one solid train)
        consistIdx: i,
        consistLen: kinds.length
      });
      if (!g) break;
      placed++;
      acc += d;
    }
    return placed > 0;
  }
  // Build a short SS-style consist recipe for a lane
  function recipeConsist(climbable, dens, beat, salt) {
    var n = 1;
    var rr = beatRand(beat, salt + 41);
    if (dens > 0.2 && rr < 0.35) n = 2;
    if (dens > 0.45 && rr < 0.15) n = 3;
    var kinds = [];
    for (var i = 0; i < n; i++) {
      if (i === 0 && climbable) kinds.push(pickRoofKind(dens, beat, salt + i * 3));
      else kinds.push(pickSolidKind(dens, beat, salt + i * 3 + (climbable ? 7 : 0)));
    }
    // if climbable multi-car: only LEAD is roof, rest solid flats (SS ramp-then-roof-run)
    if (climbable && n > 1) {
      kinds[0] = pickRoofKind(dens, beat, salt + 90);
      for (var j = 1; j < n; j++) kinds[j] = pickSolidKind(dens, beat, salt + 100 + j);
    }
    return kinds;
  }

  
  // Ground/air props that must never sit inside a train hull
  var PROP_KINDS_NO_TRAIN = {
    high: 1, fence: 1, curb: 1, box: 1, cone: 1, pillar: 1, bush: 1, barrier: 1, low: 1
  };
  function isTrainKind(k) {
    return !!(k && String(k).indexOf('train') === 0);
  }
  function trainHalfDepth(o) {
    if (!o || !o.userData) return 2.5;
    var d = o.userData.depth != null ? o.userData.depth : occDepth(o.userData.kind || 'train');
    // approach trains sweep extra Z toward the player
    if (o.userData.approach) d += Math.min(14, o.userData.approach * 1.05);
    return d * 0.5;
  }
  // Extra distance a MOVING train will sweep toward the player before an item at zItem
  // reaches the player zone (approach = extra u/s on top of world scroll).
  function sweepExtra(tr, zItem) {
    var a = tr && tr.userData ? (tr.userData.approach || 0) : 0;
    if (!a) return 0;
    var t = Math.max(0, 2 - zItem) / Math.max(12, speed || 18);
    return Math.min(70, a * t + 1.5);
  }
  // Remove props (high bars, boxes, etc.) that intersect any train on the same lane.
  // padZ expands the forbidden zone slightly past the visual hull.
  function scrubPropsInsideTrains(padZ) {
    padZ = padZ == null ? 1.15 : padZ;
    var trains = [];
    var i, o;
    for (i = 0; i < obstacles.length; i++) {
      o = obstacles[i];
      if (!o || o.userData.taken) continue;
      if (isTrainKind(o.userData.kind)) trains.push(o);
    }
    if (!trains.length) return 0;
    var removed = 0;
    for (i = obstacles.length - 1; i >= 0; i--) {
      o = obstacles[i];
      if (!o || o.userData.taken) continue;
      var k = o.userData.kind || '';
      if (isTrainKind(k) || o.userData.solidRoof || o.userData.roof) continue;
      if (!PROP_KINDS_NO_TRAIN[k]) continue;
      var lane = o.userData.lane | 0;
      var od = (o.userData.depth != null ? o.userData.depth : occDepth(k)) * 0.5;
      for (var ti = 0; ti < trains.length; ti++) {
        var tr = trains[ti];
        if ((tr.userData.lane | 0) !== lane) continue;
        var th = trainHalfDepth(tr);
        var pdz = o.position.z - tr.position.z;
        var landing = (pdz < 0 && -pdz < th + od + Math.max(padZ, 5.5));   // just past the train's far end
        if (landing || Math.abs(pdz) < th + od + padZ || (pdz > 0 && pdz < th + od + padZ + sweepExtra(tr, o.position.z))) {
          try { propGroup.remove(o); } catch (eR) {}
          try { disposeTree(o); } catch (eD) {}
          obstacles.splice(i, 1);
          removed++;
          break;
        }
      }
    }
    // Coins stuck under a solid train body (roof coins OK if y high enough)
    for (i = pickups.length - 1; i >= 0; i--) {
      var c = pickups[i];
      if (!c) continue;
      var cl = c.userData && c.userData.lane != null ? (c.userData.lane | 0) : -1;
      if (cl < 0) continue;
      var cy = c.position.y;
      for (var tj = 0; tj < trains.length; tj++) {
        var tr2 = trains[tj];
        if ((tr2.userData.lane | 0) !== cl) continue;
        // allow roof-height coins on any train
        if (cy >= (tr2.userData.roofH || H_ROOF) - 0.05) continue;
        var th2 = trainHalfDepth(tr2);
        var cdz = c.position.z - tr2.position.z;
        if (Math.abs(cdz) < th2 + 0.6 || (cdz > 0 && cdz < th2 + 0.6 + sweepExtra(tr2, c.position.z))) {
          if (c.position.z > -28) { c.position.y = (tr2.userData.roofH || H_ROOF) + 0.9; break; }   // visible: move, don't pop
          try { propGroup.remove(c); } catch (eC) {}
          try { disposeTree(c); } catch (eCd) {}
          pickups.splice(i, 1);
          break;
        }
      }
    }
    return removed;
  }


  // ===== PS1 OBSTACLES =====================================================
  // Every kind is built once (per lane colour / variant / stage), baked into one
  // geometry and cached. Spawning = a couple of Mesh objects sharing that geometry:
  // no allocations, no GPU uploads, no disposal churn mid-run (old spawn hitches).
  var TRAIN_LIVERY = {
    1: { p: [0x3f7fe0, 0x34b07c, 0xe0563f], c: [0x9a5436, 0x667a40, 0x7a4468] },
    2: { p: [0xa0283a, 0xd27a2a, 0x6a3a8a], c: [0x7a3420, 0x5a4636, 0x8a2020] }
  };
  function shadeHex(hex, k) {
    var r = Math.min(255, ((hex >> 16) & 255) * k) | 0, g = Math.min(255, ((hex >> 8) & 255) * k) | 0, b = Math.min(255, (hex & 255) * k) | 0;
    return (r << 16) | (g << 8) | b;
  }
  var _bakeStage = 0;   // stage override while prewarming caches
  function kitTrainCar(k, zc, d, variant, lane, bodyH, opt) {
    opt = opt || {};
    var st = (_bakeStage || activeStage) === 2 ? 2 : 1;
    var col = variant === 0 ? TRAIN_LIVERY[st].p[lane % 3] : TRAIN_LIVERY[st].c[lane % 3];
    var dark = 0x26282c, s, i;
    var bodyLo = 0.38, bodyHi = bodyH - 0.1, bh = bodyHi - bodyLo, by = (bodyLo + bodyHi) / 2;
    var front = zc + d * 0.48, back = zc - d * 0.48;
    // undercarriage, bogies, wheels
    k.box(1.55, 0.24, d * 0.9, { y: 0.27, z: zc, c: dark, t: 'metal', ts: 0.8 });
    for (s = -1; s <= 1; s += 2) {
      var bz = zc + s * d * 0.3;
      k.box(1.48, 0.18, 0.95, { y: 0.24, z: bz, c: 0x18181c, t: 'metal' });
      for (var wx = -1; wx <= 1; wx += 2) for (var wz = -1; wz <= 1; wz += 2) {
        k.cyl(0.17, 0.17, 0.12, 8, { rz: Math.PI / 2, x: wx * 0.7, y: 0.17, z: bz + wz * 0.3, c: 0x44464c, t: 'metal' });
      }
    }
    if (variant === 0) {
      // passenger car: livery body, window band, doors, roof
      k.box(1.9, bh, d * 0.96, { y: by, z: zc, c: col });
      for (s = -1; s <= 1; s += 2) {
        k.plane(d * 0.94, bh, { x: s * 0.975, y: by, z: zc, ry: s * Math.PI / 2, t: 'trainSide', c: col, rep: [Math.max(1, Math.round(d / 1.9)), 1], seg: 1.9 });
        if (d > 3) {
          for (var dz2 = -1; dz2 <= 1; dz2 += 2) {
            k.plane(0.82, bh * 0.94, { x: s * 0.995, y: by - bh * 0.02, z: zc + dz2 * d * 0.24, ry: s * Math.PI / 2, t: 'trainDoor', c: shadeHex(col, 0.9) });
          }
        }
      }
      k.box(1.8, 0.12, d * 0.97, { y: bodyH - 0.06, z: zc, t: 'roofMetal', c: 0xb0b4ba, ts: 0.8 });
      for (s = -1; s <= 1; s += 2) k.box(0.15, 0.15, d * 0.97, { x: s * 0.9, y: bodyH - 0.11, z: zc, rz: Math.PI / 4, c: shadeHex(col, 0.75) });
      if (opt.cab) {
        k.plane(1.86, bh + 0.06, { x: 0, y: by, z: front + 0.035, t: 'trainCab', c: shadeHex(col, 1.15) });
        for (s = -1; s <= 1; s += 2) {
          k.box(0.24, 0.14, 0.05, { x: s * 0.62, y: bodyLo + 0.2, z: front + 0.06, glow: true, c: 0xfff6d8 });
          k.halo(s * 0.62, bodyLo + 0.2, front + 0.08, 1.3, 0xfff0c8, { gi: 0.55 });
        }
        k.box(0.7, 0.13, 0.04, { y: bodyLo + bh * 0.56, z: front + 0.06, glow: true, c: 0xffb030 });
        k.halo(0, bodyLo + bh * 0.56, front + 0.07, 1.0, 0xffa020, { gi: 0.35 });
        k.box(1.72, 0.16, 0.22, { y: 0.46, z: front + 0.1, c: dark, t: 'metal' });
        k.box(0.26, 0.2, 0.42, { y: 0.44, z: front + 0.26, c: 0x3a3c42, t: 'metal' });
      }
    } else {
      // freight boxcar: corrugated ribs, sliding door, rust, graffiti
      k.box(1.94, bh + 0.04, d * 0.96, { y: by + 0.02, z: zc, c: col });
      var R = PSX.rng(lane * 31 + Math.round(d * 10) + st * 7);
      for (s = -1; s <= 1; s += 2) {
        k.plane(d * 0.94, bh, { x: s * 0.995, y: by, z: zc, ry: s * Math.PI / 2, t: 'trainRib', c: col, rep: [Math.max(1, Math.round(d / 1.3)), 1], seg: 1.3 });
        k.plane(Math.min(1.5, d * 0.32), bh * 0.86, { x: s * 1.02, y: by - 0.04, z: zc, ry: s * Math.PI / 2, t: 'metal', c: shadeHex(col, 0.7) });
        if (R() < 0.7) k.plane(Math.min(2.2, d * 0.4), bh * 0.6, { x: s * 1.045, y: by, z: zc + (R() < 0.5 ? -1 : 1) * d * 0.25, ry: s * Math.PI / 2, t: R() < 0.5 ? 'graffiti0' : 'graffiti1', c: 0xffffff, flip: s < 0 });
        if (R() < 0.6) k.plane(0.8, 0.5, { x: s * 1.035, y: bodyLo + 0.3, z: zc - d * 0.3, ry: s * Math.PI / 2, t: 'rust', c: 0xffffff });
      }
      k.box(1.86, 0.1, d * 0.97, { y: bodyH - 0.05, z: zc, t: 'roofMetal', c: shadeHex(col, 0.8), ts: 0.8 });
      if (opt.cab) {
        k.plane(1.9, bh, { x: 0, y: by, z: front + 0.035, t: 'freightEnd', c: shadeHex(col, 1.2) });
        for (s = -1; s <= 1; s += 2) {
          k.box(0.12, 0.12, 0.05, { x: s * 0.78, y: bodyHi - 0.18, z: front + 0.06, glow: true, c: 0xff3020 });
          k.halo(s * 0.78, bodyHi - 0.18, front + 0.07, 0.8, 0xff3020, { gi: 0.45 });
        }
        k.box(1.72, 0.16, 0.22, { y: 0.46, z: front + 0.1, c: dark, t: 'metal' });
      }
    }
    if (opt.rear !== false) k.box(1.6, bh * 0.9, 0.06, { y: by, z: back - 0.06, c: 0x141416 });
  }
  function kitCoupling(k, zc, gapLen, bodyH) {
    k.box(1.45, bodyH * 0.72, gapLen + 0.12, { y: bodyH * 0.45, z: zc, c: 0x121214, t: 'rust' });
    k.box(0.22, 0.12, gapLen + 0.6, { y: 0.34, z: zc, c: 0x3a3e46, t: 'metal' });
  }

  var _obsCache = Object.create(null);
  function obstacleVisual(kind, laneIdx, variant, stageOpt) {
    var st = (stageOpt || activeStage) === 2 ? 2 : 1;
    _bakeStage = st;
    var isTrain = isTrainKind(kind);
    var key = kind + (isTrain ? '|' + (laneIdx % 3) + '|' + variant + '|' + st : '');
    var hit = _obsCache[key];
    if (hit) return hit;
    var k = PSX.kit(), ud = {}, i, s;
    if (kind === 'box') {
      k.box(1.5, 0.82, 1.2, { y: 0.41, t: 'crate', map: 'uv' });
      k.box(0.78, 0.43, 0.72, { x: -0.28, y: 1.035, z: 0.08, ry: 0.22, t: 'crate', map: 'uv', c: 0xe0c8a8 });
      ud.h = H_BOX; ud.slideOk = false; ud.jumpOk = true;
    } else if (kind === 'barrier') {
      for (s = -1; s <= 1; s += 2) {
        k.box(0.08, 1.0, 0.08, { x: s * 0.82, y: 0.48, z: -0.2, rx: 0.28, c: 0xe8e8e8 });
        k.box(0.08, 1.0, 0.08, { x: s * 0.82, y: 0.48, z: 0.2, rx: -0.28, c: 0xe8e8e8 });
      }
      k.box(1.88, 0.24, 0.07, { y: 0.8, z: 0.13, t: 'redWhite', ts: 0.9 });
      k.box(1.88, 0.2, 0.07, { y: 0.42, z: 0.18, t: 'redWhite', ts: 0.9 });
      k.box(0.16, 0.16, 0.16, { x: 0.78, y: 1.02, z: 0.13, glow: true, c: 0xffa020 });
      k.halo(0.78, 1.02, 0.25, 0.9, 0xffa020, { gi: 0.55 });
      ud.h = 0.95; ud.slideOk = false; ud.jumpOk = true;
    } else if (kind === 'cone') {
      k.box(0.86, 0.07, 0.86, { y: 0.035, c: 0x202024 });
      k.cone(0.36, 1.26, 8, { y: 0.7, t: 'cone', map: 'uv' });
      k.box(0.07, 0.07, 0.07, { y: 1.34, glow: true, c: 0xff8a30 });
      ud.h = 1.35; ud.slideOk = false; ud.jumpOk = true;
    } else if (kind === 'low') {
      k.box(1.6, 0.26, 1.1, { y: 0.13, t: 'concrete', c: 0xb0aea6, ts: 1.2 });
      k.box(1.6, 0.46, 0.62, { y: 0.48, t: 'concrete', c: 0xbab8b0, ts: 1.2 });
      k.plane(1.5, 0.2, { y: 0.52, z: 0.35, t: 'hazard', rep: [5, 1] });
      k.plane(1.5, 0.12, { y: 0.14, z: 0.59, t: 'hazard', rep: [6, 1] });
      ud.h = H_LOW; ud.slideOk = false; ud.jumpOk = true;
    } else if (kind === 'fence') {
      for (s = -1; s <= 1; s += 2) {
        k.box(0.13, 1.9, 0.13, { x: s * 0.78, y: 0.95, c: 0x3a64a8, t: 'metal' });
        k.box(0.12, 0.12, 0.12, { x: s * 0.78, y: 1.96, glow: true, c: 0xff3020 });
        k.halo(s * 0.78, 1.96, 0.1, 0.8, 0xff3020, { gi: 0.5 });
      }
      k.box(1.72, 0.28, 0.14, { y: 1.72, t: 'redWhite', ts: 0.7 });
      k.box(0.62, 0.32, 0.03, { y: 1.42, z: 0.02, t: 'warn', map: 'uv' });
      k.box(0.03, 0.1, 0.03, { x: -0.2, y: 1.6, c: 0x222222 });
      k.box(0.03, 0.1, 0.03, { x: 0.2, y: 1.6, c: 0x222222 });
      ud.h = 1.9; ud.depth = 0.35; ud.slideOk = true; ud.jumpOk = false; ud.lowOnly = true;
    } else if (kind === 'high') {
      for (s = -1; s <= 1; s += 2) k.box(0.18, 2.0, 0.18, { x: s * 0.74, y: 1.0, t: 'hazard', ts: 0.5 });
      k.box(1.66, 0.26, 0.22, { y: H_BAR, t: 'hazard', ts: 0.55 });
      k.box(0.2, 0.14, 0.14, { y: H_BAR + 0.2, glow: true, c: 0xff2a1a });
      k.halo(0, H_BAR + 0.2, 0.12, 1.1, 0xff2a1a, { gi: 0.55 });
      ud.h = H_BAR + 0.2; ud.depth = 0.35; ud.slideOk = true; ud.jumpOk = false; ud.lowOnly = true;
    } else if (kind === 'pillar') {
      k.cyl(0.4, 0.42, 0.12, 8, { y: 0.06, c: 0x3a3c42, t: 'metal' });
      k.cyl(0.29, 0.34, 1.42, 8, { y: 0.8, t: 'concrete', c: 0xa8acb2, rep: [2, 1] });
      k.cyl(0.315, 0.315, 0.18, 8, { y: 1.12, t: 'hazard', rep: [3, 1] });
      k.cyl(0.39, 0.32, 0.12, 8, { y: 1.56, c: 0x4a4e56, t: 'metal' });
      k.box(0.1, 0.1, 0.1, { y: 1.66, glow: true, c: 0xff3a20 });
      ud.h = 1.6; ud.depth = 0.7; ud.slideOk = false; ud.jumpOk = true;
    } else if (kind === 'bush') {
      k.box(1.3, 0.42, 0.85, { y: 0.21, t: 'concrete', c: 0x9a8e7c, ts: 1 });
      k.box(1.2, 0.04, 0.75, { y: 0.43, c: 0x3a2a1c });
      var leafC = [0x58a048, 0x3e8a3a, 0x6ab84e, 0x4a9440, 0x5aa850];
      for (i = 0; i < 5; i++) {
        k.ico(0.3 + (i % 2) * 0.08, 0, { x: (i - 2) * 0.26, y: 0.62 + (i % 2) * 0.14, z: ((i * 7) % 3 - 1) * 0.14, t: 'leaves', map: 'uv', c: leafC[i] });
      }
      ud.h = 0.95; ud.depth = 0.9; ud.slideOk = false; ud.jumpOk = true;
    } else if (kind === 'curb') {
      for (i = 0; i < 3; i++) k.sphere(0.5, 8, 5, { s: [0.6, 0.27, 0.56], x: -0.58 + i * 0.58, y: 0.14, t: 'sandbag', c: 0xd8ccaa });
      for (i = 0; i < 2; i++) k.sphere(0.5, 8, 5, { s: [0.6, 0.25, 0.52], x: -0.29 + i * 0.58, y: 0.38, t: 'sandbag', c: 0xc8bc98 });
      k.box(1.75, 0.05, 0.16, { y: 0.53, t: 'hazard', ts: 0.5 });
      ud.h = 0.55; ud.depth = 0.6; ud.slideOk = true; ud.jumpOk = true; ud.lowOnly = false;
    } else if (kind === 'train' || kind === 'trainLong' || kind === 'trainMega') {
      var trainDepth = kind === 'trainLong' ? 9.5 : (kind === 'trainMega' ? 13.5 : 4.6);
      var half = trainDepth * 0.5;
      var nCars = kind === 'train' ? 1 : (kind === 'trainLong' ? 2 : 3);
      var carD = (trainDepth - CAR_GAP * (nCars - 1)) / nCars;
      for (var ci2 = 0; ci2 < nCars; ci2++) {
        var czc = -half + carD * 0.5 + ci2 * (carD + CAR_GAP);
        kitTrainCar(k, czc, carD, variant, laneIdx, H_ROOF, { cab: ci2 === nCars - 1 });
        if (ci2 < nCars - 1) kitCoupling(k, czc + carD * 0.5 + CAR_GAP * 0.5, CAR_GAP, H_ROOF);
      }
      ud.h = H_ROOF; ud.depth = trainDepth; ud.roofH = H_ROOF; ud.solidRoof = true; ud.jumpOk = false; ud.slideOk = false;
    } else if (kind === 'trainRoof' || kind === 'trainRoofLong' || kind === 'trainRoofMega') {
      var carDepth = kind === 'trainRoofLong' ? 10.5 : (kind === 'trainRoofMega' ? 14.5 : 5.4);
      var rampLen = 2.8, bodyH = H_ROOF - 0.02, halfD = carDepth / 2;
      var frontLen = 5.4 - rampLen;
      kitTrainCar(k, halfD - 5.4 + frontLen * 0.5, frontLen, variant, laneIdx, bodyH, { cab: false });
      var nRear = kind === 'trainRoofLong' ? 1 : (kind === 'trainRoofMega' ? 2 : 0);
      if (nRear > 0) {
        var rearSpan = carDepth - 5.4;
        var rearD = (rearSpan - CAR_GAP * nRear) / nRear;
        for (var ri = 0; ri < nRear; ri++) {
          var rzc = -halfD + rearD * 0.5 + ri * (rearD + CAR_GAP);
          kitTrainCar(k, rzc, rearD, variant, laneIdx, bodyH, { cab: false });
          kitCoupling(k, rzc + rearD * 0.5 + CAR_GAP * 0.5, CAR_GAP, bodyH);
        }
      }
      // steel boarding ramp on the player-facing end
      var rz0 = halfD - rampLen / 2;
      k.wedge(1.86, H_ROOF, rampLen, { z: rz0, t: 'ramp', map: 'uv', rep: [1, 2], c: 0x8a8e96 });
      var slopeLen = Math.sqrt(rampLen * rampLen + H_ROOF * H_ROOF), ang = Math.atan2(H_ROOF, rampLen);
      for (s = -1; s <= 1; s += 2) {
        k.box(0.07, 0.1, slopeLen, { x: s * 0.95, y: H_ROOF / 2 + 0.06, z: rz0, rx: ang, t: 'hazard', ts: 0.4 });
        k.box(0.08, H_ROOF * 0.9, 0.08, { x: s * 0.88, y: H_ROOF * 0.45, z: halfD - rampLen + 0.1, c: 0x3a3c42 });
      }
      k.box(1.86, 0.035, 0.1, { y: 0.02, z: halfD - 0.05, glow: true, c: 0xffc020 });
      k.halo(0, 0.1, halfD + 0.05, 1.6, 0xffb020, { gi: 0.25, aspect: 0.35 });
      ud.h = bodyH; ud.depth = carDepth; ud.roofH = H_ROOF; ud.roof = true; ud.rampLen = rampLen; ud.jumpOk = false; ud.slideOk = false;
    }
    hit = { baked: k.bake('lit'), ud: ud };
    _obsCache[key] = hit;
    _bakeStage = 0;
    return hit;
  }

  function makeObstacle(kind, laneIdx, z, opts) {
    var g = new THREE.Group();
    g.userData = { kind: kind, lane: laneIdx, z: z, h: 1 };
    var variant = (opts && opts.variant != null) ? opts.variant : Math.abs((laneIdx * 17 + Math.floor(z * 3))) % 2;
    if (window.PSX) {
      var vis = obstacleVisual(kind, laneIdx, variant);
      PSX.meshes(vis.baked, g);
      for (var uk in vis.ud) g.userData[uk] = vis.ud[uk];
    }
    if (kind === 'train' || kind === 'trainLong' || kind === 'trainMega') {
      g.userData.trainVariant = variant;
      // ~32% approach toward player (SS moving trains)
      // Never approach if L+R already solid — middle moving train = impossible
      if (!(opts && opts.noApproach) && Math.random() < 0.32 && canTrainApproach(laneIdx, z, g.userData.depth || occDepth(kind))) {
        g.userData.approach = 5.5 + Math.random() * 7;
      }
      // After placing a solid train, immediately fix any 3-lane wall
      try { if (typeof repairImpossibleTrainWalls === 'function') repairImpossibleTrainWalls(); } catch (eRep) {}
    }

    g.position.set(LANES[laneIdx], 0, z);
    // final safety: never plant a bar/prop inside a train volume
    if (g.userData && g.userData.kind) {
      var gk = g.userData.kind;
      if (PROP_KINDS_NO_TRAIN[gk]) {
        var gHalf = (g.userData.depth != null ? g.userData.depth : occDepth(gk)) * 0.5;
        for (var ti = 0; ti < obstacles.length; ti++) {
          var to = obstacles[ti];
          if (!to || (to.userData.lane | 0) !== (laneIdx | 0)) continue;
          if (!isTrainKind(to.userData.kind)) continue;
          var td = trainHalfDepth(to) + 1.2;
          var behind = z < to.position.z && (to.position.z - z) < trainHalfDepth(to) + gHalf + 5.5;
          if (behind || Math.abs(to.position.z - z) < td + gHalf) {
            return null; // abort — would sit inside train (shared geometry: nothing to free)
          }
        }
      }
    }
    propGroup.add(g);
    obstacles.push(g);
    // If we just planted a train, wipe any props already sitting in its hull
    if (g.userData && isTrainKind(g.userData.kind)) {
      scrubPropsInsideTrains(1.25);
    }
    return g;
  }

  var _coinGeoPsx = null;
  function makeCoin(laneIdx, z, yOff) {
    // no new coins only during monkey rampage (green pad boost is fine)
    if (monkeyTimer > 0.05) return null;
    if (yOff == null) yOff = 0.9;
    if (!_coinGeoPsx) {
      var ck = PSX.kit();
      ck.cyl(0.3, 0.3, 0.08, PERF.low ? 8 : 10, { glow: true, t: 'coin', map: 'uv' });
      _coinGeoPsx = ck.bake('lit').glow;
    }
    var mesh = new THREE.Mesh(_coinGeoPsx, PSX.buildMats().prelit);
    mesh.rotation.x = Math.PI / 2;
    mesh.position.set(LANES[laneIdx], yOff, z);
    mesh.userData = { lane: laneIdx, z: z, taken: false };
    propGroup.add(mesh);
    pickups.push(mesh);
    return mesh;
  }


  var POWER_DEFS = {
    magnet: { color: 0x4499ff, em: 0x2266cc, label: 'МАГНИТ', time: 10 },
    x2:     { color: 0xffcc44, em: 0xcc8800, label: 'x2', time: 12 },
    board:  { color: 0xcc88ff, em: 0x8844cc, label: 'БОРД', time: 8 },
    jump:   { color: 0x66ff88, em: 0x22aa44, label: 'ПРЫЖОК', time: 10 },
    jet:    { color: 0xff8844, em: 0xcc4422, label: 'ДЖЕТ', time: 9 }
  };

  var _powerBank = Object.create(null);
  function powerParts(kind) {
    var c = _powerBank[kind];
    if (c) return c;
    var def = POWER_DEFS[kind];
    var coreGeo = new THREE.OctahedronGeometry(0.38, 0); coreGeo.userData.shared = true;
    var ringGeo = new THREE.TorusGeometry(0.42, 0.05, 4, 8); ringGeo.userData.shared = true;
    var coreMat = new THREE.MeshLambertMaterial({ color: def.color, emissive: def.em, emissiveIntensity: 0.8 }); coreMat.userData.shared = true;
    var ringMat = new THREE.MeshLambertMaterial({ color: def.color, emissive: def.em, emissiveIntensity: 0.6 }); ringMat.userData.shared = true;
    var hk = PSX.kit();
    hk.halo(0, 0, 0.05, 1.7, def.color, { gi: 0.55 });
    c = _powerBank[kind] = { coreGeo: coreGeo, ringGeo: ringGeo, coreMat: coreMat, ringMat: ringMat, halo: hk.bake('lit') };
    return c;
  }
  function makePowerup(kind, laneIdx, z, yOff) {
    var def = POWER_DEFS[kind];
    if (!def) return null;
    var P = powerParts(kind);
    var yy = yOff || 1.1;
    var g = new THREE.Group();
    var core = new THREE.Mesh(P.coreGeo, P.coreMat);
    core.position.y = yy;
    g.add(core);
    var ring = new THREE.Mesh(P.ringGeo, P.ringMat);
    ring.position.y = yy;
    ring.rotation.x = Math.PI / 2;
    g.add(ring);
    var hg = PSX.meshes(P.halo);
    hg.position.y = yy;
    g.add(hg);
    g.position.set(LANES[laneIdx], 0, z);
    g.userData = { kind: kind, lane: laneIdx, taken: false, y: yy };
    propGroup.add(g);
    powerups.push(g);
    return g;
  }

  function activatePower(kind) {
    var def = POWER_DEFS[kind];
    if (!def) return;
    pwr[kind] = Math.max(pwr[kind], def.time);
    if (kind === 'board') boardHits = 1; // one-hit protection, then the board breaks
    if (kind === 'jet') {
      playSample('jet', 0.8);
      // SS jetpack: climb to cruise, fly OVER the track (not a magnet).
      sliding = false;
      onRoof = false;
      y = Math.max(y, 0.3);
      vy = 14; // strong launch so takeoff is obvious
      invuln = Math.max(invuln, 0.35); // brief takeoff i-frames, not full jet length
      // elevated coin highway only (height = cruise) — no ground vacuum
      var Ljet = lane;
      // single-lane air highway (SS jet is not a full-width vacuum)
      for (var ji = 0; ji < 16; ji++) {
        makeCoin(Ljet, zOnBeat(10 + ji * 0.4), 2.85);
      }
    }
    renderPowers();
  }


  function updateMeterUI() {
    if (!el.coinMeter) return;
    // only touch the DOM when something visible changed (this runs every frame)
    var pct = Math.round(Math.max(0, Math.min(100, coinMeter)) * 2) / 2;
    if (pct !== _meterCache.h) {
      _meterCache.h = pct;
      el.coinMeter.style.height = pct + '%';
      el.coinMeter.style.width = ''; // only bottom→top, never left→right
    }
    monkeyReady = coinMeter >= METER_MAX - 0.5 && monkeyTimer <= 0 && monkeyCooldown <= 0 && dist >= MONKEY_MIN_DIST;
    if (monkeyReady !== _meterCache.ready) {
      _meterCache.ready = monkeyReady;
      el.coinMeter.classList.toggle('ready', monkeyReady);
      if (el.btnMonkey) el.btnMonkey.classList.toggle('ready', monkeyReady);
    }
    if (el.btnMonkey) {
      if (_meterCache.dis !== !monkeyReady) { _meterCache.dis = !monkeyReady; el.btnMonkey.disabled = !monkeyReady; }
      var txt;
      if (monkeyTimer > 0) txt = 'РЕЙД ' + Math.ceil(monkeyTimer) + 'с';
      else if (monkeyCooldown > 0) txt = 'ОТДЫХ ' + Math.ceil(monkeyCooldown) + 'с';
      else if (dist < MONKEY_MIN_DIST) txt = Math.floor(coinMeter) + '% · ' + Math.max(0, Math.ceil(MONKEY_MIN_DIST - dist)) + 'м';
      else if (monkeyReady) txt = 'ВКЛЮЧИТЬ (E)';
      else txt = Math.floor(coinMeter) + '%';
      if (txt !== _meterCache.txt) { _meterCache.txt = txt; el.btnMonkey.textContent = txt; }
    }
  }

  function activateMonkey() {
    if (dist < MONKEY_MIN_DIST) return;
    if (coinMeter < METER_MAX - 0.5 || monkeyTimer > 0 || monkeyCooldown > 0) return;
    monkeyTimer = MONKEY_DUR;
    coinMeter = METER_MAX;
    invuln = MONKEY_DUR;
    document.body.classList.add('monkey-mode');
    updateMeterUI();
    gap = Math.min(GAP_MAX, gap + 3);
    sfxMonkey();
  }

  var _powSig = '';
  function renderPowers() {
    if (!el.powers) return;
    var html = '';
    var order = ['magnet', 'x2', 'board', 'jump', 'jet'];
    for (var i = 0; i < order.length; i++) {
      var k = order[i];
      if (pwr[k] > 0.05) {
        html += '<div class="power-chip ' + k + '">' + POWER_DEFS[k].label +
          '<span class="t">' + Math.ceil(pwr[k]) + 'с</span></div>';
      }
    }
    el.powers.innerHTML = html;
    el.powers.classList.toggle('hidden', !html);
  }

  var _boostBaked = null;
  function makeBoost(laneIdx, z) {
    var g = new THREE.Group();
    if (!_boostBaked) {
      var k = PSX.kit();
      k.box(1.5, 0.08, 2.3, { y: 0.04, c: 0x1a2a20, t: 'metal' });
      k.plane(1.3, 2.1, { rx: -Math.PI / 2, y: 0.085, glow: true, t: 'chevron', c: 0xffffff, gi: 1 });
      for (var s2 = -1; s2 <= 1; s2 += 2) k.box(0.08, 0.1, 2.3, { x: s2 * 0.72, y: 0.06, glow: true, c: 0x60ff90 });
      k.cone(0.32, 0.7, 3, { rx: -Math.PI / 2, y: 0.42, z: 0.1, glow: true, c: 0x9affb8 });
      k.halo(0, 0.4, 0.3, 2.0, 0x50ff80, { gi: 0.35 });
      k.add(new THREE.PlaneGeometry(2.0, 2.8), { rx: -Math.PI / 2, y: 0.09, t: 'glow', map: 'uv', halo: true, c: 0x40ff70, gi: 0.3 });
      _boostBaked = k.bake('lit');
    }
    PSX.meshes(_boostBaked, g);
    g.position.set(LANES[laneIdx], 0, z);
    g.userData = { lane: laneIdx, taken: false };
    propGroup.add(g);
    boosts.push(g);
    return g;
  }

  function startGame(optSet) {
    if (isArchiveSealed()) { sealForever(); return; }
    // optSet: 1 = stage1/130, 0 = stage2/150
    if (typeof optSet === 'number') musicSet = optSet === 2 ? 0 : optSet;
    if (optSet === 1) activeStage = 1;
    else if (optSet === 0) activeStage = 2;
    else if (optSet === 2) activeStage = 3;
    else if (typeof optSet !== 'number' && activeStage >= 1 && activeStage <= 3) {
      // keep current stage (retry / internal restart)
    } else {
      activeStage = musicSet === 1 ? 1 : 2;
    }
    level = activeStage;
    if (activeStage === 2 && !isUnlocked(2)) { refreshMenuLocks(); return; }
    if (isArchiveSealed()) { sealForever(); return; }
    if (activeStage === 3) { refreshMenuLocks(); return; }
    // archive site progress flags (read by the archive achievements)
    try { if (activeStage === 1) localStorage.setItem('gleb_run_l1_started_v1', '1'); } catch (eLs) {}
    applyMusicSet(false);
    // Stage 2 must rebind classic 150 buffers even if stage 1 already decoded chill
    if (activeStage === 2) {
      musicSet = 0;
      applyMusicSet(false);
    } else if (activeStage === 1) {
      musicSet = 1;
      applyMusicSet(false);
    }
    // rebuild FULL ambiance (lamps/rails/portals were wiped if only worldScenery returned)
    if (sceneryGroup) {
      while (sceneryGroup.children.length) {
        var oldScenery = sceneryGroup.children[0];
        sceneryGroup.remove(oldScenery);
        disposeTree(oldScenery);
      }
      sceneryPieces = [];
      buildWorldScenery();
      freezeStaticScenery();
    }
    // Stage 2: MINDER chased by MIND2.exe — stage 1: Gleb + Buddy Horror
    if (gleb) { scene.remove(gleb); disposeTree(gleb); gleb = null; }
    if (buddy) { scene.remove(buddy); disposeTree(buddy); buddy = null; }
    gleb = (activeStage === 2) ? buildMinder() : buildGleb();
    buddy = (activeStage === 2) ? buildMind2Exe() : buildBuddy();
    scene.add(gleb);
    scene.add(buddy);
    applyStageTheme(activeStage);
    flushPrewarm();
    try {
      ensureAudioCtx();
      if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    } catch (eAud) {}
    stopAmbient();
    startMusic();
    playSample('startRun', 0.7);
    while (obstacles.length) {
      var o = obstacles.pop();
      if (o) {
        try { propGroup.remove(o); } catch (eO) {}
        try { disposeTree(o); } catch (eD) {}
      }
    }
    while (pickups.length) {
      var p = pickups.pop();
      if (p) {
        try { propGroup.remove(p); } catch (eP) {}
        try { disposeTree(p); } catch (eD2) {}
      }
    }
    while (boosts.length) {
      var b = boosts.pop();
      if (b) { try { propGroup.remove(b); } catch (eB) {} try { disposeTree(b); } catch (eBd) {} }
    }
    while (powerups.length) {
      var pu = powerups.pop();
      if (pu) { try { propGroup.remove(pu); } catch (eU) {} try { disposeTree(pu); } catch (eUd) {} }
    }
    pwr = { magnet: 0, x2: 0, board: 0, jump: 0, jet: 0 };
    boardHits = 0;
    coinMeter = 0;
    monkeyTimer = 0;
    monkeyCooldown = 0;
    // level + musicSet already set at top of startGame(optSet)
    if (typeof level !== 'number' || level < 1) level = (musicSet === 1) ? 1 : 2;
    levelBannerT = 0;
    paused = false;
    dying = false;
    dieT = 0;
    clearRagdoll();
    if (typeof clearMinderFx === 'function') clearMinderFx();
    if (gleb) gleb.visible = true;
    if (el.pause) el.pause.classList.add('hidden');
    if (el.levelBanner) {
      el.levelBanner.classList.remove('show');
      el.levelBanner.classList.add('hidden');
    }
    monkeyReady = false;
    document.body.classList.remove('monkey-mode');
    shake = 0;
    clearFx();
    laneSlowT = 0;
    laneInputLock = 0;
    keyHeld = Object.create(null);
    score = 0;
    coins = 0;
    if (typeof clearMinderFx === 'function') clearMinderFx();
    combo = 1;

    lane = 1;
    laneX = LANES[1];
    y = 0;
    vy = 0;
    sliding = false;
    slideT = 0;
    coyoteT = 0;
    jumpBufferT = 0;
    speed = 18.5;
    dist = 0;
    score = 0;
    combo = 1;
    coins = 0;
    spawnZ = -20;
    threat = 0;
    invuln = 0;
    boostTimer = 0;
    onRoof = false;
    roofGrace = 0;
    beatFxTimer = 0;
    if (el.beatFx) el.beatFx.classList.remove('show');
    beatClock = 0;
    beatIndex = 0;
    lastBeatIndex = -1;
    spawnBeatCursor = 12;
    spawnFillBeatCursor = 13;
    gap = GAP_MAX;
    distSinceBoostSpawn = 0;
    lastBoostDist = 0;
    lastPatternBucket = -1;
    safeLaneHint = 1;
    patternStreak = 0;
    gameOver = false;
    running = true;
    // kill any residual i-frames / roof state that could phase through the opening pack
    invuln = 0; onRoof = false; roofGrace = 0; roofContact = false; monkeyTimer = 0; roofHop = false;
    PERF.bootLockMs = 5500;
    PERF.coolMs = Math.max(PERF.coolMs || 0, 2500);
    try { freezeStaticScenery(); } catch (eFz) {}
    try { primeSfx(); } catch (ePrime) {}

    gleb.position.set(laneX, 0, 2);
    gleb.scale.set(1, 1, 1);
    buddy.position.set(0, 0, 16);

    el.title.classList.add('hidden');
    el.over.classList.add('hidden');
    el.hud.classList.remove('hidden');
    el.touch.classList.remove('hidden');
    el.warn.classList.add('hidden');
    if (el.powers) el.powers.classList.remove('hidden');
    if (el.meterWrap) el.meterWrap.classList.remove('hidden');
    resetUiCaches();
    renderPowers();
    updateMeterUI();
    updateHud();

    // PROCEDURAL COLD OPEN: the first ~10 seconds use the same director as the
    // rest of the run, but at low density. This keeps Subway-style teaching
    // while avoiding a memorized pile of hard-coded obstacles followed by a
    // dead stretch. Each run gets a fresh seed and therefore a fresh opening.
    sessionSeed = (Math.random() * 0x7fffffff) | 0;
    spawnBeatCursor = 7;
    spawnFillBeatCursor = 8;
    lastCommitObstacleBeat = -99;
    lastCommitObstacleKind = '';
    lastCommitObstacleZ = 0;
    lastPatternBucket = -1;
    // roll-under state leaked between runs: after a death at beat ~400 the next
    // run saw "beat - lastRollBeat < 8" as true for its whole length and silently
    // banned trains on that lane → the first stretch of a restart looked different.
    lastRollBeat = -99;
    lastRollLanes = [];
    patternStreak = 0;
    // Intro MUST pass real beat indices into spawnOnBeat (gates + phrase).
    // Old code used sessionSeed+beat as absoluteBeat → huge values → broken
    // patterns on the first stretch of every run.
    for (var introBeat = 7; introBeat <= 19; introBeat += 2) {
      var savedDist = dist;
      dist = Math.max(dist, introBeat * 4.5); // mild dens so early long/ramp can appear
      spawnOnBeat(introBeat, introBeat);
      dist = savedDist;
    }
    for (var introFill = 8; introFill <= 20; introFill += 2) {
      spawnBeatFill(introFill, introFill);
    }
    // Guarantee opening variety: at least one ramp car + one long solid
    // (procedural open can still skip them depending on seed)
    (function forceIntroTrainVariety() {
      var zRamp = zOnBeat(11);
      var zLong = zOnBeat(15);
      var hasRoof = false, hasLong = false;
      for (var oi = 0; oi < obstacles.length; oi++) {
        var k = obstacles[oi] && obstacles[oi].userData && obstacles[oi].userData.kind;
        if (!k) continue;
        if (k.indexOf('trainRoof') === 0) hasRoof = true;
        if (k === 'trainLong' || k === 'trainMega') hasLong = true;
      }
      var start = (sessionSeed >> 3) % 3, li, lane, zTry, tries;
      // never plant on top of anything: slide the slot back until a lane is really free
      function freeSlot(kind, z0) {
        for (tries = 0; tries < 4; tries++) {
          zTry = z0 - tries * beatDistUnits();
          for (li = 0; li < 3; li++) {
            lane = (start + li) % 3;
            if (!laneBlocked(lane, zTry, occDepth(kind) + 0.6, kind)) return { lane: lane, z: zTry };
          }
        }
        return null;
      }
      if (!hasRoof) {
        var sr = freeSlot('trainRoof', zRamp);
        if (sr) {
          makeObstacle('trainRoof', sr.lane, sr.z, { noApproach: true });
          // solid companions so it reads as a "2+1 climbable" beat
          for (li = 0; li < 3; li++) {
            if (li === sr.lane) continue;
            if (!laneBlocked(li, sr.z, occDepth('train') + 0.6, 'train'))
              makeObstacle('train', li, sr.z, { noApproach: true });
          }
        }
      }
      if (!hasLong) {
        var sl = freeSlot('trainLong', zLong);
        if (sl && !wouldCreateTrainWall(sl.lane, sl.z, occDepth('trainLong'))) makeObstacle('trainLong', sl.lane, sl.z, { noApproach: true });
      }
    })();
    spawnBeatCursor = 21;
    spawnFillBeatCursor = 22;
    sanitizeSpawns();
    repairImpossibleTrainWalls();
    ensurePassable();
    scrubPropsInsideTrains(1.4);

  }

  function clearRagdoll() {
    for (var i = 0; i < ragdoll.length; i++) {
      scene.remove(ragdoll[i].mesh);
      disposeTree(ragdoll[i].mesh);
    }
    ragdoll = [];
  }

  
  
  // Gas / poop puffs are pooled: they used to allocate a new geometry + material
  // per particle (and passed a bogus `depth` option → a console warning each time),
  // which meant GC hitches every few frames while playing as Minder.
  var _fxSphereGeo = null;
  var minderPool = { gas: [], poop: [] };
  function releaseMinderFx(p) {
    var m = p.mesh;
    if (!m) return;
    if (m.parent) m.parent.remove(m);
    m.visible = false;
    var pool = minderPool[p.kind === 'gas' ? 'gas' : 'poop'];
    if (pool.length < 48) pool.push(m);
    else { m.material.dispose(); }
  }
  function clearMinderFx() {
    for (var i = 0; i < minderFx.length; i++) releaseMinderFx(minderFx[i]);
    minderFx = [];
  }

  function spawnMinderGas(burst) {
    if (!gleb || !gleb.userData || !gleb.userData.isMinder) return;
    var fxCap = PERF.low ? 16 : 40;
    if (minderFx.length > fxCap) return;
    var n = burst || 3;
    if (PERF.low) n = Math.max(1, (n + 1) >> 1);
    if (!_fxSphereGeo) _fxSphereGeo = new THREE.SphereGeometry(1, 6, 5);
    var bx = gleb.position.x;
    var by = gleb.position.y + 0.85;
    var bz = gleb.position.z + 0.35; // behind relative to facing -Z... root faces Math.PI so +Z is back
    // character faces -Z (rotation.y = PI), butt is local -Z → world +Z
    for (var i = 0; i < n; i++) {
      var col = Math.random() > 0.4 ? 0x66ff44 : 0x44cc33;
      var gr = 0.12 + Math.random() * 0.18;
      var mesh = minderPool.gas.pop();
      if (!mesh) {
        mesh = new THREE.Mesh(_fxSphereGeo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.55, depthWrite: false }));
      }
      mesh.material.color.setHex(col);
      mesh.material.opacity = 0.55;
      mesh.scale.setScalar(gr);
      mesh.visible = true;
      mesh.position.set(
        bx + (Math.random() - 0.5) * 0.35,
        by + Math.random() * 0.15,
        bz + Math.random() * 0.2
      );
      scene.add(mesh);
      minderFx.push({
        mesh: mesh,
        kind: 'gas',
        r: gr,
        life: 0.45 + Math.random() * 0.35,
        max: 0.8,
        vx: (Math.random() - 0.5) * 1.2,
        vy: 0.6 + Math.random() * 1.4,
        vz: 1.5 + Math.random() * 2.5
      });
    }
  }

  function spawnMinderPoop(heavy) {
    if (!gleb || !gleb.userData || !gleb.userData.isMinder) return;
    var fxCapP = PERF.low ? 16 : 40;
    if (minderFx.length > fxCapP) return;
    var n = heavy ? 3 : 2;
    if (PERF.low) n = 1;
    if (!_fxSphereGeo) _fxSphereGeo = new THREE.SphereGeometry(1, 6, 5);
    var bx = gleb.position.x;
    var by = gleb.position.y + 0.75;
    var bz = gleb.position.z + 0.4;
    for (var i = 0; i < n; i++) {
      var s = 0.08 + Math.random() * (heavy ? 0.12 : 0.08);
      var mesh = minderPool.poop.pop();
      if (!mesh) {
        mesh = new THREE.Mesh(_fxSphereGeo, new THREE.MeshStandardMaterial({ color: 0x5c3018, roughness: 0.95, transparent: true, opacity: 0.55 }));
      }
      var sy = 0.7 + Math.random() * 0.5;
      mesh.scale.set(s, s * sy, s);
      mesh.rotation.set(0, 0, 0);
      mesh.visible = true;
      mesh.position.set(
        bx + (Math.random() - 0.5) * 0.5,
        by,
        bz + Math.random() * 0.25
      );
      scene.add(mesh);
      minderFx.push({
        mesh: mesh,
        kind: 'poop',
        life: 1.2 + Math.random() * 0.8,
        max: 2,
        vx: (Math.random() - 0.5) * 2.5,
        vy: 1.5 + Math.random() * 3.5,
        vz: 2 + Math.random() * 4,
        spin: (Math.random() - 0.5) * 8
      });
    }
    // extra gas with every poop dump
    spawnMinderGas(heavy ? 2 : 1);
  }

  
  function updatePowerAnims(gdt, boardActive) {
    if (!gleb || !gleb.userData) return;
    var ud = gleb.userData;
    var jetOn = pwr.jet > 0;
    var magOn = pwr.magnet > 0;
    var jumpOn = pwr.jump > 0;
    var x2On = pwr.x2 > 0;
    var tnow = performance.now() * 0.001;

    if (ud.jetpack) {
      ud.jetpack.visible = jetOn;
      if (jetOn) {
        var flicker = 0.85 + Math.sin(tnow * 40) * 0.15;
        if (ud.jetFlame) ud.jetFlame.scale.set(flicker, 0.9 + Math.random() * 0.4, flicker);
        if (ud.jetFlame2) ud.jetFlame2.scale.set(flicker * 0.8, 0.8 + Math.random() * 0.5, flicker * 0.8);
        // lean forward and slightly bank
        if (monkeyTimer <= 0 && !dying) {
          gleb.rotation.x = -0.28;
          gleb.rotation.z = Math.sin(tnow * 2.2) * 0.14;
        }
        if (ud.isMinder) {
          ud._jetGasAcc = (ud._jetGasAcc || 0) + gdt;
          if (ud._jetGasAcc > 0.18) { ud._jetGasAcc = 0; spawnMinderGas(3); }
        } else if (ud.head && monkeyTimer <= 0) {
          // Gleb jet: mild lean — do NOT permanently crush head position
          ud.head.rotation.x = 0.55;
          ud.head.position.set(0, 1.92, 0.08);
          if (ud.torso) ud.torso.rotation.x = 0.35;
        }
      } else if (!ud.isMinder && ud.head && monkeyTimer <= 0) {
        // restore Gleb head after jet ends
        if (ud.head.position.y < 1.85) ud.head.position.set(0, 1.92, 0);
        if (pwr.jet <= 0 && Math.abs(ud.head.rotation.x) > 0.3 && !sliding) {
          ud.head.rotation.x *= 0.8;
        }
      }
    }
    if (ud.magnetFx) {
      ud.magnetFx.visible = magOn;
      if (magOn) {
        ud.magnetFx.rotation.y += gdt * 3.5;
        ud.magnetFx.rotation.z = Math.sin(tnow * 2) * 0.2;
      }
    }
    if (ud.jumpBoots) {
      ud.jumpBoots.visible = jumpOn;
      if (ud.bootMeshes) for (var bm = 0; bm < ud.bootMeshes.length; bm++) ud.bootMeshes[bm].visible = jumpOn;
    }
    if (ud.x2Aura) {
      ud.x2Aura.visible = x2On;
      if (x2On) {
        ud.x2Aura.rotation.z += gdt * 4;
        ud.x2Aura.scale.setScalar(1 + Math.sin(tnow * 5) * 0.08);
      }
    }
    // Board: freeze legs already via runCycle; Tails-tail spin for Gleb, light farts for Minder
    if (boardActive && monkeyTimer <= 0 && !dying) {
      if (ud.isMinder) {
        ud._boardGasAcc = (ud._boardGasAcc || 0) + gdt;
        if (ud._boardGasAcc > 0.55) { ud._boardGasAcc = 0; spawnMinderGas(2); }
      } else if (ud.tailBones && ud.tailBones.length) {
        // Tails-style propeller spin
        for (var ti = 0; ti < ud.tailBones.length; ti++) {
          ud.tailBones[ti].rotation.x = 0.2;
          ud.tailBones[ti].rotation.z = tnow * (18 + ti * 4);
        }
      }
      // slight board crouch idle
      if (ud.legs && !ud.isMinder) {
        ud.legs[0].rotation.x = 0.25;
        ud.legs[1].rotation.x = 0.25;
      }
    }
  }

  function updateMinderFx(dt) {
    for (var i = minderFx.length - 1; i >= 0; i--) {
      var p = minderFx[i];
      p.life -= dt;
      if (p.life <= 0) {
        releaseMinderFx(p);
        minderFx.splice(i, 1);
        continue;
      }
      p.vy -= 9 * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      if (p.kind === 'gas') {
        var t = 1 - p.life / p.max;
        p.mesh.scale.setScalar(p.r * (1 + t * 2.2));
        p.mesh.material.opacity = 0.55 * (p.life / p.max);
      } else {
        p.mesh.rotation.x += p.spin * dt;
        p.mesh.rotation.z += p.spin * 0.7 * dt;
        if (p.mesh.position.y < 0.08) {
          p.mesh.position.y = 0.08;
          p.vy *= -0.25;
          p.vx *= 0.7;
          p.vz *= 0.7;
        }
      }
    }
  }


  function animateMinder(gdt, dt, runCycle, jumping, sliding, legPhase) {
    var ud = gleb.userData;
    if (!ud || !ud.isMinder) return;

    // Root pose
    if (monkeyTimer > 0 && !dying) {
      if (ud.ballSpin == null) ud.ballSpin = 0;
      ud.ballSpin -= gdt * 13;
      gleb.rotation.x = ud.ballSpin;
      gleb.rotation.y = Math.PI;
      gleb.scale.set(1, 1, 1);
    } else if (sliding) {
      gleb.rotation.set(0, Math.PI, 0);
      gleb.scale.set(1.2, 0.4, 1.2);
    } else {
      gleb.rotation.set(0, Math.PI, 0);
      if (pwr.jet > 0) {
        // jetpack: lean into the flight (this used to be erased every frame)
        gleb.rotation.x = -0.28;
        gleb.rotation.z = Math.sin(performance.now() * 0.0022) * 0.14;
      }
      gleb.scale.set(1, 1, 1);
    }
    if (!(monkeyTimer > 0)) ud.ballSpin = 0;

    // Bind positions — monkey: compact ball CENTRED on the root origin so the roll
    // spins about its own centre (root is lifted by ballLift in update()).
    // Slide: the root is squashed (see above), so the limbs keep a normal standing
    // layout — lowering them as well squashed the figure twice and tore it apart.
    if (ud.pelvis) {
      if (monkeyTimer > 0 && !dying) {
        ud.pelvis.position.set(0, -0.3, 0);
        ud.pelvis.rotation.set(-0.4, 0, 0);
      } else {
        ud.pelvis.position.set(0, 0.92, 0);
        ud.pelvis.rotation.set(sliding ? 0.15 : 0, 0, 0);
      }
    }
    if (ud.head) {
      if (monkeyTimer > 0 && !dying) {
        ud.head.position.set(0, 0.15, 0.35);
        ud.head.rotation.set(0.6, 0, 0);
      } else {
        ud.head.position.set(0, 1.88, sliding ? 0.1 : 0);
        ud.head.rotation.set(sliding ? 0.25 : Math.sin(legPhase * 2) * 0.04, 0, 0);
      }
    }
    if (ud.torso) {
      if (monkeyTimer > 0 && !dying) {
        ud.torso.position.set(0, -0.08, 0.05);
        ud.torso.rotation.x = 0.5;
      } else {
        ud.torso.position.set(0, 1.28, 0);
        ud.torso.rotation.x = sliding ? 0.3 : (jumping ? -0.2 : Math.sin(legPhase * 2) * 0.05);
      }
    }

    var legs = ud.legData;
    if (legs) {
      for (var li = 0; li < 2; li++) {
        var L = legs[li];
        L.hip.position.set((li === 0 ? -1 : 1) * 0.14, 0, 0);
        var ph = legPhase + li * Math.PI;
        if (monkeyTimer > 0) {
          // legs curled UNDER body — still visible as part of the ball
          L.hip.rotation.x = 1.35;
          L.knee.rotation.x = 1.55;
        } else if (sliding) {
          L.hip.rotation.x = 0.9;
          L.knee.rotation.x = 0.5;
        } else if (jumping) {
          L.hip.rotation.x = -0.55;
          L.knee.rotation.x = 0.75;
        } else if (runCycle) {
          var swing = Math.sin(ph) * 0.42;
          L.hip.rotation.x = swing;
          L.knee.rotation.x = Math.max(0.08, -swing) * 0.7 + 0.12;
        } else {
          L.hip.rotation.x = 0.05;
          L.knee.rotation.x = 0.1;
        }
      }
    }

    var arms = ud.armData;
    if (arms) {
      for (var ai = 0; ai < 2; ai++) {
        var A = arms[ai];
        A.shoulder.position.set((ai === 0 ? -1 : 1) * 0.34, 0.28, 0);
        var aph = legPhase + Math.PI * (ai + 1);
        if (monkeyTimer > 0) {
          // arms wrap around — stay readable while spinning
          A.shoulder.rotation.set(0.9, 0, (ai === 0 ? 0.9 : -0.9));
          A.elbow.rotation.x = 1.2;
        } else if (sliding) {
          A.shoulder.rotation.set(0.85, 0, (ai === 0 ? 0.25 : -0.25));
          A.elbow.rotation.x = 0.4;
        } else if (jumping) {
          A.shoulder.rotation.set(-0.5, 0, (ai === 0 ? 0.25 : -0.25));
          A.elbow.rotation.x = 0.25;
        } else if (runCycle) {
          A.shoulder.rotation.set(Math.sin(aph) * 0.5, 0, (ai === 0 ? 0.1 : -0.1));
          A.elbow.rotation.x = Math.max(0.12, -Math.sin(aph)) * 0.55;
        } else {
          A.shoulder.rotation.set(0.12, 0, (ai === 0 ? 0.08 : -0.08));
          A.elbow.rotation.x = 0.15;
        }
      }
    }


    if (!ud._wasSliding) ud._wasSliding = false;
    if (!ud._wasJumping) ud._wasJumping = false;
    if (sliding && !ud._wasSliding) spawnMinderGas(4);
    if (jumping && !ud._wasJumping) spawnMinderGas(3);
    ud._wasSliding = sliding;
    ud._wasJumping = jumping;
    if (monkeyTimer > 0) {
      ud._poopAcc = (ud._poopAcc || 0) + gdt;
      if (ud._poopAcc > 0.28) { ud._poopAcc = 0; spawnMinderPoop(true); }
    } else ud._poopAcc = 0;
  }












function beginDeath(reason) {
    if (dying || gameOver) return;
    dying = true;
    deathReason = reason || 'crash';
    dieT = 1.35;
    running = false;
    if (reason === 'caught') sfxCaught();
    else sfxCrash();
    stopMusic();
    startAmbient('over');
    el.touch.classList.add('hidden');
    el.warn.classList.add('hidden');
    document.body.classList.remove('monkey-mode');
    // the red "he's close" vignette only gets toggled inside update(), which
    // stops running on death → it stayed stuck on the game-over screen/menu
    document.body.classList.remove('danger-close');
    // light ragdoll — palette matches runner (Gleb green / Minder white-black-red)
    clearRagdoll();
    if (typeof clearMinderFx === 'function') clearMinderFx();
    if (shadowGleb) shadowGleb.visible = false;
    var _pieces = [];
    try {
      gleb.updateMatrixWorld(true);
      gleb.traverse(function (n) {
        if (!n.isMesh || !n.geometry || !n.geometry.userData || !n.geometry.userData.shared) return;
        for (var q = n.parent; q && q !== gleb; q = q.parent) if (!q.visible) return;
        _pieces.push(n);
      });
    } catch (eP) { _pieces = []; }
    gleb.visible = false;
    if (_pieces.length) {
      for (var rp2 = 0; rp2 < _pieces.length; rp2++) {
        var src = _pieces[rp2];
        var rm = new THREE.Mesh(src.geometry, src.material);
        if (src.renderOrder) rm.renderOrder = src.renderOrder;
        src.matrixWorld.decompose(rm.position, rm.quaternion, rm.scale);
        scene.add(rm);
        ragdoll.push({
          mesh: rm,
          vx: (Math.random() - 0.5) * 9,
          vy: 4 + Math.random() * 7,
          vz: (Math.random() - 0.5) * 6 + 1.5,
          rx: (Math.random() - 0.5) * 12,
          ry: (Math.random() - 0.5) * 12,
          rz: (Math.random() - 0.5) * 10
        });
      }
      return;
    }
    var ox = gleb.position.x, oy = gleb.position.y, oz = gleb.position.z;
    var isM = !!(gleb.userData && gleb.userData.isMinder);
    var furMat = isM ? mat(0xf0f0f0, { roughness: 0.5 }) : mat(0x3ecf6a, { roughness: 0.85 });
    var darkMat = isM ? mat(0x111114, { roughness: 0.7 }) : mat(0x2a9a4a, { roughness: 0.9 });
    var accentMat = isM ? mat(0xe01020, { emissive: 0x880010, ei: 0.5 }) : darkMat;
    var parts = isM ? [
      [0.7, 0.7, 0.15, 0, 1.95, 0.2],
      [0.55, 0.55, 0.35, 0, 1.15, 0],
      [0.16, 0.45, 0.16, -0.35, 1.2, 0],
      [0.16, 0.45, 0.16, 0.35, 1.2, 0],
      [0.16, 0.45, 0.16, -0.18, 0.55, 0],
      [0.16, 0.45, 0.16, 0.18, 0.55, 0],
      [0.2, 0.24, 0.08, -0.16, 2.0, 0.45],
      [0.2, 0.24, 0.08, 0.16, 2.0, 0.45]
    ] : [
      [0.55, 0.5, 0.4, 0, 1.2, 0],
      [0.45, 0.4, 0.4, 0, 1.9, 0],
      [0.22, 0.5, 0.22, -0.25, 0.5, 0],
      [0.22, 0.5, 0.22, 0.25, 0.5, 0],
      [0.2, 0.4, 0.2, -0.4, 1.3, 0],
      [0.2, 0.4, 0.2, 0.4, 1.3, 0],
      [0.3, 0.12, 0.36, -0.2, 0.06, 0.06],
      [0.3, 0.12, 0.36, 0.2, 0.06, 0.06]
    ];
    for (var pi = 0; pi < parts.length; pi++) {
      var p = parts[pi];
      var mesh = new THREE.Mesh(
        new THREE.BoxGeometry(p[0], p[1], p[2]),
        (isM && pi >= 6) ? accentMat : (pi % 2 ? darkMat : furMat)
      );
      mesh.position.set(ox + p[3], oy + p[4], oz + p[5]);
      mesh.castShadow = true;
      scene.add(mesh);
      ragdoll.push({
        mesh: mesh,
        vx: (Math.random() - 0.5) * 9,
        vy: 5 + Math.random() * 7,
        vz: (Math.random() - 0.5) * 6 + 1,
        rx: (Math.random() - 0.5) * 12,
        ry: (Math.random() - 0.5) * 12,
        rz: (Math.random() - 0.5) * 10
      });
    }
  }

  function finishDeathUI() {
    playSample('overSting', 0.8);
    gameOver = true;
    dying = false;
    el.hud.classList.add('hidden');
    if (el.powers) el.powers.classList.add('hidden');
    if (el.meterWrap) el.meterWrap.classList.add('hidden');
    el.over.classList.remove('hidden');
    var isM = !!(gleb && gleb.userData && gleb.userData.isMinder);
    var who = isM ? 'МИНДЕР' : 'ГЛЕБ', whom = isM ? 'МИНДЕРА' : 'ГЛЕБА', foe = isM ? 'MIND2.EXE' : 'БАДДИ ХОРРОР';
    var caught = deathReason === 'caught';
    var h2 = el.over.querySelector('h2'), stamp = el.over.querySelector('.stamp');
    if (h2) h2.textContent = caught ? whom + ' СХВАТИЛИ' : who + ' РАЗБИЛСЯ';
    if (stamp) stamp.textContent = caught ? 'CAUGHT' : 'CRASHED';
    var why = caught ? foe + ' догнал ' + (isM ? 'Миндера' : 'Глеба') + '.' : (isM ? 'Миндер' : 'Глеб') + ' врезался на пути.';
    el.overStats.textContent =
      why + ' Ур.' + level + ' · Очки: ' + Math.floor(score) + ' · ' + Math.floor(dist) + 'м · Монеты: ' + coins;
  }

  function endGame(reason) {
    beginDeath(reason);
  }

  function updateRagdoll(dt) {
    if (!dying) return;
    dieT -= dt;
    for (var i = 0; i < ragdoll.length; i++) {
      var r = ragdoll[i];
      r.vy -= 18 * dt;
      r.mesh.position.x += r.vx * dt;
      r.mesh.position.y += r.vy * dt;
      r.mesh.position.z += r.vz * dt;
      r.mesh.rotation.x += r.rx * dt;
      r.mesh.rotation.y += r.ry * dt;
      r.mesh.rotation.z += r.rz * dt;
      if (r.mesh.position.y < 0.05) {
        r.mesh.position.y = 0.05;
        r.vy *= -0.35;
        r.vx *= 0.85;
        r.vz *= 0.85;
      }
    }
    if (dieT <= 0) finishDeathUI();
  }

  // --- spawn occupancy: no boost-in-obstacle, no obstacle-in-obstacle ---
  var OCC_PAD = 1.8; // min gap between volumes on same lane

  function occDepth(kind) {
    if (kind === 'train') return 4.6;
    if (kind === 'trainLong') return 10.2;
    if (kind === 'trainMega') return 15.0;
    if (kind === 'trainRoof') return 5.4;
    if (kind === 'trainRoofLong') return 11.4;
    if (kind === 'trainRoofMega') return 16.0;
    if (kind === 'box' || kind === 'barrier') return 1.4;
    if (kind === 'cone') return 0.9;
    if (kind === 'low') return 1.3;
    if (kind === 'high' || kind === 'fence') return 1.0;
    if (kind === 'pillar') return 0.8;
    if (kind === 'bush') return 1.0;
    if (kind === 'curb') return 0.7;
    if (kind === 'boost') return 2.4;
    if (kind === 'roofBridge') return 6.2; // matches the fixed BRIDGE_DEPTH in slot 14
    if (kind === 'coin') return 0.6;
    if (kind === 'power') return 1.0;
    return 1.2;
  }

  function laneBlocked(laneIdx, z, depth, placingKind) {
    var pad = OCC_PAD;
    var pk = placingKind || '';
    var ground = pk === 'high' || pk === 'fence' || pk === 'box' || pk === 'barrier' ||
      pk === 'cone' || pk === 'low' || pk === 'pillar' || pk === 'bush' || pk === 'curb';
    if (ground) pad += 1.6;
    if (pk.indexOf('train') === 0) pad += 0.8;
    var half = depth * 0.5 + pad;
    var z0 = z - half;
    var z1 = z + half;
    function hitList(arr, getD) {
      for (var i = 0; i < arr.length; i++) {
        var o = arr[i];
        if (!o || o.userData.taken) continue;
        if ((o.userData.lane|0) !== (laneIdx|0)) continue;
        var od = getD(o);
        if (o.userData.approach) od += Math.min(12, o.userData.approach * 0.9);
        var ok = (o.userData.kind || '');
        if (ground && ok.indexOf('train') === 0) {
          od += 3.6;
          if (o.userData.depth != null) od = Math.max(od, o.userData.depth * 0.5 + 2.2);
          if (o.userData.approach) od += Math.min(12, o.userData.approach * 0.9);
        }
        if (pk.indexOf('train') === 0 && (ok === 'high' || ok === 'fence' || ok === 'curb' || ok === 'box' || ok === 'barrier' || ok === 'low')) {
          od += 3.6;
        }
        var oz = o.position.z;
        var o0 = oz - od * 0.5 - pad;
        var o1 = oz + od * 0.5 + pad;
        if (z0 <= o1 && z1 >= o0) return true;
      }
      return false;
    }
    if (hitList(obstacles, function (o) {
      return (o.userData.depth || occDepth(o.userData.kind || ''));
    })) return true;
    if (hitList(boosts, function () { return occDepth('boost'); })) return true;
    return false;
  }

  function pickFreeLane(z, depth, prefer, kind) {
    var order = [0, 1, 2];
    if (prefer != null) {
      order = [prefer, (prefer + 1) % 3, (prefer + 2) % 3];
    } else {
      for (var i = 2; i > 0; i--) {
        var j = (Math.random() * (i + 1)) | 0;
        var tmp = order[i]; order[i] = order[j]; order[j] = tmp;
      }
    }
    for (var k = 0; k < order.length; k++) {
      if (!laneBlocked(order[k], z, depth, kind)) return order[k];
    }
    return -1;
  }

  function findClearZ(baseZ, depth, laneIdx, maxTries) {
    var z = baseZ;
    for (var t = 0; t < (maxTries || 10); t++) {
      if (laneIdx >= 0) {
        if (!laneBlocked(laneIdx, z, depth)) return z;
      } else {
        if (pickFreeLane(z, depth) >= 0) return z;
      }
      z -= 3.2; // push further ahead (more negative)
    }
    return null;
  }

  function spawnBoostSafe(baseZ) {
    var depth = occDepth('boost');
    // snap requested Z to beat plane first
    var zBeat = zOnBeat(snapBeatsAhead(baseZ));
    var z = findClearZ(zBeat, depth, -1, 12);
    if (z == null) return false;
    z = zOnBeat(snapBeatsAhead(z));
    var L = pickFreeLane(z, depth);
    if (L < 0) return false;
    makeBoost(L, z);
    // coins only on other free lanes, offset back
    var cz = z - 4;
    for (var i = 0; i < 3; i++) {
      if (i === L) continue;
      if (!laneBlocked(i, cz, occDepth('coin'))) makeCoin(i, cz, 1.0);
    }
    return true;
  }


  function spawnCoinArc(laneIdx, zCenter, span, peakY, count) {
    count = count || 7;
    span = span || 5.5;
    peakY = peakY != null ? peakY : H_COIN_ARC;
    for (var i = 0; i < count; i++) {
      var u = count === 1 ? 0.5 : i / (count - 1);
      var z = zCenter - span * 0.5 + span * u;
      var yOff = 0.45 + Math.sin(u * Math.PI) * peakY;
      if (!laneBlocked(laneIdx, z, occDepth('coin'))) makeCoin(laneIdx, z, yOff);
    }
  }

  // Off-beat (odd quarter-note) coin accents. The obstacle grid below only
  // ever gets called with even `absoluteBeat` values, so every branch it
  // checks against `slot = absoluteBeat % 16` always lands on an even
  // number — the odd slots (1,3,5...) and the catch-all fallback at the
  // bottom of spawnOnBeat were dead code, never once reached. That left
  // the track only filled on half-note beats (every 0.8s at 150 BPM):
  // musically sparse compared to a Subway Surfers coin trail, and it threw
  // away a free chance to make the world visibly pulse on every beat, not
  // just every other one. This fills the gaps with light, non-blocking
  // coin accents — it never places obstacles, so it can't make the game
  // harder, only busier and more clearly "in time".
  function spawnBeatFill(absoluteBeat, beatsAhead) {
    if ((absoluteBeat % 8) === 5) return; // one skipped beat per phrase = breathing room
    var z = zOnBeat(beatsAhead);
    var L = ((absoluteBeat / 2 | 0) + 2) % 3; // offset from the obstacle-slot lane rotation
    if (laneBlocked(L, z, occDepth('coin'))) {
      L = pickFreeLane(z, occDepth('coin'));
      if (L < 0) return;
    }
    makeCoin(L, z, 1.0);
  }

  function trainTooSoonAfterCommit(zz) {
    if (lastCommitObstacleBeat < 0) return false;
    var minGap = beatDistUnits() * 1.7;
    return Math.abs(zz - lastCommitObstacleZ) < minGap;
  }

  // Safety director: never build a physically inescapable wall out of solid trains.
  // A train may look like it belongs to a weave while its depth overlaps the next
  // train on another lane.  At speed this can close all three lanes for several
  // frames, which is an unfair death even though no single spawn point contains
  // three trains. Keep this conservative and only police SOLID trains; a roof car
  // remains a legitimate escape route.
  function isSolidTrainKind(k) {
    return k === 'train' || k === 'trainLong' || k === 'trainMega';
  }

  // Approaching trains sweep a longer Z corridor — treat them as thicker for safety
  function effectiveTrainDepth(o) {
    var k = o.userData.kind || '';
    var od = o.userData.depth != null ? o.userData.depth : occDepth(k);
    if (o.userData.approach) od += Math.min(14, o.userData.approach * 1.15);
    return od;
  }

  // Can this lane host a moving train without sealing all 3 lanes?
  function canTrainApproach(laneIdx, zz, depth) {
    var span = (depth || occDepth('train')) * 0.5 + 1.2;
    // Project forward: approach closes the gap, so check a wider Z band ahead of player
    var near = Math.max(3.2, beatDistUnits() * 1.1);
    var blocked = [false, false, false];
    // Future solid at this lane once it approaches
    blocked[laneIdx|0] = true;
    for (var oi = 0; oi < obstacles.length; oi++) {
      var o = obstacles[oi];
      if (!o || o.userData.taken || o.userData.roof) continue;
      if (!isSolidTrainKind(o.userData.kind)) continue;
      var od = effectiveTrainDepth(o);
      var delta = Math.abs(o.position.z - zz);
      if (delta <= Math.max(near, span + od * 0.5 + OCC_PAD)) {
        blocked[o.userData.lane|0] = true;
      }
    }
    // If both other lanes solid → only this lane is escape → no approach
    var others = 0;
    for (var li = 0; li < 3; li++) if (li !== (laneIdx|0) && blocked[li]) others++;
    if (others >= 2) return false;
    return true;
  }

  function wouldCreateTrainWall(laneIdx, zz, depth) {
    var span = (depth || occDepth('train')) * 0.5 + 0.55;
    var near = Math.max(2.4, beatDistUnits() * 0.82);
    var blocked = [false, false, false];
    blocked[laneIdx] = true;
    for (var oi = 0; oi < obstacles.length; oi++) {
      var o = obstacles[oi];
      if (!o || o.userData.taken || o.userData.roof) continue;
      if (!isSolidTrainKind(o.userData.kind)) continue;
      var od = effectiveTrainDepth(o);
      var delta = Math.abs(o.position.z - zz);
      if (delta <= Math.max(near, span + od * 0.5 + OCC_PAD)) {
        blocked[o.userData.lane|0] = true;
      }
    }
    return blocked[0] && blocked[1] && blocked[2];
  }

  function repairImpossibleTrainWalls() {
    // Sample swept Z volume including approach-expanded depth.
    // If all 3 lanes solid at any sample → convert offender to climbable roof
    // OR kill its approach speed if it's the only escape lane.
    var samples = 7;
    for (var oi = obstacles.length - 1; oi >= 0; oi--) {
      var o = obstacles[oi];
      if (!o || o.userData.taken || o.userData.roof) continue;
      if (!isSolidTrainKind(o.userData.kind)) continue;
      var d = effectiveTrainDepth(o);
      var a = o.position.z - d * 0.5 - 0.35;
      var b = o.position.z + d * 0.5 + 0.35;
      var bad = false;
      for (var si = 0; si <= samples; si++) {
        var z = a + (b - a) * (si / samples);
        var solid = [false, false, false];
        for (var sj = 0; sj < obstacles.length; sj++) {
          var q = obstacles[sj];
          if (!q || q.userData.taken || q.userData.roof) continue;
          if (!isSolidTrainKind(q.userData.kind)) continue;
          var qd = effectiveTrainDepth(q);
          if (Math.abs(q.position.z - z) <= qd * 0.5 + 0.22) solid[q.userData.lane|0] = true;
        }
        if (solid[0] && solid[1] && solid[2]) { bad = true; break; }
      }
      if (bad) {
        // Prefer stripping approach first (keeps pattern readable)
        if (o.userData.approach) {
          o.userData.approach = 0;
          // re-check without approach
          var stillBad = false;
          var d2 = o.userData.depth != null ? o.userData.depth : occDepth(o.userData.kind);
          var a2 = o.position.z - d2 * 0.5 - 0.25;
          var b2 = o.position.z + d2 * 0.5 + 0.25;
          for (var si2 = 0; si2 <= samples; si2++) {
            var z2 = a2 + (b2 - a2) * (si2 / samples);
            var solid2 = [false, false, false];
            for (var sj2 = 0; sj2 < obstacles.length; sj2++) {
              var q2 = obstacles[sj2];
              if (!q2 || q2.userData.taken || q2.userData.roof) continue;
              if (!isSolidTrainKind(q2.userData.kind)) continue;
              var qd2 = effectiveTrainDepth(q2);
              if (Math.abs(q2.position.z - z2) <= qd2 * 0.5 + 0.22) solid2[q2.userData.lane|0] = true;
            }
            if (solid2[0] && solid2[1] && solid2[2]) { stillBad = true; break; }
          }
          if (!stillBad) continue;
        }
        var laneFix = o.userData.lane|0;
        var zz = o.position.z;
        propGroup.remove(o);
        obstacles.splice(oi, 1);
        if (!laneBlocked(laneFix, zz, occDepth('trainRoof'))) {
          makeObstacle('trainRoof', laneFix, zz);
        }
      }
    }
  }

  // ===== Passability validator ===============================================
  // Models the track ahead as slices of 0.5u with states (lane, ground|roof):
  //  ground blocked by any train body (ramp section excepted: it lifts you to the roof),
  //  roof available on any train top, short roof gaps are bridged, lane changes need a
  //  few slices of free target lane. Staggered "walls" that the old same-Z check missed,
  //  ramps hidden behind another train, etc. are found and fixed by turning the newest
  //  offending solid train into a climbable one (if it leads its lane) or removing it.
  var PASS_DZ = 0.5, PASS_FAR = -125, PASS_LC = 6, PASS_BRIDGE = 2;
  function trainSpan(o) {
    var d = o.userData.depth != null ? o.userData.depth : occDepth(o.userData.kind);
    var a = o.position.z - d * 0.5, b = o.position.z + d * 0.5;
    if (o.userData.approach) b += sweepExtra(o, o.position.z);
    return [a, b];
  }
  function passableScan() {
    var zStart = 0, n = Math.ceil((zStart - PASS_FAR) / PASS_DZ);
    var ground = [], roof = [], ramp = [], owner = [];
    var L, i, k;
    for (L = 0; L < 3; L++) { ground.push(new Uint8Array(n)); roof.push(new Uint8Array(n)); ramp.push(new Uint8Array(n)); owner.push(new Array(n)); }
    for (k = 0; k < obstacles.length; k++) {
      var o = obstacles[k];
      if (!o || o.userData.taken || !isTrainKind(o.userData.kind)) continue;
      var sp = trainSpan(o), ln = o.userData.lane | 0;
      var rampTop = o.userData.roof ? (o.position.z + (o.userData.depth || 5) * 0.5 - (o.userData.rampLen || 2.8)) : null;
      for (i = 0; i < n; i++) {
        var z = zStart - i * PASS_DZ;
        if (z < sp[0] || z > sp[1]) continue;
        roof[ln][i] = 1;
        if (rampTop != null && z >= rampTop) ramp[ln][i] = 1;
        else { ground[ln][i] = 1; if (!o.userData.roof) owner[ln][i] = o; }
      }
    }
    // reach[i][state]: state = L*2 + level(0 ground, 1 roof)
    var cur = [1, 0, 1, 0, 1, 0], nxt, s2;
    for (L = 0; L < 3; L++) if (ground[L][0]) { cur[L * 2] = 0; cur[L * 2 + 1] = roof[L][0]; }
    var lastOk = 0, roofGapLeft = [0, 0, 0];
    for (i = 0; i < n - 1; i++) {
      nxt = [0, 0, 0, 0, 0, 0];
      for (L = 0; L < 3; L++) {
        // ground: keep running, or ride a ramp up
        if (cur[L * 2]) {
          if (!ground[L][i + 1]) nxt[L * 2] = 1;
          if (ramp[L][i + 1] || (ramp[L][i] && roof[L][i + 1])) nxt[L * 2 + 1] = 1;
        }
        // roof: keep running on tops, bridge short gaps, otherwise drop down
        if (cur[L * 2 + 1]) {
          if (roof[L][i + 1]) nxt[L * 2 + 1] = 1;
          else {
            var j, bridged = false;
            for (j = i + 1; j < Math.min(n, i + 1 + PASS_BRIDGE); j++) if (roof[L][j]) { bridged = true; break; }
            if (bridged) nxt[L * 2 + 1] = 1;
            if (!ground[L][i + 1]) nxt[L * 2] = 1;
          }
        }
      }
      // lane changes (need PASS_LC free slices in the target lane, same level)
      for (L = 0; L < 3; L++) for (var dL = -1; dL <= 1; dL += 2) {
        var T = L + dL;
        if (T < 0 || T > 2) continue;
        for (var lv = 0; lv < 2; lv++) {
          if (!cur[L * 2 + lv]) continue;
          var ok = true, end = Math.min(n - 1, i + PASS_LC);
          for (var q = i + 1; q <= end; q++) {
            if (lv === 0 && ground[T][q]) { ok = false; break; }
            if (lv === 1 && !roof[T][q] && ground[T][q]) { ok = false; break; }
          }
          if (ok) {
            if (lv === 1 && !roof[T][i + 1]) nxt[T * 2] = 1; else nxt[T * 2 + lv] = 1;
          }
        }
      }
      s2 = 0; for (k = 0; k < 6; k++) s2 += nxt[k];
      if (!s2) return { ok: false, z: zStart - (i + 1) * PASS_DZ, owner: owner, i: i + 1 };
      cur = nxt; lastOk = i + 1;
    }
    return { ok: true };
  }
  function ensurePassable() {
    for (var guard = 0; guard < 8; guard++) {
      var r = passableScan();
      if (r.ok) return true;
      // offenders: solid trains covering the dead slice (and a few before it)
      var cand = [];
      for (var L = 0; L < 3; L++) for (var back = 0; back < 12; back++) {
        var o = r.owner[L][Math.max(0, r.i - back)];
        if (o && cand.indexOf(o) < 0) cand.push(o);
      }
      if (!cand.length) return false;
      // fix the farthest (newest) one: least visible change for the player
      cand.sort(function (a, b) { return a.position.z - b.position.z; });
      var off = cand[0], ln = off.userData.lane | 0, zz = off.position.z;
      off.userData.approach = 0;
      var leads = true;
      for (var t = 0; t < obstacles.length; t++) {
        var q = obstacles[t];
        if (q === off || (q.userData.lane | 0) !== ln || !isTrainKind(q.userData.kind)) continue;
        var front = off.position.z + (off.userData.depth || 5) * 0.5;
        var qs = trainSpan(q);
        if (qs[0] > front - 0.2 && qs[0] < front + 4) { leads = false; break; }
      }
      var idx = obstacles.indexOf(off);
      if (idx >= 0) obstacles.splice(idx, 1);
      propGroup.remove(off);
      if (leads && !laneBlocked(ln, zz, occDepth('trainRoof'))) makeObstacle('trainRoof', ln, zz, { noApproach: true });
    }
    return false;
  }

  function spawnOnBeat(absoluteBeat, beatsAhead) {
    // Subway Surfers pattern language:
    // - always ≥1 safe lane (except rare tight mixes)
    // - classic: 2 trains / 1 open path
    // - classic: 3 trains with one climbable ramp car
    // - jump / roll / single train / powerups
    var z = zOnBeat(beatsAhead);
    // absoluteBeat MUST stay a real beat index (not sessionSeed+beat) so
    // gates like absoluteBeat > 14 and phrase progression work.
    // sessionSeed only salts the RNG so each run differs.
    var phrase = (absoluteBeat / 32) | 0;
    var salt = (sessionSeed | 0) ^ ((absoluteBeat * 2654435761) >>> 0);
    var r = (((salt * 1103515245 + 12345) >>> 0) % 1000) / 1000;
    // dens ramps faster so long/ramp cars appear within the first stretch
    var dens = Math.min(1, 0.12 + dist / 220);
    if (activeStage === 2) dens = Math.min(1, dens + 0.1); // 150 BPM: keep pack density
    // Pick a safe-lane bias that gradually moves left/right, as in SS lane
    // weaving. The director also prevents the exact same pattern bucket from
    // repeating three times in a row.
    var laneWave = Math.floor(absoluteBeat / 8) % 4;
    var waveLane = [0, 1, 2, 1][laneWave];
    var prefer = (waveLane + Math.floor(phrase * 0.5)) % 3;
    if (lastPatternBucket >= 0) {
      var bucket = Math.min(8, Math.floor(r * 9));
      if (bucket === lastPatternBucket) {
        r = (r + 0.17 + (absoluteBeat % 3) * 0.031) % 1;
        bucket = Math.min(8, Math.floor(r * 9));
      }
      if (bucket === lastPatternBucket) {
        r = (r + 0.23) % 1;
      }
    }
    var directorBucket = Math.min(8, Math.floor(r * 9));
    lastPatternBucket = directorBucket;

    // === ROOF HIGHWAY (~8%): ramp lead + flat cars, optional side solid for roof-jumps ===
    if (r < 0.08 && absoluteBeat > 12) {
      var hz = zOnBeat(beatsAhead);
      var hLane = (prefer != null && !laneBlocked(prefer, hz, occDepth('trainRoofLong'))) ? prefer : pickFreeLane(hz, occDepth('trainRoofLong'));
      if (hLane >= 0) {
        var nFollow = 1 + ((absoluteBeat + (sessionSeed & 3)) % 3); // 1..3 flats
        var hKinds = ['trainRoof'];
        for (var hi = 0; hi < nFollow; hi++) {
          hKinds.push(beatRand(absoluteBeat, 50 + hi) < 0.4 ? 'trainMega' : 'trainLong');
        }
        if (placeConsist(hLane, hz, hKinds)) {
          var hTotal = 0;
          for (var hk = 0; hk < hKinds.length; hk++) hTotal += CONSIST_D[hKinds[hk]];
          for (var hc = 3.2; hc < hTotal - 1; hc += 2.2) makeCoin(hLane, hz - hc, H_ROOF + 0.35);
          // parallel solid for roof-to-roof jumps (not always)
          if (beatRand(absoluteBeat, 77) < 0.55) {
            var sideL = (hLane + 1 + ((sessionSeed >> 2) & 1)) % 3;
            if (sideL === hLane) sideL = (hLane + 2) % 3;
            var sKinds = recipeConsist(false, Math.max(dens, 0.3), absoluteBeat, 88);
            // force no ramp on side
            for (var si = 0; si < sKinds.length; si++) {
              if (String(sKinds[si]).indexOf('Roof') >= 0) sKinds[si] = 'trainLong';
            }
            if (placeConsist(sideL, hz - 1.5, sKinds)) {
              for (var cj = 0; cj < 5; cj++) makeCoin(sideL, hz - 1.5 - 3 - cj * 2.2, H_ROOF + 0.35);
            }
          }
          safeLaneHint = (hLane + 2) % 3;
          return;
        }
      }
    }

    patternStreak = patternStreak + 1;
    var L, d, i, skip, zz;

    function freeLane(zz, depth, preferL, kind) {
      if (preferL != null && !laneBlocked(preferL, zz, depth, kind)) return preferL;
      return pickFreeLane(zz, depth, preferL, kind);
    }
    function coinsOnLane(laneIdx, startAhead, count, yH) {
      for (var c = 0; c < count; c++) {
        var cz = zOnBeat(startAhead + c * 0.42);
        if (!laneBlocked(laneIdx, cz, occDepth('coin')))
          makeCoin(laneIdx, cz, yH || H_COIN_GROUND);
      }
    }
    function coinsSafeExcept(blockedLane, startAhead, count) {
      for (var a = 0; a < 3; a++) {
        if (a === blockedLane) continue;
        coinsOnLane(a, startAhead, count, H_COIN_GROUND);
      }
    }
    function recentlyRolled(laneIdx, beat) {
      // after a slide-bar, standing trains on same lanes for ~4 beats = unfair death mid-slide
      return beat - lastRollBeat < 8 && lastRollLanes.indexOf(laneIdx) >= 0;
    }
    function placeTrain(laneIdx, zz, climbable) {
      if (recentlyRolled(laneIdx, absoluteBeat)) return false;
      if (trainTooSoonAfterCommit(zz)) return false;
      var densL = (typeof dens !== 'undefined') ? dens : 0.15;
      // Stage 2 (150 BPM): slightly denser consists so the faster beat spacing still feels full
      if (activeStage === 2) densL = Math.min(1, densL + 0.1);
      var kinds = recipeConsist(!!climbable, densL, absoluteBeat, laneIdx * 13 + (climbable ? 99 : 0));
      var total = 0;
      for (var ki = 0; ki < kinds.length; ki++) total += (CONSIST_D[kinds[ki]] || 4.6);
      // For single-car, zz is the car center. For multi-car consist, treat zz as front tip.
      var zFront = zz + total * 0.5;
      if (!climbable && wouldCreateTrainWall(laneIdx, zz, total)) return false;
      if (laneBlocked(laneIdx, zz, total, kinds[0])) return false;
      if (kinds.length === 1) {
        if (wouldCreateTrainWall(laneIdx, zz, occDepth(kinds[0]))) return false;
        makeObstacle(kinds[0], laneIdx, zz, { noApproach: climbable });
        return true;
      }
      return placeConsist(laneIdx, zFront, kinds);
    }

    // HARD RULE: never leave 3 solid walls at the same Z (inescapable death)
    function laneHasSolidAt(zz, laneIdx) {
      var depth = 5;
      for (var oi = 0; oi < obstacles.length; oi++) {
        var o = obstacles[oi];
        if (o.userData.lane !== laneIdx) continue;
        if (o.userData.roof) continue; // climbable = escape
        var od = o.userData.depth || 2;
        if (Math.abs(o.position.z - zz) < (od * 0.5 + depth * 0.5) * 0.85) return true;
      }
      return false;
    }
    function ensureEscapeLane(zz, preferredOpen) {
      var solid = [
        laneHasSolidAt(zz, 0),
        laneHasSolidAt(zz, 1),
        laneHasSolidAt(zz, 2)
      ];
      if (!(solid[0] && solid[1] && solid[2])) {
        stripApproachOnEscapeLane(preferredOpen, zz, 10);
        return preferredOpen;
      }
      // all solid — convert preferred lane: remove solids on it, place roof
      for (var oi = obstacles.length - 1; oi >= 0; oi--) {
        var o = obstacles[oi];
        if (o.userData.lane === preferredOpen && Math.abs(o.position.z - zz) < 6) {
          propGroup.remove(o);
          obstacles.splice(oi, 1);
        }
      }
      makeObstacle('trainRoof', preferredOpen, zz);
      return preferredOpen;
    }
    // Kill approach on the only open path so a moving middle train can't seal L+R walls
    function stripApproachOnEscapeLane(escapeLane, zz, radius) {
      radius = radius || 10;
      for (var oi = 0; oi < obstacles.length; oi++) {
        var o = obstacles[oi];
        if (!o || o.userData.taken) continue;
        if ((o.userData.lane|0) !== (escapeLane|0)) continue;
        if (!o.userData.approach) continue;
        if (Math.abs(o.position.z - zz) > radius) continue;
        o.userData.approach = 0;
      }
    }

    // Breather: common early, rare late
    var breathP = 0.12 - dens * 0.03;
    if (r < breathP) {
      coinsOnLane(prefer, beatsAhead, 4, H_COIN_GROUND);
      coinsOnLane((prefer + 1) % 3, beatsAhead + 0.3, 2, H_COIN_GROUND);
      return;
    }
    r = (r - breathP) / (1 - breathP);

    // After a committed roll, give the player recovery time before another
    // major train commitment can appear. This prevents slide -> instant train
    // wall sequences that are impossible in practice.
    if (lastCommitObstacleBeat >= 0 && absoluteBeat - lastCommitObstacleBeat <= 2) {
      r = 0.65;
    }

    // === SS CLASSIC: 2 trains, 1 ALWAYS open (~18%) ===
    // ~35% of these: one wall is climbable ramp (SS-readable ladder car)
    if (r < 0.14) {
      skip = prefer;
      safeLaneHint = skip;
      zz = z;
      var makeOneRamp = beatRand(absoluteBeat, 3) < 0.42;
      var rampSide = (skip + 1) % 3;
      for (i = 0; i < 3; i++) {
        if (i === skip) continue;
        placeTrain(i, zz, makeOneRamp && i === rampSide);
      }
      coinsOnLane(skip, beatsAhead, 5, H_COIN_GROUND);
      ensureEscapeLane(zz, skip);
      stripApproachOnEscapeLane(skip, zz, 10);
      return;
    }

    // === SS: 2 solid + 1 climbable ramp (~18%) — more frequent ===
    if (r < 0.26) {
      var climbLane = prefer;
      safeLaneHint = climbLane;
      zz = z;
      for (i = 0; i < 3; i++) {
        if (i === climbLane) placeTrain(i, zz, true);
        else placeTrain(i, zz, false);
      }
      ensureEscapeLane(zz, climbLane);
      for (i = 0; i < 6; i++) {
        var u = i / 5;
        makeCoin(climbLane, zOnBeat(beatsAhead - 0.1 + i * 0.38), 0.3 + u * (H_ROOF + 0.2));
      }
      return;
    }

    // === SS CONVOY: long solid train rows, 1 lane always free (~10%) ===
    if (r < 0.28 && absoluteBeat > 16) {
      var freeC = prefer != null ? prefer : (absoluteBeat % 3);
      // pick two lanes for convoy walls (or one mega wall)
      var lanesWall = [];
      for (var li = 0; li < 3; li++) if (li !== freeC) lanesWall.push(li);
      var mega = dens > 0.35 && (absoluteBeat % 5 === 0);
      var cars = mega ? 3 : (2 + (absoluteBeat % 2)); // 2..3 joined cars per wall lane
      for (var wi = 0; wi < lanesWall.length; wi++) {
        // sometimes only one wall lane gets the full convoy (easier read)
        if (!mega && wi === 1 && (absoluteBeat % 2 === 0)) continue;
        var wL = lanesWall[wi];
        var cKinds = [];
        for (var ci = 0; ci < cars; ci++) cKinds.push(cars >= 3 ? 'trainMega' : 'trainLong');
        // rare climb escape: the lead car has stairs
        if (dens > 0.4 && wi === 0 && beatRand(absoluteBeat, 19) < 0.28) cKinds[0] = 'trainRoofLong';
        var cTotal = 0;
        for (var ck = 0; ck < cKinds.length; ck++) cTotal += CONSIST_D[cKinds[ck]];
        if (cKinds[0].indexOf('Roof') < 0 && wouldCreateTrainWall(wL, z - cTotal * 0.5, cTotal)) continue;
        placeConsist(wL, z, cKinds);
      }
      // free path coin line
      coinsOnLane(freeC, beatsAhead, 6 + cars, H_COIN_GROUND);
      // mid-run jump prop on free lane late in convoy to keep attention
      if (dens > 0.25) {
        var pz = zOnBeat(beatsAhead + cars * 1.2);
        var pk = groundPropKind(absoluteBeat + 13);
        if (!laneBlocked(freeC, pz, occDepth(pk), pk)) makeObstacle(pk, freeC, pz);
      }
      safeLaneHint = freeC;
      repairImpossibleTrainWalls();
      stripApproachOnEscapeLane(freeC, z, 14);
      return;
    }

    // === Single train (~12%) ===
    if (r < 0.40) {
      zz = z;
      L = freeLane(zz, occDepth('train'), prefer);
      if (L < 0) return;
      safeLaneHint = (L + 1 + (absoluteBeat % 2)) % 3;
      var climb1 = dens > 0.08 && (phrase % 2 === 0 || Math.random() < 0.42);
      var long1 = !climb1 && dens > 0.4 && (phrase % 5 === 2);
      if (long1) {
        if (!laneBlocked(L, zz, occDepth('trainLong'))) makeObstacle('trainLong', L, zz);
        coinsSafeExcept(L, beatsAhead, 4);
        return;
      }
      placeTrain(L, zz, climb1);
      // SS ground clutter beside the train path
      if (!climb1 && dens > 0.12 && (absoluteBeat % 3 === 1)) {
        var clutterLane = (L + 1 + (absoluteBeat % 2)) % 3;
        if (clutterLane !== L) {
          var ck2 = groundPropKind(absoluteBeat + 11);
          var cz2 = zOnBeat(beatsAhead + 1.2);
          if (!laneBlocked(clutterLane, cz2, occDepth(ck2))) makeObstacle(ck2, clutterLane, cz2);
        }
      }
      // A short follow-up obstacle one beat later creates the familiar SS weave
      // without turning the track into a wall: the adjacent lane remains open.
      if (!climb1 && dens > 0.18 && (absoluteBeat % 4 === 0)) {
        var followLane = (L + (absoluteBeat % 2 ? 1 : 2)) % 3;
        var followZ = zOnBeat(beatsAhead + 1.0);
        var followKind = (absoluteBeat % 8 === 0) ? 'box' : 'cone';
        if (!laneBlocked(followLane, followZ, occDepth(followKind))) {
          makeObstacle(followKind, followLane, followZ);
          safeLaneHint = (followLane + 1) % 3;
        }
      }
      if (climb1) {
        for (i = 0; i < 5; i++) {
          var u1 = i / 4;
          makeCoin(L, zOnBeat(beatsAhead + i * 0.35), 0.3 + u1 * (H_ROOF + 0.2));
        }
      } else {
        coinsSafeExcept(L, beatsAhead, 4);
      }
      return;
    }

    // === SS GATE: walls left+right, free middle with coin line (~5%) ===
    if (r < 0.44) {
      zz = z;
      var mid = 1;
      // outer lanes blocked by jump props / trains
      var leftK = dens > 0.4 ? 'train' : groundPropKind(absoluteBeat);
      var rightK = dens > 0.4 ? 'train' : groundPropKind(absoluteBeat + 3);
      if (!laneBlocked(0, zz, occDepth(leftK), leftK)) makeObstacle(leftK, 0, zz);
      if (!laneBlocked(2, zz, occDepth(rightK), rightK)) makeObstacle(rightK, 2, zz);
      // middle is free path with coin line
      coinsOnLane(mid, beatsAhead, 5, H_COIN_GROUND);
      // follow-up jump one beat later on a side lane
      if (dens > 0.2) {
        var side = (absoluteBeat % 2 === 0) ? 0 : 2;
        var fz = zOnBeat(beatsAhead + 1.6);
        var fk = groundPropKind(absoluteBeat + 9);
        if (!laneBlocked(side, fz, occDepth(fk), fk)) makeObstacle(fk, side, fz);
      }
      safeLaneHint = mid;
      return;
    }

    // === SS WEAVE: staggered props forcing lane swaps (~5%) ===
    if (r < 0.50) {
      zz = z;
      var w0 = groundPropKind(absoluteBeat);
      var w1 = groundPropKind(absoluteBeat + 2);
      var w2 = groundPropKind(absoluteBeat + 4);
      // beat 0: block prefer lane
      L = prefer;
      if (!laneBlocked(L, zz, occDepth(w0), w0)) makeObstacle(w0, L, zz);
      // beat +1.2: block adjacent
      var L2 = (L + 1) % 3;
      var z2 = zOnBeat(beatsAhead + 1.2);
      if (!laneBlocked(L2, z2, occDepth(w1), w1)) makeObstacle(w1, L2, z2);
      // beat +2.4: block other adjacent — forces weave
      var L3 = (L + 2) % 3;
      var z3 = zOnBeat(beatsAhead + 2.4);
      if (!laneBlocked(L3, z3, occDepth(w2), w2)) makeObstacle(w2, L3, z3);
      coinsOnLane((L + 1) % 3, beatsAhead + 0.4, 3, H_COIN_ARC);
      return;
    }

    // === GROUND CLUTTER (~4%): SS bushes / pillars / curbs ===
    if (r < 0.60) {
      zz = z;
      var g1 = groundPropKind(absoluteBeat);
      L = freeLane(zz, occDepth(g1), prefer, g1);
      if (L < 0) return;
      if (laneBlocked(L, zz, occDepth(g1), g1)) return;
      makeObstacle(g1, L, zz);
      // often a second prop on another lane — weave like SS
      if (dens > 0.15) {
        var L3 = (L + 1 + (phrase % 2)) % 3;
        var g2 = groundPropKind(absoluteBeat + 5);
        var z2 = zOnBeat(beatsAhead + 1.5);
        if (L3 !== L && !laneBlocked(L3, z2, occDepth(g2), g2)) makeObstacle(g2, L3, z2);
      }
      coinsOnLane(L, beatsAhead, 2, H_COIN_ARC);
      return;
    }

    // === JUMP (~10%) ===
    if (r < 0.72) {
      // Keep a beat of setup before the jump: the coin arc starts slightly
      // early so the player reads the jump as an intentional route, not a
      // random hazard.
      var jk = ['box', 'barrier', 'cone', 'low', 'pillar', 'bush', 'curb'][(phrase + absoluteBeat) % 7];
      zz = z;
      L = freeLane(zz, occDepth(jk), prefer, jk);
      if (L < 0) return;
      if (laneBlocked(L, zz, occDepth(jk), jk)) return;
      makeObstacle(jk, L, zz);
      // late game: second jump on adjacent lane
      if (dens > 0.5 && jk !== 'barrier') {
        var L2 = (L + 1) % 3;
        var k2 = ['cone', 'box', 'bush', 'curb'][(absoluteBeat >> 1) % 4];
        if (!laneBlocked(L2, zz, occDepth(k2))) makeObstacle(k2, L2, zz);
      }
      spawnCoinArc(L, zz, beatDistUnits() * 1.45, H_COIN_ARC, 7);
      return;
    }

    // === ROLL under (~10%) ===
    if (r < 0.82) {
      var rk = 'high';
      zz = z;
      L = freeLane(zz, occDepth(rk), prefer, rk);
      if (L < 0) return;
      if (laneBlocked(L, zz, occDepth(rk), rk)) return;
      makeObstacle(rk, L, zz);
      lastRollBeat = absoluteBeat;
      lastRollLanes = [L];
      lastCommitObstacleBeat = absoluteBeat;
      lastCommitObstacleKind = rk;
      lastCommitObstacleZ = zz;
      // Single roll-under bar only — spawning a second one in another lane
      // at once was the duplicate/buggy "two bars" case, so that's removed.
      coinsOnLane((L + 1) % 3, beatsAhead, 3, H_COIN_GROUND);
      return;
    }

    // === Mixed: jump + roll same lane sequence (~6%) ===
    if (r < 0.89) {
      L = prefer;
      zz = z;
      if (!laneBlocked(L, zz, occDepth('box'))) makeObstacle('box', L, zz);
      var zr = zOnBeat(beatsAhead + 2);
      if (!laneBlocked(L, zr, occDepth('high'), 'high')) makeObstacle('high', L, zr);
      // A second route in the adjacent lane creates the familiar SS weave:
      // the player can stay, jump/roll, or immediately switch away.
      var weaveLane = (L + 1) % 3;
      var wz = zOnBeat(beatsAhead + 1.0);
      if (dist > 120 && !laneBlocked(weaveLane, wz, occDepth('cone'))) {
        makeObstacle('cone', weaveLane, wz);
      }
      coinsOnLane((L + 1) % 3, beatsAhead, 3, H_COIN_GROUND);
      safeLaneHint = (L + 2) % 3;
      return;
    }

    // === POWERUP (~6%) ===
    if (r < 0.93) {
      var kinds = ['magnet', 'board', 'x2', 'jump', 'jet', 'board', 'magnet'];
      var pk = kinds[(phrase + absoluteBeat) % kinds.length];
      L = freeLane(z, 1.0, prefer);
      if (L < 0) L = prefer;
      makePowerup(pk, L, z, 1.15);
      coinsOnLane(L, beatsAhead + 0.35, 3, H_COIN_GROUND);
      safeLaneHint = L;
      return;
    }

    // === BOOST (~4%) ===
    if (r < 0.97) {
      L = freeLane(z, occDepth('boost'), prefer);
      if (L < 0) return;
      makeBoost(L, z);
      coinsSafeExcept(L, beatsAhead + 0.25, 2);
      return;
    }

    // === Single climbable car fallback ===
    d = occDepth('trainRoof');
    L = freeLane(z, d, prefer);
    if (L < 0) return;
    makeObstacle('trainRoof', L, z);
    for (i = 0; i < 6; i++) {
      var u2 = i / 5;
      makeCoin(L, zOnBeat(beatsAhead - 0.1 + i * 0.38), 0.3 + u2 * (H_ROOF + 0.2));
    }
  }

  // Level-design cleanup: patterns are spawned independently (convoys, coin lines,
  // boosts, props...) so a later pattern could bury an earlier one inside a solid
  // train — coins/boosts/powerups you can never reach, props hidden in a carriage.
  // Remove anything that ended up inside a non-climbable train body.
  function sanitizeSpawns() {
    // Hard rule: nothing (bars, boxes, cones…) inside any train hull
    scrubPropsInsideTrains(1.35);
    var bodies = [];
    var i, j, o, b;
    for (i = 0; i < obstacles.length; i++) {
      o = obstacles[i];
      // ALL trains (solid + climbable) occupy a volume
      if (o && isTrainKind(o.userData.kind)) bodies.push(o);
    }
    if (!bodies.length) return;
    function inside(lane, z, y, pad, maxY) {
      for (var k = 0; k < bodies.length; k++) {
        var bb = bodies[k];
        if ((bb.userData.lane | 0) !== (lane | 0)) continue;
        var bd = trainHalfDepth(bb) * 2;
        var idz = z - bb.position.z;
        if (Math.abs(idz) >= bd * 0.5 + pad && !(idz > 0 && idz < bd * 0.5 + pad + sweepExtra(bb, z))) continue;
        if (y < (bb.userData.roofH || H_ROOF) - maxY) return true;
      }
      return false;
    }
    // props buried in a train (any Z — do not skip near-field)
    for (i = obstacles.length - 1; i >= 0; i--) {
      o = obstacles[i];
      if (!o || isTrainKind(o.userData.kind)) continue;
      var ok = o.userData.kind || '';
      if (!PROP_KINDS_NO_TRAIN[ok]) continue;
      var od = o.userData.depth != null ? o.userData.depth : occDepth(ok);
      for (j = 0; j < bodies.length; j++) {
        b = bodies[j];
        if ((b.userData.lane | 0) !== (o.userData.lane | 0)) continue;
        var sdz = o.position.z - b.position.z;
        if (Math.abs(sdz) < trainHalfDepth(b) + od * 0.5 + 1.1 ||
            (sdz > 0 && sdz < trainHalfDepth(b) + od * 0.5 + 1.1 + sweepExtra(b, o.position.z))) {
          try { propGroup.remove(o); } catch (eS) {}
          try { disposeTree(o); } catch (eSd) {}
          obstacles.splice(i, 1);
          break;
        }
      }
    }
    // coins below roof height inside a body
    for (i = pickups.length - 1; i >= 0; i--) {
      var c = pickups[i];
      if (c.position.z > -12) continue;
      if (inside(c.userData.lane, c.position.z, c.position.y, 0.25, 0.05)) {
        propGroup.remove(c);
        pickups.splice(i, 1);
      }
    }
    // climbable cars: the coin line is longer than the 2.6u ramp, so coins past the
    // ramp ended up sunk inside the car body — lift them onto the roof deck instead
    for (i = 0; i < pickups.length; i++) {
      var pc = pickups[i];
      if (pc.position.z > -12) continue;
      for (j = 0; j < obstacles.length; j++) {
        o = obstacles[j];
        if (!o.userData.roof || (o.userData.lane | 0) !== (pc.userData.lane | 0)) continue;
        var rh = o.userData.roofH || H_ROOF;
        var hf = (o.userData.depth != null ? o.userData.depth : occDepth(o.userData.kind)) * 0.5;
        var lz = pc.position.z - o.position.z;
        if (Math.abs(lz) < hf + 0.2 && lz < hf - (o.userData.rampLen || RAMP_LEN) - 0.2 && pc.position.y < rh - 0.25) {
          pc.position.y = rh + 0.35;
        }
      }
    }
    // a moving (approaching) train would drive through another train in its lane
    for (i = 0; i < bodies.length; i++) {
      b = bodies[i];
      if (!b.userData.approach) continue;
      for (j = 0; j < bodies.length; j++) {
        if (i === j || (bodies[j].userData.lane | 0) !== (b.userData.lane | 0)) continue;
        if (Math.abs(bodies[j].position.z - b.position.z) < 45) { b.userData.approach = 0; break; }
      }
    }
    // moving trains overrun the coins/pads ahead of them in their own lane
    for (i = 0; i < bodies.length; i++) {
      b = bodies[i];
      if (!b.userData.approach) continue;
      var reach = (b.userData.depth || 5) * 0.5 + Math.max(30, sweepExtra(b, -60));
      var bl = b.userData.lane | 0;
      for (j = pickups.length - 1; j >= 0; j--) {
        var qc = pickups[j];
        if ((qc.userData.lane | 0) === bl && qc.position.y < (b.userData.roofH || H_ROOF) - 0.25 &&
            qc.position.z > b.position.z - 1 && qc.position.z < b.position.z + reach && qc.position.z < -12) {
          propGroup.remove(qc);
          pickups.splice(j, 1);
        }
      }
    }
    // boost pads / powerups inside a body
    for (i = boosts.length - 1; i >= 0; i--) {
      if (boosts[i].position.z > -12) continue;
      if (inside(boosts[i].userData.lane, boosts[i].position.z, 0.1, 0.8, 0.25)) {
        propGroup.remove(boosts[i]);
        boosts.splice(i, 1);
      }
    }
    for (i = powerups.length - 1; i >= 0; i--) {
      if (powerups[i].position.z > -12) continue;
      if (inside(powerups[i].userData.lane, powerups[i].position.z, powerups[i].userData.y || 1.1, 0.8, 0.25)) {
        propGroup.remove(powerups[i]);
        powerups.splice(i, 1);
      }
    }
  }

    function togglePause() {
    if (!running || gameOver) return;
    uiSound(paused ? 'pauseOff' : 'pauseOn');
    paused = !paused;
    if (el.pause) {
      el.pause.classList.toggle('hidden', !paused);
      el.pause.style.pointerEvents = paused ? 'auto' : '';
      el.pause.style.zIndex = paused ? '60' : '';
    }
    if (el.touch) el.touch.style.pointerEvents = paused ? 'none' : '';
    if (paused) {
      try { if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume(); } catch (e) {}
      duckGameMusic(true);
      startAmbient('pause');
    } else {
      try { if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume(); } catch (e) {}
      stopAmbient();
      duckGameMusic(false);
      // restore live volumes from updateMusic targets
      if (musicStarted && gainRun) {
        try {
          var now = audioCtx.currentTime;
          gainRun.gain.linearRampToValueAtTime(Math.max(0.0001, volRun), now + 0.25);
          if (gainBoost) gainBoost.gain.linearRampToValueAtTime(Math.max(0.0001, volBoost), now + 0.25);
        } catch (e2) {}
      } else if (!musicStarted) {
        startAmbient('menu');
      }
    }
  }

  function exitToMenu() {
    levelBannerT = 0;
    if (el.levelBanner) { el.levelBanner.classList.remove('show'); el.levelBanner.classList.add('hidden'); }
    refreshMenuLocks();
    paused = false;
    running = false;
    gameOver = false;
    if (el.pause) el.pause.classList.add('hidden');
    el.hud.classList.add('hidden');
    el.touch.classList.add('hidden');
    el.warn.classList.add('hidden');
    if (el.powers) el.powers.classList.add('hidden');
    if (el.meterWrap) el.meterWrap.classList.add('hidden');
    el.over.classList.add('hidden');
    el.title.classList.remove('hidden');
    stopMusic();
    startAmbient('menu');
    document.body.classList.remove('monkey-mode');
    // don't leave the dead run (frozen trains, coins, ragdoll) behind the menu
    while (obstacles.length) propGroup.remove(obstacles.pop());
    while (pickups.length) propGroup.remove(pickups.pop());
    while (boosts.length) propGroup.remove(boosts.pop());
    while (powerups.length) propGroup.remove(powerups.pop());
    clearRagdoll();
    clearMinderFx();
    dying = false;
    if (gleb) {
      gleb.visible = true;
      gleb.scale.set(1, 1, 1);
      gleb.rotation.set(0, 0, 0);
      gleb.position.set(0, 0, 2);
    }
    el.warn.classList.add('hidden');
    document.body.classList.remove('danger-close');
  }

    function onKey(e) {
    if (e.repeat) return;
    // prevent page scroll from arrows/space while playing
    if (running && !paused && (
      e.code === 'ArrowUp' || e.code === 'ArrowDown' || e.code === 'ArrowLeft' || e.code === 'ArrowRight' ||
      e.code === 'Space' || e.code === 'KeyW' || e.code === 'KeyA' || e.code === 'KeyS' || e.code === 'KeyD'
    )) {
      e.preventDefault();
    }
    if (e.code === 'KeyX' || e.code === 'Escape') {
      if (running && !gameOver) togglePause();
      return;
    }
    if (paused) return;
    if (!running) {
      if (e.code === 'Space' || e.code === 'Enter') {
        var overOpen = el.over && !el.over.classList.contains('hidden');
        var titleOpen = el.title && !el.title.classList.contains('hidden');
        if (overOpen) {
          // retry same stage
          startGame(activeStage === 1 ? 1 : (activeStage === 3 ? 2 : 0));
        } else if (titleOpen) {
          // menu: start selected/unlocked default stage 1
          startGame(1);
        }
      }
      return;
    }
    if (keyHeld[e.code]) return;
    keyHeld[e.code] = true;
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') changeLane(-1);
    if (e.code === 'ArrowRight' || e.code === 'KeyD') changeLane(1);
    if (e.code === 'ArrowUp' || e.code === 'Space' || e.code === 'KeyW') jump();
    if (e.code === 'ArrowDown' || e.code === 'KeyS') slide();
    if (e.code === 'KeyE' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') activateMonkey();
  }

function onKeyUp(e) {
    keyHeld[e.code] = false;
  }


  function changeLane(dir) {
    if (dying || gameOver || paused || !running) return;
    var next = Math.max(0, Math.min(2, lane + dir));
    if (next === lane) return;
    // Prevent accidental double-swipes from teleporting through two lanes in
    // one frame, but allow a rapid second input after a very short lock —
    // close to the feel of real swipe controls.
    if (laneInputLock > 0) return;
    laneInputLock = 0.055;
    prevLane = lane;
    lane = next;
    sfxLane();
    // SS scrape: only if train is RIGHT in front in the new lane (not far ahead)
    if (!onRoof && pwr.jet <= 0 && !sliding) {
      for (var si = 0; si < obstacles.length; si++) {
        var so = obstacles[si];
        if (!so || so.userData.taken) continue;
        var sk = so.userData.kind || '';
        if (sk.indexOf('train') !== 0) continue;
        if ((so.userData.lane | 0) !== next) continue;
        // skip climbable if we can board
        if (so.userData.roof) continue;
        var dzTrain = so.position.z - gleb.position.z;
        var halfT = (so.userData.depth || 4) * 0.5;
        // only body overlap or ≤1.1 units ahead — was halfT+3.2 (ghost slows)
        if (dzTrain < halfT + 1.1 && dzTrain > -halfT * 0.4) {
          laneSlowT = Math.max(laneSlowT, 0.32);
          gap = Math.max(GAP_MIN_CATCH + 1.2, gap - 2.0);
          if (typeof shake !== 'undefined') shake = Math.max(shake || 0, 0.12);
          if (!playSample('bump', 0.7) && typeof sfxTone === 'function') {
            try { sfxTone(140, 0.08, { type: 'square', slideTo: 70, gain: 0.05 }); } catch (e) {}
          }
          break;
        }
      }
    }
    actionStreak = Math.min(12, actionStreak + 1);
    actionStreakT = 1.8;
    laneSwitchStreak = Math.min(6, laneSwitchStreak + 1);
    lastLaneSwitchT = 1.15;
    // Pull most of the way immediately, then let the regular lerp finish it.
    // lane glide is handled in the main update lerp only (no hard snap)
    beatBonusCheck();
    if (laneSwitchStreak >= 2 && nearMissCd <= 0) {
      score += 8 * Math.max(1, Math.floor(combo));
      combo = Math.min(9, combo + 0.08);
    }
  }

  function doJump() {
    if (sliding) {
      sliding = false;
      slideT = 0;
    }
    var jv = JUMP_V;
    if (pwr.jump > 0) jv *= JUMP_PWR_MULT;
    if (pwr.jet > 0) jv *= JET_JUMP_MULT;
    vy = jv;
    y = Math.max(y, 0.02);
    _runState.airT = 0;
    _runState.flip = pwr.jump > 0;   // super-jump -> somersault
    roofHop = onRoof || roofContact || sinceRoof < 0.2 || y > H_ROOF * 0.8;
    wasAirborne = true;
    if (onRoof) roofGrace = Math.max(roofGrace, 0.55);
    onRoof = false;
    coyoteT = 0;
    jumpBufferT = 0;
    sfxJump();
    actionStreak = Math.min(12, actionStreak + 1);
    actionStreakT = 1.8;
    beatBonusCheck();
  }

  function jump() {
    if (pwr.jet > 0) return; // flying — no hop
    if (dying || gameOver || paused) return;
    // cancel ground slide into jump (SS: leave roll with up)
    if (sliding && y <= 0.4) {
      doJump();
      return;
    }
    var grounded = (y <= 0.14 || onRoof || coyoteT > 0) && !sliding;
    if (grounded) doJump();
    else jumpBufferT = 0.18; // early press buffer (covers short rolls)
  }

  function slide() {
    if (pwr.jet > 0 || dying || gameOver || paused) return;
    // Subway Surfers jump-cancel: down in air = fast drop + roll
    if (onRoof && vy <= 0.4) {
      sliding = true;
      slideT = SLIDE_T;
      sfxSlide();
      actionStreak = Math.min(12, actionStreak + 1);
      actionStreakT = 1.8;
      beatBonusCheck();
      return;
    }
    if (y > 0.45 || vy > 0.4) {
      sliding = true;
      slideT = SLIDE_T;
      vy = Math.min(vy, -14);
      if (onRoof && y > H_ROOF + 0.15) {
        onRoof = false;
        roofGrace = 0;
      }
      sfxSlide();
      actionStreak = Math.min(12, actionStreak + 1);
      actionStreakT = 1.8;
      beatBonusCheck();
      return;
    }
    sliding = true;
    slideT = SLIDE_T;
    vy = Math.min(vy, 0);
    y = Math.min(y, 0.2);
    sfxSlide();
    actionStreak = Math.min(12, actionStreak + 1);
    actionStreakT = 1.8;
    beatBonusCheck();
  }

  function setupTouch() {
    var x0 = 0, y0 = 0, fired = false;
    var zone = el.touch;
    if (!zone) return;
    function swipe(tch) {
      var dx = tch.clientX - x0;
      var dy = tch.clientY - y0;
      var adx = Math.abs(dx), ady = Math.abs(dy);
      if (Math.max(adx, ady) < 24) return false;
      if (adx > ady) changeLane(dx > 0 ? 1 : -1);
      else if (dy < 0) jump();
      else slide();
      return true;
    }
    zone.addEventListener('touchstart', function (e) {
      var t = e.changedTouches[0];
      x0 = t.clientX;
      y0 = t.clientY;
      fired = false;
    }, { passive: true });
    // Fire the moment the finger has travelled far enough (like Subway Surfers)
    // instead of waiting for it to lift — swipes felt ~100ms late.
    zone.addEventListener('touchmove', function (e) {
      if (fired || !running || paused || dying || gameOver) return;
      if (swipe(e.changedTouches[0])) fired = true;
    }, { passive: true });
    zone.addEventListener('touchend', function (e) {
      if (fired || !running || paused || dying || gameOver) return;
      swipe(e.changedTouches[0]);
    }, { passive: true });
  }

  // Shared height rule for roof-type obstacles (trainRoof / roofBridge):
  // one function, used by BOTH collide() and tryBoardRoof(), so there is
  // no gap between "high enough to not crash" and "high enough to land".
  // Previously tryBoardRoof used a flat 0.55 threshold while collide()
  // used a separate power-aware formula — with jump/jet active, collide()
  // let you through at a lower height than tryBoardRoof required to land
  // on, so the player would fly straight through the solid mesh: no
  // crash, no landing, just clipping through it.
  // Subway Surfers rule: a ramp-less train can only be topped while roof-running (incl. jumps
  // that started on a roof), with the super-jump power-up, or with the jetpack.
  function canTopLand() { return onRoof || roofHop || roofGrace > 0.05 || pwr.jump > 0 || pwr.jet > 0; }
  function rampChained(o) {
    var ln = o.userData.lane | 0, front = o.position.z + (o.userData.depth || 5) * 0.5;
    for (var k = 0; k < obstacles.length; k++) {
      var q = obstacles[k];
      if (!q.userData.roof || (q.userData.lane | 0) !== ln) continue;
      var qBack = q.position.z - (q.userData.depth || 5) * 0.5;
      if (qBack > front - 1.0 && qBack < front + 1.2) return true;   // wide: obstacles move one by one inside a frame
    }
    return false;
  }
  function roofSupportY(o) {
    if (!o) return null;
    var ud = o.userData;
    var roofH = ud.roofH || H_ROOF;
    // Climbable cars always; solid tops only during an active roof-run (not a high jump from ground)
    // feet above the deck (this frame or the last one: fast falls must not tunnel through)
    var yTop = Math.max(y, yPrevFrame);
    var solidTop = ud.solidRoof && (canTopLand() || rampChained(o)) && yTop >= roofH - (roofHop ? 0.5 : 0.2) && y <= roofH + 0.55 && (vy <= 0.5 || onRoof);
    if (!ud.roof && !solidTop) return null;
    // where the feet actually are (not the lane you just pressed towards)
    if (Math.abs(laneX - LANES[ud.lane]) > 1.15) return null;
    var depth = ud.depth || 5;
    var half = depth * 0.5;
    // Climbable ramps use rampLen; solid tops have no ramp
    var rampLen = ud.roof ? (ud.rampLen || RAMP_LEN) : 0;
    var localZ = gleb.position.z - o.position.z;
    // Tight bounds — no giant invisible pads between distant cars
    if (localZ > half + 0.9 || localZ < -half - 0.1) return null;
    // a ramp car's deck can't be reached from the ground beside it: only via the ramp
    if (ud.roof && localZ < half - rampLen - 0.15 && Math.max(y, yPrevFrame) < roofH - 0.45 && !onRoof &&
        Math.abs(laneX - LANES[ud.lane]) > 0.3) return null;   // only when arriving from the side
    if (rampLen > 0 && localZ >= half - rampLen - 0.15 && localZ <= half + 0.9) {
      var tt = (half - localZ) / rampLen;
      if (tt < 0) tt = 0;
      if (tt > 1) tt = 1;
      return Math.min(roofH, Math.max(0.02, tt * roofH));
    }
    // On the flat deck only
    if (localZ <= half + 0.35 && localZ >= -half - 0.06) return roofH;
    return null;
  }


  // Functional ladder access. It is intentionally forgiving: if the player
  // is on the same lane, grounded, and reaches either visible ladder, the
  // game mounts them to the roof instead of routing through the solid-body
  // crash check. This makes the visual affordance truthful.
  function ladderProgress(o) {
    if (!o.userData.roof || o.userData.ladderFrontZ == null) return -1;
    var localZ = gleb.position.z - o.position.z;
    var candidates = [o.userData.ladderFrontZ, o.userData.ladderBackZ];
    var best = Infinity;
    for (var li = 0; li < candidates.length; li++) {
      if (candidates[li] == null) continue;
      best = Math.min(best, Math.abs(localZ - candidates[li]));
    }
    return best <= (o.userData.ladderHalfZ || 0.72) ? best : -1;
  }

  // Local Z: player relative to obstacle center. Leading edge (hits you first) = +half.
  function rampProgress(o) {
    if (!o.userData.roof || !o.userData.rampLen) return -1;
    var depth = o.userData.depth || 5;
    var half = depth * 0.5;
    var rampLen = o.userData.rampLen;
    var localZ = gleb.position.z - o.position.z;
    // Start boarding slightly before the visible ramp reaches the player's
    // feet. The obstacle sweep has to look ahead by roughly the player's
    // body depth; without this lead-in the collision test can kill the player
    // while they are visibly standing just in front of the stairs.
    if (localZ > half + 0.7) return -1;
    if (localZ < half - rampLen - 0.25) return -1;
    var t = (half - localZ) / rampLen;
    if (t < 0) t = 0;
    if (t > 1) t = 1;
    return t;
  }

  // A forgiving boarding window around the foot of the stairs/ramp. This is
  // intentionally separate from ladderProgress(): the visible staircase is
  // centered on the lane and should be usable even when the exact side ladder
  // mesh is not under the character's feet.
  // Front entry is the primary climb route. Keep it independent from the
  // decorative ladder meshes so geometry changes can never make a climbable
  // train lethal again.
  function applyRampRide(o) {
    var t = rampProgress(o);
    if (t < 0) return false;
    var roofH = o.userData.roofH || H_ROOF;
    y = t * roofH;
    vy = 0;
    sliding = false;
    if (t >= 0.85) {
      onRoof = true;
      roofGrace = 0.55;
      y = roofH;
    }
    return true;
  }

  function isFrontalObstacle(o) {
    // Solid trains: any overlap in-lane is a body hit (SS kills on train sides too
    // when you're fully committed to the lane). Side-bump only for soft props.
    if (o && o.userData && (o.userData.solidRoof || ((o.userData.kind || '').indexOf('train') === 0 && !o.userData.roof))) {
      // frontal only if we ran into its leading face; brushing its flank mid-lane-change is a bump
      var hd = (o.userData.depth || 5) * 0.5;
      var lz = gleb.position.z - o.position.z;
      var changing = Math.abs(laneX - LANES[o.userData.lane | 0]) > 0.25;
      return !(changing && lz < hd - 0.9);
    }
    var depth = (o.userData && o.userData.depth != null)
      ? o.userData.depth
      : (occDepth(o.userData && o.userData.kind) || 1.2);
    var half = Math.max(0.4, depth * 0.5);
    var localZ = gleb.position.z - o.position.z;
    // past the rear third → side clip, not a lethal face-plant
    return localZ > -half * 0.65;
  }

  function sideBumpFrom(o) {
    // Only real train side-scrapes — not props (caused invisible slowdowns)
    var k = (o && o.userData && o.userData.kind) || '';
    if (k.indexOf('train') !== 0) return;
    if (onRoof || pwr.jet > 0 || monkeyTimer > 0) return;
    boostTimer = 0;
    laneSlowT = Math.max(laneSlowT, 0.28);
    // stumbling against a train lets the chaser catch up (Subway-style), never an instant catch
    gap = Math.max(GAP_MIN_CATCH + 1.2, gap - 2.6);
    if (typeof shake !== 'undefined') shake = Math.max(shake || 0, 0.15);
    if (!playSample('bump', 0.75) && typeof sfxTone === 'function') {
      try { sfxTone(180, 0.06, { type: 'square', slideTo: 90, gain: 0.05 }); } catch (e) {}
    }
    if (o.userData && typeof o.userData.lane === 'number') {
      var obs = o.userData.lane;
      if (lane === obs) {
        // bounce back to the side we actually came from (never through the train)
        var fromLeft = laneX < LANES[obs] - 0.05 ? true : (laneX > LANES[obs] + 0.05 ? false : prevLane < obs);
        lane = Math.max(0, Math.min(2, fromLeft ? obs - 1 : obs + 1));
      }
    } else if (typeof prevLane === 'number') {
      lane = prevLane;
    }
    invuln = Math.max(invuln, 0.18);
  }

  function collide(o) {
    var k = o && o.userData ? o.userData.kind : '';
    var known = k === 'box' || k === 'barrier' || k === 'cone' || k === 'low' ||
      k === 'fence' || k === 'high' || k === 'pillar' || k === 'bush' || k === 'curb' ||
      k === 'train' || k === 'trainLong' || k === 'trainMega' ||
      k === 'trainRoof' || k === 'trainRoofLong' || k === 'trainRoofMega';
    if (!known) return false;
    // Climbable cars are never a "body hit" — ramp/roof support handles them
    if (o.userData.roof) return false;

    if (o.userData.solidRoof) {
      var rh = o.userData.roofH || H_ROOF;
      var feet = Math.max(y, yPrevFrame);
      // Feet at / above the deck: that's standing on (or flying over) the roof, never a body hit.
      // This used to require an active roof-run, so a high JUMP-power hop onto a train,
      // or any jump while roof-running (y > deck+0.55), counted as a crash.
      if ((feet >= rh - 0.2 && (canTopLand() || rampChained(o))) || (roofHop && feet >= rh - 0.5 && vy <= 2)) {
        if (feet < rh - 0.2) { y = rh + 0.08; vy = 0; onRoof = true; roofContact = true; return false; }
        // only settle when actually touching the deck (no mid-air teleport onto the roof)
        var lzC = gleb.position.z - o.position.z, hdC = (o.userData.depth || 5) * 0.5;
        if (vy <= 0 && y <= rh + 0.12 && lzC <= hdC + 0.35 && lzC >= -hdC - 0.06) {
          y = rh + 0.08; vy = 0; onRoof = true; roofGrace = Math.max(roofGrace, 0.02); roofContact = true;
        }
        return false;
      }
      // back-to-back cars (a seam of a few cm): keep the roof-run, it is one continuous deck
      if (sinceRoof < 0.06 && y >= rh - 0.45) {
        y = rh + 0.08; vy = 0; onRoof = true; roofGrace = Math.max(roofGrace, 0.02); roofContact = true;
        return false;
      }
      return true;
    }

    // Ground props never hit a player who is actually roof-running.
    // Do NOT use raw y-height: normal jump peaks above H_ROOF-0.25 and that
    // used to make every prop phase-through mid-air / on the ground after a hop.
    if (onRoof || roofGrace > 0.05 || roofContact) return false;

    // Overhead bar / fence: slide under OR jump clear of the bar top
    if (o.userData.slideOk || o.userData.lowOnly) {
      if (sliding) return false;
      var barTop = (o.userData.h || H_BAR) * 0.92; // slightly under visual top
      if (pwr.jump > 0) barTop *= 0.85;
      // clear if feet above bar, or rising through the clear arc
      if (y > barTop) return false;
      if (vy > 3 && y > barTop * 0.7) return false;
      return true;
    }

    // Jumpable props (box, cone, pillar, bush, curb, low…)
    if (o.userData.jumpOk) {
      var h = o.userData.h || 1.0;
      // feet must clear ~40% of prop height (was 55% — felt sticky)
      var thr = h * (pwr.jump > 0 ? 0.28 : 0.40);
      if (y > thr) return false;
      if (vy > 4 && y > thr * 0.65) return false; // rising jump arc
      return true;
    }

    // Fallback solid
    return true;
  }

  // Height of the ramp's walkable surface at a given local-Z offset from
  // the obstacle's own center. Returns null when localZ is off the ramp
  // (i.e. not currently over the sloped section at all).
  function tryBoardRoof(o) {
    var can = o.userData.roof || (o.userData.solidRoof && (onRoof || roofGrace > 0.1));
    if (!can) return false;
    if (o.userData.roof && applyRampRide(o)) return true;
    var roofH = o.userData.roofH || H_ROOF;
    var depth = o.userData.depth || 5;
    var half = depth * 0.5;
    var localZ = gleb.position.z - o.position.z;
    // only board when near deck height (no sky platforms)
    if (Math.abs(localZ) <= half + 0.4 && y >= roofH * 0.75 && y <= roofH + 0.35) {
      onRoof = true;
      roofGrace = 0.5;
      y = roofH;
      vy = 0;
      return true;
    }
    return false;
  }

  function levelFromScore(s) {
    return 1 + Math.floor(Math.max(0, s) / LEVEL_SCORE);
  }
  // localStorage reads are synchronous (slow on phones) and this runs from the
  // per-frame HUD update, so keep a 1-second in-memory copy.
  var _unlockVal = 1, _unlockAt = -1e9;
  function getUnlocks() {
    var nowT = performance.now();
    if (nowT - _unlockAt < 1000) return _unlockVal;
    _unlockAt = nowT;
    try {
      var raw = localStorage.getItem(LS_UNLOCK);
      var n = raw ? parseInt(raw, 10) : 1;
      _unlockVal = isNaN(n) ? 1 : Math.max(1, Math.min(3, n));
    } catch (e) { _unlockVal = 1; }
    return _unlockVal;
  }
  function isUnlocked(stage) {
    return getUnlocks() >= stage;
  }
  function unlockStage(stage) {
    var cur = getUnlocks();
    if (stage <= cur) return;
    try { localStorage.setItem(LS_UNLOCK, String(stage)); } catch (e) {}
    _unlockAt = -1e9;
    if (stage === 3) {
      if (el.levelBannerText) el.levelBannerText.textContent = 'ТАЙНА ОТКРЫТА';
      if (el.levelBannerSub) el.levelBannerSub.textContent = 'ЗАГЛЯНИ В МЕНЮ';
      playSample('beatPerfect', 0.8);
      if (el.levelBanner) {
        el.levelBanner.classList.remove('hidden');
        el.levelBanner.classList.add('show');
        levelBannerT = 2.4;
      }
      refreshMenuLocks();
      return;
    }
    showLevelBanner(stage, true);
    playSample('beatPerfect', 0.8);
  }
  function isArchiveSealed() {
    try { return localStorage.getItem(LS_SEALED) === '1'; } catch (e) { return false; }
  }
  var _sealedArmed = false;
  function armSealedSound() {
    if (_sealedArmed) return;
    _sealedArmed = true;
    function go() {
      window.removeEventListener('pointerdown', go, true);
      window.removeEventListener('keydown', go, true);
      ensureAudioCtx();
      if (!audioCtx) return;
      try { audioCtx.resume(); } catch (e) {}
      loadSfxPack();
      var tries = 0;
      (function wait() {
        if (pickSfx('sealedError') || tries++ > 40) {
          playSample('sealedError', 0.9);
          setTimeout(function () { setLoop('sealedHum', 0.35); }, 900);
          return;
        }
        setTimeout(wait, 100);
      })();
    }
    window.addEventListener('pointerdown', go, true);
    window.addEventListener('keydown', go, true);
  }
  function sealForever() {
    try { localStorage.setItem(LS_SEALED, '1'); } catch (e) {}
    running = false;
    paused = false;
    gameOver = true;
    try { stopMusic(); } catch (e2) {}
    try { stopAmbient(); } catch (eAmb) {}
    try { billAudioStop(0.05); } catch (eBa) {}
    document.body.classList.add('game-sealed');
    armSealedSound();
    var br = document.getElementById('broken');
    if (br) {
      br.classList.remove('hidden');
      br.setAttribute('aria-hidden', 'false');
    }
    var title = document.getElementById('title');
    if (title) title.classList.add('hidden');
    var hud = document.getElementById('hud');
    if (hud) hud.classList.add('hidden');
    var over = document.getElementById('over');
    if (over) over.classList.add('hidden');
    var pause = document.getElementById('pause');
    if (pause) pause.classList.add('hidden');
    var bill = document.getElementById('billScene');
    if (bill) bill.classList.add('hidden');
  }
  function refreshMenuLocks() {
    if (isArchiveSealed()) { sealForever(); return; }
    var u = getUnlocks();
    if (el.btnStart150) {
      el.btnStart150.disabled = u < 2;
      el.btnStart150.textContent = u < 2 ? 'УРОВЕНЬ 2 · ЗАКРЫТ (12k)' : 'УРОВЕНЬ 2 · 150 BPM ↗';
      el.btnStart150.classList.toggle('locked', u < 2);
    }
    if (el.btnSecret) {
      var ready = u >= 3;
      el.btnSecret.classList.toggle('hidden', !ready);
      el.btnSecret.disabled = !ready;
      el.btnSecret.setAttribute('aria-hidden', ready ? 'false' : 'true');
    }
  }

  function showLevelBanner(lv, unlocked) {
    if (!el.levelBanner) return;
    var set130 = (lv <= 1);
    if (el.levelBannerText) el.levelBannerText.textContent = unlocked ? 'УРОВЕНЬ ' + lv + ' ОТКРЫТ' : 'УРОВЕНЬ ' + lv;
    if (el.levelBannerSub) {
      el.levelBannerSub.textContent = unlocked ? 'ДОСТУПЕН В МЕНЮ' : (set130 ? '130 BPM · НОВЫЙ РИТМ' : '150 BPM · КЛАССИКА');
    }
    el.levelBanner.classList.remove('hidden');
    el.levelBanner.classList.add('show');
    levelBannerT = 2.2;
  }

  function updateHud() {
    // DOM is only touched when a displayed value really changes
    var sc = Math.floor(score);
    if (sc !== _hudCache.score) { _hudCache.score = sc; el.score.textContent = String(sc); }
    var cb = Math.floor(combo);
    if (el.combo && cb !== _hudCache.combo) { _hudCache.combo = cb; el.combo.textContent = 'x' + cb; }
    var ds = Math.floor(dist);
    if (ds !== _hudCache.dist) { _hudCache.dist = ds; el.dist.textContent = ds + 'm'; }

    // Stage stays fixed for the whole run (track/BPM never switches mid-run).
    if (el.levelNum && _hudCache.stage !== activeStage) {
      _hudCache.stage = activeStage;
      el.levelNum.textContent = String(activeStage);
    }
    if (el.levelProg) {
      // progress toward unlock challenge on stage 1
      var w;
      if (activeStage === 1 && !isUnlocked(2)) {
        w = Math.round(Math.max(0, Math.min(100, (score / UNLOCK_SCORE_2) * 100)) * 2) / 2 + '%';
        if (score >= UNLOCK_SCORE_2) unlockStage(2);
      } else if (activeStage === 2 && !isUnlocked(3)) {
        w = Math.round(Math.max(0, Math.min(100, (score / UNLOCK_SCORE_SECRET) * 100)) * 2) / 2 + '%';
        if (score >= UNLOCK_SCORE_SECRET) unlockStage(3);
      } else {
        w = '100%';
      }
      if (w !== _hudCache.prog) { _hudCache.prog = w; el.levelProg.style.width = w; }
    }
  }

  var menuSkip = false;
  var _coinGeo = null, _coinMat = null;
  var _tipPos = null;
  var _closeCallPrev = null;
  function update(dt) {
    dt = Math.min(dt, 0.05);
    if (paused) {
      // keep the frozen frame on screen behind the pause window (cheap at 240p)
      if (renderer && scene && camera && (update._pf = (update._pf || 0) + 1) % 3 === 0) renderer.render(scene, camera);
      return;
    }
    if (dying) {
      updateRagdoll(dt);
      if (renderer && scene && camera) renderer.render(scene, camera);
      return;
    }
    if (!running) {
      if (billRenderer) return;   // secret cutscene owns the GPU
      if (_prewarm.length) runPrewarm(6);
      // menu / game-over backdrop: nothing fast moves, 30 fps is plenty (saves battery + heat)
      menuSkip = !menuSkip;
      if (menuSkip) return;
      var t = performance.now() * 0.001;
      if (gleb && gleb.visible && !gameOver) { gleb.position.set(0, 0, 2); poseRunner(0.033, true); }
      camera.position.x = Math.sin(t * 0.4) * 0.3;
      camera.position.y = 5.2 + Math.sin(t * 0.5) * 0.1;
      camera.lookAt(0, 1.2, -4);
      renderer.render(scene, camera);
      return;
    }

    // Scroll visual environment toward the player like a true endless runner.
    // Obstacles and side-scene modules share the same world speed.
    var sceneDz = speed * dt;
    if (laneInputLock > 0) laneInputLock = Math.max(0, laneInputLock - dt);
    if (lastLaneSwitchT > 0) lastLaneSwitchT = Math.max(0, lastLaneSwitchT - dt);
    if (lastLaneSwitchT <= 0) laneSwitchStreak = 0;
    for (var ssi = 0; ssi < sceneryPieces.length; ssi++) {
      var scp = sceneryPieces[ssi];
      if (!scp || !scp.parent) continue;
      if (scp.userData && scp.userData.segmentedScenery) {
        // Some art passes are intentionally authored as a collection of many
        // props inside one parent group. Moving/wrapping that parent made the
        // entire background pop out at once. Recycle top-level props instead,
        // preserving continuous side scenery and wall lamps.
        for (var sci = 0; sci < scp.children.length; sci++) {
          var child = scp.children[sci];
          if (!child) continue;
          child.position.z += sceneDz;
          if (child.position.z > 20) child.position.z -= 216;
        }
      } else {
        scp.position.z += sceneDz;
        if (scp.position.z > 20) {
          scp.position.z -= (scp.userData && scp.userData.wrapPeriod) || 216;
          if (scp.userData.onWrap) scp.userData.onWrap.call(scp);
        }
      }
    }

    // boost / power timers in real time; world runs in music time
    if (boostTimer > 0) boostTimer -= dt;
    var pKeys = ['magnet', 'x2', 'board', 'jump', 'jet'];
    var pChanged = false;
    for (var pi = 0; pi < pKeys.length; pi++) {
      var pk = pKeys[pi];
      if (pwr[pk] > 0) {
        pwr[pk] -= dt;
        if (pwr[pk] <= 0) {
          pwr[pk] = 0; pChanged = true; if (pk === 'board') boardHits = 0;
          if (pk === 'jet') {
            // Jet ran out: fall is safe. Previously, expiring above a train meant y > roof+0.55,
            // collide() treated that as a body hit and the run ended mid-air.
            invuln = Math.max(invuln, 1.0);
            for (var jo = 0; jo < obstacles.length; jo++) {
              var jt = obstacles[jo];
              if (!jt || !(jt.userData.solidRoof || jt.userData.roof)) continue;
              if (!inLaneX(jt.userData.lane, laneX)) continue;
              var jhalf = (jt.userData.depth || 5) * 0.5;
              if (Math.abs(gleb.position.z - jt.position.z) < jhalf + 0.3) {
                roofGrace = 0.6; vy = 0;   // fall onto the roof with gravity (no instant snap down)
                break;
              }
            }
          }
        }
        else pChanged = true;
      }
    }
    if (pChanged) {
      var sig = '';
      for (var psi = 0; psi < pKeys.length; psi++) sig += pwr[pKeys[psi]] > 0.05 ? Math.ceil(pwr[pKeys[psi]]) + ',' : '-,';
      if (sig !== _powSig) { _powSig = sig; renderPowers(); }
    }
    // combo decays slowly without pickups (SS multiplier pressure)
    if (combo > 1) {
      combo = Math.max(1, combo - dt * 0.12);
    }
    if (actionStreakT > 0) {
      actionStreakT -= dt;
      if (actionStreakT <= 0) actionStreak = 0;
    }
    // monkey duration + meter drains smoothly with remaining time
    if (monkeyTimer > 0) {
      monkeyTimer -= dt;
      if (monkeyTimer <= 0) {
        monkeyTimer = 0;
        coinMeter = 0;
        monkeyCooldown = MONKEY_CD;
        invuln = Math.max(0, Math.min(invuln, 0.4));
        document.body.classList.remove('monkey-mode');
      } else {
        coinMeter = (monkeyTimer / MONKEY_DUR) * METER_MAX;
      }
      updateMeterUI();
    } else if (monkeyCooldown > 0) {
      monkeyCooldown -= dt;
      if (monkeyCooldown < 0) monkeyCooldown = 0;
      updateMeterUI();
    } else {
      updateMeterUI();
    }
    // musicRate < 1 when Buddy warps the track — whole run slows with it
    // world time follows musicRate → boost speeds run without breaking the metronome
    var rate = (musicStarted && musicRate > 0) ? musicRate : 1;
    var gdt = dt * rate; // gameplay delta (shared by world, anim, spawns)
    // SS-like ramp: gentle early, then climb, soft cap (boosts still spike)
    // strong first seconds, then SS-like climb
    // BPM-aware: 130 = baseline, 150 ≈ +12% world speed (spawn spacing already uses BEAT)
    var bpmScale = BPM / BPM_CHILL; // 1.0 @130, ~1.154 @150
    // Rhythm-locked units/sec. Boost/monkey accelerate via musicRate → gdt → beatClock
    // so scroll, BPM, metronome and spawns stay in lockstep (hear full boost track on-beat).
    var baseSpeed = (musicSet === 1 ? 18.8 : 21.6);
    // gentle difficulty ramp: up to +20% over the first ~3000 m (speed used to stay flat forever)
    speed = baseSpeed * (1 + Math.min(0.2, dist / 15000));
    if (laneSlowT > 0) {
      laneSlowT -= gdt;
      speed *= 0.78; // mild scrape — was 0.52 (felt like random freeze)
    }
    if (pwr.jet > 0) { speed *= 1.12; invuln = Math.max(invuln, 0.12); }
    if (monkeyTimer > 0) {
      invuln = Math.max(invuln, 0.2);
    }
    dist += speed * gdt;
    // light distance score (SS always ticks score while moving)
    score += speed * gdt * 0.35 * (pwr.x2 > 0 ? 2 : 1);
    distSinceBoostSpawn += speed * gdt;

    // metronome in the same slowed timebase as the track
    var prevBeat = beatClock;
    beatClock += gdt;
    if (beatFxTimer > 0) {
      beatFxTimer -= dt;
      if (beatFxTimer <= 0 && el.beatFx) el.beatFx.classList.remove('show');
    }
    // quarter-note pulse for feel
    var qPrev = Math.floor(prevBeat / BEAT);
    var qNext = Math.floor(beatClock / BEAT);
    if (qNext > qPrev && scene && scene.userData.chaseLight) {
      scene.userData.chaseLight.intensity = 0.55 + threat * 1.5 + 0.35;
      for (var li = 0; li < laneLines.length; li++) {
        laneLines[li].material.emissiveIntensity = 0.45;
      }
    }
    for (var li2 = 0; li2 < laneLines.length; li2++) {
      laneLines[li2].material.emissiveIntensity = Math.max(0.12, laneLines[li2].material.emissiveIntensity - gdt * 1.2);
    }

    // Buddy pressure: mild, scales slowly. Boost clearly helps but is not the only survival tool.
    if (boostTimer > 0) {
      gap = Math.min(GAP_MAX, gap + 4.2 * gdt);
    } else {
      // Soft chase: SS has no pursuer — Buddy is flavor, not main killer until late
      var closeRate = 0.025 + Math.min(0.16, dist * 0.00022);
      if (dist < 200) closeRate *= 0.35;
      if (gap < 6) closeRate *= 0.45;
      if (pwr.jet > 0 || pwr.board > 0 || boostTimer > 0 || monkeyTimer > 0) closeRate *= 0.25;
      gap -= closeRate * gdt;
    }
    if (gap < GAP_MIN_CATCH && monkeyTimer <= 0) {
      endGame('caught');
      return;
    }
    if (monkeyTimer > 0 && gap < 4) gap = 4;
    threat = 1 - Math.max(0, Math.min(1, (gap - GAP_MIN_CATCH) / (GAP_MAX - GAP_MIN_CATCH)));
    updateMusic(dt);

    yPrevFrame = y;
    sinceRoof = onRoof ? 0 : sinceRoof + gdt;
    var targetX = LANES[lane];
    laneX += (targetX - laneX) * Math.min(1, LANE_LERP * gdt);

    if (onRoof && vy <= 0 && roofJumpLock <= 0) {
      // stand on deck surface (slightly above mesh)
      var deckY = H_ROOF + 0.08;
      if (y > deckY + 0.2) {
        y = Math.max(deckY, y + GRAVITY * gdt * 0.8);
        if (y <= deckY + 0.05) { y = deckY; vy = 0; }
      } else {
        y = deckY;
        vy = 0;
      }
    } else if (pwr.jet > 0) {
      // SS jet: locked high flight — over trains/boxes, not magnet gameplay
      var cruise = 2.85;
      // still climbing from launch
      if (y < cruise - 0.15) {
        vy = Math.max(vy, 6);
        vy += -GRAVITY * 0.15 * gdt; // anti-gravity climb assist
        y += vy * gdt;
        if (y > cruise) { y = cruise; vy = 0; }
      } else {
        y = cruise + Math.sin(performance.now() * 0.012) * 0.06;
        vy = 0;
      }
      onRoof = false;
      sliding = false;
      invuln = Math.max(invuln, 0.15);
    } else if (y > 0 || vy > 0) {
      vy += GRAVITY * gdt;
      y += vy * gdt;
      if (y <= 0) {
        if (wasAirborne) { sfxLand(); fxBurst(laneX, 0.06, 2, 0x9aa4b4, 7, 2.2); }
        y = 0; vy = 0; onRoof = false;
        wasAirborne = false;
        roofHop = false;
      } else {
        wasAirborne = true;
      }
    } else {
      onRoof = false;
    }
    if (sliding) {
      slideT -= gdt;
      if (slideT <= 0) sliding = false;
    }
    // coyote time
    if (y <= 0.14 || onRoof) coyoteT = 0.1;
    else if (coyoteT > 0) coyoteT -= gdt;
    if (jumpBufferT > 0) {
      jumpBufferT -= gdt;
      if (jumpBufferT > 0 && (y <= 0.14 || onRoof || coyoteT > 0) && pwr.jet <= 0) {
        if (!sliding || slideT < 0.12) doJump();
      }
    }
    if (invuln > 0) invuln = Math.min(invuln, 4.0) - gdt;
    if (invuln < 0) invuln = 0;
    if (beatBonusCd > 0) beatBonusCd -= gdt;
    if (nearMissCd > 0) nearMissCd -= gdt;

    gleb.position.x = laneX;
    // hoverboard: visible board + slight float when active (SS board read)
    var boardActive = pwr.board > 0 && boardHits > 0;
    var boardFloat = (boardActive && y < 0.08) ? 0.22 : 0;
    // monkey ball: enough lift so X-spin around feet doesn't sink through floor
    var ballLift = 0;
    if (monkeyTimer > 0 && !dying) {
      ballLift = 0;   // rampage is a ground gallop now (poseRunner), not a floating ball
    }
    gleb.position.y = y + boardFloat + ballLift;
    updatePowerAnims(gdt, boardActive);
    if (gleb.userData.board) {
      gleb.userData.board.visible = boardActive;
      if (boardActive) {
        gleb.userData.board.rotation.z = Math.sin(performance.now() * 0.006) * 0.06;
        gleb.userData.board.position.y = -0.06 + Math.sin(performance.now() * 0.004) * 0.015;
      }
    }
    gleb.position.z = 2;
    if (pwr.jet > 0 && gleb.userData.torso) {
      gleb.userData.torso.rotation.x = -0.35;
    }
    var legPhase = dist * 0.45;
    // running animation plays whenever feet are actually planted: on the
    // ground OR standing on a roof car (not mid-jump, vy ~ 0 either way).
    // Previously this only checked y < 0.05, which is never true on a roof
    // (y sits at H_ROOF there), so the character stood frozen while "running".
    var onGroundAnim = (y < 0.05 || (onRoof && vy <= 0.01));
    var boardSkating = pwr.board > 0 && boardHits > 0;
    var runCycle = onGroundAnim && !sliding && monkeyTimer <= 0 && !dying && !boardSkating;
    var jumping = !onGroundAnim && !sliding && monkeyTimer <= 0 && !dying;
    if (runCycle) {
      var stepPh = Math.floor(legPhase / Math.PI);
      if (stepPh !== _lastStepPh) { _lastStepPh = stepPh; playSample(gleb.userData.isMinder && pickSfx('stepMinder') ? 'stepMinder' : 'step', onRoof ? 0.12 : 0.09, onRoof ? 1.3 : 1); }
    }
    // Minder has its own limb / booty / monkey animation set
    if (gleb.userData && gleb.userData.isMinder) {
      animateMinder(gdt, dt, runCycle, jumping, sliding, legPhase);
    } else if (gleb.userData.legs) {
      if (monkeyTimer > 0 && !dying) {
        // pose finalized in ouroboros block
        gleb.userData.legs[0].rotation.x = -2.55;
        gleb.userData.legs[1].rotation.x = -2.55;
      } else if (runCycle) {
        gleb.userData.legs[0].rotation.x = Math.sin(legPhase) * 0.62;
        gleb.userData.legs[1].rotation.x = Math.sin(legPhase + Math.PI) * 0.62;
      } else if (sliding) {
        gleb.userData.legs[0].rotation.x = 0.8;
        gleb.userData.legs[1].rotation.x = 0.9;
      } else if (jumping) {
        gleb.userData.legs[0].rotation.x = -0.75;
        gleb.userData.legs[1].rotation.x = -0.6;
      } else {
        gleb.userData.legs[0].rotation.x = 0.2;
        gleb.userData.legs[1].rotation.x = 0.2;
      }
    }
    if (gleb.userData.feet) {
      for (var fi = 0; fi < 2; fi++) {
        var foot = gleb.userData.feet[fi];
        if (runCycle) {
          var swing = Math.sin(legPhase + fi * Math.PI);
          foot.rotation.x = -swing * 0.65;
        } else if (sliding) foot.rotation.x = 0.5;
        else if (jumping || monkeyTimer > 0) foot.rotation.x = -0.4;
        else foot.rotation.x = 0.05;
      }
    }
    if (gleb.userData.arms && !(gleb.userData && gleb.userData.isMinder)) {
      var aL = gleb.userData.arms[0], aR = gleb.userData.arms[1];
      if (monkeyTimer > 0 && !dying) {
        aL.upper.rotation.x = 2.1; aR.upper.rotation.x = 2.1;
        aL.upper.rotation.z = 0.9; aR.upper.rotation.z = -0.9;
        aL.fore.rotation.x = 1.2; aR.fore.rotation.x = 1.2;
      } else if (sliding) {
        aL.upper.rotation.x = 1.1; aR.upper.rotation.x = 1.1;
        aL.fore.rotation.x = 0.3; aR.fore.rotation.x = 0.3;
      } else if (jumping) {
        aL.upper.rotation.x = -0.9; aR.upper.rotation.x = -0.9;
        aL.fore.rotation.x = -0.5; aR.fore.rotation.x = -0.5;
      } else if (runCycle) {
        aL.upper.rotation.x = 0.25 + Math.sin(legPhase + Math.PI) * 0.55;
        aR.upper.rotation.x = 0.25 + Math.sin(legPhase) * 0.55;
        aL.fore.rotation.x = 0.2; aR.fore.rotation.x = 0.2;
      }
    }
    // --- body pose ---
    if (sliding && !dying && !(gleb.userData && gleb.userData.isMinder)) {
      // Gleb slide squash only
      gleb.scale.set(1.12, 0.42, 1.12);
      gleb.rotation.x = 0;
      gleb.rotation.z = 0;
      if (gleb.userData.torso) {
        gleb.userData.torso.rotation.x = 0.3;
        gleb.userData.torso.position.set(0, 1.1, 0);
      }
      if (gleb.userData.head) {
        gleb.userData.head.rotation.x = 0.1;
        gleb.userData.head.position.set(0, 1.88, 0);
      }
    } else if (jumping && !dying && !(gleb.userData && gleb.userData.isMinder)) {
      gleb.scale.set(1, 1, 1);
      gleb.rotation.x = 0;
      gleb.rotation.z = 0;
      if (gleb.userData.torso) {
        gleb.userData.torso.rotation.x = -0.2;
        gleb.userData.torso.position.y = 1.15;
      }
      if (gleb.userData.head) gleb.userData.head.rotation.x = 0.1;
    } else if (monkeyTimer > 0 && !dying && !(gleb.userData && gleb.userData.isMinder)) {
      // Gleb ouroboros only — Minder handled in animateMinder
      gleb.scale.set(1, 1, 1);
      if (gleb.userData.ballSpin == null) gleb.userData.ballSpin = 0;
      gleb.userData.ballSpin -= gdt * 13;
      gleb.rotation.x = gleb.userData.ballSpin;
      gleb.rotation.z = 0;
      gleb.rotation.y = Math.PI;

      if (gleb.userData.torso) {
        gleb.userData.torso.position.set(0, 1.0, 0.08);
        gleb.userData.torso.rotation.x = 0.95;
        gleb.userData.torso.scale.set(1.0, 0.92, 1.0);
      }
      if (gleb.userData.head) {
        gleb.userData.head.position.set(0, 0.88, 0.62);
        gleb.userData.head.rotation.x = 1.45;
        gleb.userData.head.rotation.z = 0;
      }
      if (gleb.userData.legs) {
        gleb.userData.legs[0].position.set(-0.16, 1.05, -0.28);
        gleb.userData.legs[1].position.set(0.16, 1.05, -0.28);
        gleb.userData.legs[0].rotation.x = -2.55;
        gleb.userData.legs[1].rotation.x = -2.55;
        gleb.userData.legs[0].rotation.z = 0.15;
        gleb.userData.legs[1].rotation.z = -0.15;
      }
      if (gleb.userData.arms) {
        var aL = gleb.userData.arms[0], aR = gleb.userData.arms[1];
        aL.upper.rotation.set(1.85, 0, 1.05);
        aR.upper.rotation.set(1.85, 0, -1.05);
        aL.fore.rotation.set(1.35, 0, 0);
        aR.fore.rotation.set(1.35, 0, 0);
        if (aL.paw) aL.paw.rotation.set(0.4, 0, 0);
        if (aR.paw) aR.paw.rotation.set(0.4, 0, 0);
      }
      // Minder: spin the face hard, keep silhouette clean
      if (gleb.userData.isMinder && gleb.userData.head) {
        gleb.userData.head.rotation.z = Math.sin((gleb.userData.ballSpin || 0) * 2) * 0.15;
      }
    } else if (!dying && !(gleb.userData && gleb.userData.isMinder)) {
      // Gleb-only default pose. For Minder this block used to run too and every
      // frame reset his legs (+0.38 up, ±0.2 apart), torso and head to Gleb's
      // numbers, cancel the monkey roll and the slide pose — that is what tore the
      // body apart. Minder's pose is owned entirely by animateMinder().
      gleb.scale.set(1, 1, 1);
      gleb.rotation.x = 0;
      gleb.rotation.z = 0;
      gleb.userData.ballSpin = 0;
      if (gleb.userData.torso) {
        gleb.userData.torso.rotation.x = 0;
        gleb.userData.torso.position.set(0, 1.15, 0);
        gleb.userData.torso.scale.set(1, 1, 1);
      }
      if (gleb.userData.head) {
        gleb.userData.head.rotation.x = 0;
        gleb.userData.head.position.set(0, 1.92, 0);
      }
      if (gleb.userData.legs) {
        gleb.userData.legs[0].position.set(-0.17, 0.68, 0);
        gleb.userData.legs[1].position.set(0.17, 0.68, 0);
        gleb.userData.legs[0].rotation.z = 0; gleb.userData.legs[1].rotation.z = 0;
        gleb.userData.legs[0].rotation.y = 0; gleb.userData.legs[1].rotation.y = 0;
      }
    }
    // cascade tail bones: phase lag down the chain (FK wave)
    if (gleb.userData.tailBones) {
      var bones = gleb.userData.tailBones;
      var tBase = dist * 0.42;
      for (var bi = 0; bi < bones.length; bi++) {
        var lag = bi * 0.75;
        var w = Math.sin(tBase - lag);
        var w2 = Math.cos(tBase - lag * 1.1);
        // rest pose + wave (amplify toward tip)
        var amp = 0.28 + bi * 0.18;
        bones[bi].rotation.z = w * amp;
        bones[bi].rotation.x = (0.55 - bi * 0.12) + w2 * (0.1 + bi * 0.06);
        bones[bi].rotation.y = w * 0.08 * bi;
      }
    }
    // arms cascade: opposite phase to legs, lag down the chain (Gleb only —
    // Minder's arms are posed in animateMinder and share one joint for fore/paw)
    if (gleb.userData.arms && !(gleb.userData && gleb.userData.isMinder)) {
      for (var ai = 0; ai < 2; ai++) {
        var arm = gleb.userData.arms[ai];
        var side = ai === 0 ? -1 : 1;
        // opposite to same-index leg phase
        var aPhase = legPhase + (ai === 0 ? Math.PI : 0);
        var swing = runCycle ? Math.sin(aPhase) : 0;
        if (sliding) {
          arm.upper.rotation.x = 1.1;
          arm.fore.rotation.x = 0.6;
          arm.paw.rotation.x = 0.2;
          arm.upper.rotation.z = side * 0.2;
        } else if (!runCycle) {
          // jump: arms slightly out/up (also covers mid-air on/above a roof car —
          // previously this used `y > 0.15`, which is always true while standing
          // on a roof at H_ROOF, so arms were stuck in the jump pose while running)
          arm.upper.rotation.x = -0.35;
          arm.fore.rotation.x = 0.15;
          arm.paw.rotation.x = 0;
          arm.upper.rotation.z = side * 0.25;
        } else {
          arm.upper.rotation.x = 0.2 + swing * 0.55;
          arm.upper.rotation.z = side * (0.1 + Math.abs(swing) * 0.05);
          // forearm lags behind upper
          arm.fore.rotation.x = 0.15 + Math.sin(aPhase - 0.55) * 0.5;
          // paw lags more
          arm.paw.rotation.x = Math.sin(aPhase - 1.1) * 0.35;
        }
      }
    }
    // buddy eyes pulse when close
    if (buddy.userData.eyes && (performance.now() * 0.06 | 0) % (PERF.low ? 2 : 1) === 0) {
      var pulse = 1.2 + threat * 1.5 + Math.sin(performance.now() * 0.01) * 0.3;
      for (var ei = 0; ei < buddy.userData.eyes.length; ei++) {
        var em = buddy.userData.eyes[ei];
        if (em.material && em.material.emissiveIntensity != null) em.material.emissiveIntensity = pulse;
      }
    }

    var dz = speed * gdt;
    // cheap frame parity for particle / shadow work
    var _frameN = (update._fn = (update._fn || 0) + 1);

    // scroll the ground texture so the (otherwise static) floor reads as
    // moving at the same rate as obstacles — cheap, big win for speed feel
    // Ground plane is 200 units long with 46 texture repeats → one tile is
    // 200/46 world units, so the offset must advance by dz*46/200 to match the
    // obstacle speed. The old 0.05 made the floor crawl at ~1/5 of real speed.
    if (groundTex) { groundTex.offset.y += dz * (groundTex.repeat.y / 200); if (groundTex.offset.y > 1000) groundTex.offset.y -= 1000; }
    updateFx(dt, dz);
    // rails' ties, edge markers and wall pipes were static — scroll + wrap them
    for (var tsi = 0; tsi < trackScroll.length; tsi++) {
      var ts = trackScroll[tsi];
      ts.m.position.z += dz;
      if (ts.m.position.z > 12) ts.m.position.z -= ts.p;
    }

    // drift the ambient dust field forward and recycle it out of view
    if (dustPoints && (!PERF.low || (_frameN & 1))) {
      var dpos = dustPoints.geometry.attributes.position.array;
      for (var di = 0; di < dustCount; di++) {
        var idx = di * 3;
        dpos[idx + 2] += dz * 0.6;
        dpos[idx] += Math.sin(performance.now() * 0.0006 + di) * 0.004;
        if (dpos[idx + 2] > 10) {
          dpos[idx + 2] = -85 - Math.random() * 10;
          dpos[idx] = (Math.random() - 0.5) * 11;
          dpos[idx + 1] = 0.2 + Math.random() * 5.5;
        }
      }
      dustPoints.geometry.attributes.position.needsUpdate = true;
    }

    // FIX: moving/approaching trains can overtake props that were fine at spawn time.
    // Re-scrub a few times per second so no hidden prop ever lives inside a hull.
    propScrubT = (typeof propScrubT === 'number' ? propScrubT : 0) - dt;
    if (propScrubT <= 0) {
      propScrubT = 0.25;
      try { scrubPropsInsideTrains(0.6); } catch (eScrub) {}
    }

    var i, o, p;
    var roofStill = false;
    roofContact = false;
    for (i = obstacles.length - 1; i >= 0; i--) {
      o = obstacles[i];
      var prevObstacleZ = o.position.z;
      // Live safety: if this moving train is about to seal all 3 lanes, stop approaching
      if (o.userData.approach && isSolidTrainKind(o.userData.kind) && !o.userData.roof) {
        if (!canTrainApproach(o.userData.lane|0, o.position.z, effectiveTrainDepth(o))) {
          o.userData.approach = 0;
        }
      }
      var approach = o.userData.approach || 0;
      o.position.z += dz + approach * gdt;
      // train approach whoosh
      if (o.userData.approach && !o.userData._whooshed) {
        var wz = o.position.z - gleb.position.z;
        if (wz < 7 && wz > 2) {
          o.userData._whooshed = true;
          sfxWhoosh();
        }
      }

      if (o.position.z > 14) {
        propGroup.remove(o);
        obstacles.splice(i, 1);
        continue;
      }
      // continuous roof support — one deck height only, never stack into the sky
      if (pwr.jet <= 0 && roofJumpLock <= 0 && (o.userData.roof || o.userData.solidRoof)) {
        var sy = roofSupportY(o);
        if (sy != null) {
          var roofH2 = o.userData.roofH || H_ROOF;
          var standY = roofH2 + 0.08; // above car mesh — no sinking into texture
          sy = Math.min(sy, roofH2);
          var depth = o.userData.depth || 5;
          var half = depth * 0.5;
          var localZ = gleb.position.z - o.position.z;
          var onFlatDeck = !!o.userData.roof && localZ <= half - 0.1 && localZ >= -half + 0.1;
          // boarded flat deck: lock height, stop approach so Z doesn't slide us into the hull
          if (onFlatDeck && y >= roofH2 * 0.75) {
            sy = roofH2;
            o.userData.approach = 0;
          }
          if (vy > 0.45) {
            if (y >= roofH2 - 0.05 && y <= roofH2 + 0.6) roofStill = true;
          } else if (y < sy - 0.02) {
            if (o.userData.roof) {
              // follow the stairs (they rise 1.65 in ~0.15s): the old slow lerp reached deck height only
              // at the rear of a short car, so a train directly behind it hit you in the legs
              y = sy;   // ride the slope surface exactly (the old lerp lagged behind at speed)
              vy = 0;
              sliding = false;
              roofContact = true;
              if (y >= roofH2 - 0.2) {
                onRoof = true;
                roofGrace = 0.02;
                y = standY;
                o.userData.approach = 0;
              }
              roofStill = true;
            } else if (yPrevFrame >= sy - 0.05 && vy <= 0) {
              // fell through the deck plane this frame (fast super-jump fall): land on it
              if (!onRoof) { sliding = false; if (wasAirborne) sfxLand(); }
              y = standY; vy = 0; onRoof = true; roofContact = true; roofGrace = 0.02; roofStill = true;
            }
          } else if (y <= sy + 0.35 && o.userData.roof && sy < roofH2 - 0.2 && !onRoof) {
            // on the sloped ramp: follow its surface (this used to snap straight to the deck)
            y = sy; vy = 0; sliding = false; roofContact = true; roofStill = true;
          } else if (y <= sy + (onRoof ? 0.35 : 0.1)) {
            if (!onRoof) { sliding = false; if (wasAirborne) sfxLand(); }
            y = standY;
            vy = 0;
            onRoof = true;
            roofContact = true;
            roofGrace = 0.02;
            roofStill = true;
            if (o.userData.roof) o.userData.approach = 0;
          }
        }
      }
      // Hitbox depth = half real depth + small pad (was fixed 1.35 — trains too thin, props too fat)
      var halfD = Math.max(0.3, ((o.userData.depth != null ? o.userData.depth : occDepth(o.userData.kind)) * 0.5));
      var hitPad = (o.userData.roof || o.userData.solidRoof) ? 0.4 : 0.28;
      var hitWin = halfD + hitPad;
      var zLo = Math.min(prevObstacleZ, o.position.z);
      var zHi = Math.max(prevObstacleZ, o.position.z);
      var playerZ = gleb.position.z;
      // player body thickness in Z (~0.35)
      var sweptHit = playerZ >= zLo - hitWin - 0.2 && playerZ <= zHi + hitWin + 0.2;
      // Near miss: if the player is very close to a train/prop but avoids it,
      // reward the risky weave. This is a core Subway Surfers-style feedback
      // loop and also makes the rhythm layer feel more reactive.
      if (pwr.jet <= 0 && nearMissCd <= 0 && !o.userData.roof && Math.abs(o.position.z - playerZ) < 1.35) {
        var laneDist = Math.abs(o.position.x - laneX);
        if (laneDist > LANE_HIT_HALF && laneDist < 1.55) {
          nearMissCd = 0.28;
          sfxNearMiss();
          score += 18 * (pwr.x2 > 0 ? 2 : 1);
          combo = Math.min(9, combo + 0.12);
          showBeatFx('БЛИЗКО!', false);
        }
      }
      if (pwr.jet <= 0 && inLaneX(o.userData.lane, laneX) && sweptHit) {
        // FIX: a ground prop buried inside / on a train on this lane is not a real obstacle
        if (PROP_KINDS_NO_TRAIN[o.userData.kind] && (onRoof || roofGrace > 0.05 || roofContact)) continue;
        if (o.userData.roof) {
          var rhR = o.userData.roofH || H_ROOF, hdR = (o.userData.depth || 5) * 0.5;
          var lzR = gleb.position.z - o.position.z;
          var inBody = lzR < hdR - (o.userData.rampLen || 2.8) + 0.1 && lzR > -hdR - 0.1;
          var lateral = Math.abs(laneX - LANES[o.userData.lane | 0]) > 0.3;
          if (inBody && lateral && y < rhR - 0.45 && !onRoof && invuln <= 0 && pwr.jet <= 0 && monkeyTimer <= 0) {
            // ran into the side of the car (from the next lane): bounce back like any other train
            sideBumpFrom(o);
            continue;
          }
          // sliding into a climbable car: stand up and board instead of dying
          if (sliding) {
            sliding = false;
            slideT = 0;
          }
          continue;
        }
        // if any climbable car overlaps this Z on this lane, don't die on a solid either
        if (sliding && y >= H_ROOF * 0.55) {
          var hasRoofHere = false;
          for (var rj = 0; rj < obstacles.length; rj++) {
            var ro = obstacles[rj];
            if (!ro.userData.roof || ro.userData.lane !== o.userData.lane) continue;
            if (Math.abs(ro.position.z - o.position.z) < 4.5) { hasRoofHere = true; break; }
          }
          if (hasRoofHere) continue;
        }
        if (invuln <= 0 && collide(o)) {
          // Climbable under feet while already roof-running — safe
          if (o.userData.roof && (onRoof || roofGrace > 0) && y > H_ROOF * 0.65) {
            onRoof = true;
            roofGrace = Math.max(roofGrace, 0.35);
            continue;
          }
          // Solid deck only if we are ALREADY on a roof-run (not a ground jump arc)
          if (o.userData.solidRoof && (onRoof || roofGrace > 0.08) && y >= (o.userData.roofH || H_ROOF) - 0.15) {
            continue;
          }
          // Side clip (Subway): no death — cancel green boost, bounce lane
          if (!isFrontalObstacle(o)) {
            sideBumpFrom(o);
            continue;
          }
          // monkey rampage: smash obstacle
          if (monkeyTimer > 0) {
            propGroup.remove(o);
            obstacles.splice(i, 1);
            score += 30 * (pwr.x2 > 0 ? 2 : 1);
            continue;
          }
          // SS hoverboard: while timer active, smash-through with bounce, no death
          if (pwr.board > 0) {
            invuln = Math.max(invuln, 0.45);
            vy = Math.max(vy, 5.2);
            y = Math.max(y, 0.35);
            boardHits = 0;
            pwr.board = 0;
            propGroup.remove(o);
            obstacles.splice(i, 1);
            score += 50 * (pwr.x2 > 0 ? 2 : 1);
            invuln = Math.max(invuln, 0.85); // SS: short free window after board breaks
            if (typeof shake !== 'undefined') shake = Math.max(shake || 0, 0.45);
            sfxCrash();
            showBeatFx('БОРД!', true);
            renderPowers();
            continue;
          }
          endGame('crash');
          return;
        }
      }
      // maintain roof state while overlapping roof train — but only snap
      // the player back down to the roof surface when they're not actively
      // rising from a jump (vy > 0). Previously this ran unconditionally
      // every frame, which zeroed vy the instant jump() set it, silently
      // cancelling every jump attempt while standing on a roof car.
      if (onRoof && roofJumpLock <= 0 && (o.userData.roof || o.userData.solidRoof) && inLaneX(o.userData.lane, laneX)) {
        var depth = o.userData.depth || 5;
        var lzM = gleb.position.z - o.position.z;
        if (lzM < depth * 0.5 + 0.4 && lzM > -depth * 0.5 - 0.06) {
          if (vy <= 0.5 && y <= (o.userData.roofH || H_ROOF) + 0.5) {
            y = (o.userData.roofH || H_ROOF) + 0.08;
            vy = 0;
            roofContact = true;
            o.userData.approach = 0;
            roofStill = true;
            roofGrace = Math.max(roofGrace, 0.02);
          }
        }
      }
    }
    for (i = pickups.length - 1; i >= 0; i--) {
      p = pickups[i];
      if (p.userData.taken) continue;
      p.position.z += dz;
      p.rotation.z += gdt * 4;
      if (p.position.z > 14) {
        propGroup.remove(p);
        pickups.splice(i, 1);
        continue;
      }
      // jet: ONLY airborne highway coins — never vacuum ground coins
      var jetOn = pwr.jet > 0;
      // use the coin's REAL x: the magnet drags coins over from other lanes, and checking
      // their original lane made ~half of the attracted coins fly straight through Gleb
      var coinInLane = Math.abs(p.position.x - laneX) <= LANE_HIT_HALF + (pwr.magnet > 0 ? 0.25 : 0);
      var jetPick = jetOn && coinInLane
        && p.position.y >= 2.2
        && Math.abs(p.position.z - gleb.position.z) < 1.35
        && Math.abs(p.position.y - (y + 0.5)) < 1.4;
      var normalPick = !jetOn && coinInLane
        && Math.abs(p.position.z - gleb.position.z) < 0.9;
      if (jetPick || normalPick) {
        var py = p.position.y;
        var gy = sliding ? 0.4 : y + 1.0;
        var heightOk = jetPick
          ? (py >= 2.2)
          : (Math.abs(py - gy) < 1.15);
        if (heightOk) {
          p.userData.taken = true;
          propGroup.remove(p);
          pickups.splice(i, 1);
          coins++;
          fxBurst(p.position.x, p.position.y, p.position.z, 0xffd24a, 6, 3);
          combo = Math.min(9, combo + 0.05);
          if (Math.floor(combo) > Math.floor(combo - 0.05) && Math.floor(combo) >= 2) {
            showBeatFx('КОМБО x' + Math.floor(combo), true);
          }
          var gain = 15 * (pwr.x2 > 0 ? 2 : 1) * Math.max(1, Math.floor(combo));
          score += gain;
          sfxCoin(combo);
          // meter does not fill during monkey (prevents infinite re-up mid-raid)
          // slow fill + blocked during raid/cooldown (anti-spam)
          if (monkeyTimer <= 0.05 && monkeyCooldown <= 0) {
            // ~90-100 coins to full; magnet no longer blocks fill
            if (dist < 15) { /* tiny grace */ }
            else {
              var fill = 1.05;
              coinMeter = Math.min(METER_MAX, coinMeter + fill);
              updateMeterUI();
            }
          }
        }
      }
    }

    if (roofStill) {
      roofGrace = onRoof ? 0.02 : Math.max(roofGrace, 0.02);   // 1 frame: covers car seams, never "running on air" past the end
    } else if (onRoof) {
      roofGrace -= gdt;
    } else if (y <= 0.05 && vy <= 0) {
      // Standing on the ground, not on a roof: drop any leftover grace. It used to stay frozen
      // after leaving a roof, so ground obstacles (bushes, bars, boxes...) never killed again.
      // NOT decayed while airborne: a jump off a roof must keep its grace until it lands.
      roofGrace = 0;
    }
    if (onRoof && !wasOnRoof) sfxRoof();
    wasOnRoof = onRoof;
    if (onRoof && !roofStill && roofGrace <= 0 && vy <= 0) {
      onRoof = false;
      if (y > 0.5 && y < H_ROOF + 0.2) {
        // walk off end — fall, don't snap-kill
        vy = -1.5;
      }
    }


    // magnet power only — jet is flight, not a vacuum
    if (pwr.magnet > 0) {
      for (i = 0; i < pickups.length; i++) {
        p = pickups[i];
        if (!p || p.userData.taken) continue;
        // jet + magnet: only attract sky coins, not ground
        if (pwr.jet > 0 && p.position.y < 2.2) continue;
        var dx = laneX - p.position.x;
        var dzm = gleb.position.z - p.position.z;
        var dy = (y + 1) - p.position.y;
        var distSq = dx * dx + dzm * dzm + dy * dy;
        if (distSq < 72) {
          p.position.x += dx * Math.min(1, gdt * 8);
          p.position.z += dzm * Math.min(1, gdt * 8);
          p.position.y += dy * Math.min(1, gdt * 6);
        }
      }
    }

    // powerups
    for (i = powerups.length - 1; i >= 0; i--) {
      var pu = powerups[i];
      if (!pu || pu.userData.taken) continue;
      pu.position.z += dz;
      if (pu.children[0]) pu.children[0].rotation.y += gdt * 3;
      if (pu.children[1]) pu.children[1].rotation.z += gdt * 2;
      if (pu.position.z > 16) {
        propGroup.remove(pu);
        powerups.splice(i, 1);
        continue;
      }
      var puy = pu.userData.y || 1.1;
      if ((inLaneX(pu.userData.lane, laneX) || pwr.magnet > 0) && Math.abs(pu.position.z - gleb.position.z) < 1.2) {
        if (pwr.magnet > 0 || Math.abs((y + 1.0) - puy) < 1.4 || (onRoof && puy > 1.5)) {
          pu.userData.taken = true;
          propGroup.remove(pu);
          powerups.splice(i, 1);
          activatePower(pu.userData.kind);
          score += 50 * (pwr.x2 > 0 ? 2 : 1);
          sfxPower();
        }
      }
    }

    // boost pads (wide Z window — на высокой скорости иначе «туннель» и пропадают)
    for (i = boosts.length - 1; i >= 0; i--) {
      var bp = boosts[i];
      if (bp.userData.taken) continue;
      var prevZ = bp.position.z;
      bp.position.z += dz;
      bp.rotation.y = Math.sin(performance.now() * 0.008) * 0.15;
      // hit if player crossed pad this frame or is near
      var z0 = Math.min(prevZ, bp.position.z) - 0.4;
      var z1 = Math.max(prevZ, bp.position.z) + 1.2;
      var hitZ = gleb.position.z >= z0 && gleb.position.z <= z1;
      if (inLaneX(bp.userData.lane, laneX) && hitZ && y < 1.5) {
        bp.userData.taken = true;
        propGroup.remove(bp);
        boosts.splice(i, 1);
        boostTimer = Math.min(5.5, boostTimer + 2.6);
        gap = Math.min(GAP_MAX, gap + 5.0);
        score += 25;
        sfxBoost();
        continue;
      }
      if (bp.position.z > 20) {
        propGroup.remove(bp);
        boosts.splice(i, 1);
      }
    }

    // guaranteed boost — only into free space
    // --- beat-grid spawn (SS-style: one clear beat-hit, then space to react) ---
    // Obstacles every 4 quarter-notes (~1.6s at 150 BPM) — matches readable
    // Surfers spacing better than packing a threat every 2 beats.
    beatIndex = Math.floor(beatClock / BEAT);
    if (beatIndex > lastBeatIndex) {
      lastBeatIndex = beatIndex;
      // every 3 beats once rolling — denser than empty SS-void start
      // heal desync (e.g. after BPM/track switch)
      if (spawnBeatCursor < beatIndex + 6 || spawnBeatCursor > beatIndex + 40) {
        spawnBeatCursor = beatIndex + 12;
      }
      if (spawnFillBeatCursor < beatIndex + 6 || spawnFillBeatCursor > beatIndex + 42) {
        spawnFillBeatCursor = beatIndex + 13;
      }
      // denser waves (SS never goes sparse for long)
      if (beatIndex % 2 === 0) {
        while (spawnBeatCursor < beatIndex + 22) {
          var ahead = spawnBeatCursor - beatIndex;
          if (ahead >= 6) {
            spawnOnBeat(spawnBeatCursor, ahead);
            repairImpossibleTrainWalls();
            ensurePassable();
            scrubPropsInsideTrains(1.2);
          }
          spawnBeatCursor += 2;
        }
      }
      if (beatIndex % 2 === 1) {
        while (spawnFillBeatCursor < beatIndex + 22) {
          var fahead = spawnFillBeatCursor - beatIndex;
          if (fahead >= 7) {
            spawnBeatFill(spawnFillBeatCursor, fahead);
          }
          spawnFillBeatCursor += 2;
        }
      }
      sanitizeSpawns();
    }
    // boosts also on beat grid, denser for chains
    distSinceBoostSpawn += speed * gdt;
    if (distSinceBoostSpawn > 36) {
      var boostAhead = 14 + ((beatIndex % 4) * 2);
      if (spawnBoostSafe(zOnBeat(boostAhead))) { distSinceBoostSpawn = 0; sanitizeSpawns(); }
      else distSinceBoostSpawn = 18;
    }

    // Buddy position from real gap (z behind player)
    var chaseExtra = (buddy.userData && buddy.userData.isMind2) ? 2.6 : 1.3;
    // gap is the gameplay distance; on screen it is compressed so the chaser is already in frame
    // (behind the runner) from mid-distance on, instead of popping in at the last second
    var buddyZ = gleb.position.z + chaseExtra + gap * 0.55 + Math.sin(performance.now() * 0.004) * 0.2;
    buddy.position.z = buddyZ;
    buddy.position.x += (laneX * 0.35 - buddy.position.x) * (0.05 + threat * 0.06);
    buddy.position.y = ((buddy.userData && buddy.userData.isMind2) ? -0.15 : 0) + Math.sin(performance.now() * 0.006) * 0.1;
    // MIND2: soft swirl jiggle
    if (buddy.userData && buddy.userData.isMind2 && buddy.userData.blobs) {
      var bt = performance.now() * 0.004;
      for (var bi = 0; bi < buddy.userData.blobs.length; bi++) {
        var bl = buddy.userData.blobs[bi];
        bl.rotation.y = Math.sin(bt + bi * 0.8) * 0.15;
        bl.scale.y = 0.75 + Math.sin(bt * 1.3 + bi) * 0.04;
      }
      if (buddy.userData.face) {
        buddy.userData.face.position.y = 1.55 + Math.sin(bt * 1.5) * 0.04;
      }
    }
    var baseSc = (buddy.userData && buddy.userData.isMind2) ? 0.7 : 0.95;
    buddy.scale.setScalar(baseSc + threat * 0.16);
    if (buddy.userData.tick) buddy.userData.tick(performance.now() * 0.001, threat);
    if (scene.userData.chaseLight) {
      scene.userData.chaseLight.intensity = 0.4 + threat * 1.8;
      scene.userData.chaseLight.position.set(buddy.position.x, 3, buddy.position.z - 1);
    }
    // warn only when actually dangerous
    var closeCall = gap <= 3.5 && !gameOver && dist > 100;
    if (closeCall !== _closeCallPrev) {
      _closeCallPrev = closeCall;
      if (closeCall) playSample('buddyGrowl', 0.8);
      el.warn.classList.toggle('hidden', !closeCall);
      document.body.classList.toggle('danger-close', closeCall);
    }
    if (el.warn && closeCall) {
      var warnTxt = gap <= 2.2 ? 'ОН ХВАТАЕТ!' : 'ОН БЛИЗКО';
      if (warnTxt !== _hudCache.warn) { _hudCache.warn = warnTxt; el.warn.textContent = warnTxt; }
    }

    // SS-like chase cam: lower, closer, follows lane
    shake = Math.max(0, shake - dt * 1.2);
    var shk = threat * 0.04 + (monkeyTimer > 0 ? 0.06 : 0) + shake;
    var camTargetX = laneX * 0.22;
    camera.position.x += (camTargetX - camera.position.x) * 0.08; // tighter SS-like follow
    if (shk) camera.position.x += (Math.random() - 0.5) * shk;
    // High/back cam — large runners and chasers don't hide the track
    var camY = 5.4 + y * 0.08 + (pwr.jet > 0 ? 0.35 : 0);
    camera.position.y += (camY - camera.position.y) * 0.14;
    camera.position.z = 11.5;
    camera.lookAt(laneX * 0.12, 0.9 + y * 0.08, -14);
    // cinematic camera: FOV kick on boost / monkey / jet + slight roll into lane changes
    var fovT = 65 + (boostTimer > 0 ? 5 : 0) + (monkeyTimer > 0 ? 7 : 0) + (pwr.jet > 0 ? 4 : 0);
    fovCur += (fovT - fovCur) * Math.min(1, dt * 4);
    if (Math.abs(camera.fov - fovCur) > 0.02) { camera.fov = fovCur; camera.updateProjectionMatrix(); }
    camera.rotation.z = (camTargetX - camera.position.x) * -0.035;
    // rain doubles as speed streaks: brighter while boosting
    if (rainPoints && rainPoints.material) {
      var rTarget = (boostTimer > 0 || monkeyTimer > 0) ? 0.4 : 0.18;
      rainPoints.material.opacity += (rTarget - rainPoints.material.opacity) * Math.min(1, dt * 3);
    }

    visualTime += dt;
    if (rainPoints && (!PERF.low || !(_frameN & 1))) {
      var rp = rainPoints.geometry.attributes.position.array;
      for (var ri = 0; ri < rainCount; ri++) {
        var idx = ri * 6;
        rp[idx+1] -= (18 + (ri % 7)) * dt;
        rp[idx+4] -= (18 + (ri % 7)) * dt;
        rp[idx+2] += speed * dt * 0.32;
        rp[idx+5] += speed * dt * 0.32;
        if (rp[idx+1] < 0.3 || rp[idx+2] > 7) {
          var nx = (Math.random() - 0.5) * 16;
          var ny = 4.5 + Math.random() * 5;
          var nz = -85 - Math.random() * 12;
          rp[idx]=nx; rp[idx+1]=ny; rp[idx+2]=nz;
          rp[idx+3]=nx+0.05; rp[idx+4]=ny-0.22; rp[idx+5]=nz+0.2;
        }
      }
      rainPoints.geometry.attributes.position.needsUpdate = true;
    }
    if (scene.userData.chaseLight && monkeyTimer <= 0.01) {
      var pulse = 0.82 + Math.sin(visualTime * 5.4) * 0.08;
      scene.userData.chaseLight.intensity *= pulse;
    }

    // SAFETY: roof deck is a single height — block sky-stack exploits
    // never zero upward velocity (would cancel jumps off the train)
    if (pwr.jet <= 0 && onRoof && roofJumpLock <= 0 && y > H_ROOF + 0.25 && vy <= 0) {
      y = H_ROOF + 0.08;
      vy = 0;
    }
    updateMinderFx(dt);
    // enforce Minder slide squash after any later Gleb pose resets
    if (gleb && gleb.userData && gleb.userData.isMinder && sliding && monkeyTimer <= 0 && !dying) {
      gleb.scale.set(1.2, 0.4, 1.2);
    }
    updateHud();
    poseRunner(gdt, false);
    tickRarePoster();
    updateBlobShadows();
    renderer.render(scene, camera);
  }



  // ========== BILL CIPHER // SECRET ENDING ==========
  var billRaf = 0;
  var billRenderer = null;
  var billScene3 = null;
  var billCam = null;
  var billMesh = null;
  var billTalkIdx = 0;
  var billTalkT = 0;
  var BILL_LINES = [
    'ХА.\nНАКОНЕЦ-ТО КТО-ТО\n*ДОБЕЖАЛ* ДО КОНЦА.',
    'Я — *БИЛЛ ШИФЕР*.\nТРИ УГЛА. ОДИН ГЛАЗ.\nНОЛЬ ПОЩАДЫ.',
    'ВЫ ДУМАЛИ, ЭТО\nПРО ГЛЕБА И БАДИ?\n*МИЛО.*',
    'СКОРО ВЫ УЗНАЕТЕ\n*ВСЕ ТАЙНЫ*.\nВСЕ.',
    'ТОЛЬКО ВОТ…\n*АРХИВ* УЖЕ\nНЕ ВАШ.',
    'ПРОЩАЙТЕ.\nИГРА *ЗАКРЫВАЕТСЯ*.\n*НАВСЕГДА.*'
  ];
  var BILL_STAMPS = ['???', 'СИГНАЛ ПЕРЕХВАЧЕН', 'БИЛЛ ШИФЕР', 'ДОСТУП К ТАЙНАМ', 'АРХИВ ИЗЪЯТ', 'КОНЕЦ СВЯЗИ'];

  // ----- cutscene audio (all synthesized, no extra assets) -----
  var billAud = null;
  function billAudioStart() {
    try {
      var bus = ensureSfxBus();
      if (!bus || !audioCtx) return;
      try { audioCtx.resume(); } catch (e0) {}
      var t = audioCtx.currentTime;
      var droneBuf = pickSfx('billDrone');
      if (droneBuf) {
        // sampled drone, still opened up by billAudioIntensity() through the same filter
        var mst = audioCtx.createGain();
        mst.gain.setValueAtTime(0.0001, t);
        mst.gain.exponentialRampToValueAtTime(0.9, t + 2.0);
        mst.connect(psxOut('amb'));
        var fl = audioCtx.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = 900; fl.Q.value = 1.5;
        fl.connect(mst);
        var src = audioCtx.createBufferSource(); src.buffer = droneBuf; src.loop = true;
        src.connect(fl); src.start(t);
        var dummy = audioCtx.createGain();
        billAud = { master: mst, filt: fl, noise: dummy, oscs: [src], mid: src, sampled: true };
        return;
      }
      var master = audioCtx.createGain();
      master.gain.setValueAtTime(0.0001, t);
      master.gain.exponentialRampToValueAtTime(0.5, t + 2.5);
      master.connect(psxOut('sfx'));
      var filt = audioCtx.createBiquadFilter();
      filt.type = 'lowpass'; filt.frequency.value = 240; filt.Q.value = 3;
      filt.connect(master);
      var oscs = [];
      [[55, 'sawtooth', 0], [55, 'sawtooth', 9], [82.4, 'triangle', -6], [110, 'sine', 0]].forEach(function (d) {
        var o = audioCtx.createOscillator();
        o.type = d[1]; o.frequency.value = d[0]; o.detune.value = d[2];
        var g = audioCtx.createGain(); g.gain.value = d[1] === 'sine' ? 0.12 : 0.1;
        o.connect(g); g.connect(filt); o.start(t); oscs.push(o);
      });
      // slow wobble on the filter = breathing drone
      var lfo = audioCtx.createOscillator(); lfo.frequency.value = 0.35;
      var lg = audioCtx.createGain(); lg.gain.value = 90;
      lfo.connect(lg); lg.connect(filt.frequency); lfo.start(t); oscs.push(lfo);
      // tape hiss
      var n = audioCtx.sampleRate * 2, buf = audioCtx.createBuffer(1, n, audioCtx.sampleRate), d0 = buf.getChannelData(0);
      for (var i = 0; i < n; i++) d0[i] = Math.random() * 2 - 1;
      var ns = audioCtx.createBufferSource(); ns.buffer = buf; ns.loop = true;
      var bp = audioCtx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 3200; bp.Q.value = 0.6;
      var ng = audioCtx.createGain(); ng.gain.value = 0.015;
      ns.connect(bp); bp.connect(ng); ng.connect(master); ns.start(t); oscs.push(ns);
      billAud = { master: master, filt: filt, noise: ng, oscs: oscs, mid: oscs[1] };
    } catch (e) { billAud = null; }
  }
  // 0..1: drone opens up, hiss grows, second saw detunes sour
  function billAudioIntensity(x) {
    if (!billAud || !audioCtx) return;
    var t = audioCtx.currentTime;
    try {
      billAud.filt.frequency.setTargetAtTime((billAud.sampled ? 900 : 240) + x * (billAud.sampled ? 5000 : 1500), t, 0.4);
      billAud.noise.gain.setTargetAtTime(0.015 + x * 0.09, t, 0.3);
      billAud.mid.detune.setTargetAtTime(9 + x * 70, t, 0.5);
    } catch (e) {}
  }
  function billAudioStop(fade) {
    if (!billAud || !audioCtx) return;
    var a = billAud; billAud = null;
    var t = audioCtx.currentTime;
    try { a.master.gain.cancelScheduledValues(t); a.master.gain.setValueAtTime(Math.max(0.0001, a.master.gain.value), t); a.master.gain.exponentialRampToValueAtTime(0.0001, t + (fade || 0.3)); } catch (e) {}
    setTimeout(function () { a.oscs.forEach(function (o) { try { o.stop(); } catch (e2) {} }); try { a.master.disconnect(); } catch (e3) {} }, ((fade || 0.3) + 0.1) * 1000);
  }
  var _billBlipT = 0;
  function billBlip() {
    var buf = pickSfx('billBlip');
    if (buf && audioCtx) {
      var now = audioCtx.currentTime;
      if (now - _billBlipT < 0.085) return;          // one syllable per ~85 ms, never a smear
      _billBlipT = now;
      try {
        var src = audioCtx.createBufferSource(); src.buffer = buf;
        src.playbackRate.value = 0.9 + Math.random() * 0.35;
        var g = audioCtx.createGain();
        g.gain.setValueAtTime(0.4, now); g.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
        src.connect(g); g.connect(psxOut('sfx'));
        src.start(now, Math.random() * Math.max(0, buf.duration - 0.15), 0.12);
        return;
      } catch (e) {}
    }
    sfxTone(150 + Math.random() * 130, 0.05, { type: 'square', gain: 0.045, attack: 0.004 }); }
  function billGlitchHit(k) {
    k = k == null ? 1 : k;
    if (playSample('billGlitch', Math.min(1, 0.45 * k))) return;
    sfxThud(0.12 + 0.1 * k, { freq: 2600, gain: 0.22 * k });
    sfxTone(200 + Math.random() * 1200, 0.09, { type: 'sawtooth', slideTo: 60 + Math.random() * 900, gain: 0.07 * k });
  }
  function billStinger() {
    if (playSample('billStinger', 0.9)) return;
    sfxThud(1.0, { freq: 90, gain: 0.8 });
    sfxTone(62, 1.3, { type: 'sawtooth', slideTo: 28, gain: 0.3 });
    sfxTone(990, 0.7, { type: 'triangle', slideTo: 110, gain: 0.12 });
  }
  function billFinalCut() {
    if (playSample('billCrash', 1.0)) { billAudioStop(0.05); return; }
    sfxThud(0.7, { freq: 7000, gain: 0.9 });
    sfxTone(1800, 0.55, { type: 'square', slideTo: 18, gain: 0.28 });
    sfxThud(0.9, { freq: 70, gain: 0.9 });
    billAudioStop(0.05);
  }

  // ----- typewriter with highlighted words (*word*) -----
  function parseBillLine(t) {
    var out = [], hl = false;
    for (var i = 0; i < t.length; i++) {
      var ch = t.charAt(i);
      if (ch === '*') { hl = !hl; continue; }
      out.push({ c: ch, h: hl });
    }
    return out;
  }
  function billRender(chars, n, cursor) {
    var html = '', run = '', cur = false;
    function flush() { if (run) html += cur ? '<span class="hl">' + run + '</span>' : run; run = ''; }
    for (var i = 0; i < n; i++) {
      var x = chars[i];
      if (x.h !== cur) { flush(); cur = x.h; }
      run += x.c === '<' ? '&lt;' : (x.c === '&' ? '&amp;' : x.c);
    }
    flush();
    if (cursor) html += '<span class="cur">\u258C</span>';
    return html;
  }
  function createBillTalk(lineEl, stampEl, hooks) {
    var CPS = 30, last = BILL_LINES.length - 1;
    var idx = -1, t = 0, chars = [], typed = 0, state = 'idle', holdT = 0, finT = 0, ended = false;
    function start(i) {
      idx = i; t = 0; typed = 0; holdT = 0;
      chars = parseBillLine(BILL_LINES[i]);
      state = 'type';
      lineEl.classList.toggle('final', i === last);
      lineEl.innerHTML = billRender(chars, 0, true);
      if (stampEl) {
        stampEl.textContent = BILL_STAMPS[i] || '';
        stampEl.classList.remove('pop'); void stampEl.offsetWidth; stampEl.classList.add('pop');
      }
      hooks.onLine(i);
    }
    return {
      get index() { return idx; },
      get state() { return state; },
      get ended() { return ended; },
      tick: function (dt) {
        if (ended) return;
        if (idx < 0) { start(0); return; }
        t += dt;
        if (state === 'type') {
          var n = Math.min(chars.length, Math.floor(t * CPS));
          if (n !== typed) {
            for (var k = typed; k < n; k++) hooks.onChar(k, chars[k]);
            typed = n;
            lineEl.innerHTML = billRender(chars, typed, true);
          }
          if (typed >= chars.length) { state = 'hold'; holdT = 0; }
        } else if (state === 'hold') {
          holdT += dt;
          if (holdT >= (idx === last ? 2.2 : 1.5)) {
            if (idx < last) start(idx + 1);
            else { state = 'fin'; finT = 0; hooks.onFinale(); }
          }
        } else if (state === 'fin') {
          finT += dt;
          hooks.onFinaleTick(finT, dt);
          if (finT >= hooks.finaleLen) { ended = true; hooks.onEnd(); }
        }
      }
    };
  }

  function buildCrudeBill() {
    // PS1 low-poly Bill: brick-textured pyramid, one big eye, top hat, bow tie, stick limbs
    var g = new THREE.Group();
    var BODY = 0xffe23a, DARK = 0x18120a;
    if (window.PSX) {
      var k = PSX.kit();
      k.cone(1.4, 2.25, 3, { y: 0, ry: Math.PI / 6, t: 'brick', map: 'uv', rep: [3, 3], c: BODY });
      k.cone(1.44, 2.29, 3, { y: -0.01, ry: Math.PI / 6, s: [1, 0.02, 1], c: DARK });
      k.box(0.5, 0.18, 0.08, { y: -0.45, z: 0.7, c: DARK });                  // bow tie
      k.box(0.12, 0.12, 0.1, { y: -0.45, z: 0.74, c: 0x2a2010 });
      k.cyl(0.95, 1.05, 0.08, 8, { y: 1.08, c: 0x6a4a2a, t: 'coat' });       // hat brim
      k.cyl(0.36, 0.42, 0.6, 6, { y: 1.42, c: 0x4a3420, t: 'coat' });        // hat
      k.cyl(0.43, 0.43, 0.08, 6, { y: 1.18, c: 0x5a1010 });                  // hat band
      for (var s2 = -1; s2 <= 1; s2 += 2) {
        // arm from a point ON the pyramid face to the hand, as one oriented stick
        var ax = s2 * 0.5, ay = -0.15, hx = s2 * 1.45, hy = -0.5;
        var dx = hx - ax, dy = hy - ay, al = Math.sqrt(dx * dx + dy * dy);
        k.box(al, 0.06, 0.06, { x: (ax + hx) / 2, y: (ay + hy) / 2, z: 0.12, rz: Math.atan2(dy, dx), c: DARK });
        k.box(0.12, 0.12, 0.12, { x: ax, y: ay, z: 0.12, c: DARK });
        k.box(0.2, 0.2, 0.2, { x: hx, y: hy, z: 0.12, c: 0xfff0a0, t: 'white' });
        k.box(0.05, 0.8, 0.05, { x: s2 * 0.4, y: -1.5, z: 0.1, c: DARK });   // legs
        k.box(0.22, 0.06, 0.3, { x: s2 * 0.4, y: -1.9, z: 0.18, c: DARK });
      }
      PSX.meshes(k.bake('lit'), g);
      var ek = PSX.kit();
      ek.sphere(0.4, 6, 4, { s: [1, 1, 0.5], c: 0xfff8e0 });
      var eye = PSX.meshes(ek.bake('lit'));
      eye.position.set(0, 0.15, 0.62);
      g.add(eye);
      var ik = PSX.kit();
      ik.box(0.09, 0.46, 0.06, { c: 0x0a0a0a });                             // slit pupil
      ik.halo(0, 0, 0.05, 0.9, 0xffe060, { gi: 0.25 });
      var iris = PSX.meshes(ik.bake('lit'));
      iris.position.set(0, 0.15, 0.85);
      g.add(iris);
      g.userData.iris = iris;
    }
    return g;
  }

  function openBillSecret() {
    if (typeof isArchiveSealed === 'function' && isArchiveSealed()) { sealForever(); return; }
    if (!isUnlocked(3)) return;
    try { stopMusic(); } catch (e) {}
    try { stopAmbient(); } catch (eA) {}
    running = false;
    paused = false;
    if (el.title) el.title.classList.add('hidden');
    if (el.hud) el.hud.classList.add('hidden');
    if (el.over) el.over.classList.add('hidden');
    if (el.pause) el.pause.classList.add('hidden');
    var panel = document.getElementById('billScene');
    if (!panel) { sealForever(); return; }
    panel.classList.remove('hidden', 'glitching', 'rage');
    panel.setAttribute('aria-hidden', 'false');
    var lineEl = document.getElementById('billLine');
    var stampEl = document.getElementById('billStamp');
    var flashEl = document.getElementById('billFlash');
    var uiEl = panel.querySelector('.bill-ui');
    if (lineEl) lineEl.innerHTML = '';

    function flash(red, ms) {
      if (!flashEl) return;
      flashEl.classList.toggle('red', !!red);
      flashEl.classList.add('hit');
      setTimeout(function () { flashEl.classList.remove('hit'); }, ms || 70);
    }
    function uiShake() {
      if (!uiEl) return;
      uiEl.classList.remove('shake'); void uiEl.offsetWidth; uiEl.classList.add('shake');
    }

    billAudioStart();
    var fxState = { inten: 0, jolt: 0, pulse: 0, final: false };
    var talk;
    var onEndSeal = function () {
      flash(false, 400);
      billFinalCut();
      setTimeout(function () { teardown(); sealForever(); }, 450);
    };
    var hooks = {
      finaleLen: 1.5,
      onLine: function (i) {
        fxState.inten = i / (BILL_LINES.length - 1);
        fxState.jolt = 1;
        flash(false, 60);
        uiShake();
        if (i === 0) billStinger(); else billGlitchHit(0.6 + fxState.inten * 0.6);
        if (i === 1) { billStinger(); fxState.pulse = 1; }
        billAudioIntensity(fxState.inten * 0.7);
      },
      onChar: function (k, ch) {
        if (ch.c === ' ' || ch.c === '\n') return;
        if (k % 2 === 0) billBlip();
        if (ch.h) fxState.pulse = Math.max(fxState.pulse, 0.5);
      },
      onFinale: function () {
        fxState.final = true;
        panel.classList.add('glitching', 'rage');
        billAudioIntensity(1);
        flash(true, 120);
        billGlitchHit(1.4);
        if (billRenderer) billRenderer.setClearColor(0x1a0200, 1);
      },
      onFinaleTick: function (ft) {
        // stutter flashes + noise bursts until the cut
        if (Math.floor(ft * 6) !== Math.floor((ft - 0.016) * 6)) { flash(Math.random() < 0.6, 50); billGlitchHit(1.2); fxState.jolt = 1; }
      },
      onEnd: onEndSeal
    };

    var canvas = document.getElementById('billCanvas');
    if (!canvas || typeof THREE === 'undefined') {
      talk = createBillTalk(lineEl, stampEl, hooks);
      var iv = setInterval(function () {
        talk.tick(0.05);
        if (talk.ended) clearInterval(iv);
      }, 50);
      return;
    }
    var w = window.innerWidth, h = window.innerHeight;
    billRenderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: false, alpha: false });
    var bsz = internalSize(Math.min(240, PERF.ratio));
    billRenderer.setPixelRatio(1);
    billRenderer.setSize(bsz.w, bsz.h, false);
    billRenderer.setClearColor(0x050200, 1);
    billScene3 = new THREE.Scene();
    billScene3.fog = new THREE.Fog(0x050200, 4, 16);
    billCam = new THREE.PerspectiveCamera(42, w / h, 0.1, 40);
    billCam.position.set(0, 0.4, 6.4);
    billCam.lookAt(0, 0.2, 0);
    billScene3.add(new THREE.HemisphereLight(0xffeeaa, 0x220800, 0.9));
    var key = new THREE.PointLight(0xffaa33, 1.6, 20);
    key.position.set(2, 3, 4);
    billScene3.add(key);
    var fill = new THREE.PointLight(0x4422ff, 0.5, 18);
    fill.position.set(-3, 1, 2);
    billScene3.add(fill);
    billMesh = buildCrudeBill();
    billScene3.add(billMesh);
    var floor = new THREE.Mesh(
      new THREE.CircleGeometry(6, 10),
      new THREE.MeshStandardMaterial({ color: 0x2a1408 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -1.35;
    billScene3.add(floor);

    // rotating triangle rings behind Bill (his "dimension" frame)
    var rings = [];
    [[3.6, 0xffcc22, 0.22], [2.7, 0xff8a1a, -0.35], [4.6, 0x7a4cff, 0.14]].forEach(function (d, ri) {
      var ring = new THREE.Mesh(
        new THREE.TorusGeometry(d[0], 0.025, 4, 3),
        new THREE.MeshBasicMaterial({ color: d[1], transparent: true, opacity: 0.55 })
      );
      ring.position.set(0, 0.1, -1.6 - ri * 0.4);
      ring.userData.spin = d[2];
      billScene3.add(ring);
      rings.push(ring);
    });
    // drifting shards
    var shards = [];
    var shardGeo = new THREE.ConeGeometry(0.1, 0.28, 3);
    for (var si = 0; si < 46; si++) {
      var sh = new THREE.Mesh(shardGeo, new THREE.MeshBasicMaterial({ color: si % 3 === 0 ? 0xffee88 : (si % 3 === 1 ? 0xff9a22 : 0xffffff), transparent: true, opacity: 0.6 }));
      var ang = Math.random() * Math.PI * 2, rad = 2.6 + Math.random() * 5;
      sh.position.set(Math.cos(ang) * rad, -1 + Math.random() * 5, -3 + Math.random() * 4 - Math.abs(Math.sin(ang)) * 2);
      sh.userData.vy = 0.12 + Math.random() * 0.4;
      sh.userData.rs = (Math.random() - 0.5) * 3;
      billScene3.add(sh);
      shards.push(sh);
    }

    var mouseX = 0, mouseY = 0;
    function onBillMouse(e) {
      mouseX = (e.clientX / window.innerWidth - 0.5) * 2;
      mouseY = (e.clientY / window.innerHeight - 0.5) * 2;
    }
    window.addEventListener('mousemove', onBillMouse);
    function onBillResize() {
      if (!billRenderer || !billCam) return;
      var ww = window.innerWidth, hh = window.innerHeight;
      billCam.aspect = ww / hh;
      billCam.updateProjectionMatrix();
      var bsz2 = internalSize(Math.min(240, PERF.ratio));
      billRenderer.setSize(bsz2.w, bsz2.h, false);
    }
    window.addEventListener('resize', onBillResize);
    function teardown() {
      if (billRaf) { cancelAnimationFrame(billRaf); billRaf = 0; }
      window.removeEventListener('resize', onBillResize);
      window.removeEventListener('mousemove', onBillMouse);
      try { if (billRenderer) { billRenderer.dispose(); billRenderer = null; } } catch (e3) {}
    }

    talk = createBillTalk(lineEl, stampEl, hooks);
    var start = performance.now();
    var last = start;
    function billLoop(now) {
      billRaf = requestAnimationFrame(billLoop);
      var dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      var tsec = (now - start) / 1000;
      talk.tick(dt);
      fxState.jolt = Math.max(0, fxState.jolt - dt * 3.2);
      fxState.pulse = Math.max(0, fxState.pulse - dt * 2.4);
      var inten = fxState.final ? 1 : fxState.inten;
      if (billMesh) {
        var wob = 0.35 + inten * 0.4;
        billMesh.rotation.y = Math.sin(tsec * 0.7) * wob + (mouseX * 0.35);
        billMesh.rotation.x = mouseY * 0.15;
        billMesh.position.y = Math.sin(tsec * 1.4) * 0.12;
        billMesh.rotation.z = Math.sin(tsec * (2.1 + inten * 6)) * (0.05 + inten * 0.08);
        var sc = 1 + fxState.pulse * 0.12 + (fxState.final ? (Math.random() - 0.5) * 0.12 : 0);
        billMesh.scale.set(sc, sc, sc);
        if (billMesh.userData.iris) {
          var iris = billMesh.userData.iris;
          iris.scale.setScalar(1 + Math.sin(tsec * 5) * 0.08 + fxState.pulse * 0.6);
          iris.position.x = mouseX * 0.16;
          iris.position.y = 0.15 - mouseY * 0.1;
        }
      }
      for (var ri = 0; ri < rings.length; ri++) {
        rings[ri].rotation.z += rings[ri].userData.spin * dt * (1 + inten * 3);
        rings[ri].material.opacity = 0.35 + fxState.pulse * 0.4 + inten * 0.2;
      }
      for (var si2 = 0; si2 < shards.length; si2++) {
        var sh2 = shards[si2];
        sh2.position.y += sh2.userData.vy * dt * (1 + inten * 4);
        sh2.rotation.x += sh2.userData.rs * dt;
        sh2.rotation.z += sh2.userData.rs * dt * 0.7;
        if (sh2.position.y > 4.5) sh2.position.y = -1.3;
      }
      // lights flicker harder as it escalates
      key.intensity = 1.6 + Math.sin(tsec * 17) * 0.25 * (0.3 + inten) + fxState.pulse * 1.5 + (fxState.final && Math.random() < 0.3 ? 2 : 0);
      fill.intensity = 0.5 + inten * 1.2 + (Math.random() < inten * 0.15 ? 1.5 : 0);
      // slow dolly in + shake
      var dolly = 6.4 - Math.min(1.6, tsec * 0.07) - inten * 0.6;
      var shk = fxState.jolt * 0.16 + (fxState.final ? 0.1 : 0) + inten * 0.012;
      billCam.position.set((Math.random() - 0.5) * shk, 0.4 + (Math.random() - 0.5) * shk, dolly);
      billCam.lookAt(0, 0.2, 0);
      billCam.rotation.z = (Math.random() - 0.5) * shk * 0.25;
      if (billRenderer && billScene3 && billCam) billRenderer.render(billScene3, billCam);
    }
    billRaf = requestAnimationFrame(billLoop);
  }

  function loop(now) {
    requestAnimationFrame(loop);
    var rawMs = now - lastT;
    var dt = Math.min(0.05, rawMs / 1000);
    lastT = now;
    // Banner timer runs in REAL time from the render loop. It used to be counted inside
    // the running-game update, so it froze on pause / death / menu and "ТАЙНА" stayed forever.
    if (levelBannerT > 0) {
      levelBannerT -= dt;
      if (levelBannerT <= 0 && el.levelBanner) {
        el.levelBanner.classList.remove('show');
        el.levelBanner.classList.add('hidden');
      }
    }
    update(dt);
    syncSysButtons();
    adaptQuality(rawMs);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
