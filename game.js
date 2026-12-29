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
    storageKeyBest: 'cryo_pantograph_best_score_v1',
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
      bpm: 88,
      nodeCount: 4,
      loops: 2,
      pattern: [0, 1, 2, 3, 0, null, 2, null],
      hint: 'LIT RINGS = STRIKE ON BEAT  •  HOLLOW STEPS = REST',
    },
    {
      id: 'seal-02',
      code: 'SEAL 02',
      name: 'SPLIT MANIFOLD',
      bpm: 102,
      nodeCount: 5,
      loops: 2,
      pattern: [0, 2, 4, null, 1, 3, null, 4],
      hint: 'FOLLOW THE PANTOGRAPH — SKIP THERMAL RESTS',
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
  // ARTICULATED 2D PANTOGRAPH LINKAGE
  // Solves a twin-link arm with parallelogram cross-bracing from an anchor
  // pivot to the current cryo stylus target on the vault ring.
  // =========================================================================
  class PantographRig {
    constructor() {
      this.tipX = 0;
      this.tipY = 0;
      this.targetX = 0;
      this.targetY = 0;
      this.pulseFlash = 0;
      this.flashColor = CONFIG.colors.cyan;
      this.initialized = false;
    }

    snapTo(x, y) {
      this.tipX = x;
      this.tipY = y;
      this.targetX = x;
      this.targetY = y;
      this.initialized = true;
    }

    setTarget(x, y) {
      this.targetX = x;
      this.targetY = y;
      if (!this.initialized) {
        this.snapTo(x, y);
      }
    }

    triggerStamp(color) {
      this.pulseFlash = 1;
      this.flashColor = color;
    }

    update(dt) {
      const follow = 1 - Math.exp(-15 * dt);
      this.tipX += (this.targetX - this.tipX) * follow;
      this.tipY += (this.targetY - this.tipY) * follow;
      this.pulseFlash = Math.max(0, this.pulseFlash - dt * 3.8);
    }

    _solveElbow(ox, oy, tx, ty, l1, l2, bendSign) {
      const dx = tx - ox;
      const dy = ty - oy;
      const rawDist = Math.hypot(dx, dy);
      const maxReach = l1 + l2 - 4;
      const minReach = Math.abs(l1 - l2) + 4;
      const d = Math.max(minReach, Math.min(maxReach, rawDist || 1));
      const baseAngle = Math.atan2(dy, dx);
      const cosA = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d);
      const clamped = Math.max(-1, Math.min(1, cosA));
      const angle = baseAngle + bendSign * Math.acos(clamped);
      return {
        x: ox + Math.cos(angle) * l1,
        y: oy + Math.sin(angle) * l1,
      };
    }

    _drawStrut(ctx, x1, y1, x2, y2, width, highlight) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.lineWidth = width + 3;
      ctx.beginPath();
      ctx.moveTo(x1, y1 + 3);
      ctx.lineTo(x2, y2 + 3);
      ctx.stroke();

      ctx.strokeStyle = CONFIG.colors.steelMid;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      ctx.strokeStyle = highlight;
      ctx.lineWidth = Math.max(1.2, width * 0.28);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.restore();
    }

    _drawJoint(ctx, x, y, r, accent = CONFIG.colors.brass) {
      ctx.save();
      ctx.fillStyle = CONFIG.colors.steelDark;
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#e7f4ff';
      ctx.beginPath();
      ctx.arc(x, y, r * 0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    draw(ctx, cx, cy, vaultR) {
      // Anchor pivot seated along lower-left vault carriage
      const anchorX = cx - vaultR * 1.18;
      const anchorY = cy + vaultR * 0.62;
      const l1 = vaultR * 1.24;
      const l2 = vaultR * 1.24;

      const tx = this.tipX;
      const ty = this.tipY;

      const elbowA = this._solveElbow(anchorX, anchorY, tx, ty, l1, l2, -1);

      // Parallelogram secondary offset pivot for classic pantograph linkage feel
      const offsetX = anchorX - vaultR * 0.16;
      const offsetY = anchorY - vaultR * 0.22;
      const midPrimaryX = (anchorX + elbowA.x) * 0.52;
      const midPrimaryY = (anchorY + elbowA.y) * 0.52;
      const linkVecX = tx - elbowA.x;
      const linkVecY = ty - elbowA.y;
      const auxNodeX = midPrimaryX + linkVecX * 0.42;
      const auxNodeY = midPrimaryY + linkVecY * 0.42;

      // Ground carriage rail
      ctx.save();
      ctx.fillStyle = '#0d1b2c';
      ctx.strokeStyle = 'rgba(156, 216, 245, 0.28)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(anchorX, anchorY, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // Secondary pantograph cross-linkages
      this._drawStrut(ctx, offsetX, offsetY, auxNodeX, auxNodeY, 5.5, 'rgba(156, 216, 245, 0.35)');
      this._drawStrut(ctx, midPrimaryX, midPrimaryY, auxNodeX, auxNodeY, 5, 'rgba(217, 164, 65, 0.45)');
      this._drawStrut(ctx, offsetX, offsetY, anchorX, anchorY, 7, 'rgba(156, 216, 245, 0.4)');

      // Primary twin articulated arms
      this._drawStrut(ctx, anchorX, anchorY, elbowA.x, elbowA.y, 10, 'rgba(94, 231, 255, 0.55)');
      this._drawStrut(ctx, elbowA.x, elbowA.y, tx, ty, 8.5, 'rgba(156, 216, 245, 0.7)');

      // Joints
      this._drawJoint(ctx, offsetX, offsetY, 6, CONFIG.colors.steelEdge);
      this._drawJoint(ctx, anchorX, anchorY, 10, CONFIG.colors.brass);
      this._drawJoint(ctx, midPrimaryX, midPrimaryY, 4.5, CONFIG.colors.gold);
      this._drawJoint(ctx, auxNodeX, auxNodeY, 5.5, CONFIG.colors.cyan);
      this._drawJoint(ctx, elbowA.x, elbowA.y, 8, CONFIG.colors.brass);

      // Cryo stylus tip
      const glowR = 14 + this.pulseFlash * 18;
      ctx.save();
      const grad = ctx.createRadialGradient(tx, ty, 2, tx, ty, glowR);
      grad.addColorStop(0, this.pulseFlash > 0.1 ? this.flashColor : CONFIG.colors.cyan);
      grad.addColorStop(1, 'rgba(94, 231, 255, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(tx, ty, glowR, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#071422';
      ctx.strokeStyle = this.pulseFlash > 0.1 ? this.flashColor : CONFIG.colors.gold;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(tx, ty, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(tx, ty, 2.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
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
      this.rig = new PantographRig();

      // DOM hooks
      this.ui = {
        overlay: document.getElementById('overlay'),
        titlePanel: document.getElementById('titlePanel'),
        pausePanel: document.getElementById('pausePanel'),
        clearPanel: document.getElementById('clearPanel'),
        failPanel: document.getElementById('failPanel'),
        audioBtn: document.getElementById('audioBtn'),
        audioLabel: document.getElementById('audioLabel'),
        pauseBtn: document.getElementById('pauseBtn'),
        restartBtn: document.getElementById('restartBtn'),
        startBtn: document.getElementById('startBtn'),
        resumeBtn: document.getElementById('resumeBtn'),
        pauseRestartBtn: document.getElementById('pauseRestartBtn'),
        pauseTitleBtn: document.getElementById('pauseTitleBtn'),
        nextStageBtn: document.getElementById('nextStageBtn'),
        replayStageBtn: document.getElementById('replayStageBtn'),
        retryFailBtn: document.getElementById('retryFailBtn'),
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

      // Persistent best score
      this.bestScore = this._loadBestScore();

      // State machine: TITLE | PLAYING | PAUSED | STAGE_CLEAR | GAME_OVER
      this.state = 'TITLE';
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

      // Rhythm timeline
      this.elapsed = 0;
      this.songTime = 0;
      this.beatSec = 60 / 90;
      this.lastBeatIndex = -999;
      this.sequence = []; // { beatIndex, node, judged, result }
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

      // Single animation loop state
      this._lastFrameTs = null;
      this._rafId = null;
      this._isRunning = false;
      this._resizeObserver = null;
      this._dprMediaQuery = null;

      this._onResize = () => this._resize();
      this._onDprChange = () => {
        this._resize();
        this._watchDpr();
      };
      this._onVisibilityChange = () => {
        if (!document.hidden) {
          this._lastFrameTs = null;
        }
      };

      // Seed pantograph position so the initial frame renders cleanly on the ring
      this.rig.snapTo(this.cx + this.vaultR * 0.88, this.cy);

      this._bindEvents();
      this._syncAudioLabel();
      this._updateBestScoreText();
      this._resize();
      this._watchDpr();
      this._setState('TITLE');
      this.startLoop();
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
      window.addEventListener('resize', this._onResize);
      window.addEventListener('orientationchange', this._onResize);
      document.addEventListener('visibilitychange', this._onVisibilityChange);
      window.addEventListener('keydown', (e) => this._onKeyDown(e));

      if (typeof ResizeObserver === 'function' && this.shell) {
        this._resizeObserver = new ResizeObserver(() => this._resize());
        this._resizeObserver.observe(this.shell);
      }

      this.canvas.addEventListener('pointerdown', (e) => {
        if (this.state !== 'PLAYING') return;
        e.preventDefault();
        this.audio.unlock();
        this._attemptPulse();
      });

      this.ui.audioBtn.addEventListener('click', () => {
        this.audio.unlock();
        this.audio.toggleMute();
        this._syncAudioLabel();
      });

      this.ui.pauseBtn.addEventListener('click', () => this.togglePause());
      this.ui.restartBtn.addEventListener('click', () => this.startStage(this.stageIndex, false));

      this.ui.startBtn.addEventListener('click', () => {
        this.audio.unlock();
        this.totalScore = 0;
        this.startStage(0, true);
      });

      this.ui.resumeBtn.addEventListener('click', () => this.togglePause());
      this.ui.pauseRestartBtn.addEventListener('click', () => this.startStage(this.stageIndex, false));
      this.ui.pauseTitleBtn.addEventListener('click', () => this._setState('TITLE'));

      this.ui.nextStageBtn.addEventListener('click', () => {
        if (this.stageIndex + 1 < STAGES.length) {
          this.startStage(this.stageIndex + 1, false);
        } else {
          this.totalScore = 0;
          this.startStage(0, true);
        }
      });

      this.ui.replayStageBtn.addEventListener('click', () => this.startStage(this.stageIndex, false));
      this.ui.retryFailBtn.addEventListener('click', () => this.startStage(this.stageIndex, false));
      this.ui.failTitleBtn.addEventListener('click', () => this._setState('TITLE'));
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
      window.removeEventListener('resize', this._onResize);
      window.removeEventListener('orientationchange', this._onResize);
      document.removeEventListener('visibilitychange', this._onVisibilityChange);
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

    _setState(next) {
      this.state = next;
      const showOverlay = next !== 'PLAYING';
      this.ui.overlay.classList.toggle('inactive', !showOverlay);

      this.ui.titlePanel.classList.toggle('hidden', next !== 'TITLE');
      this.ui.pausePanel.classList.toggle('hidden', next !== 'PAUSED');
      this.ui.clearPanel.classList.toggle('hidden', next !== 'STAGE_CLEAR');
      this.ui.failPanel.classList.toggle('hidden', next !== 'GAME_OVER');

      const inActiveSession = next === 'PLAYING' || next === 'PAUSED';
      this.ui.pauseBtn.classList.toggle('hidden', !inActiveSession);
      this.ui.restartBtn.classList.toggle('hidden', !inActiveSession);

      if (next === 'TITLE') {
        this.ui.hintText.textContent = 'SPACE / CLICK TO ENGAGE SEAL';
      } else if (next === 'PLAYING') {
        this.ui.hintText.textContent = this._currentStage().hint;
        this.canvas.focus();
      } else if (next === 'PAUSED') {
        this.ui.hintText.textContent = 'P / ESC TO RESUME';
      } else if (next === 'STAGE_CLEAR') {
        this.ui.hintText.textContent = 'ENTER / SPACE TO CONTINUE';
      } else if (next === 'GAME_OVER') {
        this.ui.hintText.textContent = 'ENTER / SPACE TO RECALIBRATE';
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

      this.beatSec = 60 / stage.bpm;
      this.songTime = -CONFIG.leadInBeats * this.beatSec;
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
      this.feedbackTimer = 0;
      this.beatPulse = 0;

      const firstTarget = this.sequence.find((s) => s.node !== null);
      if (firstTarget) {
        const pos = this._getNodePos(firstTarget.node, stage.nodeCount);
        this.rig.snapTo(pos.x, pos.y);
      }

      this._setState('PLAYING');
    }

    togglePause() {
      if (this.state === 'PLAYING') {
        this._setState('PAUSED');
      } else if (this.state === 'PAUSED') {
        this._lastFrameTs = null;
        this._setState('PLAYING');
      }
    }

    _onKeyDown(e) {
      const code = e.code;

      if (code === 'KeyM') {
        this.audio.unlock();
        this.audio.toggleMute();
        this._syncAudioLabel();
        return;
      }

      if (code === 'KeyP' || code === 'Escape') {
        if (this.state === 'PLAYING' || this.state === 'PAUSED') {
          e.preventDefault();
          this.togglePause();
        }
        return;
      }

      if (code === 'KeyR') {
        if (this.state === 'PLAYING' || this.state === 'PAUSED' || this.state === 'GAME_OVER') {
          e.preventDefault();
          this.startStage(this.stageIndex, false);
        }
        return;
      }

      const isActionKey =
        code === 'Space' || code === 'Enter' || code === 'KeyZ' || code === 'KeyX' || code === 'KeyJ' || code === 'KeyF';
      if (!isActionKey || e.repeat) return;

      e.preventDefault();
      this.audio.unlock();

      if (this.state === 'PLAYING') {
        this._attemptPulse();
      } else if (this.state === 'TITLE') {
        this.startStage(0, true);
      } else if (this.state === 'STAGE_CLEAR') {
        this.ui.nextStageBtn.click();
      } else if (this.state === 'GAME_OVER') {
        this.startStage(this.stageIndex, false);
      }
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

      if (best && bestDelta <= CONFIG.goodWindowSec) {
        const pos = this._getNodePos(best.node, stage.nodeCount);
        this.rig.setTarget(pos.x, pos.y);
        best.judged = true;

        this.combo += 1;
        this.maxCombo = Math.max(this.maxCombo, this.combo);
        this.hits += 1;

        const multiplier = 1 + Math.min(3, Math.floor(this.combo / 4) * 0.5);
        if (bestDelta <= CONFIG.perfectWindowSec) {
          best.result = 'PERFECT';
          this.perfects += 1;
          this.stageScore += Math.round(200 * multiplier);
          this.stability = Math.min(CONFIG.maxStability, this.stability + CONFIG.perfectStabilityBonus);
          this.rig.triggerStamp(CONFIG.colors.gold);
          this.particles.spawnBurst(pos.x, pos.y, CONFIG.colors.gold, 20);
          this.particles.spawnRing(pos.x, pos.y, CONFIG.colors.gold, 16, 96);
          this._showFeedback(`PERFECT ×${multiplier.toFixed(1)}`, CONFIG.colors.gold);
          this.audio.playHit('PERFECT', best.node);
        } else {
          best.result = 'GOOD';
          this.stageScore += Math.round(100 * multiplier);
          this.rig.triggerStamp(CONFIG.colors.mint);
          this.particles.spawnBurst(pos.x, pos.y, CONFIG.colors.mint, 12);
          this.particles.spawnRing(pos.x, pos.y, CONFIG.colors.mint, 16, 74);
          this._showFeedback('LOCKED', CONFIG.colors.mint);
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
      if (this.stability <= 0 && this.state === 'PLAYING') {
        this.audio.playLockout();
        const score = this.totalScore + this.stageScore;
        this._saveBestScore(score);
        this.ui.failScore.textContent = String(score);
        this.ui.failHits.textContent = `${this.hits}/${this.totalTargets}`;
        this.ui.failCombo.textContent = String(this.maxCombo);
        this._setState('GAME_OVER');
      }
    }

    _completeStage() {
      this.totalScore += this.stageScore;
      this._saveBestScore(this.totalScore);
      this.audio.playStageClear();

      const accuracy = this.totalTargets > 0 ? Math.round((this.hits / this.totalTargets) * 100) : 100;
      const isFinal = this.stageIndex + 1 >= STAGES.length;

      this.ui.clearEyebrow.textContent = isFinal ? 'VAULT CALIBRATION COMPLETE' : `${this._currentStage().code} CLEARED`;
      this.ui.clearTitle.textContent = isFinal ? 'CRYO VAULT OPEN' : 'SEAL UNLOCKED';
      this.ui.nextStageBtn.textContent = isFinal ? 'NEW CYCLE' : 'NEXT SEAL';
      this.ui.clearScore.textContent = String(this.totalScore);
      this.ui.clearAccuracy.textContent = `${accuracy}%`;
      this.ui.clearCombo.textContent = String(this.maxCombo);
      this._setState('STAGE_CLEAR');
    }

    // =========================================================================
    // SINGLE ANIMATION LOOP (requestAnimationFrame + clamped delta-time)
    // =========================================================================
    startLoop() {
      if (this._isRunning) return;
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

      if (this.state === 'TITLE') {
        // Gentle idle breathing motion of the pantograph on the title shell
        this.dialRotation += dt * 0.08;
        const idleAngle = this.elapsed * 0.72;
        const ix = this.cx + Math.cos(idleAngle) * this.vaultR * 0.88;
        const iy = this.cy + Math.sin(idleAngle) * this.vaultR * 0.88;
        this.rig.setTarget(ix, iy);
        this.rig.update(dt);
        return;
      }

      if (this.state !== 'PLAYING') {
        this.rig.update(dt);
        return;
      }

      const stage = this._currentStage();
      this.songTime += dt;
      this.dialRotation += dt * 0.04;

      // Metronome pulse events
      const beatIndex = Math.floor(this.songTime / this.beatSec);
      if (beatIndex > this.lastBeatIndex && beatIndex >= -CONFIG.leadInBeats) {
        this.lastBeatIndex = beatIndex;
        this.beatPulse = 1;
        const step = this.sequence[beatIndex];
        if (step && step.node === null) {
          this.audio.playRestTick();
        } else {
          this.audio.playBeatTick(beatIndex % 4 === 0);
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

      // Aim pantograph smoothly toward next unjudged node
      const upcoming = this.sequence.find((s) => !s.judged && s.node !== null);
      if (upcoming) {
        const pos = this._getNodePos(upcoming.node, stage.nodeCount);
        this.rig.setTarget(pos.x, pos.y);
      }

      this.rig.update(dt);

      // Check stage completion shortly after final beat
      const lastStep = this.sequence[this.sequence.length - 1];
      if (lastStep && this.songTime > lastStep.time + this.beatSec * 0.85 && this.state === 'PLAYING') {
        this._completeStage();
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
      this._drawVaultMechanism(ctx);
      this.rig.draw(ctx, this.cx, this.cy, this.vaultR);
      this.particles.drawEffects(ctx);

      if (this.state === 'PLAYING' || this.state === 'PAUSED') {
        this._drawHud(ctx);
        this._drawTimelineStrip(ctx);
      }

      ctx.restore();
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
        Math.max(vw, vh) * 0.72,
      );
      bg.addColorStop(0, '#102741');
      bg.addColorStop(0.55, '#071423');
      bg.addColorStop(1, CONFIG.colors.abyss);
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, vw, vh);

      // Subtle architectural blueprint grid scaled proportionally with playfield
      ctx.save();
      ctx.strokeStyle = 'rgba(156, 216, 245, 0.045)';
      ctx.lineWidth = 1;
      const step = Math.max(18, 52 * this.playfieldScale);
      const startX = ((centerX % step) + step) % step;
      const startY = ((centerY % step) + step) % step;
      for (let x = startX; x < vw; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, vh);
        ctx.stroke();
      }
      for (let y = startY; y < vh; y += step) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(vw, y);
        ctx.stroke();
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

      // Outer cryo-chamber bulkhead halo
      const halo = ctx.createRadialGradient(0, 0, r * 0.72, 0, 0, r * 1.45);
      halo.addColorStop(0, `rgba(94, 231, 255, ${0.07 + this.beatPulse * 0.07})`);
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
      if (this.state === 'PLAYING' && this.songTime < 0) {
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
        const isArming = this.state === 'PLAYING' && dtToHit >= -CONFIG.missGraceSec && dtToHit <= this.beatSec * 1.45;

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
      ctx.fillText(`${stage.bpm} BPM  •  STABILITY ${Math.round(this.stability)}%`, padX, 34);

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

  // Expose minimal shell reference for debugging and future stage modules
  window.CRYO_PANTOGRAPH = {
    STAGES,
    CONFIG,
    instance: new CryoPantographGame(),
  };
})();
