(() => {
  'use strict';

  // =========================================================================
  // CONFIGURATION & DESIGN TOKENS
  // =========================================================================
  const CONFIG = {
    maxDpr: 2,
    maxDt: 0.05,
    playfield: {
      width: 840,
      height: 660,
      cx: 420,
      cy: 312,
      vaultR: 178,
    },
    perfectWindowSec: 0.13,
    goodWindowSec: 0.24,
    missGraceSec: 0.26,
    leadInBeats: 2,
    maxStability: 100,
    missStabilityPenalty: 22,
    strayHitPenalty: 10,
    perfectStabilityBonus: 2,
    fracture: {
      warningSec: 2.2,      // generous amber telegraph before hazard activates
      activeSec: 1.3,       // concise, fair dangerous active window
      cooldownSec: 4.0,     // long safe recovery window
      hitRadiusScale: 0.78, // forgiving collision radius
      stabilityPenalty: 15, // fair penalty on entering an active fracture
      hitCooldownSec: 0.9,  // grace window preventing multi-frame drain
    },
    input: {
      steerSpeed: 345,
      scaleMin: 0.75,
      scaleMax: 1.25,
      scaleSpeed: 0.72,
      scaleWheelStep: 0.05,
      scalePresets: [0.8, 1.0, 1.2],
      pulseCooldownSec: 0.08,
      manualReturnSec: 2.4,
    },
    trace: {
      segmentTolerancePx: 42,   // forgiving lateral distance along giant wall path
      waypointTolerancePx: 46,  // generous snap radius around each target waypoint
      completeProgress: 0.9,    // auto-finish segment once >= 90% traced on path
      previewSegments: 2,       // upcoming segments previewed clearly in gold
      segmentBonusScore: 50,
    },
    rebound: {
      requireRebound: true,     // block direct shortcuts; target requires >= 1 bumper bounce
      maxBounces: 3,            // cap reflections per signal
      signalSpeed: 640,         // logical playfield px/sec
      hitTolerancePx: 36,       // forgiving target capture radius after rebound
      bounceFlashSec: 0.45,     // wall glow duration on impact
      markerLifeSec: 0.95,      // rebound impact marker lifetime
      bonusScore: 75,           // bonus for indirect bank-shot lock
    },
    storageKeyBest: 'cryo_pantograph_best_score_v1',
    storageKeyProgress: 'cryo_pantograph_progress_v1',
    storageKeyMute: 'cryo_pantograph_muted_v1',
    colors: {
      abyss: '#040a12',
      chamberMid: '#0d2036',
      steelDark: '#102238',
      steelMid: '#1f3b5b',
      steelEdge: '#4b7399',
      brass: '#d9a441',
      gold: '#f6c453',
      cyan: '#5ee7ff',
      frost: '#9cd8f5',
      mint: '#5ef2b8',
      coral: '#ff6b6b',
      text: '#eaf6ff',
      dim: '#7ca2c0',
    },
  };

  // Single source of truth for angled containment bumper walls & exact unit normals
  const BUMPER_WALLS = (() => {
    const raw = [
      { id: 'UL', x1: 152, y1: 146, x2: 244, y2: 64 },
      { id: 'UR', x1: 596, y1: 64, x2: 688, y2: 146 },
      { id: 'LL', x1: 152, y1: 486, x2: 244, y2: 568 },
      { id: 'LR', x1: 596, y1: 568, x2: 688, y2: 486 },
    ];
    const cx = CONFIG.playfield.cx;
    const cy = CONFIG.playfield.cy;
    return raw.map((b) => {
      const dx = b.x2 - b.x1;
      const dy = b.y2 - b.y1;
      const len = Math.hypot(dx, dy) || 1;
      let nx = -dy / len;
      let ny = dx / len;
      // Ensure normal strictly points inward toward vault center
      const midX = (b.x1 + b.x2) * 0.5;
      const midY = (b.y1 + b.y2) * 0.5;
      if (nx * (cx - midX) + ny * (cy - midY) < 0) {
        nx = -nx;
        ny = -ny;
      }
      return Object.freeze({ ...b, nx, ny, length: len });
    });
  })();

  const GAME_STATES = Object.freeze({
    TITLE: 'TITLE',
    LEVEL_SELECT: 'LEVEL_SELECT',
    TUTORIAL: 'TUTORIAL',
    PLAYING: 'PLAYING',
    PAUSED: 'PAUSED',
    LEVEL_COMPLETE: 'LEVEL_COMPLETE',
    GAME_OVER: 'GAME_OVER',
  });

  // =========================================================================
  // DEFAULT PANTOGRAPH LINKAGE CONFIGURATION (overridable per stage)
  // Adjust these ratios to tune anchor position, arm lengths, scale limits,
  // miniature tracing source panel, and giant wall projection behavior.
  // =========================================================================
  const DEFAULT_LINKAGE_CONFIG = Object.freeze({
    anchorOffsetX: -1.18,
    anchorOffsetY: 0.62,
    primaryLinkLen: 1.28,
    secondaryLinkLen: 1.28,
    bendSign: -1,
    magnificationBase: 2.0, // physical M = scaleRatio * magnificationBase (1.0 -> classic 2.0× midpoint pantograph)
    minMagnification: 1.25, // hard stability floor (subdivision f <= 0.80)
    maxMagnification: 4.0,  // hard stability ceiling (subdivision f >= 0.25)
    maxReachFactor: 0.96,   // keeps elbow away from straight-line singularity
    minReachClearance: 32,  // keeps elbow away from folded-back singularity
    minScale: CONFIG.input.scaleMin,
    maxScale: CONFIG.input.scaleMax,
    defaultScale: 1.0,
    scalePresets: [...CONFIG.input.scalePresets],
    followSpeed: 15,
    scaleLerpSpeed: 12,
    maxWorkspaceRadius: 1.15,
    miniPanel: Object.freeze({
      x: 34,
      y: 458,
      w: 50,
      h: 48,
    }),
  });

  // =========================================================================
  // DECLARATIVE STAGE DEFINITIONS
  // Pattern steps: node index (0..nodeCount-1) to strike on beat, or null (rest).
  // Future stages can be appended here without modifying the engine loop.
  // =========================================================================
  const STAGES = [
    {
      id: 'seal-01',
      code: 'SEAL 01',
      name: 'PRIMER VALVE',
      isTutorialRoom: true,
      bpm: 88,
      nodeCount: 4,
      loops: 2,
      pattern: [0, 1, 2, 3, 0, null, 2, null],
      hint: 'STEP-BY-STEP CALIBRATION ROOM',
      tutorialSteps: [
        { id: 'ALIGN', title: '1/4 LINKAGE ALIGNMENT', instruction: 'MOVE MOUSE OR WASD/ARROWS TO STEER THE STYLUS' },
        { id: 'SCALE', title: '2/4 SCALE ADJUSTMENT', instruction: 'PRESS 1 / 2 / 3, Q / E, OR SCROLL WHEEL TO RESIZE' },
        { id: 'REBOUND', title: '3/4 INDIRECT REBOUND', instruction: 'PRESS SPACE OR CLICK TO BANK A SIGNAL OFF A BUMPER' },
        { id: 'TRACE', title: '4/4 BLUEPRINT TRACE', instruction: 'FOLLOW THE CYAN SEGMENT ONTO THE GIANT WALL PATH' },
      ],
      linkage: {
        defaultScale: 1.0,
        primaryLinkLen: 1.28,
        secondaryLinkLen: 1.28,
        magnificationBase: 2.0,
        scalePresets: [0.8, 1.0, 1.2],
      },
    },
    {
      id: 'seal-02',
      code: 'SEAL 02',
      name: 'SPLIT MANIFOLD',
      splitLanes: true,
      dualTargetWindowSec: 22,
      bpm: 108,
      onTimeWindowSec: 0.095,
      inputWindowSec: 0.19,
      nodeCount: 5,
      loops: 2,
      pattern: [0, 2, 4, null, 1, 3, null, 4],
      hint: 'TIGHT WINDOW (±95ms) — SYNC WITH THE ACTIVE LANE PULSE',
      linkage: {
        defaultScale: 0.92,
        primaryLinkLen: 1.28,
        secondaryLinkLen: 1.28,
        magnificationBase: 2.1,
        scalePresets: [0.78, 0.95, 1.15],
      },
    },
    {
      id: 'seal-03',
      code: 'SEAL 03',
      name: 'HARMONIC LOCK',
      bpm: 114,
      nodeCount: 6,
      loops: 2,
      pattern: [0, 2, 4, 1, null, 3, 5, 2, 0, null, 4, 1],
      hint: 'KEEP PHASE ALIGNED THROUGH THE FULL SEQUENCE',
      linkage: {
        defaultScale: 1.08,
        primaryLinkLen: 1.32,
        secondaryLinkLen: 1.32,
        magnificationBase: 2.2,
        minScale: 0.8,
        maxScale: 1.3,
        scalePresets: [0.85, 1.05, 1.25],
      },
    },
  ];

  // =========================================================================
  // PROCEDURAL WEB AUDIO ENGINE
  // =========================================================================
  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.muted = this._loadMute();
    }

    _loadMute() {
      try {
        return localStorage.getItem(CONFIG.storageKeyMute) === '1';
      } catch {
        return false;
      }
    }

    _saveMute() {
      try {
        localStorage.setItem(CONFIG.storageKeyMute, this.muted ? '1' : '0');
      } catch {
        // Ignore storage errors in restricted contexts
      }
    }

    unlock() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    }

    toggleMute() {
      this.muted = !this.muted;
      this._saveMute();
      return this.muted;
    }

    _tone({ freq, endFreq = null, duration = 0.12, type = 'sine', gain = 0.12, attack = 0.005 }) {
      if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const amp = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq !== null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
      }
      amp.gain.setValueAtTime(0.0001, now);
      amp.gain.linearRampToValueAtTime(gain, now + attack);
      amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(amp);
      amp.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    playBeatTick(isAccent = false) {
      this._tone({
        freq: isAccent ? 660 : 420,
        endFreq: isAccent ? 310 : 210,
        duration: 0.055,
        type: 'triangle',
        gain: isAccent ? 0.055 : 0.032,
      });
    }

    playRestTick() {
      this._tone({
        freq: 220,
        endFreq: 165,
        duration: 0.045,
        type: 'sine',
        gain: 0.022,
      });
    }

    playHit(grade, nodeIndex) {
      const scale = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25];
      const base = scale[nodeIndex % scale.length];
      if (grade === 'PERFECT') {
        this._tone({ freq: base * 2, duration: 0.24, type: 'sine', gain: 0.14 });
        this._tone({ freq: base * 3, duration: 0.18, type: 'triangle', gain: 0.06 });
      } else {
        this._tone({ freq: base * 1.5, duration: 0.16, type: 'triangle', gain: 0.095 });
      }
    }

    playMiss() {
      this._tone({
        freq: 145,
        endFreq: 72,
        duration: 0.22,
        type: 'sawtooth',
        gain: 0.09,
        attack: 0.008,
      });
    }

    playStageClear() {
      const notes = [329.63, 392.0, 493.88, 659.25];
      notes.forEach((n, i) => {
        setTimeout(() => {
          this._tone({ freq: n, duration: 0.38, type: 'sine', gain: 0.11 });
        }, i * 85);
      });
    }

    playLockout() {
      const notes = [246.94, 196.0, 130.81];
      notes.forEach((n, i) => {
        setTimeout(() => {
          this._tone({ freq: n, duration: 0.32, type: 'sawtooth', gain: 0.065 });
        }, i * 110);
      });
    }
  }

  // =========================================================================
  // PARTICLE & SHOCKWAVE SYSTEM
  // =========================================================================
  class ParticleSystem {
    constructor() {
      this.ambient = [];
      this.sparks = [];
      this.rings = [];
      this._initAmbient(42);
    }

    _initAmbient(count) {
      this.ambient = Array.from({ length: count }, () => ({
        x: Math.random(),
        y: Math.random(),
        r: 0.8 + Math.random() * 2.1,
        vy: 0.012 + Math.random() * 0.025,
        vx: (Math.random() - 0.5) * 0.009,
        alpha: 0.14 + Math.random() * 0.28,
      }));
    }

    spawnBurst(x, y, color, count = 16) {
      for (let i = 0; i < count; i += 1) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.35;
        const speed = 75 + Math.random() * 190;
        this.sparks.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          life: 0.38 + Math.random() * 0.32,
          maxLife: 0.7,
          r: 1.5 + Math.random() * 2.8,
          color,
        });
      }
    }

    spawnRing(x, y, color, startR = 14, endR = 88) {
      this.rings.push({
        x,
        y,
        r: startR,
        endR,
        life: 0.42,
        maxLife: 0.42,
        color,
      });
    }

    update(dt) {
      for (const p of this.ambient) {
        p.x += p.vx * dt;
        p.y -= p.vy * dt;
        if (p.y < -0.02) {
          p.y = 1.02;
          p.x = Math.random();
        }
        if (p.x < -0.02) p.x = 1.02;
        if (p.x > 1.02) p.x = -0.02;
      }

      for (let i = this.sparks.length - 1; i >= 0; i -= 1) {
        const s = this.sparks[i];
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.vx *= Math.pow(0.08, dt);
        s.vy *= Math.pow(0.08, dt);
        s.life -= dt;
        if (s.life <= 0) this.sparks.splice(i, 1);
      }

      for (let i = this.rings.length - 1; i >= 0; i -= 1) {
        const ring = this.rings[i];
        ring.life -= dt;
        if (ring.life <= 0) {
          this.rings.splice(i, 1);
          continue;
        }
        const t = 1 - ring.life / ring.maxLife;
        ring.r = ring.r + (ring.endR - ring.r) * Math.min(1, dt * 11 + t * 0.08);
      }
    }

    drawAmbient(ctx, w, h) {
      ctx.save();
      for (const p of this.ambient) {
        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = CONFIG.colors.frost;
        ctx.beginPath();
        ctx.arc(p.x * w, p.y * h, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawEffects(ctx) {
      ctx.save();
      for (const ring of this.rings) {
        const alpha = Math.max(0, ring.life / ring.maxLife);
        ctx.globalAlpha = alpha * 0.85;
        ctx.strokeStyle = ring.color;
        ctx.lineWidth = 1.5 + alpha * 3;
        ctx.beginPath();
        ctx.arc(ring.x, ring.y, ring.r, 0, Math.PI * 2);
        ctx.stroke();
      }

      for (const s of this.sparks) {
        const alpha = Math.max(0, s.life / s.maxLife);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r * (0.4 + 0.6 * alpha), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // =========================================================================
  // REUSABLE PANTOGRAPH DATA MODEL (pure state + kinematics, zero Canvas code)
  // Tracks anchor, secondary pivot, linked arms, joints, miniature tracing
  // point, projected giant wall point, scale ratio, and current config.
  // =========================================================================
  class PantographModel {
    constructor(stageLinkage = null, playfield = CONFIG.playfield) {
      this.cx = playfield.cx;
      this.cy = playfield.cy;
      this.vaultR = playfield.vaultR;
      this.playfieldWidth = playfield.width;
      this.playfieldHeight = playfield.height;

      this.config = this._mergeConfig(stageLinkage);
      this.scaleRatio = this.config.defaultScale;
      this.targetScaleRatio = this.config.defaultScale;

      this.tipX = this.cx + this.vaultR * 0.88;
      this.tipY = this.cy;
      this.targetX = this.tipX;
      this.targetY = this.tipY;

      this.pulseFlash = 0;
      this.flashColor = CONFIG.colors.cyan;
      this.manualReticle = false;
      this.initialized = false;

      // Derived kinematic model state (updated exclusively by _solveKinematics)
      this.anchor = { x: 0, y: 0 };
      this.inputPoint = { x: 0, y: 0 }; // true pantograph input pin I = A + (1/M)*(O - A)
      this.outputPoint = { x: 0, y: 0 }; // true scaled giant-wall output point O = A + M*(I - A)
      this.joints = {};
      this.arms = [];
      this.miniatureTracePoint = {
        x: 0,
        y: 0,
        normX: 0.5,
        normY: 0.5,
        panel: { ...this.config.miniPanel },
      };
      this.projectedWallPoint = {
        x: 0,
        y: 0,
        side: 'RIGHT',
        wallX: 0,
        rawX: 0,
        rawY: 0,
        reach: 0,
        withinPlayfield: true,
      };
      this.transformDiagnostics = {
        magnification: 2.0,
        subdivisionRatio: 0.5,
        actualRatio: 2.0,
        ratioError: 0,
        collinearError: 0,
        parallelogramError: 0,
        isStable: true,
        isClamped: false,
        clampedReason: null,
      };
      this.reach = 0;
      this.minReach = 0;
      this.maxReach = 0;
      this.isClamped = false;

      // Bounded ring buffers of recent trace positions
      this.tracingHistory = [];
      this.wallHistory = [];
      this._maxHistory = 24;
      this._traceAccum = 0;

      this._solveKinematics();
    }

    _finiteOr(val, fallback) {
      return Number.isFinite(val) ? val : fallback;
    }

    _mergeConfig(stageLinkage) {
      const overrides = stageLinkage && typeof stageLinkage === 'object' ? stageLinkage : {};
      const miniPanel = {
        ...DEFAULT_LINKAGE_CONFIG.miniPanel,
        ...(overrides.miniPanel && typeof overrides.miniPanel === 'object' ? overrides.miniPanel : {}),
      };
      const rawPresets = Array.isArray(overrides.scalePresets) && overrides.scalePresets.length > 0
        ? overrides.scalePresets
        : DEFAULT_LINKAGE_CONFIG.scalePresets;

      const minMagnification = Math.max(1.2, this._finiteOr(overrides.minMagnification, DEFAULT_LINKAGE_CONFIG.minMagnification));
      const maxMagnification = Math.max(
        minMagnification + 0.1,
        Math.min(5.0, this._finiteOr(overrides.maxMagnification, DEFAULT_LINKAGE_CONFIG.maxMagnification)),
      );
      const magnificationBase = Math.max(
        1.25,
        Math.min(3.5, this._finiteOr(overrides.magnificationBase, DEFAULT_LINKAGE_CONFIG.magnificationBase)),
      );

      // Ensure scale bounds produce physically stable magnification M in [minMagnification, maxMagnification]
      const rawMinScale = Math.max(0.4, this._finiteOr(overrides.minScale, DEFAULT_LINKAGE_CONFIG.minScale));
      const rawMaxScale = Math.max(rawMinScale + 0.05, this._finiteOr(overrides.maxScale, DEFAULT_LINKAGE_CONFIG.maxScale));
      const minScale = Math.max(rawMinScale, minMagnification / magnificationBase);
      const maxScale = Math.max(minScale, Math.min(rawMaxScale, maxMagnification / magnificationBase));

      const primaryLinkLen = Math.max(0.8, this._finiteOr(overrides.primaryLinkLen, DEFAULT_LINKAGE_CONFIG.primaryLinkLen));
      const secondaryLinkLen = Math.max(0.8, this._finiteOr(overrides.secondaryLinkLen, DEFAULT_LINKAGE_CONFIG.secondaryLinkLen));
      const maxReachFactor = Math.max(0.8, Math.min(0.98, this._finiteOr(overrides.maxReachFactor, DEFAULT_LINKAGE_CONFIG.maxReachFactor)));
      const minReachClearance = Math.max(16, this._finiteOr(overrides.minReachClearance, DEFAULT_LINKAGE_CONFIG.minReachClearance));
      const bendSign = this._finiteOr(overrides.bendSign, DEFAULT_LINKAGE_CONFIG.bendSign) < 0 ? -1 : 1;

      const presets = rawPresets
        .filter((p) => Number.isFinite(p))
        .map((p) => Math.max(minScale, Math.min(maxScale, Math.round(p * 100) / 100)));

      return {
        ...DEFAULT_LINKAGE_CONFIG,
        ...overrides,
        primaryLinkLen,
        secondaryLinkLen,
        bendSign,
        magnificationBase,
        minMagnification,
        maxMagnification,
        maxReachFactor,
        minReachClearance,
        minScale: Math.round(minScale * 100) / 100,
        maxScale: Math.round(maxScale * 100) / 100,
        defaultScale: Math.max(
          minScale,
          Math.min(maxScale, this._finiteOr(overrides.defaultScale, DEFAULT_LINKAGE_CONFIG.defaultScale)),
        ),
        scalePresets: presets.length > 0 ? presets : [DEFAULT_LINKAGE_CONFIG.defaultScale],
        miniPanel,
      };
    }

    configure(stageLinkage, playfield = null) {
      if (playfield) {
        this.cx = playfield.cx;
        this.cy = playfield.cy;
        this.vaultR = playfield.vaultR;
        this.playfieldWidth = playfield.width;
        this.playfieldHeight = playfield.height;
      }
      this.config = this._mergeConfig(stageLinkage);
      this.scaleRatio = this._clampScale(this.config.defaultScale);
      this.targetScaleRatio = this.scaleRatio;
      this.resetTrace();
      this._solveKinematics();
    }

    _clampScale(ratio) {
      const safe = Number.isFinite(ratio) ? ratio : this.config.defaultScale;
      return Math.max(
        this.config.minScale,
        Math.min(this.config.maxScale, Math.round(safe * 100) / 100),
      );
    }

    _computeMagnification(scaleRatio) {
      const rawM = scaleRatio * this.config.magnificationBase;
      const magnification = Math.max(
        this.config.minMagnification,
        Math.min(this.config.maxMagnification, rawM),
      );
      return {
        magnification,
        subdivisionRatio: 1 / magnification, // exact similar-triangle fraction f = 1/M
      };
    }

    _getAnchorPos() {
      return {
        x: this.cx + this.vaultR * this.config.anchorOffsetX,
        y: this.cy + this.vaultR * this.config.anchorOffsetY,
      };
    }

    _getReachEnvelope() {
      const cfg = this.config;
      const l1 = this.vaultR * cfg.primaryLinkLen;
      const l2 = this.vaultR * cfg.secondaryLinkLen;
      const maxReach = (l1 + l2) * cfg.maxReachFactor;
      const minReach = Math.max(44, Math.abs(l1 - l2) + cfg.minReachClearance);
      return { l1, l2, minReach, maxReach };
    }

    /**
     * Exact forward scale-driven pantograph transformation:
     *   O = A + M * (I - A)
     * where M = scaleRatio * magnificationBase.
     */
    inputToOutput(ix, iy, scaleRatio = this.scaleRatio) {
      const anchor = this._getAnchorPos();
      const { magnification } = this._computeMagnification(scaleRatio);
      return {
        x: anchor.x + magnification * (ix - anchor.x),
        y: anchor.y + magnification * (iy - anchor.y),
        magnification,
      };
    }

    /**
     * Exact inverse pantograph transformation:
     *   I = A + (1 / M) * (O - A)
     */
    outputToInput(ox, oy, scaleRatio = this.scaleRatio) {
      const anchor = this._getAnchorPos();
      const { magnification, subdivisionRatio } = this._computeMagnification(scaleRatio);
      return {
        x: anchor.x + subdivisionRatio * (ox - anchor.x),
        y: anchor.y + subdivisionRatio * (oy - anchor.y),
        magnification,
      };
    }

    /**
     * Drives the pantograph directly from the miniature input tracing point I.
     * Transforms I -> O = A + M * (I - A) and clamps safely to prevent unstable reach.
     */
    setInputPoint(ix, iy) {
      if (!Number.isFinite(ix) || !Number.isFinite(iy)) return null;
      const out = this.inputToOutput(ix, iy, this.targetScaleRatio);
      const clamped = this.clampTarget(out.x, out.y);
      this.setTarget(clamped.x, clamped.y);
      return {
        input: this.outputToInput(clamped.x, clamped.y, this.targetScaleRatio),
        output: clamped,
      };
    }

    snapInputTo(ix, iy) {
      if (!Number.isFinite(ix) || !Number.isFinite(iy)) return null;
      const out = this.inputToOutput(ix, iy, this.scaleRatio);
      const clamped = this.clampTarget(out.x, out.y);
      this.snapTo(clamped.x, clamped.y);
      return {
        input: this.outputToInput(clamped.x, clamped.y, this.scaleRatio),
        output: clamped,
      };
    }

    setScaleRatio(ratio) {
      this.targetScaleRatio = this._clampScale(ratio);
      return this.targetScaleRatio;
    }

    snapScaleRatio(ratio) {
      const clamped = this._clampScale(ratio);
      this.scaleRatio = clamped;
      this.targetScaleRatio = clamped;
      this._solveKinematics();
      return clamped;
    }

    setManualReticle(active) {
      this.manualReticle = Boolean(active);
    }

    resetTrace() {
      this.tracingHistory = [];
      this.wallHistory = [];
      this._traceAccum = 0;
    }

    clampTarget(x, y) {
      const safeX = Number.isFinite(x) ? x : this.cx;
      const safeY = Number.isFinite(y) ? y : this.cy;
      const cfg = this.config;
      const dx = safeX - this.cx;
      const dy = safeY - this.cy;
      const maxVaultDist = this.vaultR * cfg.maxWorkspaceRadius;
      let cx = safeX;
      let cy = safeY;
      const dist = Math.hypot(dx, dy);
      let clamped = false;
      let clampedReason = null;

      if (dist > maxVaultDist) {
        cx = this.cx + (dx / dist) * maxVaultDist;
        cy = this.cy + (dy / dist) * maxVaultDist;
        clamped = true;
        clampedReason = 'WORKSPACE';
      }

      const anchor = this._getAnchorPos();
      const { minReach, maxReach } = this._getReachEnvelope();
      const ax = cx - anchor.x;
      const ay = cy - anchor.y;
      const ad = Math.hypot(ax, ay);
      if (ad < 1e-6) {
        cx = anchor.x + minReach;
        cy = anchor.y;
        clamped = true;
        clampedReason = 'MIN_REACH';
      } else if (ad > maxReach) {
        cx = anchor.x + (ax / ad) * maxReach;
        cy = anchor.y + (ay / ad) * maxReach;
        clamped = true;
        clampedReason = 'MAX_REACH';
      } else if (ad < minReach) {
        cx = anchor.x + (ax / ad) * minReach;
        cy = anchor.y + (ay / ad) * minReach;
        clamped = true;
        clampedReason = 'MIN_REACH';
      }
      return { x: cx, y: cy, clamped, clampedReason };
    }

    snapTo(x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      const safe = this.clampTarget(x, y);
      this.tipX = safe.x;
      this.tipY = safe.y;
      this.targetX = safe.x;
      this.targetY = safe.y;
      this.initialized = true;
      this._solveKinematics();
    }

    setTarget(x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      const safe = this.clampTarget(x, y);
      this.targetX = safe.x;
      this.targetY = safe.y;
      if (!this.initialized) {
        this.snapTo(safe.x, safe.y);
      }
    }

    triggerStamp(color) {
      this.pulseFlash = 1;
      this.flashColor = color;
    }

    update(dt) {
      const safeDt = Number.isFinite(dt) ? Math.max(0, dt) : 0;
      const follow = 1 - Math.exp(-this.config.followSpeed * safeDt);
      this.tipX += (this.targetX - this.tipX) * follow;
      this.tipY += (this.targetY - this.tipY) * follow;

      const scaleFollow = 1 - Math.exp(-this.config.scaleLerpSpeed * safeDt);
      this.scaleRatio += (this.targetScaleRatio - this.scaleRatio) * scaleFollow;
      this.pulseFlash = Math.max(0, this.pulseFlash - safeDt * 3.8);

      this._solveKinematics();

      this._traceAccum += safeDt;
      if (this._traceAccum >= 0.04) {
        this._traceAccum = 0;
        this.tracingHistory.push({
          x: this.miniatureTracePoint.x,
          y: this.miniatureTracePoint.y,
        });
        if (this.tracingHistory.length > this._maxHistory) {
          this.tracingHistory.shift();
        }
        this.wallHistory.push({
          x: this.projectedWallPoint.x,
          y: this.projectedWallPoint.y,
        });
        if (this.wallHistory.length > this._maxHistory) {
          this.wallHistory.shift();
        }
      }
    }

    _solveElbow(ox, oy, tx, ty, l1, l2, bendSign, minReach, maxReach) {
      const dx = tx - ox;
      const dy = ty - oy;
      const rawDist = Math.hypot(dx, dy);
      const safeDist = Math.max(minReach, Math.min(maxReach, rawDist || minReach));
      const baseAngle = Math.atan2(dy, dx);
      const cosA = (l1 * l1 + safeDist * safeDist - l2 * l2) / (2 * l1 * safeDist);
      // Clamp away from exact ±1 singularity so Math.acos remains numerically stable
      const clampedCos = Math.max(-0.9999, Math.min(0.9999, cosA));
      const angle = baseAngle + bendSign * Math.acos(clampedCos);

      // Reconstruct exact endpoint consistent with safeDist if clamped
      const outX = ox + Math.cos(baseAngle) * safeDist;
      const outY = oy + Math.sin(baseAngle) * safeDist;
      return {
        elbow: {
          x: ox + Math.cos(angle) * l1,
          y: oy + Math.sin(angle) * l1,
        },
        output: { x: outX, y: outY },
        reach: rawDist,
        safeDist,
        minReach,
        maxReach,
        isClamped: rawDist > maxReach || rawDist < minReach,
        clampedReason: rawDist > maxReach ? 'MAX_REACH' : rawDist < minReach ? 'MIN_REACH' : null,
      };
    }

    _solveKinematics() {
      const cfg = this.config;
      const anchor = this._getAnchorPos();
      const { l1, l2, minReach, maxReach } = this._getReachEnvelope();
      const { magnification, subdivisionRatio: f } = this._computeMagnification(this.scaleRatio);

      // Solve primary two-link arm A -> E -> O safely inside stable reach envelope
      const ik = this._solveElbow(
        anchor.x,
        anchor.y,
        this.tipX,
        this.tipY,
        l1,
        l2,
        cfg.bendSign,
        minReach,
        maxReach,
      );
      const E = ik.elbow;
      const O = ik.output;

      // Exact classical similar-triangle pantograph parallelogram (M, E, N, I):
      //   M = A + f * (E - A)
      //   N = E + f * (O - E)
      //   I = M + f * (O - E) === A + f * (O - A)
      // Guarantees collinearity (A, I, O) and exact ratio ||O - A|| / ||I - A|| === M.
      const M = {
        x: anchor.x + f * (E.x - anchor.x),
        y: anchor.y + f * (E.y - anchor.y),
      };
      const N = {
        x: E.x + f * (O.x - E.x),
        y: E.y + f * (O.y - E.y),
      };
      const I = {
        x: M.x + f * (O.x - E.x),
        y: M.y + f * (O.y - E.y),
      };

      // Verify mathematical invariants live (ratio, collinearity, parallelogram rigidity)
      const vIAx = I.x - anchor.x;
      const vIAy = I.y - anchor.y;
      const vOAx = O.x - anchor.x;
      const vOAy = O.y - anchor.y;
      const lenIA = Math.hypot(vIAx, vIAy);
      const lenOA = Math.hypot(vOAx, vOAy);
      const actualRatio = lenIA > 1e-6 ? lenOA / lenIA : magnification;
      const ratioError = Math.abs(actualRatio - magnification);
      const cross = Math.abs(vIAx * vOAy - vIAy * vOAx);
      const collinearError = lenIA * lenOA > 1e-6 ? cross / (lenIA * lenOA) : 0;

      const dMI = Math.hypot(I.x - M.x, I.y - M.y);
      const dEN = Math.hypot(N.x - E.x, N.y - E.y);
      const dME = Math.hypot(E.x - M.x, E.y - M.y);
      const dIN = Math.hypot(N.x - I.x, N.y - I.y);
      const parallelogramError = Math.max(Math.abs(dMI - dEN), Math.abs(dME - dIN));

      this.anchor = { x: anchor.x, y: anchor.y };
      this.inputPoint = { x: I.x, y: I.y };
      this.outputPoint = { x: O.x, y: O.y };
      this.reach = ik.reach;
      this.minReach = minReach;
      this.maxReach = maxReach;
      this.isClamped = ik.isClamped;

      this.transformDiagnostics = {
        magnification,
        subdivisionRatio: f,
        actualRatio,
        ratioError,
        collinearError,
        parallelogramError,
        isStable: !ik.isClamped && ratioError < 1e-5 && collinearError < 1e-5 && parallelogramError < 1e-5,
        isClamped: ik.isClamped,
        clampedReason: ik.clampedReason,
      };

      this.joints = {
        anchor: { id: 'anchor', x: anchor.x, y: anchor.y, radius: 10, role: 'anchor', accent: CONFIG.colors.brass },
        midPrimary: { id: 'midPrimary', x: M.x, y: M.y, radius: 5, role: 'brace', accent: CONFIG.colors.gold },
        foreMid: { id: 'foreMid', x: N.x, y: N.y, radius: 5, role: 'brace', accent: CONFIG.colors.steelEdge },
        elbow: { id: 'elbow', x: E.x, y: E.y, radius: 8, role: 'elbow', accent: CONFIG.colors.brass },
        inputPin: { id: 'inputPin', x: I.x, y: I.y, radius: 6, role: 'input', accent: CONFIG.colors.cyan },
        tip: { id: 'tip', x: O.x, y: O.y, radius: 8, role: 'output', accent: CONFIG.colors.gold },
      };

      const makeArm = (id, role, fromKey, toKey, width, highlight) => {
        const a = this.joints[fromKey];
        const b = this.joints[toKey];
        return {
          id,
          role,
          from: fromKey,
          to: toKey,
          x1: a.x,
          y1: a.y,
          x2: b.x,
          y2: b.y,
          length: Math.hypot(b.x - a.x, b.y - a.y),
          width,
          highlight,
        };
      };

      this.arms = [
        makeArm('braceInput', 'parallelogram', 'midPrimary', 'inputPin', 5.5, 'rgba(94, 231, 255, 0.48)'),
        makeArm('braceReturn', 'parallelogram', 'inputPin', 'foreMid', 5.5, 'rgba(217, 164, 65, 0.48)'),
        makeArm('upperPrimary', 'primary', 'anchor', 'elbow', 10, 'rgba(94, 231, 255, 0.58)'),
        makeArm('forePrimary', 'primary', 'elbow', 'tip', 8.5, 'rgba(156, 216, 245, 0.72)'),
      ];

      // Miniature tracing source point normalized from exact input pin I -> BP-02 panel
      this.miniatureTracePoint = this.mapInputToMiniPanel(I.x, I.y, this.scaleRatio);

      // True projected giant-wall output point directly reflects O = A + M*(I - A)
      const side = O.x >= this.cx ? 'RIGHT' : 'LEFT';
      const wallX = side === 'RIGHT' ? this.playfieldWidth - 152 : 152;
      const withinPlayfield = O.x >= 152 && O.x <= this.playfieldWidth - 152 && O.y >= 64 && O.y <= this.playfieldHeight - 64;
      this.projectedWallPoint = {
        x: O.x,
        y: O.y,
        rawX: O.x,
        rawY: O.y,
        side,
        wallX,
        reach: lenOA,
        withinPlayfield,
      };
    }

    mapInputToMiniPanel(ix, iy, scaleRatio = this.scaleRatio) {
      const cfg = this.config;
      const anchor = this._getAnchorPos();
      const { maxReach } = this._getReachEnvelope();
      const { subdivisionRatio: f } = this._computeMagnification(scaleRatio);
      const mp = cfg.miniPanel;
      const span = Math.max(1, maxReach * f);
      const normX = Math.max(0, Math.min(1, (ix - anchor.x) / span));
      const normY = Math.max(0, Math.min(1, 0.8 + (iy - anchor.y) / span));
      return {
        x: mp.x + normX * mp.w,
        y: mp.y + normY * mp.h,
        normX,
        normY,
        panel: { ...mp },
      };
    }

    getSnapshot() {
      return {
        config: { ...this.config, scalePresets: [...this.config.scalePresets], miniPanel: { ...this.config.miniPanel } },
        scaleRatio: this.scaleRatio,
        targetScaleRatio: this.targetScaleRatio,
        anchor: { ...this.anchor },
        inputPoint: { ...this.inputPoint },
        outputPoint: { ...this.outputPoint },
        joints: Object.fromEntries(Object.entries(this.joints).map(([k, v]) => [k, { ...v }])),
        arms: this.arms.map((a) => ({ ...a })),
        miniatureTracePoint: {
          ...this.miniatureTracePoint,
          panel: { ...this.miniatureTracePoint.panel },
        },
        projectedWallPoint: { ...this.projectedWallPoint },
        transformDiagnostics: { ...this.transformDiagnostics },
        reach: this.reach,
        minReach: this.minReach,
        maxReach: this.maxReach,
        isClamped: this.isClamped,
      };
    }
  }

  // =========================================================================
  // PURE PANTOGRAPH CANVAS RENDERER (reads PantographModel, zero IK/state mutation)
  // =========================================================================
  class PantographRenderer {
    _drawStrut(ctx, arm) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.lineWidth = arm.width + 3;
      ctx.beginPath();
      ctx.moveTo(arm.x1, arm.y1 + 3);
      ctx.lineTo(arm.x2, arm.y2 + 3);
      ctx.stroke();

      ctx.strokeStyle = CONFIG.colors.steelMid;
      ctx.lineWidth = arm.width;
      ctx.beginPath();
      ctx.moveTo(arm.x1, arm.y1);
      ctx.lineTo(arm.x2, arm.y2);
      ctx.stroke();

      ctx.strokeStyle = arm.highlight;
      ctx.lineWidth = Math.max(1.2, arm.width * 0.28);
      ctx.beginPath();
      ctx.moveTo(arm.x1, arm.y1);
      ctx.lineTo(arm.x2, arm.y2);
      ctx.stroke();
      ctx.restore();
    }

    _drawJoint(ctx, joint) {
      ctx.save();
      ctx.fillStyle = CONFIG.colors.steelDark;
      ctx.strokeStyle = joint.accent || CONFIG.colors.brass;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(joint.x, joint.y, joint.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#e7f4ff';
      ctx.beginPath();
      ctx.arc(joint.x, joint.y, joint.radius * 0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    drawWallProjection(ctx, model) {
      const anchor = model.anchor;
      const inputPin = model.joints.inputPin;
      const wp = model.projectedWallPoint;
      if (!anchor || !inputPin || !wp) return;

      ctx.save();
      // Exact collinear similarity ray A -> I -> O proving scale-driven projection
      ctx.strokeStyle = 'rgba(94, 231, 255, 0.2)';
      ctx.lineWidth = 1.1;
      ctx.setLineDash([4, 5]);
      ctx.beginPath();
      ctx.moveTo(anchor.x, anchor.y);
      ctx.lineTo(wp.x, wp.y);
      ctx.stroke();
      ctx.setLineDash([]);

      // Recent scaled output trace trail on the giant wall
      if (model.wallHistory.length > 1) {
        ctx.strokeStyle = 'rgba(94, 231, 255, 0.18)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(model.wallHistory[0].x, model.wallHistory[0].y);
        for (let i = 1; i < model.wallHistory.length; i += 1) {
          ctx.lineTo(model.wallHistory[i].x, model.wallHistory[i].y);
        }
        ctx.stroke();
      }

      // Giant wall projection crosshair at the exact scaled output O
      ctx.strokeStyle = model.transformDiagnostics.isStable
        ? 'rgba(246, 196, 83, 0.42)'
        : 'rgba(255, 107, 107, 0.6)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(wp.x, wp.y, 12, 0, Math.PI * 2);
      ctx.moveTo(wp.x - 16, wp.y);
      ctx.lineTo(wp.x - 8, wp.y);
      ctx.moveTo(wp.x + 8, wp.y);
      ctx.lineTo(wp.x + 16, wp.y);
      ctx.stroke();
      ctx.restore();
    }

    drawMiniatureTrace(ctx, model, tracePath = null) {
      const mt = model.miniatureTracePoint;
      if (!mt) return;
      const p = mt.panel;

      ctx.save();
      // Miniature drafting trace box
      ctx.fillStyle = 'rgba(4, 14, 26, 0.64)';
      ctx.strokeStyle = 'rgba(94, 210, 245, 0.28)';
      ctx.lineWidth = 0.9;
      ctx.fillRect(p.x, p.y, p.w, p.h);
      ctx.strokeRect(p.x, p.y, p.w, p.h);

      // Mini crosshairs
      ctx.strokeStyle = 'rgba(156, 216, 245, 0.14)';
      ctx.beginPath();
      ctx.moveTo(p.x + p.w * 0.5, p.y + 2);
      ctx.lineTo(p.x + p.w * 0.5, p.y + p.h - 2);
      ctx.moveTo(p.x + 2, p.y + p.h * 0.5);
      ctx.lineTo(p.x + p.w - 2, p.y + p.h * 0.5);
      ctx.stroke();

      // Synchronized miniature blueprint pattern matching giant wall target path
      if (tracePath && tracePath.segments && tracePath.segments.length > 0) {
        const segs = tracePath.segments;
        const activeIdx = tracePath.activeIndex;

        // Faint full blueprint pattern
        ctx.strokeStyle = 'rgba(94, 210, 245, 0.24)';
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 2]);
        ctx.beginPath();
        for (const seg of segs) {
          ctx.moveTo(seg.miniFrom.x, seg.miniFrom.y);
          ctx.lineTo(seg.miniTo.x, seg.miniTo.y);
        }
        ctx.stroke();
        ctx.setLineDash([]);

        // Completed miniature segments (mint)
        ctx.strokeStyle = 'rgba(94, 242, 184, 0.78)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (const seg of segs) {
          if (!seg.completed) continue;
          ctx.moveTo(seg.miniFrom.x, seg.miniFrom.y);
          ctx.lineTo(seg.miniTo.x, seg.miniTo.y);
        }
        ctx.stroke();

        // Next segment preview (gold dashed)
        const nextSeg = activeIdx >= 0 && activeIdx + 1 < segs.length ? segs[activeIdx + 1] : null;
        if (nextSeg) {
          ctx.strokeStyle = 'rgba(246, 196, 83, 0.68)';
          ctx.lineWidth = 1.2;
          ctx.setLineDash([2.5, 2]);
          ctx.beginPath();
          ctx.moveTo(nextSeg.miniFrom.x, nextSeg.miniFrom.y);
          ctx.lineTo(nextSeg.miniTo.x, nextSeg.miniTo.y);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Active miniature segment & progress fill
        const activeSeg = activeIdx >= 0 && activeIdx < segs.length ? segs[activeIdx] : null;
        if (activeSeg) {
          ctx.strokeStyle = 'rgba(94, 231, 255, 0.55)';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(activeSeg.miniFrom.x, activeSeg.miniFrom.y);
          ctx.lineTo(activeSeg.miniTo.x, activeSeg.miniTo.y);
          ctx.stroke();

          if (activeSeg.progress > 0) {
            const px = activeSeg.miniFrom.x + (activeSeg.miniTo.x - activeSeg.miniFrom.x) * activeSeg.progress;
            const py = activeSeg.miniFrom.y + (activeSeg.miniTo.y - activeSeg.miniFrom.y) * activeSeg.progress;
            ctx.strokeStyle = CONFIG.colors.gold;
            ctx.lineWidth = 1.9;
            ctx.beginPath();
            ctx.moveTo(activeSeg.miniFrom.x, activeSeg.miniFrom.y);
            ctx.lineTo(px, py);
            ctx.stroke();
          }

          ctx.fillStyle = CONFIG.colors.cyan;
          ctx.beginPath();
          ctx.arc(activeSeg.miniTo.x, activeSeg.miniTo.y, 1.9, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Historical trace path
      if (model.tracingHistory.length > 1) {
        ctx.strokeStyle = 'rgba(94, 231, 255, 0.42)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(model.tracingHistory[0].x, model.tracingHistory[0].y);
        for (let i = 1; i < model.tracingHistory.length; i += 1) {
          ctx.lineTo(model.tracingHistory[i].x, model.tracingHistory[i].y);
        }
        ctx.stroke();
      }

      // Live miniature tracing point
      ctx.fillStyle = CONFIG.colors.gold;
      ctx.beginPath();
      ctx.arc(mt.x, mt.y, 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    draw(ctx, model) {
      const anchor = model.anchor;
      const tip = model.joints.tip;
      if (!tip) return;

      // Ground carriage rail
      ctx.save();
      ctx.fillStyle = '#0d1b2c';
      ctx.strokeStyle = 'rgba(156, 216, 245, 0.28)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(anchor.x, anchor.y, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // Secondary and primary linked arms directly from model.arms
      for (const arm of model.arms) {
        this._drawStrut(ctx, arm);
      }

      // Structural joints directly from model.joints (skip tip, drawn below with glow)
      for (const key of ['anchor', 'midPrimary', 'foreMid', 'elbow', 'inputPin']) {
        if (model.joints[key]) {
          this._drawJoint(ctx, model.joints[key]);
        }
      }

      // Cryo stylus tip scaled subtly with model.scaleRatio
      const tipScale = 0.85 + model.scaleRatio * 0.2;
      const glowR = (14 + model.pulseFlash * 18) * tipScale;
      ctx.save();
      const grad = ctx.createRadialGradient(tip.x, tip.y, 2, tip.x, tip.y, glowR);
      grad.addColorStop(0, model.pulseFlash > 0.1 ? model.flashColor : CONFIG.colors.cyan);
      grad.addColorStop(1, 'rgba(94, 231, 255, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, glowR, 0, Math.PI * 2);
      ctx.fill();

      if (model.manualReticle) {
        const retR = 14 * tipScale;
        ctx.strokeStyle = 'rgba(246, 196, 83, 0.72)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(tip.x, tip.y, retR, 0, Math.PI * 2);
        ctx.moveTo(tip.x - retR - 4, tip.y);
        ctx.lineTo(tip.x - retR + 3, tip.y);
        ctx.moveTo(tip.x + retR - 3, tip.y);
        ctx.lineTo(tip.x + retR + 4, tip.y);
        ctx.moveTo(tip.x, tip.y - retR - 4);
        ctx.lineTo(tip.x, tip.y - retR + 3);
        ctx.moveTo(tip.x, tip.y + retR - 3);
        ctx.lineTo(tip.x, tip.y + retR + 4);
        ctx.stroke();
      }

      ctx.fillStyle = '#071422';
      ctx.strokeStyle = model.pulseFlash > 0.1 ? model.flashColor : CONFIG.colors.gold;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, tip.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 2.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // =========================================================================
  // DETERMINISTIC ELAPSED-TIME BEAT / TIMING CLOCK
  // Driven strictly by elapsed seconds (never frame counts).
  // Judges actions as EARLY, ON TIME, LATE, or MISS using signed offset.
  // =========================================================================
  class BeatClock {
    constructor(options = {}) {
      this.bpm = 90;
      this.beatIntervalSec = 60 / 90;
      this.onTimeWindowSec = CONFIG.perfectWindowSec;
      this.inputWindowSec = CONFIG.goodWindowSec;
      this.leadInBeats = CONFIG.leadInBeats;
      this.elapsedSec = 0;
      this.lastBeatIndex = -999;
      this.lastTimingLabel = '';
      this.lastSignedDeltaMs = 0;
      this.configure(options);
    }

    configure(options = {}) {
      const bpm = Number.isFinite(options.bpm) && options.bpm > 0 ? options.bpm : this.bpm;
      this.bpm = bpm;
      this.beatIntervalSec =
        Number.isFinite(options.beatIntervalSec) && options.beatIntervalSec > 0
          ? options.beatIntervalSec
          : 60 / bpm;
      this.onTimeWindowSec =
        Number.isFinite(options.onTimeWindowSec) && options.onTimeWindowSec > 0
          ? options.onTimeWindowSec
          : CONFIG.perfectWindowSec;
      this.inputWindowSec =
        Number.isFinite(options.inputWindowSec) && options.inputWindowSec >= this.onTimeWindowSec
          ? options.inputWindowSec
          : Math.max(this.onTimeWindowSec, CONFIG.goodWindowSec);
      this.leadInBeats = Number.isFinite(options.leadInBeats) ? Math.max(0, options.leadInBeats) : CONFIG.leadInBeats;
    }

    reset() {
      this.elapsedSec = -this.leadInBeats * this.beatIntervalSec;
      this.lastBeatIndex = -999;
      this.lastTimingLabel = '';
      this.lastSignedDeltaMs = 0;
    }

    advance(dt) {
      const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
      this.elapsedSec += safeDt;
      const beatIndex = Math.floor(this.elapsedSec / this.beatIntervalSec);
      const crossed = beatIndex > this.lastBeatIndex && beatIndex >= -this.leadInBeats;
      if (crossed) {
        this.lastBeatIndex = beatIndex;
      }
      return { beatIndex, crossed, phase: this.getPhase() };
    }

    getBeatTime(beatIndex) {
      return beatIndex * this.beatIntervalSec;
    }

    getPhase() {
      const raw = this.elapsedSec / this.beatIntervalSec;
      return raw - Math.floor(raw);
    }

    // Deterministic visual beat indicator pulse (0..1) computed strictly from elapsed time
    getPulseStrength() {
      const phase = this.getPhase();
      return Math.pow(Math.max(0, 1 - phase * 2.2), 2);
    }

    judge(targetTimeSec, actionTimeSec = this.elapsedSec) {
      const signedDeltaSec = actionTimeSec - targetTimeSec;
      const absDeltaSec = Math.abs(signedDeltaSec);
      let label = 'MISS';
      if (absDeltaSec <= this.onTimeWindowSec) {
        label = 'ON TIME';
      } else if (absDeltaSec <= this.inputWindowSec) {
        label = signedDeltaSec < 0 ? 'EARLY' : 'LATE';
      }
      this.lastTimingLabel = label;
      this.lastSignedDeltaMs = Math.round(signedDeltaSec * 1000);
      return {
        label,
        signedDeltaSec,
        signedDeltaMs: this.lastSignedDeltaMs,
        absDeltaSec,
        inWindow: label !== 'MISS',
      };
    }
  }

  // =========================================================================
  // CORE GAME ENGINE
  // =========================================================================
  class CryoPantographGame {
    constructor() {
      this.canvas = document.getElementById('gameCanvas');
      if (!this.canvas) {
        throw new Error('CryoPantographGame: #gameCanvas element not found.');
      }
      this.ctx = this.canvas.getContext('2d', { alpha: false });
      if (!this.ctx) {
        throw new Error('CryoPantographGame: 2D canvas context unavailable.');
      }
      this.shell = this.canvas.parentElement || document.body;
      this.playfield = CONFIG.playfield;
      this.monoFont =
        getComputedStyle(document.body).getPropertyValue('--font-mono').trim() ||
        'monospace';

      this.audio = new AudioEngine();
      this.particles = new ParticleSystem();
      this.beatClock = new BeatClock({
        bpm: STAGES[0].bpm,
        onTimeWindowSec: CONFIG.perfectWindowSec,
        inputWindowSec: CONFIG.goodWindowSec,
        leadInBeats: CONFIG.leadInBeats,
      });
      this.rig = new PantographModel(STAGES[0].linkage, this.playfield);
      this.pantographRenderer = new PantographRenderer();

      // DOM hooks
      this.ui = {
        overlay: document.getElementById('overlay'),
        titlePanel: document.getElementById('titlePanel'),
        levelSelectPanel: document.getElementById('levelSelectPanel'),
        tutorialPanel: document.getElementById('tutorialPanel'),
        pausePanel: document.getElementById('pausePanel'),
        clearPanel: document.getElementById('clearPanel'),
        failPanel: document.getElementById('failPanel'),
        levelGrid: document.getElementById('levelGrid'),
        audioBtn: document.getElementById('audioBtn'),
        audioLabel: document.getElementById('audioLabel'),
        pauseBtn: document.getElementById('pauseBtn'),
        restartBtn: document.getElementById('restartBtn'),
        startBtn: document.getElementById('startBtn'),
        levelSelectBtn: document.getElementById('levelSelectBtn'),
        tutorialBtn: document.getElementById('tutorialBtn'),
        levelTutorialBtn: document.getElementById('levelTutorialBtn'),
        levelBackBtn: document.getElementById('levelBackBtn'),
        tutorialPlayBtn: document.getElementById('tutorialPlayBtn'),
        tutorialLevelsBtn: document.getElementById('tutorialLevelsBtn'),
        tutorialBackBtn: document.getElementById('tutorialBackBtn'),
        resumeBtn: document.getElementById('resumeBtn'),
        pauseRestartBtn: document.getElementById('pauseRestartBtn'),
        pauseLevelsBtn: document.getElementById('pauseLevelsBtn'),
        pauseTitleBtn: document.getElementById('pauseTitleBtn'),
        nextStageBtn: document.getElementById('nextStageBtn'),
        replayStageBtn: document.getElementById('replayStageBtn'),
        clearLevelsBtn: document.getElementById('clearLevelsBtn'),
        clearTitleBtn: document.getElementById('clearTitleBtn'),
        retryFailBtn: document.getElementById('retryFailBtn'),
        failLevelsBtn: document.getElementById('failLevelsBtn'),
        failTitleBtn: document.getElementById('failTitleBtn'),
        bestScoreText: document.getElementById('bestScoreText'),
        clearEyebrow: document.getElementById('clearEyebrow'),
        clearTitle: document.getElementById('clearTitle'),
        clearScore: document.getElementById('clearScore'),
        clearAccuracy: document.getElementById('clearAccuracy'),
        clearCombo: document.getElementById('clearCombo'),
        failScore: document.getElementById('failScore'),
        failHits: document.getElementById('failHits'),
        failCombo: document.getElementById('failCombo'),
        hintText: document.getElementById('hintText'),
      };

      // Viewport & high-DPI scaling metrics (CSS pixels)
      this.viewportWidth = 0;
      this.viewportHeight = 0;
      this.dpr = 1;

      // Uniform transform mapping logical playfield -> CSS viewport pixels
      this.playfieldScale = 1;
      this.playfieldOffsetX = 0;
      this.playfieldOffsetY = 0;

      // Logical playfield center & vault radius (constant for preserved proportions)
      this.cx = this.playfield.cx;
      this.cy = this.playfield.cy;
      this.vaultR = this.playfield.vaultR;

      // Persistent best score & per-stage progress
      this.bestScore = this._loadBestScore();
      this.stageProgress = this._loadProgress();
      this.levelCards = [];
      this._levelGridBuilt = false;

      // State machine: TITLE | LEVEL_SELECT | TUTORIAL | PLAYING | PAUSED | LEVEL_COMPLETE | GAME_OVER
      this.state = GAME_STATES.TITLE;
      this.stageIndex = 0;
      this.totalScore = 0;
      this.stageScore = 0;
      this.combo = 0;
      this.maxCombo = 0;
      this.stability = CONFIG.maxStability;
      this.hits = 0;
      this.perfects = 0;
      this.misses = 0;
      this.totalTargets = 0;
      this.fractureBreaches = 0;
      this.stageElapsedSec = 0;
      this._stageScoreAwarded = false;
      this.lastResultSummary = null;

      // Rhythm timeline
      this.elapsed = 0;
      this.songTime = 0;
      this.beatSec = 60 / 90;
      this.lastBeatIndex = -999;
      this.sequence = []; // { beatIndex, node, judged, result }
      this.tracePath = this._buildTracePath(STAGES[0]);
      this.traceOnPath = true;
      this.traceDistance = 0;

      // Indirect-rebound signal system (signals must bounce off angled bumpers)
      this.bumperFlashes = { UL: 0, UR: 0, LL: 0, LR: 0 };
      this.reboundSignals = [];
      this.reboundMarkers = [];
      this.reboundPreview = null;

      // Controlled Level 1 tutorial room progression (one concept at a time)
      this.tutorialRoom = {
        active: false,
        stepIndex: 0,
        completed: false,
        steps: [],
        doneFlags: {},
      };

      // Level 2 split-lane cryo manifold state (each lane owns rig, bumpers, trace & hazard)
      this.splitLanes = [];
      this.dualTargetWindowSec = 0;
      this.dualTargetTimer = 0;
      this.feedbackText = '';
      this.feedbackColor = CONFIG.colors.cyan;
      this.feedbackTimer = 0;
      this.shakeTime = 0;
      this.shakeDuration = 0.16;
      this.shakeIntensity = 0;
      this.shakeOffsetX = 0;
      this.shakeOffsetY = 0;
      this.dialRotation = 0;
      this.beatPulse = 0;

      // Input state (steering, pantograph scale ratio, simultaneous command guards)
      this.keysHeld = new Set();
      this.pantographScale = 1.0;
      this.manualSteerActive = false;
      this.manualSteerX = this.cx + this.vaultR * 0.88;
      this.manualSteerY = this.cy;
      this.manualIdleTimer = 0;
      this.inputSource = 'AUTO'; // 'AUTO' | 'KEY' | 'MOUSE'
      this.pulseCooldown = 0;
      this.blockedHintText = '';
      this.blockedHintTimer = 0;

      // Single animation loop & idempotent listener registry state
      this._lastFrameTs = null;
      this._rafId = null;
      this._isRunning = false;
      this._eventsBound = false;
      this._listeners = [];
      this._resizeObserver = null;
      this._dprMediaQuery = null;

      this._onResize = () => this._resize();
      this._onDprChange = () => {
        this._resize();
        this._watchDpr();
      };
      this._onVisibilityChange = () => {
        this._clearHeldInputs();
        if (!document.hidden) {
          this._lastFrameTs = null;
        }
      };
      this._onBlur = () => this._clearHeldInputs();

      // Seed pantograph position so the initial frame renders cleanly on the ring
      this.rig.snapTo(this.cx + this.vaultR * 0.88, this.cy);

      // Precompute deterministic frozen vault scene geometry (pure render path)
      this.fractureZones = this._buildFractureZones();
      this.wallBlueprintData = this._buildWallBlueprintData();

      this._initLevelSelect();
      this._bindEvents();
      this._syncAudioLabel();
      this._updateBestScoreText();
      this._resize();
      this._watchDpr();
      this._setState(GAME_STATES.TITLE);
      this.startLoop();
    }

    _loadProgress() {
      try {
        const raw = localStorage.getItem(CONFIG.storageKeyProgress);
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === 'object' ? parsed : {};
      } catch {
        return {};
      }
    }

    _saveStageProgress(stageId, score, accuracy) {
      const prev = this.stageProgress[stageId] || { cleared: false, bestScore: 0, bestAccuracy: 0 };
      this.stageProgress[stageId] = {
        cleared: true,
        bestScore: Math.max(prev.bestScore || 0, score),
        bestAccuracy: Math.max(prev.bestAccuracy || 0, accuracy),
      };
      try {
        localStorage.setItem(CONFIG.storageKeyProgress, JSON.stringify(this.stageProgress));
      } catch {
        // Ignore storage restrictions
      }
    }

    _initLevelSelect() {
      if (this._levelGridBuilt || !this.ui.levelGrid) return;
      this._levelGridBuilt = true;
      this.levelCards = [];

      STAGES.forEach((stage, index) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'level-card';
        btn.setAttribute('role', 'listitem');
        btn.setAttribute('data-stage-index', String(index));

        const top = document.createElement('div');
        top.className = 'level-card-top';

        const codeEl = document.createElement('span');
        codeEl.className = 'level-code';
        codeEl.textContent = stage.code;

        const statusEl = document.createElement('span');
        statusEl.className = 'level-status';

        top.appendChild(codeEl);
        top.appendChild(statusEl);

        const nameEl = document.createElement('span');
        nameEl.className = 'level-name';
        nameEl.textContent = stage.name;

        const metaEl = document.createElement('span');
        metaEl.className = 'level-meta';
        metaEl.textContent = `${stage.bpm} BPM • ${stage.nodeCount} NODES • ${stage.loops}×`;

        const bestEl = document.createElement('span');
        bestEl.className = 'level-best';

        btn.appendChild(top);
        btn.appendChild(nameEl);
        btn.appendChild(metaEl);
        btn.appendChild(bestEl);

        this.ui.levelGrid.appendChild(btn);
        this.levelCards.push({ btn, statusEl, bestEl, stage });
      });

      this._refreshLevelSelect();
    }

    _refreshLevelSelect() {
      for (const card of this.levelCards) {
        const entry = this.stageProgress[card.stage.id];
        const cleared = Boolean(entry && entry.cleared);
        card.btn.classList.toggle('cleared', cleared);
        card.statusEl.textContent = cleared ? 'CLEARED' : 'OPEN';
        card.bestEl.textContent = cleared
          ? `BEST ${String(entry.bestScore || 0).padStart(6, '0')} • ${entry.bestAccuracy || 0}%`
          : 'NOT CALIBRATED';
      }
    }

    _on(target, type, handler, options) {
      if (!target || typeof target.addEventListener !== 'function') return;
      target.addEventListener(type, handler, options);
      this._listeners.push({ target, type, handler, options });
    }

    _loadBestScore() {
      try {
        return Number(localStorage.getItem(CONFIG.storageKeyBest)) || 0;
      } catch {
        return 0;
      }
    }

    _saveBestScore(val) {
      if (val > this.bestScore) {
        this.bestScore = val;
        try {
          localStorage.setItem(CONFIG.storageKeyBest, String(this.bestScore));
        } catch {
          // Ignore storage restrictions
        }
        this._updateBestScoreText();
      }
    }

    _updateBestScoreText() {
      this.ui.bestScoreText.textContent = `BEST SCORE ${String(this.bestScore).padStart(6, '0')}`;
    }

    _syncAudioLabel() {
      this.ui.audioLabel.textContent = this.audio.muted ? 'SFX OFF' : 'SFX ON';
    }

    _bindEvents() {
      if (this._eventsBound) return;
      this._eventsBound = true;

      this._on(window, 'resize', this._onResize);
      this._on(window, 'orientationchange', this._onResize);
      this._on(window, 'blur', this._onBlur);
      this._on(document, 'visibilitychange', this._onVisibilityChange);
      this._on(window, 'keydown', (e) => this._onKeyDown(e));
      this._on(window, 'keyup', (e) => this._onKeyUp(e));

      if (typeof ResizeObserver === 'function' && this.shell && !this._resizeObserver) {
        this._resizeObserver = new ResizeObserver(() => this._resize());
        this._resizeObserver.observe(this.shell);
      }

      // Mouse / touch steering inside the playfield
      this._on(this.canvas, 'pointermove', (e) => {
        if (this.state !== GAME_STATES.PLAYING) return;
        if (e.pointerType === 'mouse' && e.buttons > 1) return;
        const pt = this.clientToPlayfield(e.clientX, e.clientY);
        this._applyManualPointerSteer(pt.x, pt.y);
      });

      // Primary mouse button / touch tap starts rhythm pulse
      this._on(this.canvas, 'pointerdown', (e) => {
        if (this.state !== GAME_STATES.PLAYING) return;
        if (e.pointerType === 'mouse' && e.button !== 0) {
          this._showBlockedHint('LEFT CLICK TO PULSE');
          return;
        }
        e.preventDefault();
        this.audio.unlock();
        if (typeof e.clientX === 'number' && typeof e.clientY === 'number') {
          const pt = this.clientToPlayfield(e.clientX, e.clientY);
          this._applyManualPointerSteer(pt.x, pt.y);
        }
        this._attemptPulse();
      });

      // Mouse wheel adjusts pantograph linkage scale continuously
      this._on(
        this.canvas,
        'wheel',
        (e) => {
          if (this.state !== GAME_STATES.PLAYING) return;
          e.preventDefault();
          const dir = e.deltaY < 0 ? 1 : e.deltaY > 0 ? -1 : 0;
          if (dir === 0) return;
          this._setPantographScale(this.pantographScale + dir * CONFIG.input.scaleWheelStep, true);
        },
        { passive: false },
      );

      this._on(this.ui.audioBtn, 'click', () => {
        this.audio.unlock();
        this.audio.toggleMute();
        this._syncAudioLabel();
      });

      this._on(this.ui.pauseBtn, 'click', () => this.togglePause());
      this._on(this.ui.restartBtn, 'click', () => this.startStage(this.stageIndex, false));

      // TITLE main menu controls
      this._on(this.ui.startBtn, 'click', () => {
        this.audio.unlock();
        this.totalScore = 0;
        this.startStage(0, true);
      });
      this._on(this.ui.levelSelectBtn, 'click', () => this.openLevelSelect());
      this._on(this.ui.tutorialBtn, 'click', () => this.openTutorial());

      // LEVEL_SELECT controls (bind each card button once)
      this.levelCards.forEach((card, index) => {
        this._on(card.btn, 'click', () => {
          this.audio.unlock();
          this.startStage(index, true);
        });
      });
      this._on(this.ui.levelTutorialBtn, 'click', () => this.openTutorial());
      this._on(this.ui.levelBackBtn, 'click', () => this.openMainMenu());

      // TUTORIAL controls
      this._on(this.ui.tutorialPlayBtn, 'click', () => {
        this.audio.unlock();
        this.startStage(0, true);
      });
      this._on(this.ui.tutorialLevelsBtn, 'click', () => this.openLevelSelect());
      this._on(this.ui.tutorialBackBtn, 'click', () => this.openMainMenu());

      // PAUSED controls
      this._on(this.ui.resumeBtn, 'click', () => this.togglePause());
      this._on(this.ui.pauseRestartBtn, 'click', () => this.startStage(this.stageIndex, false));
      this._on(this.ui.pauseLevelsBtn, 'click', () => this.openLevelSelect());
      this._on(this.ui.pauseTitleBtn, 'click', () => this.openMainMenu());

      // LEVEL_COMPLETE controls
      this._on(this.ui.nextStageBtn, 'click', () => {
        if (this.stageIndex + 1 < STAGES.length) {
          this.startStage(this.stageIndex + 1, false);
        } else {
          this.totalScore = 0;
          this.startStage(0, true);
        }
      });
      this._on(this.ui.replayStageBtn, 'click', () => this.startStage(this.stageIndex, false));
      this._on(this.ui.clearLevelsBtn, 'click', () => this.openLevelSelect());
      this._on(this.ui.clearTitleBtn, 'click', () => this.openMainMenu());

      // GAME_OVER controls
      this._on(this.ui.retryFailBtn, 'click', () => this.startStage(this.stageIndex, false));
      this._on(this.ui.failLevelsBtn, 'click', () => this.openLevelSelect());
      this._on(this.ui.failTitleBtn, 'click', () => this.openMainMenu());
    }

    _watchDpr() {
      if (this._dprMediaQuery) {
        if (this._dprMediaQuery.removeEventListener) {
          this._dprMediaQuery.removeEventListener('change', this._onDprChange);
        } else if (this._dprMediaQuery.removeListener) {
          this._dprMediaQuery.removeListener(this._onDprChange);
        }
      }
      const currentDpr = window.devicePixelRatio || 1;
      this._dprMediaQuery = window.matchMedia ? window.matchMedia(`(resolution: ${currentDpr}dppx)`) : null;
      if (!this._dprMediaQuery) return;
      if (this._dprMediaQuery.addEventListener) {
        this._dprMediaQuery.addEventListener('change', this._onDprChange);
      } else if (this._dprMediaQuery.addListener) {
        this._dprMediaQuery.addListener(this._onDprChange);
      }
    }

    _resize() {
      const rect = this.shell ? this.shell.getBoundingClientRect() : null;
      const cssWidth = Math.max(1, Math.round(rect && rect.width > 0 ? rect.width : window.innerWidth));
      const cssHeight = Math.max(1, Math.round(rect && rect.height > 0 ? rect.height : window.innerHeight));
      const nextDpr = Math.max(1, Math.min(CONFIG.maxDpr, window.devicePixelRatio || 1));

      const backingWidth = Math.max(1, Math.round(cssWidth * nextDpr));
      const backingHeight = Math.max(1, Math.round(cssHeight * nextDpr));

      const dimensionsChanged =
        this.viewportWidth !== cssWidth ||
        this.viewportHeight !== cssHeight ||
        this.dpr !== nextDpr ||
        this.canvas.width !== backingWidth ||
        this.canvas.height !== backingHeight;

      if (!dimensionsChanged) return;

      this.viewportWidth = cssWidth;
      this.viewportHeight = cssHeight;
      this.dpr = nextDpr;

      this.canvas.width = backingWidth;
      this.canvas.height = backingHeight;
      this.canvas.style.width = `${cssWidth}px`;
      this.canvas.style.height = `${cssHeight}px`;

      // Reset context transform to exact high-DPI CSS pixel space
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

      // Fit the logical playfield uniformly while keeping clear of corner UI bars
      const sideMargin = Math.min(20, cssWidth * 0.03);
      const topReserve = Math.min(56, Math.max(40, cssHeight * 0.1));
      const bottomReserve = Math.min(34, Math.max(22, cssHeight * 0.06));
      const availW = Math.max(1, cssWidth - sideMargin * 2);
      const availH = Math.max(1, cssHeight - topReserve - bottomReserve);

      this.playfieldScale = Math.min(availW / this.playfield.width, availH / this.playfield.height);
      this.playfieldOffsetX = (cssWidth - this.playfield.width * this.playfieldScale) * 0.5;
      this.playfieldOffsetY = topReserve + (availH - this.playfield.height * this.playfieldScale) * 0.5;

      // Immediately repaint after canvas buffer reallocation to avoid a blank flash
      this.render();
    }

    clientToPlayfield(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      return {
        x: (clientX - rect.left - this.playfieldOffsetX) / this.playfieldScale,
        y: (clientY - rect.top - this.playfieldOffsetY) / this.playfieldScale,
      };
    }

    destroy() {
      this.stopLoop();
      for (const entry of this._listeners) {
        entry.target.removeEventListener(entry.type, entry.handler, entry.options);
      }
      this._listeners = [];
      this._eventsBound = false;

      if (this._resizeObserver) {
        this._resizeObserver.disconnect();
        this._resizeObserver = null;
      }
      if (this._dprMediaQuery) {
        if (this._dprMediaQuery.removeEventListener) {
          this._dprMediaQuery.removeEventListener('change', this._onDprChange);
        } else if (this._dprMediaQuery.removeListener) {
          this._dprMediaQuery.removeListener(this._onDprChange);
        }
        this._dprMediaQuery = null;
      }
    }

    _getNodePos(nodeIndex, nodeCount) {
      const angle = -Math.PI / 2 + (Math.PI * 2 * nodeIndex) / nodeCount;
      return {
        x: this.cx + Math.cos(angle) * this.vaultR,
        y: this.cy + Math.sin(angle) * this.vaultR,
        angle,
      };
    }

    openMainMenu() {
      this.songTime = 0;
      this.feedbackTimer = 0;
      this.shakeTime = 0;
      this.shakeIntensity = 0;
      this.shakeOffsetX = 0;
      this.shakeOffsetY = 0;
      this._setState(GAME_STATES.TITLE);
    }

    openLevelSelect() {
      this._refreshLevelSelect();
      this._setState(GAME_STATES.LEVEL_SELECT);
    }

    openTutorial() {
      this._setState(GAME_STATES.TUTORIAL);
    }

    _setState(next) {
      if (!Object.values(GAME_STATES).includes(next)) {
        throw new Error(`CryoPantographGame: unknown state "${next}".`);
      }

      this.state = next;
      if (next !== GAME_STATES.PLAYING) {
        this._clearHeldInputs();
        this.manualSteerActive = false;
        this.rig.setManualReticle(false);
      }
      const showOverlay = next !== GAME_STATES.PLAYING;
      this.ui.overlay.classList.toggle('inactive', !showOverlay);

      this.ui.titlePanel.classList.toggle('hidden', next !== GAME_STATES.TITLE);
      this.ui.levelSelectPanel.classList.toggle('hidden', next !== GAME_STATES.LEVEL_SELECT);
      this.ui.tutorialPanel.classList.toggle('hidden', next !== GAME_STATES.TUTORIAL);
      this.ui.pausePanel.classList.toggle('hidden', next !== GAME_STATES.PAUSED);
      this.ui.clearPanel.classList.toggle('hidden', next !== GAME_STATES.LEVEL_COMPLETE);
      this.ui.failPanel.classList.toggle('hidden', next !== GAME_STATES.GAME_OVER);

      const inActiveSession = next === GAME_STATES.PLAYING || next === GAME_STATES.PAUSED;
      this.ui.pauseBtn.classList.toggle('hidden', !inActiveSession);
      this.ui.restartBtn.classList.toggle('hidden', !inActiveSession);

      // Update aria-hidden/hint & keyboard focus cleanly without adding listeners
      if (next === GAME_STATES.TITLE) {
        this.ui.hintText.textContent = 'SPACE / ENTER TO PLAY  •  SELECT A SEAL OR OPEN TUTORIAL';
      } else if (next === GAME_STATES.LEVEL_SELECT) {
        this.ui.hintText.textContent = 'CHOOSE A SEAL  •  ESC FOR MAIN MENU';
      } else if (next === GAME_STATES.TUTORIAL) {
        this.ui.hintText.textContent = 'SPACE / ENTER TO START SEAL 01  •  ESC FOR MAIN MENU';
      } else if (next === GAME_STATES.PLAYING) {
        this.ui.hintText.textContent = 'WASD/ARROWS/MOUSE STEER • 1-3 / Q-E / WHEEL SCALE • SPACE/CLICK PULSE';
        this.canvas.focus();
      } else if (next === GAME_STATES.PAUSED) {
        this.ui.hintText.textContent = 'P / ESC TO RESUME';
      } else if (next === GAME_STATES.LEVEL_COMPLETE) {
        this.ui.hintText.textContent = 'ENTER / SPACE FOR NEXT SEAL  •  R TO REPLAY';
      } else if (next === GAME_STATES.GAME_OVER) {
        this.ui.hintText.textContent = 'ENTER / SPACE / R TO RECALIBRATE';
      }
    }

    _currentStage() {
      return STAGES[this.stageIndex];
    }

    startStage(index, resetCampaignScore = false) {
      this.audio.unlock();
      if (resetCampaignScore) this.totalScore = 0;
      this.stageIndex = Math.max(0, Math.min(STAGES.length - 1, index));
      const stage = this._currentStage();

      this.beatClock.configure({
        bpm: stage.bpm,
        beatIntervalSec: stage.beatIntervalSec,
        onTimeWindowSec: stage.onTimeWindowSec ?? CONFIG.perfectWindowSec,
        inputWindowSec: stage.inputWindowSec ?? CONFIG.goodWindowSec,
        leadInBeats: CONFIG.leadInBeats,
      });
      this.beatClock.reset();
      this.beatSec = this.beatClock.beatIntervalSec;
      this.songTime = this.beatClock.elapsedSec;
      this.lastBeatIndex = -999;

      // Build rhythmic lock sequence
      this.sequence = [];
      let beatCursor = 0;
      for (let loop = 0; loop < stage.loops; loop += 1) {
        for (const node of stage.pattern) {
          this.sequence.push({
            beatIndex: beatCursor,
            time: beatCursor * this.beatSec,
            node, // integer or null (rest)
            judged: node === null,
            result: null,
          });
          beatCursor += 1;
        }
      }

      this.totalTargets = this.sequence.filter((s) => s.node !== null).length;
      this.stageScore = 0;
      this.combo = 0;
      this.maxCombo = 0;
      this.stability = CONFIG.maxStability;
      this.hits = 0;
      this.perfects = 0;
      this.misses = 0;
      this.fractureBreaches = 0;
      this.stageElapsedSec = 0;
      this._stageScoreAwarded = false;
      this.lastResultSummary = null;
      this.feedbackText = '';
      this.feedbackTimer = 0;
      this.blockedHintText = '';
      this.beatPulse = 0;
      this.pulseCooldown = 0;
      this.blockedHintTimer = 0;
      this.shakeTime = 0;
      this.shakeIntensity = 0;
      this.shakeOffsetX = 0;
      this.shakeOffsetY = 0;
      this.dialRotation = 0;
      this.particles.sparks = [];
      this.particles.rings = [];
      if (Array.isArray(this.fractureZones)) {
        for (const z of this.fractureZones) {
          z.state = 'COOLDOWN';
          z.phaseFrac = 0;
          z.hitCooldown = 0;
        }
      }
      this._clearHeldInputs();
      this.manualSteerActive = false;
      this.manualIdleTimer = 0;
      this.inputSource = 'AUTO';
      this.rig.setManualReticle(false);
      this.rig.setScaleRatio(this.pantographScale);

      // Apply per-level pantograph linkage configuration & default scale
      this.rig.configure(stage.linkage, this.playfield);
      this.pantographScale = this.rig.scaleRatio;
      this.rig.setManualReticle(false);
      this.tracePath = this._buildTracePath(stage);
      this.traceOnPath = true;
      this.traceDistance = 0;
      this.bumperFlashes = { UL: 0, UR: 0, LL: 0, LR: 0 };
      this.reboundSignals = [];
      this.reboundMarkers = [];
      this.reboundPreview = null;
      this.tutorialRoom = {
        active: Boolean(stage.isTutorialRoom && Array.isArray(stage.tutorialSteps) && stage.tutorialSteps.length > 0),
        stepIndex: 0,
        completed: false,
        steps: stage.tutorialSteps ? stage.tutorialSteps.map((s) => ({ ...s })) : [],
        doneFlags: {},
      };
      this.splitLanes = stage.splitLanes ? this._buildSplitLanes(stage) : [];
      this.dualTargetWindowSec = Number.isFinite(stage.dualTargetWindowSec) ? stage.dualTargetWindowSec : 0;
      this.dualTargetTimer = this.dualTargetWindowSec;

      const firstTarget = this.sequence.find((s) => s.node !== null);
      if (firstTarget) {
        const pos = this._getNodePos(firstTarget.node, stage.nodeCount);
        this.manualSteerX = pos.x;
        this.manualSteerY = pos.y;
        this.rig.snapTo(pos.x, pos.y);
      }

      this._lastFrameTs = null;
      this._setState(GAME_STATES.PLAYING);
    }

    togglePause() {
      if (this.state === GAME_STATES.PLAYING) {
        this._setState(GAME_STATES.PAUSED);
      } else if (this.state === GAME_STATES.PAUSED) {
        this._lastFrameTs = null;
        this._setState(GAME_STATES.PLAYING);
      }
    }

    _clearHeldInputs() {
      this.keysHeld.clear();
    }

    _showBlockedHint(text) {
      this.blockedHintText = text;
      this.blockedHintTimer = 0.85;
    }

    _clampToWorkspace(x, y) {
      return this.rig.clampTarget(x, y);
    }

    _applyManualPointerSteer(x, y) {
      const clamped = this._clampToWorkspace(x, y);
      this.manualSteerX = clamped.x;
      this.manualSteerY = clamped.y;
      this.manualSteerActive = true;
      this.manualIdleTimer = 0;
      this.inputSource = 'MOUSE';
      this.rig.setManualReticle(true);
      this.rig.setTarget(clamped.x, clamped.y);
    }

    _setPantographScale(next, showNotice = false) {
      const cfg = this.rig.config;
      const clamped = this.rig.setScaleRatio(next);
      const changed = Math.abs(clamped - this.pantographScale) > 0.001;
      this.pantographScale = clamped;

      if (this.manualSteerActive) {
        const reClamped = this._clampToWorkspace(this.manualSteerX, this.manualSteerY);
        this.manualSteerX = reClamped.x;
        this.manualSteerY = reClamped.y;
        this.rig.setTarget(reClamped.x, reClamped.y);
      }

      if (showNotice) {
        if (changed) {
          this._markTutorialAction('SCALE');
          this._showFeedback(`SCALE ${clamped.toFixed(2)}×`, CONFIG.colors.cyan);
        } else {
          this._showBlockedHint(clamped >= cfg.maxScale ? 'SCALE AT MAX' : 'SCALE AT MIN');
        }
      } else if (changed) {
        this._markTutorialAction('SCALE');
      }
    }

    _onKeyUp(e) {
      this.keysHeld.delete(e.code);
    }

    _onKeyDown(e) {
      const code = e.code;

      const isSteerKey =
        code === 'ArrowLeft' ||
        code === 'ArrowRight' ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'KeyW' ||
        code === 'KeyA' ||
        code === 'KeyS' ||
        code === 'KeyD';
      const isScaleHoldKey =
        code === 'KeyQ' ||
        code === 'KeyE' ||
        code === 'BracketLeft' ||
        code === 'BracketRight' ||
        code === 'Minus' ||
        code === 'Equal';

      if (isSteerKey || isScaleHoldKey) {
        if (this.state === GAME_STATES.PLAYING) {
          e.preventDefault();
          this.keysHeld.add(code);
        }
        return;
      }

      if (code === 'KeyM' && !e.repeat) {
        this.audio.unlock();
        this.audio.toggleMute();
        this._syncAudioLabel();
        return;
      }

      if (code === 'Escape' && !e.repeat) {
        if (this.state === GAME_STATES.PLAYING || this.state === GAME_STATES.PAUSED) {
          e.preventDefault();
          this.togglePause();
        } else if (this.state === GAME_STATES.LEVEL_SELECT || this.state === GAME_STATES.TUTORIAL) {
          e.preventDefault();
          this.openMainMenu();
        }
        return;
      }

      if (code === 'KeyP' && !e.repeat) {
        if (this.state === GAME_STATES.PLAYING || this.state === GAME_STATES.PAUSED) {
          e.preventDefault();
          this.togglePause();
        }
        return;
      }

      if (code === 'KeyR' && !e.repeat) {
        if (
          this.state === GAME_STATES.PLAYING ||
          this.state === GAME_STATES.PAUSED ||
          this.state === GAME_STATES.GAME_OVER ||
          this.state === GAME_STATES.LEVEL_COMPLETE
        ) {
          e.preventDefault();
          this.startStage(this.stageIndex, false);
        }
        return;
      }

      // Scale presets (1/2/3 from current level linkage config) and auto-assist reset (0)
      if (this.state === GAME_STATES.PLAYING && !e.repeat) {
        if (code === 'Digit1' || code === 'Digit2' || code === 'Digit3') {
          e.preventDefault();
          const presetIdx = code === 'Digit1' ? 0 : code === 'Digit2' ? 1 : 2;
          const presets = this.rig.config.scalePresets;
          const targetScale = presets[Math.min(presetIdx, presets.length - 1)];
          this._setPantographScale(targetScale, true);
          return;
        }
        if (code === 'Digit0') {
          e.preventDefault();
          this.manualSteerActive = false;
          this.inputSource = 'AUTO';
          this.rig.setManualReticle(false);
          this._showFeedback('AUTO TRACK', CONFIG.colors.frost);
          return;
        }
      }

      const isActionKey =
        code === 'Space' || code === 'Enter' || code === 'KeyZ' || code === 'KeyX' || code === 'KeyJ' || code === 'KeyF';
      if (!isActionKey || e.repeat) return;

      // Allow native Enter/Space activation when a menu button or link has focus
      const targetTag = e.target && e.target.tagName ? e.target.tagName.toUpperCase() : '';
      const onInteractive = targetTag === 'BUTTON' || targetTag === 'A';
      if (this.state !== GAME_STATES.PLAYING && onInteractive && (code === 'Space' || code === 'Enter')) {
        return;
      }

      e.preventDefault();
      this.audio.unlock();

      if (this.state === GAME_STATES.PLAYING) {
        this._attemptPulse();
      } else if (this.state === GAME_STATES.TITLE || this.state === GAME_STATES.TUTORIAL) {
        this.startStage(0, true);
      } else if (this.state === GAME_STATES.LEVEL_COMPLETE) {
        if (this.stageIndex + 1 < STAGES.length) {
          this.startStage(this.stageIndex + 1, false);
        } else {
          this.totalScore = 0;
          this.startStage(0, true);
        }
      } else if (this.state === GAME_STATES.GAME_OVER) {
        this.startStage(this.stageIndex, false);
      }
    }

    _buildTracePath(stage) {
      if (!stage) return { segments: [], waypoints: [], activeIndex: -1, completedCount: 0 };
      const targetNodes = Array.isArray(stage.pathWaypoints) && stage.pathWaypoints.length >= 2
        ? stage.pathWaypoints
        : stage.pattern.filter((n) => n !== null);

      const waypoints = targetNodes.map((nodeIdx, i) => {
        const pos = this._getNodePos(nodeIdx, stage.nodeCount);
        const inp = this.rig.outputToInput(pos.x, pos.y, this.rig.scaleRatio);
        const mini = this.rig.mapInputToMiniPanel(inp.x, inp.y, this.rig.scaleRatio);
        return { index: i, node: nodeIdx, x: pos.x, y: pos.y, miniX: mini.x, miniY: mini.y };
      });

      const segments = [];
      for (let i = 0; i < waypoints.length - 1; i += 1) {
        const from = waypoints[i];
        const to = waypoints[i + 1];
        segments.push({
          index: i,
          from: { x: from.x, y: from.y, node: from.node },
          to: { x: to.x, y: to.y, node: to.node },
          miniFrom: { x: from.miniX, y: from.miniY },
          miniTo: { x: to.miniX, y: to.miniY },
          length: Math.hypot(to.x - from.x, to.y - from.y),
          progress: 0,
          completed: false,
          beatMatchIndex: i + 1,
        });
      }

      return {
        segments,
        waypoints,
        activeIndex: segments.length > 0 ? 0 : -1,
        completedCount: 0,
      };
    }

    _syncMiniatureTracePath() {
      if (!this.tracePath || !this.tracePath.waypoints.length) return;
      for (const wp of this.tracePath.waypoints) {
        const inp = this.rig.outputToInput(wp.x, wp.y, this.rig.scaleRatio);
        const mini = this.rig.mapInputToMiniPanel(inp.x, inp.y, this.rig.scaleRatio);
        wp.miniX = mini.x;
        wp.miniY = mini.y;
      }
      for (const seg of this.tracePath.segments) {
        const fromWp = this.tracePath.waypoints[seg.index];
        const toWp = this.tracePath.waypoints[seg.index + 1];
        if (fromWp && toWp) {
          seg.miniFrom = { x: fromWp.miniX, y: fromWp.miniY };
          seg.miniTo = { x: toWp.miniX, y: toWp.miniY };
        }
      }
    }

    _projectPointToSegment(px, py, ax, ay, bx, by) {
      const abx = bx - ax;
      const aby = by - ay;
      const lenSq = abx * abx + aby * aby;
      if (lenSq < 1e-6) {
        return { t: 1, dist: Math.hypot(px - ax, py - ay), x: ax, y: ay };
      }
      const rawT = ((px - ax) * abx + (py - ay) * aby) / lenSq;
      const t = Math.max(0, Math.min(1, rawT));
      const projX = ax + abx * t;
      const projY = ay + aby * t;
      return { t, dist: Math.hypot(px - projX, py - projY), x: projX, y: projY };
    }

    _completeActiveSegment(awardBonus = false) {
      const tp = this.tracePath;
      if (!tp || tp.activeIndex < 0 || tp.activeIndex >= tp.segments.length) return;
      const seg = tp.segments[tp.activeIndex];
      if (!seg.completed) {
        seg.completed = true;
        seg.progress = 1;
        tp.completedCount += 1;
        if (awardBonus) {
          this.stageScore += CONFIG.trace.segmentBonusScore;
          this.particles.spawnBurst(seg.to.x, seg.to.y, CONFIG.colors.mint, 8);
        }
      }
      const nextIdx = tp.segments.findIndex((s) => !s.completed);
      tp.activeIndex = nextIdx;
    }

    _updateTraceProgress() {
      const tp = this.tracePath;
      if (!tp || tp.activeIndex < 0 || tp.activeIndex >= tp.segments.length) {
        this.traceOnPath = true;
        this.traceDistance = 0;
        return;
      }
      const seg = tp.segments[tp.activeIndex];
      const tip = this.rig.outputPoint;
      const proj = this._projectPointToSegment(tip.x, tip.y, seg.from.x, seg.from.y, seg.to.x, seg.to.y);
      const distToEnd = Math.hypot(tip.x - seg.to.x, tip.y - seg.to.y);

      this.traceDistance = proj.dist;
      this.traceOnPath = proj.dist <= CONFIG.trace.segmentTolerancePx || distToEnd <= CONFIG.trace.waypointTolerancePx;

      if (this.manualSteerActive) {
        this._markTutorialAction('ALIGN');
      }
      if (this.traceOnPath && this.manualSteerActive) {
        // Forgiving monotonic progress along segment when within tolerance corridor
        if (proj.t > seg.progress) {
          seg.progress = proj.t;
        }
        if (distToEnd <= CONFIG.trace.waypointTolerancePx || seg.progress >= CONFIG.trace.completeProgress) {
          this._markTutorialAction('TRACE');
          this._completeActiveSegment(true);
        }
      }
    }

    getTraceSummary() {
      const tp = this.tracePath;
      const total = tp ? tp.segments.length : 0;
      const completed = tp ? tp.completedCount : 0;
      const activeSeg = tp && tp.activeIndex >= 0 ? tp.segments[tp.activeIndex] : null;
      const activeProgress = activeSeg ? activeSeg.progress : 0;
      const nextSegment = tp && tp.activeIndex >= 0 && tp.activeIndex + 1 < total
        ? tp.segments[tp.activeIndex + 1]
        : null;
      const percent = total > 0 ? Math.min(100, Math.round(((completed + activeProgress) / total) * 100)) : 100;
      return {
        completed,
        total,
        percent,
        activeIndex: tp ? tp.activeIndex : -1,
        onPath: this.traceOnPath,
        distance: this.traceDistance,
        tolerancePx: CONFIG.trace.segmentTolerancePx,
        waypointTolerancePx: CONFIG.trace.waypointTolerancePx,
        activeProgress,
        nextSegment,
      };
    }

    _showFeedback(text, color) {
      this.feedbackText = text;
      this.feedbackColor = color;
      this.feedbackTimer = 0.68;
    }

    _triggerShake(intensity, duration = 0.16) {
      this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
      this.shakeDuration = Math.max(this.shakeDuration, duration);
      this.shakeTime = Math.max(this.shakeTime, duration);
    }

    _attemptPulse() {
      // Anti-chord guard: reject duplicate simultaneous pulse commands (e.g., Space + Click)
      if (this.pulseCooldown > 0) {
        this._showBlockedHint('CHORD IGNORED');
        return;
      }
      this.pulseCooldown = CONFIG.input.pulseCooldownSec;

      const stage = this._currentStage();

      // Locate closest unjudged target note
      let best = null;
      let bestDelta = Infinity;
      for (const step of this.sequence) {
        if (step.judged || step.node === null) continue;
        const delta = Math.abs(this.songTime - step.time);
        if (delta < bestDelta) {
          bestDelta = delta;
          best = step;
        }
      }

      if (best && bestDelta <= this.beatClock.inputWindowSec) {
        const pos = this._getNodePos(best.node, stage.nodeCount);
        this.rig.setTarget(pos.x, pos.y);
        best.judged = true;

        const judgment = this.beatClock.judge(best.time, this.songTime);
        const signedMs = `${judgment.signedDeltaMs >= 0 ? '+' : ''}${judgment.signedDeltaMs}ms`;

        this.combo += 1;
        this.maxCombo = Math.max(this.maxCombo, this.combo);
        this.hits += 1;
        // Launch an indirect-rebound bank-shot signal toward this lock node
        this._launchReboundSignal(pos.x, pos.y, best.node);
        // Keep trace path synchronized on rhythm hits too
        const tp = this.tracePath;
        if (tp && tp.activeIndex >= 0) {
          const activeSeg = tp.segments[tp.activeIndex];
          if (activeSeg && activeSeg.to.node === best.node) {
            this._completeActiveSegment(false);
          }
        }

        const multiplier = 1 + Math.min(3, Math.floor(this.combo / 4) * 0.5);
        if (judgment.label === 'ON TIME') {
          best.result = 'PERFECT';
          this.perfects += 1;
          this.stageScore += Math.round(200 * multiplier);
          this.stability = Math.min(CONFIG.maxStability, this.stability + CONFIG.perfectStabilityBonus);
          this.rig.triggerStamp(CONFIG.colors.gold);
          this.particles.spawnBurst(pos.x, pos.y, CONFIG.colors.gold, 20);
          this.particles.spawnRing(pos.x, pos.y, CONFIG.colors.gold, 16, 96);
          this._showFeedback(`ON TIME (${signedMs}) ×${multiplier.toFixed(1)}`, CONFIG.colors.gold);
          this.audio.playHit('PERFECT', best.node);
        } else {
          best.result = 'GOOD';
          const tagColor = judgment.label === 'EARLY' ? CONFIG.colors.cyan : CONFIG.colors.mint;
          this.stageScore += Math.round(100 * multiplier);
          this.rig.triggerStamp(tagColor);
          this.particles.spawnBurst(pos.x, pos.y, tagColor, 12);
          this.particles.spawnRing(pos.x, pos.y, tagColor, 16, 74);
          this._showFeedback(`${judgment.label} (${signedMs})`, tagColor);
          this.audio.playHit('GOOD', best.node);
        }
        return;
      }

      // Stray strike outside active window (thermal penalty)
      if (this.songTime > -this.beatSec * 0.5) {
        this.combo = 0;
        this.stability = Math.max(0, this.stability - CONFIG.strayHitPenalty);
        this.rig.triggerStamp(CONFIG.colors.coral);
        this.particles.spawnRing(this.rig.tipX, this.rig.tipY, CONFIG.colors.coral, 10, 56);
        this._showFeedback('PHASE DRIFT', CONFIG.colors.coral);
        this._triggerShake(5, 0.14);
        this.audio.playMiss();
        this._checkLockout();
      }
    }

    _checkLockout() {
      if (this.stability <= 0 && this.state === GAME_STATES.PLAYING) {
        this.audio.playLockout();
        const score = this.totalScore + this.stageScore;
        this._saveBestScore(score);
        this.ui.failScore.textContent = String(score);
        this.ui.failHits.textContent = `${this.hits}/${this.totalTargets}`;
        this.ui.failCombo.textContent = String(this.maxCombo);
        this._setState(GAME_STATES.GAME_OVER);
      }
    }

    _completeStage() {
      // Strict guard: never award completion bonuses or accumulate totalScore twice
      if (this._stageScoreAwarded || this.state === GAME_STATES.LEVEL_COMPLETE) return;
      this._stageScoreAwarded = true;

      const stage = this._currentStage();
      const beatAccuracy = this.totalTargets > 0 ? this.hits / this.totalTargets : 1;
      const onBeatRatio = this.totalTargets > 0 ? this.perfects / this.totalTargets : 1;
      const tp = this.tracePath;
      const traceRatio = tp && tp.segments.length > 0 ? tp.completedCount / tp.segments.length : 1;

      // Component bonuses: trace accuracy, on-beat actions, completion time, fracture avoidance
      const traceBonus = Math.round(traceRatio * 400);
      const onBeatBonus = Math.round(onBeatRatio * 350);
      const parTimeSec = Math.max(8, this.sequence.length * this.beatSec);
      const timeBonus = Math.max(0, Math.round((1 - Math.min(1, this.stageElapsedSec / (parTimeSec * 1.5))) * 300));
      const fractureBonus = Math.max(0, 250 - this.fractureBreaches * 75);

      const completionBonus = traceBonus + onBeatBonus + timeBonus + fractureBonus;
      this.stageScore += completionBonus;
      this.totalScore += this.stageScore;
      this._saveBestScore(this.totalScore);
      this.audio.playStageClear();

      const accuracy = Math.round(((beatAccuracy * 0.55) + (traceRatio * 0.45)) * 100);
      const rating =
        accuracy >= 92 && this.fractureBreaches === 0
          ? 'S'
          : accuracy >= 80
            ? 'A'
            : accuracy >= 65
              ? 'B'
              : 'C';

      this.lastResultSummary = {
        stageId: stage.id,
        accuracy,
        rating,
        traceBonus,
        onBeatBonus,
        timeBonus,
        fractureBonus,
        fractureBreaches: this.fractureBreaches,
        completionTimeSec: Number(this.stageElapsedSec.toFixed(1)),
        totalScore: this.totalScore,
      };

      this._saveStageProgress(stage.id, this.stageScore, accuracy);
      this._refreshLevelSelect();

      const isFinal = this.stageIndex + 1 >= STAGES.length;
      this.ui.clearEyebrow.textContent =
        `${stage.code} CLEARED • ${this.stageElapsedSec.toFixed(1)}s • ${this.fractureBreaches} BREACH${this.fractureBreaches === 1 ? '' : 'ES'}`;
      this.ui.clearTitle.textContent = isFinal ? `VAULT OPEN • RANK ${rating}` : `RANK ${rating} CLEAR`;
      this.ui.nextStageBtn.textContent = isFinal ? 'NEW CYCLE' : 'NEXT SEAL';
      this.ui.clearScore.textContent = String(this.totalScore);
      this.ui.clearAccuracy.textContent = `${accuracy}% (${rating})`;
      this.ui.clearCombo.textContent = String(this.maxCombo);
      this._setState(GAME_STATES.LEVEL_COMPLETE);
    }

    // =========================================================================
    // SINGLE ANIMATION LOOP (requestAnimationFrame + clamped delta-time)
    // =========================================================================
    startLoop() {
      if (this._isRunning || this._rafId !== null) return;
      this._isRunning = true;
      this._lastFrameTs = null;

      const tick = (now) => {
        if (!this._isRunning) return;
        if (this._lastFrameTs === null) {
          this._lastFrameTs = now;
        }
        const rawDt = (now - this._lastFrameTs) / 1000;
        const dt = Math.min(CONFIG.maxDt, Math.max(0, rawDt));
        this._lastFrameTs = now;

        this.update(dt);
        this.render();
        this._rafId = requestAnimationFrame(tick);
      };

      this._rafId = requestAnimationFrame(tick);
    }

    stopLoop() {
      this._isRunning = false;
      if (this._rafId !== null) {
        cancelAnimationFrame(this._rafId);
        this._rafId = null;
      }
      this._lastFrameTs = null;
    }

    // =========================================================================
    // SIMULATION UPDATE (pure state progression, no canvas drawing)
    // =========================================================================
    update(dt) {
      this.elapsed += dt;
      this.particles.update(dt);
      this.feedbackTimer = Math.max(0, this.feedbackTimer - dt);
      this.blockedHintTimer = Math.max(0, this.blockedHintTimer - dt);
      this.pulseCooldown = Math.max(0, this.pulseCooldown - dt);
      this.beatPulse = Math.max(0, this.beatPulse - dt * 3.2);

      if (this.shakeTime > 0) {
        this.shakeTime = Math.max(0, this.shakeTime - dt);
        if (this.shakeTime === 0) {
          this.shakeIntensity = 0;
          this.shakeOffsetX = 0;
          this.shakeOffsetY = 0;
        } else {
          const decay = this.shakeTime / Math.max(0.001, this.shakeDuration);
          const mag = this.shakeIntensity * decay;
          this.shakeOffsetX = (Math.random() - 0.5) * mag * 2;
          this.shakeOffsetY = (Math.random() - 0.5) * mag * 2;
        }
      } else {
        this.shakeOffsetX = 0;
        this.shakeOffsetY = 0;
      }

      if (
        this.state === GAME_STATES.TITLE ||
        this.state === GAME_STATES.LEVEL_SELECT ||
        this.state === GAME_STATES.TUTORIAL
      ) {
        // Gentle idle breathing motion of the pantograph on menu shells
        this.dialRotation += dt * 0.08;
        const idleAngle = this.elapsed * 0.72;
        const ix = this.cx + Math.cos(idleAngle) * this.vaultR * 0.88;
        const iy = this.cy + Math.sin(idleAngle) * this.vaultR * 0.88;
        this.rig.setTarget(ix, iy);
        this.rig.update(dt);
        return;
      }

      if (this.state !== GAME_STATES.PLAYING) {
        this.rig.update(dt);
        return;
      }

      const stage = this._currentStage();
      const beatTick = this.beatClock.advance(dt);
      this.songTime = this.beatClock.elapsedSec;
      this.stageElapsedSec += dt;
      this.dialRotation += dt * 0.04;

      // Deterministic beat indicator pulse derived strictly from elapsed time
      this.beatPulse = this.beatClock.getPulseStrength();
      if (beatTick.crossed) {
        this.lastBeatIndex = beatTick.beatIndex;
        const step = this.sequence[beatTick.beatIndex];
        if (step && step.node === null) {
          this.audio.playRestTick();
        } else {
          this.audio.playBeatTick(beatTick.beatIndex % 4 === 0);
        }
      }

      // Check expired missed notes
      for (const step of this.sequence) {
        if (step.judged || step.node === null) continue;
        if (this.songTime - step.time > CONFIG.missGraceSec) {
          step.judged = true;
          step.result = 'MISS';
          this.misses += 1;
          this.combo = 0;
          this.stability = Math.max(0, this.stability - CONFIG.missStabilityPenalty);
          const pos = this._getNodePos(step.node, stage.nodeCount);
          this.particles.spawnRing(pos.x, pos.y, CONFIG.colors.coral, 14, 68);
          this.rig.triggerStamp(CONFIG.colors.coral);
          this._showFeedback('MISSED PULSE', CONFIG.colors.coral);
          this._triggerShake(7, 0.18);
          this.audio.playMiss();
          this._checkLockout();
        }
      }

      // Continuous keyboard steering & scale adjustment (cancels opposing simultaneous keys)
      const left = this.keysHeld.has('ArrowLeft') || this.keysHeld.has('KeyA');
      const right = this.keysHeld.has('ArrowRight') || this.keysHeld.has('KeyD');
      const up = this.keysHeld.has('ArrowUp') || this.keysHeld.has('KeyW');
      const down = this.keysHeld.has('ArrowDown') || this.keysHeld.has('KeyS');

      const scaleDown =
        this.keysHeld.has('KeyQ') || this.keysHeld.has('BracketLeft') || this.keysHeld.has('Minus');
      const scaleUp =
        this.keysHeld.has('KeyE') || this.keysHeld.has('BracketRight') || this.keysHeld.has('Equal');

      if (scaleDown && scaleUp) {
        this._showBlockedHint('OPPOSING SCALE CANCELLED');
      } else if (scaleDown || scaleUp) {
        const dir = scaleUp ? 1 : -1;
        this._setPantographScale(this.pantographScale + dir * CONFIG.input.scaleSpeed * dt, false);
      }

      if ((left && right) || (up && down)) {
        this._showBlockedHint('OPPOSING STEER CANCELLED');
      }

      let ax = (right ? 1 : 0) - (left ? 1 : 0);
      let ay = (down ? 1 : 0) - (up ? 1 : 0);
      if (ax !== 0 || ay !== 0) {
        const len = Math.hypot(ax, ay);
        ax /= len;
        ay /= len;
        if (!this.manualSteerActive) {
          this.manualSteerX = this.rig.tipX;
          this.manualSteerY = this.rig.tipY;
        }
        const nextPos = this._clampToWorkspace(
          this.manualSteerX + ax * CONFIG.input.steerSpeed * dt,
          this.manualSteerY + ay * CONFIG.input.steerSpeed * dt,
        );
        this.manualSteerX = nextPos.x;
        this.manualSteerY = nextPos.y;
        this.manualSteerActive = true;
        this.manualIdleTimer = 0;
        this.inputSource = 'KEY';
        this.rig.setManualReticle(true);
        this.rig.setTarget(nextPos.x, nextPos.y);
      } else if (this.manualSteerActive) {
        this.manualIdleTimer += dt;
        if (this.manualIdleTimer >= CONFIG.input.manualReturnSec) {
          this.manualSteerActive = false;
          this.inputSource = 'AUTO';
          this.rig.setManualReticle(false);
        }
      }

      // Aim pantograph smoothly toward next unjudged node when not manually steering
      if (!this.manualSteerActive) {
        const upcoming = this.sequence.find((s) => !s.judged && s.node !== null);
        if (upcoming) {
          const pos = this._getNodePos(upcoming.node, stage.nodeCount);
          this.rig.setTarget(pos.x, pos.y);
        }
      }

      this.rig.update(dt);
      this._syncMiniatureTracePath();
      this._updateTraceProgress();
      this._updateReboundSystem(dt);
      this._updateFractureZones(dt);
      if (this.splitLanes.length > 0) {
        this._updateSplitLanes(dt);
        if (this.dualTargetWindowSec > 0 && this.state === GAME_STATES.PLAYING) {
          this.dualTargetTimer = Math.max(0, this.dualTargetTimer - dt);
        }
      }

      // Check stage completion only when required target(s) are fully traced
      const tp = this.tracePath;
      const pathFullyTraced = !tp || tp.segments.length === 0 || tp.completedCount >= tp.segments.length;
      const bothSplitTargetsDone =
        this.splitLanes.length > 0 && this.splitLanes.every((l) => l.trace.completed >= l.trace.total);
      const lastStep = this.sequence[this.sequence.length - 1];
      if (this.state === GAME_STATES.PLAYING) {
        if (this.splitLanes.length > 0) {
          if (bothSplitTargetsDone) {
            this._completeStage();
          } else if (this.dualTargetWindowSec > 0 && this.dualTargetTimer <= 0) {
            this._showFeedback('DUAL WINDOW EXPIRED', CONFIG.colors.coral);
            this.stability = 0;
            this._checkLockout();
          }
        } else if (this.tutorialRoom && this.tutorialRoom.active) {
          if (pathFullyTraced) {
            this._completeStage();
          } else if (lastStep && this.songTime > lastStep.time + this.beatSec * 0.85 && this.feedbackTimer <= 0) {
            this._showFeedback(`TRACE ${tp.completedCount}/${tp.segments.length} • GENTLE: FOLLOW CYAN LINE`, CONFIG.colors.frost);
          }
        } else if (lastStep && this.songTime > lastStep.time + this.beatSec * 0.85 && pathFullyTraced) {
          this._completeStage();
        }
      }
    }

    // =========================================================================
    // FRAME RENDER (pure draw pass, DPR-scaled + uniform playfield transform)
    // =========================================================================
    render() {
      const ctx = this.ctx;
      const vw = this.viewportWidth;
      const vh = this.viewportHeight;
      if (vw <= 0 || vh <= 0) return;

      // Enforce crisp DPR scaling on every frame
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

      // Full-bleed viewport backdrop & ambient frost (no black letterbox bars)
      this._drawBackdrop(ctx, vw, vh);
      this.particles.drawAmbient(ctx, vw, vh);

      // Uniformly scaled logical playfield preserving exact proportions
      ctx.save();
      ctx.translate(
        this.playfieldOffsetX + this.shakeOffsetX * this.playfieldScale,
        this.playfieldOffsetY + this.shakeOffsetY * this.playfieldScale,
      );
      ctx.scale(this.playfieldScale, this.playfieldScale);

      this._drawPlayfieldFrame(ctx);
      this._drawVaultScene(ctx);
      if (this.splitLanes.length > 0) {
        this._drawSplitLanes(ctx);
      }
      this._drawGiantWallTargetPath(ctx);
      this._drawReboundSystem(ctx);
      this.pantographRenderer.drawWallProjection(ctx, this.rig);
      this._drawVaultMechanism(ctx);
      this.pantographRenderer.draw(ctx, this.rig);
      this.particles.drawEffects(ctx);

      if (this.state === GAME_STATES.PLAYING || this.state === GAME_STATES.PAUSED) {
        this._drawHud(ctx);
        this._drawTutorialBanner(ctx);
        this._drawTimelineStrip(ctx);
      }

      ctx.restore();
    }

    _seededRand(seed) {
      let s = seed >>> 0;
      return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
      };
    }

    _buildFractureZones() {
      const specs = [
        { x: 214, y: 158, r: 44, branches: 6, seed: 101 },
        { x: 632, y: 168, r: 48, branches: 7, seed: 207 },
        { x: 174, y: 516, r: 42, branches: 6, seed: 313 },
        { x: 642, y: 506, r: 50, branches: 7, seed: 419 },
        { x: 420, y: 564, r: 34, branches: 5, seed: 523 },
      ];

      return specs.map((spec, idx) => {
        const rand = this._seededRand(spec.seed);
        const cracks = [];
        const shards = [];

        for (let b = 0; b < spec.branches; b += 1) {
          const baseAngle = (Math.PI * 2 * b) / spec.branches + (rand() - 0.5) * 0.55;
          const pts = [{ x: 0, y: 0 }];
          let curX = 0;
          let curY = 0;
          let angle = baseAngle;
          const segs = 3 + Math.floor(rand() * 2);
          const stepLen = (spec.r * (0.65 + rand() * 0.45)) / segs;

          for (let s = 0; s < segs; s += 1) {
            angle += (rand() - 0.5) * 0.58;
            curX += Math.cos(angle) * stepLen;
            curY += Math.sin(angle) * stepLen;
            pts.push({ x: curX, y: curY });

            // Secondary hairline fork
            if (s === 1 && rand() > 0.35) {
              const forkAngle = angle + (rand() > 0.5 ? 1 : -1) * (0.45 + rand() * 0.45);
              const forkLen = stepLen * (0.7 + rand() * 0.65);
              cracks.push([
                { x: curX, y: curY },
                { x: curX + Math.cos(forkAngle) * forkLen, y: curY + Math.sin(forkAngle) * forkLen },
              ]);
            }
          }
          cracks.push(pts);
        }

        // Translucent angular ice crystal shards around the fracture epicenter
        const shardCount = 5 + Math.floor(rand() * 4);
        for (let k = 0; k < shardCount; k += 1) {
          const a = rand() * Math.PI * 2;
          const dist = spec.r * (0.18 + rand() * 0.55);
          const size = 2.5 + rand() * 4.5;
          shards.push({
            x: Math.cos(a) * dist,
            y: Math.sin(a) * dist,
            rot: rand() * Math.PI,
            size,
          });
        }

        const cycleTotal = CONFIG.fracture.cooldownSec + CONFIG.fracture.warningSec + CONFIG.fracture.activeSec;
        const initPhase = (idx * 1.35) % cycleTotal;
        return {
          x: spec.x,
          y: spec.y,
          r: spec.r,
          cracks,
          shards,
          state: 'COOLDOWN',
          cycleOffset: initPhase,
          phaseFrac: 0,
          hitCooldown: 0,
        };
      });
    }

    _updateFractureZones(dt) {
      const fcfg = CONFIG.fracture;
      const fracturesInactive = Boolean(this.tutorialRoom && this.tutorialRoom.active && !this.tutorialRoom.completed);
      if (fracturesInactive || this.state !== GAME_STATES.PLAYING) {
        for (const z of this.fractureZones) {
          z.state = 'COOLDOWN';
          z.phaseFrac = 0;
          z.hitCooldown = Math.max(0, z.hitCooldown - dt);
        }
        return;
      }

      const cycleTotal = fcfg.cooldownSec + fcfg.warningSec + fcfg.activeSec;
      const tip = this.rig.outputPoint;

      for (const z of this.fractureZones) {
        z.hitCooldown = Math.max(0, z.hitCooldown - dt);
        const t = (Math.max(0, this.songTime) + z.cycleOffset) % cycleTotal;

        if (t < fcfg.cooldownSec) {
          z.state = 'COOLDOWN';
          z.phaseFrac = t / fcfg.cooldownSec;
        } else if (t < fcfg.cooldownSec + fcfg.warningSec) {
          z.state = 'WARNING';
          z.phaseFrac = (t - fcfg.cooldownSec) / fcfg.warningSec;
        } else {
          z.state = 'ACTIVE';
          z.phaseFrac = (t - fcfg.cooldownSec - fcfg.warningSec) / fcfg.activeSec;
        }

        // Collision / failure rule for entering an active brittle fracture zone
        if (z.state === 'ACTIVE' && z.hitCooldown <= 0 && tip) {
          const dist = Math.hypot(tip.x - z.x, tip.y - z.y);
          if (dist <= z.r * fcfg.hitRadiusScale) {
            z.hitCooldown = fcfg.hitCooldownSec;
            this.fractureBreaches += 1;
            this.combo = 0;
            this.stability = Math.max(0, this.stability - fcfg.stabilityPenalty);
            this.particles.spawnRing(z.x, z.y, CONFIG.colors.coral, 12, z.r + 18);
            this._triggerShake(6, 0.16);
            this._showFeedback('FRACTURE BREACH', CONFIG.colors.coral);
            this.audio.playMiss();
            this._checkLockout();
          }
        }
      }
    }

    _buildWallBlueprintData() {
      const rand = this._seededRand(808);
      const rivets = [];
      // Side wall rivet rows
      for (let y = 78; y <= 578; y += 62) {
        rivets.push({ x: 18, y });
        rivets.push({ x: 146, y });
        rivets.push({ x: 694, y });
        rivets.push({ x: 822, y });
      }
      // Faint blueprint elevation micro-bars inside giant wall bays
      const specBars = Array.from({ length: 8 }, (_, i) => ({
        idx: i,
        frac: 0.25 + rand() * 0.65,
      }));
      return { rivets, specBars };
    }

    _drawBackdrop(ctx, vw, vh) {
      const centerX = this.playfieldOffsetX + this.cx * this.playfieldScale;
      const centerY = this.playfieldOffsetY + this.cy * this.playfieldScale;
      const scaledVaultR = this.vaultR * this.playfieldScale;

      const bg = ctx.createRadialGradient(
        centerX,
        centerY,
        scaledVaultR * 0.25,
        centerX,
        centerY,
        Math.max(vw, vh) * 0.78,
      );
      bg.addColorStop(0, '#0f2842');
      bg.addColorStop(0.5, '#071628');
      bg.addColorStop(1, '#030811');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, vw, vh);

      // Full-bleed giant blueprint wall drafting grid (subtle cool cyan)
      ctx.save();
      const minorStep = Math.max(12, 26 * this.playfieldScale);
      const majorStep = minorStep * 4;
      const minStartX = ((centerX % minorStep) + minorStep) % minorStep;
      const minStartY = ((centerY % minorStep) + minorStep) % minorStep;

      ctx.strokeStyle = 'rgba(130, 198, 240, 0.03)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = minStartX; x < vw; x += minorStep) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, vh);
      }
      for (let y = minStartY; y < vh; y += minorStep) {
        ctx.moveTo(0, y);
        ctx.lineTo(vw, y);
      }
      ctx.stroke();

      const majStartX = ((centerX % majorStep) + majorStep) % majorStep;
      const majStartY = ((centerY % majorStep) + majorStep) % majorStep;
      ctx.strokeStyle = 'rgba(94, 210, 245, 0.068)';
      ctx.beginPath();
      for (let x = majStartX; x < vw; x += majorStep) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, vh);
      }
      for (let y = majStartY; y < vh; y += majorStep) {
        ctx.moveTo(0, y);
        ctx.lineTo(vw, y);
      }
      ctx.stroke();

      // Towering outer vault bulkhead silhouettes bleeding past playfield edges
      const sideEdgeL = this.playfieldOffsetX + 150 * this.playfieldScale;
      const sideEdgeR = this.playfieldOffsetX + 690 * this.playfieldScale;
      if (sideEdgeL > 0) {
        const leftWall = ctx.createLinearGradient(0, 0, sideEdgeL, 0);
        leftWall.addColorStop(0, 'rgba(6, 20, 38, 0.72)');
        leftWall.addColorStop(1, 'rgba(14, 42, 72, 0.24)');
        ctx.fillStyle = leftWall;
        ctx.fillRect(0, 0, sideEdgeL, vh);
      }
      if (sideEdgeR < vw) {
        const rightWall = ctx.createLinearGradient(sideEdgeR, 0, vw, 0);
        rightWall.addColorStop(0, 'rgba(14, 42, 72, 0.24)');
        rightWall.addColorStop(1, 'rgba(6, 20, 38, 0.72)');
        ctx.fillStyle = rightWall;
        ctx.fillRect(sideEdgeR, 0, vw - sideEdgeR, vh);
      }

      // Subtle architectural blueprint rings framing the entire chamber
      ctx.strokeStyle = 'rgba(94, 210, 245, 0.05)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([8, 10]);
      ctx.beginPath();
      ctx.arc(centerX, centerY, scaledVaultR * 1.92, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(centerX, centerY, scaledVaultR * 2.45, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    _drawVaultScene(ctx) {
      this._drawFloorDeckAndLanes(ctx);
      this._drawFrostFractureZones(ctx);
      this._drawGiantWallFlanks(ctx);
      this._drawMiniatureSourcePanels(ctx);
      this._drawFrostValveArrays(ctx);
      this._drawAngledBumperWalls(ctx);
    }

    _drawFloorDeckAndLanes(ctx) {
      const w = this.playfield.width;
      const h = this.playfield.height;
      const cx = this.cx;
      const cy = this.cy;

      ctx.save();
      // Main frozen storage deck bay
      const floorGrad = ctx.createLinearGradient(152, 54, 688, h - 54);
      floorGrad.addColorStop(0, 'rgba(9, 24, 40, 0.65)');
      floorGrad.addColorStop(0.5, 'rgba(11, 29, 48, 0.5)');
      floorGrad.addColorStop(1, 'rgba(7, 19, 34, 0.72)');
      ctx.fillStyle = floorGrad;
      ctx.fillRect(152, 58, 536, h - 116);

      // Subtle steel deck tile seams
      ctx.strokeStyle = 'rgba(156, 216, 245, 0.055)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 220; x < 680; x += 100) {
        ctx.moveTo(x, 60);
        ctx.lineTo(x, h - 60);
      }
      for (let y = 112; y < h - 60; y += 100) {
        ctx.moveTo(154, y);
        ctx.lineTo(686, y);
      }
      ctx.stroke();

      // Split-lane floor markings (vertical cryo-transfer corridors)
      const laneOffset = 34;
      const drawLaneStripe = (x1, y1, x2, y2, color, dash = []) => {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.setLineDash(dash);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.restore();
      };

      // Subtle frost-tinted split lane fills
      ctx.fillStyle = 'rgba(94, 210, 245, 0.025)';
      ctx.fillRect(cx - laneOffset - 22, 62, 40, 74);
      ctx.fillRect(cx + laneOffset - 18, 62, 40, 74);
      ctx.fillRect(cx - laneOffset - 22, 502, 40, 92);
      ctx.fillRect(cx + laneOffset - 18, 502, 40, 92);

      // Center split median divider (muted brass dashes)
      drawLaneStripe(cx, 62, cx, 118, 'rgba(217, 164, 65, 0.24)', [6, 6]);
      drawLaneStripe(cx, 506, cx, 594, 'rgba(217, 164, 65, 0.24)', [6, 6]);

      // Outer lane boundaries (upper + lower split lanes)
      drawLaneStripe(cx - 56, 62, cx - 56, 126, 'rgba(156, 216, 245, 0.14)', [10, 6]);
      drawLaneStripe(cx + 56, 62, cx + 56, 126, 'rgba(156, 216, 245, 0.14)', [10, 6]);
      drawLaneStripe(cx - 56, 502, cx - 56, 594, 'rgba(156, 216, 245, 0.14)', [10, 6]);
      drawLaneStripe(cx + 56, 502, cx + 56, 594, 'rgba(156, 216, 245, 0.14)', [10, 6]);

      // Horizontal split-lane transit corridors entering from left & right alcoves
      ctx.fillStyle = 'rgba(94, 210, 245, 0.022)';
      ctx.fillRect(154, cy - 42, 78, 36);
      ctx.fillRect(154, cy + 6, 78, 36);
      ctx.fillRect(w - 232, cy - 42, 78, 36);
      ctx.fillRect(w - 232, cy + 6, 78, 36);

      drawLaneStripe(154, cy, 232, cy, 'rgba(217, 164, 65, 0.22)', [6, 5]);
      drawLaneStripe(w - 232, cy, w - 154, cy, 'rgba(217, 164, 65, 0.22)', [6, 5]);
      drawLaneStripe(154, cy - 44, 224, cy - 44, 'rgba(156, 216, 245, 0.13)');
      drawLaneStripe(154, cy + 44, 224, cy + 44, 'rgba(156, 216, 245, 0.13)');
      drawLaneStripe(w - 224, cy - 44, w - 154, cy - 44, 'rgba(156, 216, 245, 0.13)');
      drawLaneStripe(w - 224, cy + 44, w - 154, cy + 44, 'rgba(156, 216, 245, 0.13)');

      // Painted directional floor chevrons inside split lanes
      ctx.strokeStyle = 'rgba(156, 216, 245, 0.15)';
      ctx.lineWidth = 1.6;
      const drawChevron = (x, y, dirX, dirY, s = 6) => {
        ctx.beginPath();
        if (dirY !== 0) {
          ctx.moveTo(x - s, y - dirY * s * 0.65);
          ctx.lineTo(x, y + dirY * s * 0.45);
          ctx.lineTo(x + s, y - dirY * s * 0.65);
        } else {
          ctx.moveTo(x - dirX * s * 0.65, y - s);
          ctx.lineTo(x + dirX * s * 0.45, y);
          ctx.lineTo(x - dirX * s * 0.65, y + s);
        }
        ctx.stroke();
      };

      drawChevron(cx - 32, 82, 0, 1);
      drawChevron(cx + 32, 82, 0, -1);
      drawChevron(cx - 32, 558, 0, -1);
      drawChevron(cx + 32, 558, 0, 1);
      drawChevron(cx - 32, 576, 0, -1);
      drawChevron(cx + 32, 576, 0, 1);

      drawChevron(182, cy - 24, 1, 0, 5.5);
      drawChevron(182, cy + 24, -1, 0, 5.5);
      drawChevron(w - 182, cy - 24, -1, 0, 5.5);
      drawChevron(w - 182, cy + 24, 1, 0, 5.5);

      // Faint stenciled lane markings
      ctx.fillStyle = 'rgba(156, 216, 245, 0.15)';
      ctx.font = `600 8px ${this.monoFont}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('LANE A', cx - 32, 530);
      ctx.fillText('LANE B', cx + 32, 530);
      ctx.restore();
    }

    _drawFrostFractureZones(ctx) {
      // Keep brittle frost fractures inactive during the initial tutorial room
      const fracturesInactive = Boolean(this.tutorialRoom && this.tutorialRoom.active && !this.tutorialRoom.completed);
      const stabFrac = Math.max(0, Math.min(1, this.stability / CONFIG.maxStability));
      const stressGlow = !fracturesInactive && stabFrac < 0.45 ? (1 - stabFrac / 0.45) * 0.14 : 0;

      ctx.save();
      if (fracturesInactive) {
        ctx.globalAlpha = 0.22;
      }
      for (const zone of this.fractureZones) {
        ctx.save();
        ctx.translate(zone.x, zone.y);

        const isWarn = !fracturesInactive && zone.state === 'WARNING';
        const isActive = !fracturesInactive && zone.state === 'ACTIVE';

        // Translucent frosted surface patch
        const icePatch = ctx.createRadialGradient(0, 0, 2, 0, 0, zone.r);
        if (isActive) {
          icePatch.addColorStop(0, 'rgba(255, 107, 107, 0.34)');
          icePatch.addColorStop(0.6, 'rgba(255, 92, 92, 0.16)');
          icePatch.addColorStop(1, 'rgba(255, 92, 92, 0)');
        } else if (isWarn) {
          const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 14);
          icePatch.addColorStop(0, `rgba(246, 196, 83, ${0.18 + pulse * 0.12})`);
          icePatch.addColorStop(0.6, 'rgba(246, 196, 83, 0.08)');
          icePatch.addColorStop(1, 'rgba(246, 196, 83, 0)');
        } else {
          icePatch.addColorStop(0, `rgba(176, 232, 255, ${0.12 + stressGlow})`);
          icePatch.addColorStop(0.55, `rgba(94, 184, 230, ${0.06 + stressGlow * 0.4})`);
          icePatch.addColorStop(1, 'rgba(94, 184, 230, 0)');
        }
        ctx.fillStyle = icePatch;
        ctx.beginPath();
        ctx.arc(0, 0, zone.r, 0, Math.PI * 2);
        ctx.fill();

        // Clear telegraph ring before fracture becomes dangerous
        if (isWarn) {
          ctx.strokeStyle = CONFIG.colors.gold;
          ctx.lineWidth = 2;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.arc(0, 0, zone.r * CONFIG.fracture.hitRadiusScale, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.strokeStyle = CONFIG.colors.coral;
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.arc(
            0,
            0,
            zone.r * CONFIG.fracture.hitRadiusScale + 3,
            -Math.PI / 2,
            -Math.PI / 2 + Math.PI * 2 * zone.phaseFrac,
          );
          ctx.stroke();
        } else if (isActive) {
          ctx.strokeStyle = CONFIG.colors.coral;
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.arc(0, 0, zone.r * CONFIG.fracture.hitRadiusScale, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Dark fracture shadow lines (batched)
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(3, 10, 20, 0.55)';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        for (const pts of zone.cracks) {
          ctx.moveTo(pts[0].x, pts[0].y + 1);
          for (let i = 1; i < pts.length; i += 1) {
            ctx.lineTo(pts[i].x, pts[i].y + 1);
          }
        }
        ctx.stroke();

        // Crisp pale-cyan brittle ice crack highlights (batched)
        ctx.strokeStyle =
          stressGlow > 0.04
            ? `rgba(255, 168, 168, ${0.28 + stressGlow})`
            : 'rgba(190, 240, 255, 0.34)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        for (const pts of zone.cracks) {
          ctx.moveTo(pts[0].x, pts[0].y);
          for (let i = 1; i < pts.length; i += 1) {
            ctx.lineTo(pts[i].x, pts[i].y);
          }
        }
        ctx.stroke();

        // Scattered frost crystal shards
        ctx.fillStyle = 'rgba(205, 244, 255, 0.28)';
        for (const shard of zone.shards) {
          ctx.save();
          ctx.translate(shard.x, shard.y);
          ctx.rotate(shard.rot);
          ctx.beginPath();
          ctx.moveTo(0, -shard.size);
          ctx.lineTo(shard.size * 0.55, 0);
          ctx.lineTo(0, shard.size * 0.7);
          ctx.lineTo(-shard.size * 0.5, 0);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }

        ctx.restore();
      }
      ctx.restore();
    }

    _drawGiantWallFlanks(ctx) {
      const h = this.playfield.height;
      const drawWallSlab = (x, width, isRight) => {
        ctx.save();
        const grad = ctx.createLinearGradient(isRight ? x : x + width, 0, isRight ? x + width : x, 0);
        grad.addColorStop(0, '#0f2740');
        grad.addColorStop(0.65, '#0b1e33');
        grad.addColorStop(1, '#071424');
        ctx.fillStyle = grad;
        ctx.fillRect(x, 60, width, h - 120);

        // Blueprint drafting sub-grid etched into giant vault wall
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, 60, width, h - 120);
        ctx.clip();
        ctx.strokeStyle = 'rgba(94, 210, 245, 0.08)';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        for (let gx = x; gx <= x + width; gx += 18) {
          ctx.moveTo(gx, 60);
          ctx.lineTo(gx, h - 60);
        }
        for (let gy = 60; gy <= h - 60; gy += 18) {
          ctx.moveTo(x, gy);
          ctx.lineTo(x + width, gy);
        }
        ctx.stroke();

        // Giant faint vault-elevation blueprint arcs drawn behind panels
        ctx.strokeStyle = 'rgba(94, 231, 255, 0.11)';
        ctx.lineWidth = 1.2;
        const arcX = isRight ? x - 14 : x + width + 14;
        ctx.beginPath();
        ctx.arc(arcX, this.cy, 152, isRight ? -Math.PI * 0.48 : Math.PI * 0.52, isRight ? Math.PI * 0.48 : Math.PI * 1.48);
        ctx.stroke();
        ctx.setLineDash([4, 5]);
        ctx.beginPath();
        ctx.arc(arcX, this.cy, 126, isRight ? -Math.PI * 0.48 : Math.PI * 0.52, isRight ? Math.PI * 0.48 : Math.PI * 1.48);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();

        // Inner structural rim bevel
        const edgeX = isRight ? x : x + width;
        ctx.strokeStyle = 'rgba(130, 212, 245, 0.24)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(edgeX, 60);
        ctx.lineTo(edgeX, h - 60);
        ctx.stroke();

        // Outer border hairline
        ctx.strokeStyle = 'rgba(94, 231, 255, 0.12)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, 60.5, width - 1, h - 121);

        // Stenciled giant blueprint bay label
        ctx.fillStyle = 'rgba(156, 216, 245, 0.22)';
        ctx.font = `700 9px ${this.monoFont}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(isRight ? 'BULKHEAD R-04' : 'BULKHEAD L-04', x + width * 0.5, 578);
        ctx.fillStyle = 'rgba(94, 231, 255, 0.16)';
        ctx.font = `600 8px ${this.monoFont}`;
        ctx.fillText(isRight ? '-196°C SEAL' : 'SPEC 4.8-BP', x + width * 0.5, 591);
        ctx.restore();
      };

      drawWallSlab(10, 142, false);
      drawWallSlab(688, 142, true);

      // Structural wall rivets
      ctx.save();
      ctx.fillStyle = 'rgba(156, 216, 245, 0.22)';
      for (const rv of this.wallBlueprintData.rivets) {
        ctx.beginPath();
        ctx.arc(rv.x, rv.y, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    _drawMiniatureSourcePanels(ctx) {
      const stage = this._currentStage();
      const t = this.elapsed;

      const drawPanelFrame = (x, y, w, h, title, statusColor) => {
        ctx.save();
        ctx.fillStyle = 'rgba(6, 22, 40, 0.86)';
        ctx.strokeStyle = 'rgba(94, 210, 245, 0.28)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 5);
        ctx.fill();
        ctx.stroke();

        // Subtle inner blueprint grid
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(x + 2, y + 2, w - 4, h - 4, 4);
        ctx.clip();
        ctx.strokeStyle = 'rgba(94, 210, 245, 0.08)';
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        for (let gx = x + 12; gx < x + w; gx += 12) {
          ctx.moveTo(gx, y);
          ctx.lineTo(gx, y + h);
        }
        for (let gy = y + 12; gy < y + h; gy += 12) {
          ctx.moveTo(x, gy);
          ctx.lineTo(x + w, gy);
        }
        ctx.stroke();
        ctx.restore();

        // Title header strip
        ctx.fillStyle = 'rgba(18, 52, 84, 0.6)';
        ctx.fillRect(x + 1, y + 1, w - 2, 16);
        ctx.fillStyle = 'rgba(156, 216, 245, 0.62)';
        ctx.font = `700 8px ${this.monoFont}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(title, x + 6, y + 9.5);

        // Status LED
        const ledPulse = 0.5 + 0.5 * Math.sin(t * 3.1);
        ctx.fillStyle = statusColor;
        ctx.globalAlpha = 0.55 + ledPulse * 0.45;
        ctx.beginPath();
        ctx.arc(x + w - 8, y + 9, 2.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.restore();
      };

      // 1. Top-Left: Cryo Cylinder Schematic + Live Harmonic Wave
      {
        const x = 24;
        const y = 74;
        const w = 114;
        const h = 122;
        drawPanelFrame(x, y, w, h, 'BP-01 // CORE', CONFIG.colors.cyan);

        ctx.save();
        ctx.strokeStyle = 'rgba(94, 231, 255, 0.45)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 18, y + 30, 34, 48);
        ctx.beginPath();
        ctx.arc(x + 35, y + 54, 11, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x + 10, y + 54);
        ctx.lineTo(x + 60, y + 54);
        ctx.stroke();

        // Small dimension lines
        ctx.fillStyle = 'rgba(156, 216, 245, 0.42)';
        ctx.font = `600 7px ${this.monoFont}`;
        ctx.fillText('Ø 3.5m', x + 64, y + 42);
        ctx.fillText('LN2 HI', x + 64, y + 56);
        ctx.fillText('SEALED', x + 64, y + 70);

        // Harmonic sine trace
        ctx.strokeStyle = 'rgba(94, 242, 184, 0.55)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (let px = 0; px <= w - 18; px += 2) {
          const sx = x + 9 + px;
          const sy = y + 101 + Math.sin(px * 0.14 + t * 3.5) * (6 + this.beatPulse * 4);
          if (px === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.stroke();
        ctx.restore();
      }

      // 2. Bottom-Left: Live Miniature Tracing Source Point + Pressure Bars
      {
        const x = 24;
        const y = 434;
        const w = 114;
        const h = 118;
        drawPanelFrame(x, y, w, h, 'BP-02 // ARM', CONFIG.colors.gold);

        // Live miniature tracing source point, matching blueprint pattern & trail
        this.pantographRenderer.drawMiniatureTrace(ctx, this.rig, this.tracePath);

        const traceSummary = this.getTraceSummary();
        ctx.save();
        ctx.fillStyle = 'rgba(156, 216, 245, 0.56)';
        ctx.font = `600 7px ${this.monoFont}`;
        ctx.fillText(`MAG ${this.rig.transformDiagnostics.magnification.toFixed(2)}×`, x + 64, y + 36);
        ctx.fillStyle = 'rgba(246, 196, 83, 0.55)';
        ctx.fillText(`TR ${traceSummary.percent}%`, x + 64, y + 48);
        ctx.fillStyle = this.rig.transformDiagnostics.isStable
          ? 'rgba(94, 242, 184, 0.5)'
          : 'rgba(255, 107, 107, 0.68)';
        ctx.fillText(this.rig.transformDiagnostics.isStable ? 'SYNC LOCK' : 'CLAMPED', x + 64, y + 60);

        // Pressure source bars
        const bx = x + 12;
        const by = y + 84;
        for (let i = 0; i < this.wallBlueprintData.specBars.length; i += 1) {
          const bar = this.wallBlueprintData.specBars[i];
          const wave = 0.72 + 0.28 * Math.sin(t * 2.2 + i * 0.8);
          const bh = Math.max(4, Math.round(bar.frac * wave * 24));
          ctx.fillStyle = i === 6 ? 'rgba(246, 196, 83, 0.46)' : 'rgba(94, 231, 255, 0.36)';
          ctx.fillRect(bx + i * 11.5, by + 24 - bh, 7, bh);
        }
        ctx.restore();
      }

      // 3. Top-Right: Live Stage Node Blueprint Mirror
      {
        const x = 702;
        const y = 74;
        const w = 114;
        const h = 122;
        drawPanelFrame(x, y, w, h, 'BP-03 // SEAL', CONFIG.colors.mint);

        ctx.save();
        const rcx = x + w * 0.5;
        const rcy = y + 66;
        const rr = 30;
        ctx.strokeStyle = 'rgba(94, 231, 255, 0.36)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(rcx, rcy, rr, 0, Math.PI * 2);
        ctx.stroke();

        // Mini crosshairs
        ctx.strokeStyle = 'rgba(156, 216, 245, 0.18)';
        ctx.beginPath();
        ctx.moveTo(rcx - rr - 6, rcy);
        ctx.lineTo(rcx + rr + 6, rcy);
        ctx.moveTo(rcx, rcy - rr - 6);
        ctx.lineTo(rcx, rcy + rr + 6);
        ctx.stroke();

        for (let i = 0; i < stage.nodeCount; i += 1) {
          const a = -Math.PI / 2 + (Math.PI * 2 * i) / stage.nodeCount;
          const nx = rcx + Math.cos(a) * rr;
          const ny = rcy + Math.sin(a) * rr;
          ctx.fillStyle = 'rgba(94, 242, 184, 0.55)';
          ctx.beginPath();
          ctx.arc(nx, ny, 3, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = 'rgba(156, 216, 245, 0.48)';
        ctx.font = `600 7px ${this.monoFont}`;
        ctx.textAlign = 'center';
        ctx.fillText(`${stage.nodeCount}-NODE ARRAY`, rcx, y + 111);
        ctx.restore();
      }

      // 4. Bottom-Right: Thermal Drift Curve Blueprint
      {
        const x = 702;
        const y = 434;
        const w = 114;
        const h = 118;
        const stabFrac = Math.max(0, Math.min(1, this.stability / CONFIG.maxStability));
        const ledCol = stabFrac > 0.45 ? CONFIG.colors.cyan : CONFIG.colors.coral;
        drawPanelFrame(x, y, w, h, 'BP-04 // CRYO', ledCol);

        ctx.save();
        ctx.strokeStyle = 'rgba(156, 216, 245, 0.22)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x + 12, y + 84);
        ctx.lineTo(x + w - 12, y + 84);
        ctx.moveTo(x + 12, y + 32);
        ctx.lineTo(x + 12, y + 84);
        ctx.stroke();

        // Thermal curve
        ctx.strokeStyle = stabFrac > 0.45 ? 'rgba(94, 231, 255, 0.58)' : 'rgba(255, 107, 107, 0.65)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (let i = 0; i <= 16; i += 1) {
          const frac = i / 16;
          const px = x + 14 + frac * (w - 28);
          const py = y + 74 - Math.sin(frac * Math.PI * 1.4 + t * 0.9) * 14 - frac * 18 * stabFrac;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();

        ctx.fillStyle = 'rgba(156, 216, 245, 0.5)';
        ctx.font = `600 7px ${this.monoFont}`;
        ctx.fillText(`STAB ${Math.round(this.stability)}%`, x + 12, y + 100);
        ctx.fillText('-196°C', x + 68, y + 100);
        ctx.restore();
      }
    }

    _drawFrostValveArrays(ctx) {
      const t = this.elapsed;
      const pulse = this.beatPulse;

      const drawArray = (pipeX, dir, startY, endY) => {
        ctx.save();
        // Recessed alcove shadow backing
        const bayX = dir > 0 ? pipeX - 18 : pipeX - 78;
        ctx.fillStyle = 'rgba(4, 12, 24, 0.62)';
        ctx.strokeStyle = 'rgba(94, 210, 245, 0.14)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(bayX, startY - 12, 96, endY - startY + 24, 6);
        ctx.fill();
        ctx.stroke();

        // Insulated vertical cryo-manifold pipe
        const pipeGrad = ctx.createLinearGradient(pipeX - 8, 0, pipeX + 8, 0);
        pipeGrad.addColorStop(0, '#0d2236');
        pipeGrad.addColorStop(0.5, '#2b5478');
        pipeGrad.addColorStop(1, '#0b1b2c');
        ctx.fillStyle = pipeGrad;
        ctx.fillRect(pipeX - 7, startY, 14, endY - startY);

        // Pipe flange collars & frost highlights
        for (let fy = startY + 12; fy < endY; fy += 38) {
          ctx.fillStyle = '#183450';
          ctx.strokeStyle = 'rgba(156, 216, 245, 0.32)';
          ctx.lineWidth = 1;
          ctx.fillRect(pipeX - 10, fy - 3, 20, 6);
          ctx.strokeRect(pipeX - 10, fy - 3, 20, 6);
        }

        // Articulated mini scissor frost-valve pantograph links (3 stacked valves)
        const valveCount = 3;
        const span = (endY - startY - 40) / (valveCount - 1);
        for (let i = 0; i < valveCount; i += 1) {
          const vy = startY + 20 + i * span;
          const phase = t * 1.6 + i * 1.3 + (dir < 0 ? 0.8 : 0);
          const ext = 30 + Math.sin(phase) * 7 + pulse * 4;
          const midX = pipeX + dir * (ext * 0.52);
          const tipX = pipeX + dir * ext;
          const scissorH = 14 - (ext - 26) * 0.25;

          // Scissor cross struts
          ctx.lineCap = 'round';
          ctx.strokeStyle = 'rgba(90, 142, 180, 0.48)';
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.moveTo(pipeX, vy - scissorH * 0.7);
          ctx.lineTo(midX, vy + scissorH * 0.7);
          ctx.lineTo(tipX, vy);
          ctx.moveTo(pipeX, vy + scissorH * 0.7);
          ctx.lineTo(midX, vy - scissorH * 0.7);
          ctx.lineTo(tipX, vy);
          ctx.stroke();

          // Valve joints (muted brass + frost core)
          ctx.fillStyle = '#12263c';
          ctx.strokeStyle = 'rgba(217, 164, 65, 0.42)';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(midX, vy, 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          // Frost-valve wheel / nozzle head
          ctx.fillStyle = '#0c2238';
          ctx.strokeStyle = 'rgba(156, 216, 245, 0.46)';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(tipX, vy, 6.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = `rgba(94, 231, 255, ${0.32 + pulse * 0.25})`;
          ctx.beginPath();
          ctx.arc(tipX, vy, 2.2, 0, Math.PI * 2);
          ctx.fill();

          // Soft ambient cryo vapor wisp drifting from valve nozzle (purely time-based)
          for (let w = 0; w < 2; w += 1) {
            const wp = (t * 0.55 + i * 0.37 + w * 0.5) % 1;
            const wx = tipX + dir * (6 + wp * 26);
            const wy = vy - wp * 10 + Math.sin(wp * 5 + i) * 3;
            ctx.fillStyle = `rgba(186, 236, 255, ${(1 - wp) * 0.14})`;
            ctx.beginPath();
            ctx.arc(wx, wy, 2.5 + wp * 6.5, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      };

      // Symmetrical left & right frost-valve pantograph arrays
      drawArray(54, 1, 232, 392);
      drawArray(786, -1, 232, 392);
    }

    // =========================================================================
    // INDIRECT-REBOUND MECHANIC (swept segment collision + validated reflection)
    // =========================================================================
    _validateNormal(nx, ny, inDx, inDy) {
      let x = Number.isFinite(nx) ? nx : 0;
      let y = Number.isFinite(ny) ? ny : 0;
      let len = Math.hypot(x, y);
      if (len < 1e-6) {
        // Fallback normal strictly opposite the incoming direction
        x = -inDx;
        y = -inDy;
        len = Math.hypot(x, y) || 1;
      }
      x /= len;
      y /= len;
      // Ensure normal faces against the incoming velocity vector
      if (x * inDx + y * inDy > 0) {
        x = -x;
        y = -y;
      }
      return { x, y };
    }

    _reflectVector(dx, dy, nx, ny) {
      const n = this._validateNormal(nx, ny, dx, dy);
      const speed = Math.hypot(dx, dy) || 1;
      const dot = dx * n.x + dy * n.y;
      const rx = dx - 2 * dot * n.x;
      const ry = dy - 2 * dot * n.y;
      const rLen = Math.hypot(rx, ry) || 1;
      // Explicitly preserve incoming speed magnitude after reflection
      return { x: (rx / rLen) * speed, y: (ry / rLen) * speed, nx: n.x, ny: n.y };
    }

    _closestPointOnSegment(px, py, seg) {
      const sx = seg.x2 - seg.x1;
      const sy = seg.y2 - seg.y1;
      const lenSq = sx * sx + sy * sy;
      if (lenSq < 1e-8) {
        return { x: seg.x1, y: seg.y1, u: 0, isCorner: true };
      }
      const rawU = ((px - seg.x1) * sx + (py - seg.y1) * sy) / lenSq;
      const u = Math.max(0, Math.min(1, rawU));
      return {
        x: seg.x1 + sx * u,
        y: seg.y1 + sy * u,
        u,
        isCorner: u <= 0.001 || u >= 0.999,
      };
    }

    _raySegmentIntersect(ox, oy, dx, dy, seg, minT = 0.01) {
      const sx = seg.x2 - seg.x1;
      const sy = seg.y2 - seg.y1;
      const denom = dx * sy - dy * sx;
      if (Math.abs(denom) < 1e-6) return null;
      const qx = seg.x1 - ox;
      const qy = seg.y1 - oy;
      const t = (qx * sy - qy * sx) / denom;
      const u = (qx * dy - qy * dx) / denom;
      if (t >= minT && u >= 0 && u <= 1) {
        return { t, u, x: ox + dx * t, y: oy + dy * t, isCorner: u <= 0.02 || u >= 0.98 };
      }
      return null;
    }

    _findBestReboundShot(ox, oy, tx, ty) {
      // Mirror target across each bumper plane to find an exact 1-bounce bank shot
      let best = null;
      for (const b of BUMPER_WALLS) {
        const signedDist = (tx - b.x1) * b.nx + (ty - b.y1) * b.ny;
        if (signedDist <= 0) continue;
        const mirrorX = tx - 2 * signedDist * b.nx;
        const mirrorY = ty - 2 * signedDist * b.ny;
        const vx = mirrorX - ox;
        const vy = mirrorY - oy;
        const vLen = Math.hypot(vx, vy);
        if (vLen < 1e-4) continue;
        const dx = vx / vLen;
        const dy = vy / vLen;
        const hit = this._raySegmentIntersect(ox, oy, dx, dy, b, 4);
        if (!hit) continue;
        const refl = this._reflectVector(dx, dy, b.nx, b.ny);
        const totalLen = hit.t + Math.hypot(tx - hit.x, ty - hit.y);
        if (!best || totalLen < best.totalLen) {
          best = {
            bumper: b,
            origin: { x: ox, y: oy },
            dir: { x: dx, y: dy },
            bounce: { x: hit.x, y: hit.y },
            reflDir: refl,
            target: { x: tx, y: ty },
            totalLen,
          };
        }
      }
      return best;
    }

    _launchReboundSignal(targetX, targetY, targetNode = null) {
      const origin = this.rig.outputPoint;
      const shot = this._findBestReboundShot(origin.x, origin.y, targetX, targetY);
      if (!shot) return false;

      this.reboundSignals.push({
        x: origin.x,
        y: origin.y,
        dx: shot.dir.x,
        dy: shot.dir.y,
        speed: CONFIG.rebound.signalSpeed,
        radius: 5,
        bounces: 0,
        lastBumperId: null,
        targetX,
        targetY,
        targetNode,
        trail: [{ x: origin.x, y: origin.y }],
        life: 1.8,
        done: false,
      });
      return true;
    }

    _updateReboundSystem(dt) {
      // Decay bumper impact flashes
      for (const key of Object.keys(this.bumperFlashes)) {
        this.bumperFlashes[key] = Math.max(0, this.bumperFlashes[key] - dt / CONFIG.rebound.bounceFlashSec);
      }

      // Decay rebound impact markers
      for (let i = this.reboundMarkers.length - 1; i >= 0; i -= 1) {
        const m = this.reboundMarkers[i];
        m.life -= dt;
        if (m.life <= 0) this.reboundMarkers.splice(i, 1);
      }

      // Refresh live predicted rebound preview toward active waypoint
      const tp = this.tracePath;
      const activeSeg = tp && tp.activeIndex >= 0 ? tp.segments[tp.activeIndex] : null;
      if (activeSeg) {
        this.reboundPreview = this._findBestReboundShot(
          this.rig.outputPoint.x,
          this.rig.outputPoint.y,
          activeSeg.to.x,
          activeSeg.to.y,
        );
      } else {
        this.reboundPreview = null;
      }

      // Advance active flying rebound signals with anti-tunnelling substepping
      const maxSubStepPx = 6;
      for (let i = this.reboundSignals.length - 1; i >= 0; i -= 1) {
        const sig = this.reboundSignals[i];
        sig.life -= dt;
        if (sig.life <= 0 || sig.done) {
          this.reboundSignals.splice(i, 1);
          continue;
        }

        const totalStep = sig.speed * dt;
        const subSteps = Math.max(1, Math.ceil(totalStep / maxSubStepPx));
        const subDist = totalStep / subSteps;
        const radius = sig.radius || 5;

        for (let s = 0; s < subSteps && !sig.done; s += 1) {
          // 1. Exact swept ray-segment check for interior thin-bumper crossings
          let closestHit = null;
          let hitBumper = null;
          let hitNormal = null;

          for (const b of BUMPER_WALLS) {
            if (b.id === sig.lastBumperId) continue;
            const hit = this._raySegmentIntersect(sig.x, sig.y, sig.dx, sig.dy, b, 0.01);
            if (hit && hit.t <= subDist + radius && (!closestHit || hit.t < closestHit.t)) {
              closestHit = hit;
              hitBumper = b;
              hitNormal = this._validateNormal(b.nx, b.ny, sig.dx, sig.dy);
            }
          }

          if (!closestHit) {
            // Advance point and check capsule/corner endpoint proximity
            const nextX = sig.x + sig.dx * subDist;
            const nextY = sig.y + sig.dy * subDist;
            for (const b of BUMPER_WALLS) {
              if (b.id === sig.lastBumperId) continue;
              const cp = this._closestPointOnSegment(nextX, nextY, b);
              const dist = Math.hypot(nextX - cp.x, nextY - cp.y);
              if (dist <= radius) {
                const rawNx = cp.isCorner ? nextX - cp.x : b.nx;
                const rawNy = cp.isCorner ? nextY - cp.y : b.ny;
                closestHit = { x: cp.x, y: cp.y, t: subDist, isCorner: cp.isCorner };
                hitBumper = b;
                hitNormal = this._validateNormal(rawNx, rawNy, sig.dx, sig.dy);
                break;
              }
            }

            if (!closestHit) {
              sig.x = nextX;
              sig.y = nextY;
            }
          }

          if (closestHit && hitBumper && hitNormal) {
            const refl = this._reflectVector(sig.dx, sig.dy, hitNormal.x, hitNormal.y);
            this.reboundMarkers.push({
              x: closestHit.x,
              y: closestHit.y,
              nx: refl.nx,
              ny: refl.ny,
              inX: sig.dx,
              inY: sig.dy,
              outX: refl.x,
              outY: refl.y,
              isCorner: Boolean(closestHit.isCorner),
              bounceNum: sig.bounces + 1,
              life: CONFIG.rebound.markerLifeSec,
              maxLife: CONFIG.rebound.markerLifeSec,
            });
            this.bumperFlashes[hitBumper.id] = 1;
            this.particles.spawnBurst(closestHit.x, closestHit.y, CONFIG.colors.cyan, 10);
            this.particles.spawnRing(closestHit.x, closestHit.y, CONFIG.colors.gold, 8, 42);

            // Push safely outside bumper along validated normal to prevent re-penetration
            sig.x = closestHit.x + refl.nx * (radius + 1.5);
            sig.y = closestHit.y + refl.ny * (radius + 1.5);
            sig.dx = refl.x;
            sig.dy = refl.y;
            sig.bounces += 1;
            sig.lastBumperId = hitBumper.id;
            sig.trail.push({ x: closestHit.x, y: closestHit.y });
            if (sig.bounces > CONFIG.rebound.maxBounces) {
              sig.done = true;
            }
          }

          // Check target capture on each substep (strictly forbidden without >= 1 rebound)
          const distToTarget = Math.hypot(sig.x - sig.targetX, sig.y - sig.targetY);
          if (distToTarget <= CONFIG.rebound.hitTolerancePx) {
            if (!CONFIG.rebound.requireRebound || sig.bounces >= 1) {
              this.stageScore += CONFIG.rebound.bonusScore;
              this.particles.spawnRing(sig.targetX, sig.targetY, CONFIG.colors.mint, 12, 62);
              this._showFeedback(`BANK LOCK ×${sig.bounces}`, CONFIG.colors.mint);
              this._markTutorialAction('REBOUND');
              sig.done = true;
            } else {
              this._showBlockedHint('REBOUND REQUIRED');
            }
          }
        }

        sig.trail.push({ x: sig.x, y: sig.y });
        if (sig.trail.length > 16) sig.trail.shift();

        // Remove if signal exits playfield bounds
        if (sig.x < 0 || sig.x > this.playfield.width || sig.y < 0 || sig.y > this.playfield.height) {
          sig.done = true;
        }
      }
    }

    _drawReboundSystem(ctx) {
      ctx.save();

      // 1. Live predicted indirect-rebound bank-shot preview
      const prev = this.reboundPreview;
      if (prev && this.state === GAME_STATES.PLAYING) {
        ctx.strokeStyle = 'rgba(94, 231, 255, 0.24)';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([5, 6]);
        ctx.beginPath();
        ctx.moveTo(prev.origin.x, prev.origin.y);
        ctx.lineTo(prev.bounce.x, prev.bounce.y);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(246, 196, 83, 0.34)';
        ctx.beginPath();
        ctx.moveTo(prev.bounce.x, prev.bounce.y);
        ctx.lineTo(prev.target.x, prev.target.y);
        ctx.stroke();
        ctx.setLineDash([]);

        // Preview bounce node diamond on angled bumper
        ctx.fillStyle = 'rgba(246, 196, 83, 0.65)';
        ctx.beginPath();
        ctx.arc(prev.bounce.x, prev.bounce.y, 4, 0, Math.PI * 2);
        ctx.fill();
      }

      // 2. Active flying rebound signals + comet trails
      for (const sig of this.reboundSignals) {
        if (sig.trail.length > 1) {
          ctx.strokeStyle = sig.bounces >= 1 ? CONFIG.colors.mint : CONFIG.colors.cyan;
          ctx.lineWidth = 2.6;
          ctx.globalAlpha = 0.72;
          ctx.beginPath();
          ctx.moveTo(sig.trail[0].x, sig.trail[0].y);
          for (let i = 1; i < sig.trail.length; i += 1) {
            ctx.lineTo(sig.trail[i].x, sig.trail[i].y);
          }
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
        ctx.fillStyle = sig.bounces >= 1 ? CONFIG.colors.gold : CONFIG.colors.cyan;
        ctx.beginPath();
        ctx.arc(sig.x, sig.y, 5, 0, Math.PI * 2);
        ctx.fill();
      }

      // 3. Rebound impact markers with exact reflection normal tick & bounce index
      for (const m of this.reboundMarkers) {
        const a = Math.max(0, m.life / m.maxLife);
        ctx.globalAlpha = a;
        ctx.strokeStyle = CONFIG.colors.gold;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(m.x, m.y);
        ctx.lineTo(m.x + m.nx * 18, m.y + m.ny * 18);
        ctx.stroke();

        ctx.fillStyle = CONFIG.colors.gold;
        ctx.font = `700 9px ${this.monoFont}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`R${m.bounceNum}`, m.x + m.nx * 27, m.y + m.ny * 27);
        ctx.globalAlpha = 1;
      }

      ctx.restore();
    }

    _drawAngledBumperWalls(ctx) {
      ctx.save();
      for (const b of BUMPER_WALLS) {
        const flash = this.bumperFlashes ? this.bumperFlashes[b.id] || 0 : 0;
        const dx = b.x2 - b.x1;
        const dy = b.y2 - b.y1;
        const thickness = 18;
        const ox = -b.nx * thickness;
        const oy = -b.ny * thickness;

        // Corner armored wall body
        ctx.fillStyle = '#0e243a';
        ctx.strokeStyle = flash > 0.05 ? `rgba(246, 196, 83, ${0.45 + flash * 0.5})` : 'rgba(130, 198, 235, 0.28)';
        ctx.lineWidth = 1.6 + flash * 1.4;
        ctx.beginPath();
        ctx.moveTo(b.x1, b.y1);
        ctx.lineTo(b.x2, b.y2);
        ctx.lineTo(b.x2 + ox, b.y2 + oy);
        ctx.lineTo(b.x1 + ox, b.y1 + oy);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Diagonal muted brass cryo-hazard chevron bands inside bumper
        ctx.save();
        ctx.clip();
        ctx.strokeStyle = 'rgba(217, 164, 65, 0.2)';
        ctx.lineWidth = 6;
        for (let t = -0.2; t <= 1.2; t += 0.22) {
          const sx = b.x1 + dx * t;
          const sy = b.y1 + dy * t;
          ctx.beginPath();
          ctx.moveTo(sx + ox * 0.1, sy + oy * 0.1);
          ctx.lineTo(sx + ox * 1.15 - dx * 0.08, sy + oy * 1.15 - dy * 0.08);
          ctx.stroke();
        }
        ctx.restore();

        // Inner frosted impact cushion rail facing the vault
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(94, 231, 255, 0.34)';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(b.x1 + b.nx * 2, b.y1 + b.ny * 2);
        ctx.lineTo(b.x2 + b.nx * 2, b.y2 + b.ny * 2);
        ctx.stroke();

        // Anchor end-caps
        ctx.fillStyle = '#183754';
        ctx.strokeStyle = 'rgba(217, 164, 65, 0.45)';
        ctx.lineWidth = 1.4;
        for (const [px, py] of [
          [b.x1, b.y1],
          [b.x2, b.y2],
        ]) {
          ctx.beginPath();
          ctx.arc(px + ox * 0.45, py + oy * 0.45, 4.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    _drawPlayfieldFrame(ctx) {
      const w = this.playfield.width;
      const h = this.playfield.height;
      const len = 18;
      const inset = 6;

      ctx.save();
      ctx.strokeStyle = 'rgba(94, 231, 255, 0.14)';
      ctx.lineWidth = 1.5;

      // Subtle schematic corner brackets marking the preserved playfield bounds
      ctx.beginPath();
      // Top-left
      ctx.moveTo(inset, inset + len);
      ctx.lineTo(inset, inset);
      ctx.lineTo(inset + len, inset);
      // Top-right
      ctx.moveTo(w - inset - len, inset);
      ctx.lineTo(w - inset, inset);
      ctx.lineTo(w - inset, inset + len);
      // Bottom-left
      ctx.moveTo(inset, h - inset - len);
      ctx.lineTo(inset, h - inset);
      ctx.lineTo(inset + len, h - inset);
      // Bottom-right
      ctx.moveTo(w - inset - len, h - inset);
      ctx.lineTo(w - inset, h - inset);
      ctx.lineTo(w - inset, h - inset - len);
      ctx.stroke();
      ctx.restore();
    }

    _drawVaultMechanism(ctx) {
      const stage = this._currentStage();
      const r = this.vaultR;

      ctx.save();
      ctx.translate(this.cx, this.cy);

      // Darkened isolation recess directly behind the active vault mechanism
      // so lock nodes, timing rings, and the stylus pop cleanly from the scene
      const recess = ctx.createRadialGradient(0, 0, r * 0.55, 0, 0, r + 48);
      recess.addColorStop(0, 'rgba(3, 10, 20, 0.85)');
      recess.addColorStop(0.75, 'rgba(4, 13, 25, 0.62)');
      recess.addColorStop(1, 'rgba(4, 13, 25, 0)');
      ctx.fillStyle = recess;
      ctx.beginPath();
      ctx.arc(0, 0, r + 48, 0, Math.PI * 2);
      ctx.fill();

      // Outer cryo-chamber bulkhead halo
      const halo = ctx.createRadialGradient(0, 0, r * 0.72, 0, 0, r * 1.45);
      halo.addColorStop(0, `rgba(94, 231, 255, ${0.09 + this.beatPulse * 0.08})`);
      halo.addColorStop(1, 'rgba(94, 231, 255, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.45, 0, Math.PI * 2);
      ctx.fill();

      // Engraved outer bezel & degree ticks
      ctx.strokeStyle = 'rgba(156, 216, 245, 0.22)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, r + 26, 0, Math.PI * 2);
      ctx.stroke();

      ctx.save();
      ctx.rotate(this.dialRotation);
      for (let i = 0; i < 48; i += 1) {
        const a = (Math.PI * 2 * i) / 48;
        const inner = i % 4 === 0 ? r + 14 : r + 19;
        const outer = r + 25;
        ctx.strokeStyle = i % 4 === 0 ? 'rgba(94, 231, 255, 0.42)' : 'rgba(156, 216, 245, 0.16)';
        ctx.lineWidth = i % 4 === 0 ? 1.8 : 1;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
        ctx.lineTo(Math.cos(a) * outer, Math.sin(a) * outer);
        ctx.stroke();
      }
      ctx.restore();

      // Primary lock track ring
      ctx.fillStyle = 'rgba(7, 18, 32, 0.62)';
      ctx.strokeStyle = 'rgba(94, 231, 255, 0.34)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Inner stability ring arc
      const stabFrac = Math.max(0, Math.min(1, this.stability / CONFIG.maxStability));
      const stabColor = stabFrac > 0.5 ? CONFIG.colors.cyan : stabFrac > 0.25 ? CONFIG.colors.gold : CONFIG.colors.coral;
      ctx.strokeStyle = 'rgba(156, 216, 245, 0.12)';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.68, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = stabColor;
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.68, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * stabFrac);
      ctx.stroke();

      // Center core readout
      ctx.fillStyle = 'rgba(8, 22, 38, 0.9)';
      ctx.strokeStyle = `rgba(94, 231, 255, ${0.28 + this.beatPulse * 0.45})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.44, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (this.state === GAME_STATES.PLAYING && this.songTime < 0) {
        const countdown = Math.ceil(-this.songTime / this.beatSec);
        ctx.fillStyle = CONFIG.colors.gold;
        ctx.font = `700 ${Math.round(r * 0.34)}px ${this.monoFont}`;
        ctx.fillText(String(countdown), 0, -2);
        ctx.fillStyle = CONFIG.colors.frost;
        ctx.font = `600 11px monospace`;
        ctx.fillText('SYNCING', 0, r * 0.22);
      } else {
        ctx.fillStyle = this.combo >= 4 ? CONFIG.colors.gold : CONFIG.colors.cyan;
        ctx.font = `700 ${Math.round(r * 0.28)}px monospace`;
        ctx.fillText(String(this.combo), 0, -5);
        ctx.fillStyle = CONFIG.colors.dim;
        ctx.font = '600 10px monospace';
        ctx.fillText('COMBO', 0, r * 0.16);
      }

      if (this.feedbackTimer > 0) {
        ctx.globalAlpha = Math.min(1, this.feedbackTimer / 0.25);
        ctx.fillStyle = this.feedbackColor;
        ctx.font = '700 13px monospace';
        ctx.fillText(this.feedbackText, 0, r * 0.85);
        ctx.globalAlpha = 1;
      }

      ctx.restore();

      // Radial lock nodes & contracting beat approach rings
      for (let i = 0; i < stage.nodeCount; i += 1) {
        const pos = this._getNodePos(i, stage.nodeCount);
        const upcoming = this.sequence.find((s) => !s.judged && s.node === i);
        const dtToHit = upcoming ? upcoming.time - this.songTime : Infinity;
        const isArming = this.state === GAME_STATES.PLAYING && dtToHit >= -CONFIG.missGraceSec && dtToHit <= this.beatSec * 1.45;

        // Node housing
        ctx.save();
        ctx.fillStyle = isArming ? '#13304c' : '#091828';
        ctx.strokeStyle = isArming ? CONFIG.colors.gold : 'rgba(156, 216, 245, 0.36)';
        ctx.lineWidth = isArming ? 3 : 2;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, 17, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Node index label
        ctx.fillStyle = isArming ? CONFIG.colors.gold : CONFIG.colors.dim;
        ctx.font = '700 11px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(i + 1), pos.x, pos.y + 0.5);

        // Contracting timing ring
        if (isArming) {
          const approachFrac = Math.max(0, Math.min(1, dtToHit / (this.beatSec * 1.45)));
          const ringR = 17 + approachFrac * 44;
          const inSweetSpot = Math.abs(dtToHit) <= CONFIG.perfectWindowSec;
          ctx.strokeStyle = inSweetSpot ? CONFIG.colors.gold : CONFIG.colors.cyan;
          ctx.lineWidth = inSweetSpot ? 3.5 : 2.2;
          ctx.globalAlpha = 0.25 + (1 - approachFrac) * 0.75;
          ctx.beginPath();
          ctx.arc(pos.x, pos.y, ringR, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    _drawGiantWallTargetPath(ctx) {
      const tp = this.tracePath;
      if (!tp || !tp.segments.length) return;

      const segs = tp.segments;
      const activeIdx = tp.activeIndex;
      const tol = CONFIG.trace.segmentTolerancePx;

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // 1. Faint blueprint outline for all remaining upcoming segments
      ctx.strokeStyle = 'rgba(94, 210, 245, 0.16)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 6]);
      ctx.beginPath();
      for (const seg of segs) {
        if (seg.completed) continue;
        ctx.moveTo(seg.from.x, seg.from.y);
        ctx.lineTo(seg.to.x, seg.to.y);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      // 2. Completed segments (solid glowing mint)
      ctx.strokeStyle = 'rgba(94, 242, 184, 0.48)';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      for (const seg of segs) {
        if (!seg.completed) continue;
        ctx.moveTo(seg.from.x, seg.from.y);
        ctx.lineTo(seg.to.x, seg.to.y);
      }
      ctx.stroke();

      // 3. Clear preview of the next upcoming segments (gold dashed + arrow chevron)
      const previewEnd = Math.min(segs.length, (activeIdx >= 0 ? activeIdx + 1 : 0) + CONFIG.trace.previewSegments);
      if (activeIdx >= 0 && activeIdx + 1 < previewEnd) {
        for (let i = activeIdx + 1; i < previewEnd; i += 1) {
          const nseg = segs[i];
          const fade = i === activeIdx + 1 ? 0.62 : 0.34;
          ctx.strokeStyle = `rgba(246, 196, 83, ${fade})`;
          ctx.lineWidth = i === activeIdx + 1 ? 2.6 : 1.8;
          ctx.setLineDash([7, 6]);
          ctx.beginPath();
          ctx.moveTo(nseg.from.x, nseg.from.y);
          ctx.lineTo(nseg.to.x, nseg.to.y);
          ctx.stroke();
          ctx.setLineDash([]);

          // Directional preview chevron at midpoint of next segment
          const mx = (nseg.from.x + nseg.to.x) * 0.5;
          const my = (nseg.from.y + nseg.to.y) * 0.5;
          const ang = Math.atan2(nseg.to.y - nseg.from.y, nseg.to.x - nseg.from.x);
          const sz = i === activeIdx + 1 ? 6 : 4.5;
          ctx.save();
          ctx.translate(mx, my);
          ctx.rotate(ang);
          ctx.strokeStyle = `rgba(246, 196, 83, ${Math.min(0.85, fade + 0.15)})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(-sz, -sz * 0.7);
          ctx.lineTo(sz * 0.6, 0);
          ctx.lineTo(-sz, sz * 0.7);
          ctx.stroke();
          ctx.restore();
        }
      }

      // 4. Current active segment: forgiving tolerance corridor + live progress fill
      const activeSeg = activeIdx >= 0 && activeIdx < segs.length ? segs[activeIdx] : null;
      if (activeSeg) {
        // Translucent tolerance band visualizing the forgiving trace zone
        ctx.strokeStyle = this.traceOnPath
          ? 'rgba(94, 231, 255, 0.065)'
          : 'rgba(255, 107, 107, 0.065)';
        ctx.lineWidth = tol * 2;
        ctx.beginPath();
        ctx.moveTo(activeSeg.from.x, activeSeg.from.y);
        ctx.lineTo(activeSeg.to.x, activeSeg.to.y);
        ctx.stroke();

        // Active guide rail
        ctx.strokeStyle = 'rgba(94, 231, 255, 0.42)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(activeSeg.from.x, activeSeg.from.y);
        ctx.lineTo(activeSeg.to.x, activeSeg.to.y);
        ctx.stroke();

        // Solid progress fill along traced fraction
        if (activeSeg.progress > 0) {
          const px = activeSeg.from.x + (activeSeg.to.x - activeSeg.from.x) * activeSeg.progress;
          const py = activeSeg.from.y + (activeSeg.to.y - activeSeg.from.y) * activeSeg.progress;
          ctx.strokeStyle = CONFIG.colors.gold;
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.moveTo(activeSeg.from.x, activeSeg.from.y);
          ctx.lineTo(px, py);
          ctx.stroke();
        }

        // Animated preview guide dot gliding from start -> target along active segment
        const pulseT = (this.elapsed * 0.85) % 1;
        const gx = activeSeg.from.x + (activeSeg.to.x - activeSeg.from.x) * pulseT;
        const gy = activeSeg.from.y + (activeSeg.to.y - activeSeg.from.y) * pulseT;
        ctx.fillStyle = 'rgba(94, 231, 255, 0.72)';
        ctx.beginPath();
        ctx.arc(gx, gy, 3.6, 0, Math.PI * 2);
        ctx.fill();

        // Faint target snap-tolerance ring around destination waypoint
        ctx.strokeStyle = 'rgba(94, 231, 255, 0.22)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(activeSeg.to.x, activeSeg.to.y, CONFIG.trace.waypointTolerancePx, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.restore();
    }

    // =========================================================================
    // LEVEL 2 SPLIT-LANE MANIFOLD (independent rig, bumpers, trace & hazard)
    // =========================================================================
    _buildSplitLanes(stage) {
      const cx = this.cx;
      const cy = this.cy;
      const makeLaneBumper = (id, x1, y1, x2, y2, refX, refY) => {
        const dx = x2 - x1;
        const dy = y2 - y1;
        const len = Math.hypot(dx, dy) || 1;
        let nx = -dy / len;
        let ny = dx / len;
        const mx = (x1 + x2) * 0.5;
        const my = (y1 + y2) * 0.5;
        if (nx * (refX - mx) + ny * (refY - my) < 0) {
          nx = -nx;
          ny = -ny;
        }
        return { id, x1, y1, x2, y2, nx, ny, length: len };
      };

      const laneConfigs = [
        {
          id: 'LANE_A',
          label: 'LANE A',
          side: 'LEFT',
          centerX: cx - 128,
          centerY: cy,
          vaultR: 92,
          color: CONFIG.colors.cyan,
          cycleOffset: 0,
          linkage: {
            ...stage.linkage,
            anchorOffsetX: -1.12,
            anchorOffsetY: 0.72,
            bendSign: -1,
          },
          bumpers: [
            makeLaneBumper('LA_TOP', 166, 178, 232, 134, cx - 128, cy),
            makeLaneBumper('LA_BOT', 166, 446, 232, 490, cx - 128, cy),
          ],
          reboundSequence: ['LA_TOP', 'LA_BOT'],
          waypointAngles: [-Math.PI * 0.65, -Math.PI * 0.25, Math.PI * 0.35],
        },
        {
          id: 'LANE_B',
          label: 'LANE B',
          side: 'RIGHT',
          centerX: cx + 128,
          centerY: cy,
          vaultR: 92,
          color: CONFIG.colors.gold,
          cycleOffset: 3.1,
          linkage: {
            ...stage.linkage,
            anchorOffsetX: 1.12,
            anchorOffsetY: 0.72,
            bendSign: 1,
          },
          bumpers: [
            makeLaneBumper('LB_TOP', 608, 134, 674, 178, cx + 128, cy),
            makeLaneBumper('LB_BOT', 608, 490, 674, 446, cx + 128, cy),
          ],
          reboundSequence: ['LB_BOT', 'LB_TOP'],
          waypointAngles: [-Math.PI * 0.35, -Math.PI * 0.75, Math.PI * 0.65],
        },
      ];

      return laneConfigs.map((cfg) => {
        const pf = {
          width: this.playfield.width,
          height: this.playfield.height,
          cx: cfg.centerX,
          cy: cfg.centerY,
          vaultR: cfg.vaultR,
        };
        const rig = new PantographModel(cfg.linkage, pf);
        const wps = cfg.waypointAngles.map((a) => ({
          x: cfg.centerX + Math.cos(a) * (cfg.vaultR * 0.85),
          y: cfg.centerY + Math.sin(a) * (cfg.vaultR * 0.85),
        }));
        rig.snapTo(wps[0].x, wps[0].y);

        // Build distinct indirect-rebound route legs guaranteed reachable on each lane's bumpers
        const reboundLegs = (cfg.reboundSequence || []).map((bumperId, idx) => {
          const b = cfg.bumpers.find((seg) => seg.id === bumperId) || cfg.bumpers[0];
          const from = wps[idx % wps.length];
          const to = wps[(idx + 1) % wps.length];
          const bounce = { x: (b.x1 + b.x2) * 0.5, y: (b.y1 + b.y2) * 0.5 };
          return {
            index: idx,
            bumperId: b.id,
            label: `${cfg.side === 'LEFT' ? 'A' : 'B'}${idx + 1}`,
            from: { x: from.x, y: from.y },
            bounce,
            to: { x: to.x, y: to.y },
            normal: { x: b.nx, y: b.ny },
            requiresRebound: true,
          };
        });

        return {
          id: cfg.id,
          label: cfg.label,
          side: cfg.side,
          centerX: cfg.centerX,
          centerY: cfg.centerY,
          vaultR: cfg.vaultR,
          color: cfg.color,
          rig,
          bumpers: cfg.bumpers,
          reboundSequence: cfg.reboundSequence,
          reboundLegs,
          trace: {
            waypoints: wps,
            completed: 0,
            total: Math.max(1, wps.length - 1),
            progress: 0,
          },
          hazard: {
            state: 'COOLDOWN',
            cycleOffset: cfg.cycleOffset,
            phaseFrac: 0,
          },
        };
      });
    }

    _updateSplitLanes(dt) {
      const fcfg = CONFIG.fracture;
      const cycleTotal = fcfg.cooldownSec + fcfg.warningSec + fcfg.activeSec;
      const phase = this.beatClock.getPhase();

      for (const lane of this.splitLanes) {
        // Shared rhythm clock drives each lane's hazard state with staggered offsets
        const t = (Math.max(0, this.songTime) + lane.hazard.cycleOffset) % cycleTotal;
        if (t < fcfg.cooldownSec) {
          lane.hazard.state = 'COOLDOWN';
          lane.hazard.phaseFrac = t / fcfg.cooldownSec;
        } else if (t < fcfg.cooldownSec + fcfg.warningSec) {
          lane.hazard.state = 'WARNING';
          lane.hazard.phaseFrac = (t - fcfg.cooldownSec) / fcfg.warningSec;
        } else {
          lane.hazard.state = 'ACTIVE';
          lane.hazard.phaseFrac = (t - fcfg.cooldownSec - fcfg.warningSec) / fcfg.activeSec;
        }

        // Advance lane's own pantograph linkage smoothly along its lane waypoints
        const wps = lane.trace.waypoints;
        const segIdx = Math.min(wps.length - 2, Math.floor((Math.max(0, this.songTime) * 0.45)) % (wps.length - 1));
        const a = wps[segIdx];
        const b = wps[segIdx + 1];
        const blend = 0.5 + 0.5 * Math.sin(this.songTime * 1.15 + lane.hazard.cycleOffset * 0.4 + phase * 0.25);
        lane.rig.setTarget(a.x + (b.x - a.x) * blend, a.y + (b.y - a.y) * blend);
        lane.rig.update(dt);

        // Track independent per-lane trace progress monotonically
        if (this.tracePath && this.tracePath.segments.length > 0) {
          lane.trace.progress = Math.min(1, blend);
          const derived = Math.min(
            lane.trace.total,
            Math.floor((this.tracePath.completedCount / this.tracePath.segments.length) * lane.trace.total),
          );
          lane.trace.completed = Math.max(lane.trace.completed, derived);
        }
      }
    }

    _drawSplitLanes(ctx) {
      ctx.save();
      // Vertical cryogenic manifold divider separating LANE A and LANE B
      ctx.strokeStyle = 'rgba(156, 216, 245, 0.26)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 8]);
      ctx.beginPath();
      ctx.moveTo(this.cx, 72);
      ctx.lineTo(this.cx, this.playfield.height - 72);
      ctx.stroke();
      ctx.setLineDash([]);

      for (const lane of this.splitLanes) {
        // Coordinated beat alternation: even beats highlight LANE A, odd beats highlight LANE B
        const activeBeatIdx = Math.max(0, this.beatClock.lastBeatIndex);
        const isCoordinatedTurn =
          (lane.side === 'LEFT' && activeBeatIdx % 2 === 0) ||
          (lane.side === 'RIGHT' && activeBeatIdx % 2 === 1);
        const beatPulseRing = isCoordinatedTurn ? this.beatClock.getPulseStrength() : 0;

        // Lane boundary ring & label
        const hazardColor =
          lane.hazard.state === 'ACTIVE'
            ? CONFIG.colors.coral
            : lane.hazard.state === 'WARNING'
              ? CONFIG.colors.gold
              : lane.color;

        if (beatPulseRing > 0.05) {
          ctx.strokeStyle = lane.color;
          ctx.globalAlpha = beatPulseRing * 0.65;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(lane.centerX, lane.centerY, lane.vaultR + (1 - beatPulseRing) * 16, 0, Math.PI * 2);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }

        ctx.strokeStyle = hazardColor;
        ctx.globalAlpha = lane.hazard.state === 'ACTIVE' ? 0.55 : isCoordinatedTurn ? 0.48 : 0.22;
        ctx.lineWidth = lane.hazard.state === 'ACTIVE' || isCoordinatedTurn ? 2.5 : 1.5;
        ctx.beginPath();
        ctx.arc(lane.centerX, lane.centerY, lane.vaultR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;

        ctx.fillStyle = isCoordinatedTurn ? CONFIG.colors.text : hazardColor;
        ctx.font = `700 9px ${this.monoFont}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          `${isCoordinatedTurn ? '▶ ' : ''}${lane.label} • ${lane.hazard.state}`,
          lane.centerX,
          lane.centerY - lane.vaultR - 14,
        );

        // Lane-specific angled bumpers
        ctx.strokeStyle = 'rgba(156, 216, 245, 0.55)';
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        for (const b of lane.bumpers) {
          ctx.moveTo(b.x1, b.y1);
          ctx.lineTo(b.x2, b.y2);
        }
        ctx.stroke();

        // Lane-specific indirect-rebound routes via angled bumpers (no direct shortcuts)
        if (lane.reboundLegs && lane.reboundLegs.length > 0) {
          for (const leg of lane.reboundLegs) {
            ctx.strokeStyle = lane.color;
            ctx.globalAlpha = 0.42;
            ctx.lineWidth = 1.8;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(leg.from.x, leg.from.y);
            ctx.lineTo(leg.bounce.x, leg.bounce.y);
            ctx.lineTo(leg.to.x, leg.to.y);
            ctx.stroke();
            ctx.setLineDash([]);

            ctx.globalAlpha = 0.9;
            ctx.fillStyle = lane.color;
            ctx.beginPath();
            ctx.arc(leg.bounce.x, leg.bounce.y, 4, 0, Math.PI * 2);
            ctx.fill();
            ctx.font = `700 8px ${this.monoFont}`;
            ctx.fillText(leg.label, leg.bounce.x + leg.normal.x * 12, leg.bounce.y + leg.normal.y * 12);
          }
          ctx.globalAlpha = 1;
        }

        // Lane's own articulated pantograph linkage (drawn faintly behind main HUD)
        ctx.globalAlpha = 0.55;
        this.pantographRenderer.draw(ctx, lane.rig);
        ctx.globalAlpha = 1;
      }
      ctx.restore();
    }

    _markTutorialAction(stepId) {
      const tr = this.tutorialRoom;
      if (!tr || !tr.active || tr.completed) return;
      tr.doneFlags[stepId] = true;
      const current = tr.steps[tr.stepIndex];
      if (!current) return;
      if (current.id === stepId) {
        while (tr.stepIndex < tr.steps.length && tr.doneFlags[tr.steps[tr.stepIndex].id]) {
          tr.stepIndex += 1;
        }
        if (tr.stepIndex >= tr.steps.length) {
          tr.completed = true;
          this._showFeedback('CALIBRATION READY!', CONFIG.colors.mint);
        } else {
          this._showFeedback(`NEXT: ${tr.steps[tr.stepIndex].id}`, CONFIG.colors.gold);
        }
      }
    }

    _drawTutorialBanner(ctx) {
      const tr = this.tutorialRoom;
      if (!tr || !tr.active || this.state !== GAME_STATES.PLAYING) return;

      const bw = 390;
      const bh = 38;
      const bx = (this.playfield.width - bw) * 0.5;
      const by = 12;

      ctx.save();
      ctx.fillStyle = 'rgba(6, 18, 32, 0.84)';
      ctx.strokeStyle = tr.completed ? 'rgba(94, 242, 184, 0.65)' : 'rgba(246, 196, 83, 0.55)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 7);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (tr.completed) {
        ctx.fillStyle = CONFIG.colors.mint;
        ctx.font = `700 10px ${this.monoFont}`;
        ctx.fillText('TUTORIAL COMPLETE — ALL CONCEPTS CALIBRATED', bx + bw * 0.5, by + 13);
        ctx.fillStyle = CONFIG.colors.frost;
        ctx.font = `600 8.5px ${this.monoFont}`;
        ctx.fillText('FINISH THE PULSE SEQUENCE TO UNLOCK SEAL 02', bx + bw * 0.5, by + 26);
      } else {
        const step = tr.steps[tr.stepIndex];
        ctx.fillStyle = CONFIG.colors.gold;
        ctx.font = `700 10px ${this.monoFont}`;
        ctx.fillText(step.title, bx + bw * 0.5, by + 13);
        ctx.fillStyle = CONFIG.colors.text;
        ctx.font = `600 8.5px ${this.monoFont}`;
        ctx.fillText(step.instruction, bx + bw * 0.5, by + 26);
      }
      ctx.restore();
    }

    _drawHud(ctx) {
      const stage = this._currentStage();
      const padX = 24;

      ctx.save();
      ctx.textBaseline = 'top';
      ctx.font = '700 12px monospace';
      ctx.fillStyle = CONFIG.colors.cyan;
      ctx.fillText(`${stage.code} // ${stage.name}`, padX, 16);

      ctx.font = '600 11px monospace';
      ctx.fillStyle = CONFIG.colors.dim;
      const tr = this.getTraceSummary();
      ctx.fillText(`${stage.bpm} BPM  •  STABILITY ${Math.round(this.stability)}%  •  TRACE ${tr.completed}/${tr.total}`, padX, 34);

      const displayScore = this.totalScore + this.stageScore;
      ctx.textAlign = 'right';
      ctx.font = '700 22px monospace';
      ctx.fillStyle = CONFIG.colors.text;
      ctx.fillText(String(displayScore).padStart(6, '0'), this.playfield.width - padX, 14);

      ctx.font = '600 10px monospace';
      ctx.fillStyle = CONFIG.colors.dim;
      ctx.fillText(
        `BEST ${String(Math.max(this.bestScore, displayScore)).padStart(6, '0')}`,
        this.playfield.width - padX,
        40,
      );

      // Compact scale ratio gauge + control mode indicator (clear above side panels)
      const gaugeX = padX + 128;
      const gaugeY = 51;
      const gaugeW = 84;
      const gaugeH = 5;
      const lcfg = this.rig.config;
      const scaleSpan = Math.max(0.01, lcfg.maxScale - lcfg.minScale);
      const scaleFrac = (this.pantographScale - lcfg.minScale) / scaleSpan;

      ctx.textAlign = 'left';
      ctx.font = `600 9px ${this.monoFont}`;
      ctx.fillStyle = this.manualSteerActive ? CONFIG.colors.gold : CONFIG.colors.frost;
      ctx.fillText(
        `SCALE ${this.pantographScale.toFixed(2)}× • ${this.inputSource}`,
        padX,
        49,
      );

      ctx.fillStyle = 'rgba(156, 216, 245, 0.14)';
      ctx.fillRect(gaugeX, gaugeY, gaugeW, gaugeH);
      ctx.fillStyle = CONFIG.colors.cyan;
      ctx.fillRect(gaugeX, gaugeY, gaugeW * Math.max(0, Math.min(1, scaleFrac)), gaugeH);
      for (const preset of lcfg.scalePresets) {
        const pf = Math.max(0, Math.min(1, (preset - lcfg.minScale) / scaleSpan));
        const tx = gaugeX + gaugeW * pf;
        ctx.fillStyle = 'rgba(246, 196, 83, 0.72)';
        ctx.fillRect(tx - 0.5, gaugeY - 2, 1, gaugeH + 4);
      }

      // Separate progress indicators for simultaneous dual giant-wall targets (Level 2)
      if (this.splitLanes.length === 2) {
        const barW = 74;
        const barH = 5;
        const baseX = (this.playfield.width - (barW * 2 + 66)) * 0.5;
        const baseY = 18;
        ctx.textAlign = 'left';
        ctx.font = `700 8.5px ${this.monoFont}`;

        this.splitLanes.forEach((lane, idx) => {
          const lx = baseX + idx * (barW + 66);
          const frac = Math.max(0, Math.min(1, lane.trace.completed / Math.max(1, lane.trace.total)));
          const pct = Math.round(frac * 100);
          ctx.fillStyle = frac >= 1 ? CONFIG.colors.mint : lane.color;
          ctx.fillText(`TGT ${idx === 0 ? 'A' : 'B'} ${pct}%`, lx, baseY);
          ctx.fillStyle = 'rgba(156, 216, 245, 0.16)';
          ctx.fillRect(lx, baseY + 12, barW, barH);
          ctx.fillStyle = frac >= 1 ? CONFIG.colors.mint : lane.color;
          ctx.fillRect(lx, baseY + 12, barW * frac, barH);
        });

        // Shared timing window countdown
        ctx.textAlign = 'center';
        ctx.fillStyle = this.dualTargetTimer < 5 ? CONFIG.colors.coral : CONFIG.colors.gold;
        ctx.font = `700 10px ${this.monoFont}`;
        ctx.fillText(`${this.dualTargetTimer.toFixed(1)}s`, this.playfield.width * 0.5, baseY + 6);
      }

      // Live notice when an invalid simultaneous command is rejected
      if (this.blockedHintTimer > 0) {
        ctx.textAlign = 'center';
        ctx.globalAlpha = Math.min(1, this.blockedHintTimer / 0.25);
        ctx.font = `700 10px ${this.monoFont}`;
        ctx.fillStyle = CONFIG.colors.gold;
        ctx.fillText(this.blockedHintText, this.playfield.width * 0.5, 22);
        ctx.globalAlpha = 1;
      }
      ctx.restore();
    }

    _drawTimelineStrip(ctx) {
      const stripW = 460;
      const stripH = 28;
      const sx = (this.playfield.width - stripW) * 0.5;
      const sy = this.playfield.height - 54;
      const cursorX = sx + stripW * 0.28;
      const pxPerSec = (stripW * 0.24) / this.beatSec;

      ctx.save();
      // Glass track backing
      ctx.fillStyle = 'rgba(6, 16, 28, 0.72)';
      ctx.strokeStyle = 'rgba(156, 216, 245, 0.22)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(sx, sy, stripW, stripH, 8);
      ctx.fill();
      ctx.stroke();

      // Clip interior
      ctx.beginPath();
      ctx.roundRect(sx + 2, sy + 2, stripW - 4, stripH - 4, 6);
      ctx.clip();

      // Beats scrolling right-to-left toward strike marker
      for (const step of this.sequence) {
        const dt = step.time - this.songTime;
        const x = cursorX + dt * pxPerSec;
        if (x < sx - 16 || x > sx + stripW + 16) continue;

        const cy = sy + stripH * 0.5;
        if (step.node === null) {
          // Rest marker (hollow diamond/tick)
          ctx.strokeStyle = 'rgba(156, 216, 245, 0.34)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(x, cy, 4, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          let color = CONFIG.colors.cyan;
          if (step.result === 'PERFECT') color = CONFIG.colors.gold;
          else if (step.result === 'GOOD') color = CONFIG.colors.mint;
          else if (step.result === 'MISS') color = CONFIG.colors.coral;

          ctx.fillStyle = color;
          ctx.globalAlpha = step.judged ? 0.45 : 0.95;
          ctx.beginPath();
          ctx.arc(x, cy, step.judged ? 5 : 6.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
        }
      }

      // Strike playhead needle
      ctx.strokeStyle = CONFIG.colors.gold;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(cursorX, sy + 2);
      ctx.lineTo(cursorX, sy + stripH - 2);
      ctx.stroke();

      ctx.restore();
    }
  }

  // Expose minimal shell reference and clean up any prior instance on re-init
  if (window.CRYO_PANTOGRAPH && window.CRYO_PANTOGRAPH.instance && typeof window.CRYO_PANTOGRAPH.instance.destroy === 'function') {
    window.CRYO_PANTOGRAPH.instance.destroy();
  }
  window.CRYO_PANTOGRAPH = {
    STATES: GAME_STATES,
    STAGES,
    CONFIG,
    DEFAULT_LINKAGE_CONFIG,
    PantographModel,
    PantographRenderer,
    BeatClock,
    instance: new CryoPantographGame(),
  };
})();
