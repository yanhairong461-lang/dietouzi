(function () {
  /**
   * 3D 叠骰子 · Rapier3D 物理引擎封装
   *
   * 关键调优：
   * 1. 圆角碰撞体：使用 roundCuboid(ih, ih, ih, r)，总外包尺寸严格等于 DIE_SIZE (0.96)
   *    偏到边缘时会顺着倒角自然打滑、侧翻。
   * 2. 打破绝对完美：1%–2% 随机三维质心偏移 + 松手瞬间 0.5°–1.0° 微倾角扰动与微小角速度。
   * 3. 求解器稳定：120Hz 固定步长、16 次求解器迭代，防止叠高穿模或炸飞。
   * 4. 低休眠阈值 + 每次落子强制唤醒全塔所有骰子。
   * 5. 预留扩展接口：getTopFaceValue(body)、triggerTableShake()、applyWind()。
   */
  const DIE_SIZE = window.DiceConfigRegistry ? window.DiceConfigRegistry.DIE_SIZE : 0.96;
  const DIE_HALF = DIE_SIZE / 2;
  const FIXED_DT = 1 / 120;
  const GRAVITY_Y = -9.81;

  // 与 Three.js BoxGeometry r128 及【大话骰】FACE_ROTATIONS 完全一致的局部面法线映射
  // 0:+X(3), 1:-X(4), 2:+Y(1), 3:-Y(6), 4:+Z(2), 5:-Z(5)
  const LOCAL_FACES = [
    { value: 3, n: [1, 0, 0] },
    { value: 4, n: [-1, 0, 0] },
    { value: 1, n: [0, 1, 0] },
    { value: 6, n: [0, -1, 0] },
    { value: 2, n: [0, 0, 1] },
    { value: 5, n: [0, 0, -1] }
  ];

  function randRange(lo, hi) {
    return lo + Math.random() * (hi - lo);
  }

  function randomUnitVec3() {
    const z = randRange(-1, 1);
    const phi = randRange(0, Math.PI * 2);
    const r = Math.sqrt(Math.max(0, 1 - z * z));
    return { x: r * Math.cos(phi), y: z, z: r * Math.sin(phi) };
  }

  function rotateVecByQuat(v, q) {
    const x = v.x, y = v.y, z = v.z;
    const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
    const ix = qw * x + qy * z - qz * y;
    const iy = qw * y + qz * x - qx * z;
    const iz = qw * z + qx * y - qy * x;
    const iw = -qx * x - qy * y - qz * z;
    return {
      x: ix * qw + iw * -qx + iy * -qz - iz * -qy,
      y: iy * qw + iw * -qy + iz * -qx - ix * -qz,
      z: iz * qw + iw * -qz + ix * -qy - iy * -qx
    };
  }

  function quatMul(a, b) {
    return {
      x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
      y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
      z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
      w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z
    };
  }

  function quatNormalize(q) {
    const len = Math.hypot(q.x, q.y, q.z, q.w) || 1;
    return { x: q.x / len, y: q.y / len, z: q.z / len, w: q.w / len };
  }

  function quatFromAxisAngle(axis, angleRad) {
    const half = angleRad * 0.5;
    const s = Math.sin(half);
    return quatNormalize({
      x: axis.x * s,
      y: axis.y * s,
      z: axis.z * s,
      w: Math.cos(half)
    });
  }

  function crossVec(a, b) {
    return {
      x: a.y * b.z - a.z * b.y,
      y: a.z * b.x - a.x * b.z,
      z: a.x * b.y - a.y * b.x
    };
  }

  function pointVelocity(body, worldPt) {
    const lv = body.linvel();
    const av = body.angvel();
    const p = body.translation();
    const r = { x: worldPt.x - p.x, y: worldPt.y - p.y, z: worldPt.z - p.z };
    const wxr = crossVec(av, r);
    return { x: lv.x + wxr.x, y: lv.y + wxr.y, z: lv.z + wxr.z };
  }

  /**
   * 落地后读取朝上点数的通用工具函数（供当前判定及后续玩法扩展直接调用）
   * @param {RAPIER.RigidBody} body
   * @returns {number} 1 ~ 6
   */
  function getTopFaceValue(body) {
    if (!body) return 1;
    const q = typeof body.rotation === 'function' ? body.rotation() : body;
    let bestVal = 1;
    let bestY = -Infinity;
    for (let i = 0; i < LOCAL_FACES.length; i++) {
      const f = LOCAL_FACES[i];
      const worldN = rotateVecByQuat({ x: f.n[0], y: f.n[1], z: f.n[2] }, q);
      if (worldN.y > bestY) {
        bestY = worldN.y;
        bestVal = f.value;
      }
    }
    return bestVal;
  }

  // 角阻尼控制：常规上限 <=0.10 确保重心越界能真实倾倒；海绵(0.35)/陀螺(0.92) 通过 angDampOverride 生效
  function lowAngDamp(cfg) {
    if (cfg && cfg.angDampOverride != null) return cfg.angDampOverride;
    const v = cfg && cfg.angularDamping != null ? cfg.angularDamping : 0.08;
    return Math.max(0.02, Math.min(0.10, v));
  }

  class DiceStackPhysics {
    constructor(options = {}) {
      this.RAPIER = options.RAPIER || window.RAPIER;
      this.onCollision = options.onCollision || null;
      this.onNonBaseTableHit = options.onNonBaseTableHit || null;
      this.onLavaCooled = options.onLavaCooled || null;
      this.onBombDefused = options.onBombDefused || null;
      this.onBombExploded = options.onBombExploded || null;
      this.onMysteryRevealed = options.onMysteryRevealed || null;
      this.onHourglassShrink = options.onHourglassShrink || null;
      this.onHourglassLocked = options.onHourglassLocked || null;
      this.onMotorFinished = options.onMotorFinished || null;
      this.onGlassCracked = options.onGlassCracked || null;
      this.onGlassShattered = options.onGlassShattered || null;
      this.onZeroGPhase = options.onZeroGPhase || null;
      this.onZeroGSurvived = options.onZeroGSurvived || null;
      this.onElementReaction = options.onElementReaction || null;
      this.fixedDt = options.fixedDt || FIXED_DT;
      this.accumulator = 0;
      this.world = null;
      this.eventQueue = null;
      this.tableCollider = null;
      this.tableBody = null;
      this.diceEntries = []; // { index, id, body, collider, config, comOffset, initialUpLocal, hasCollided, touchedTable, tiltOver45Timer }
      this.colliderToEntry = new Map();
      this.reactedPairs = new Set();
      this.activeMagAlign = null;
      this.didNonBaseTouchTable = false;
      this.activeShake = null; // { intensity, elapsed, duration, phase }
      this.activeWind = null;  // { dir, strength, elapsed, duration }
      this.activeMotor = null; // { entryId, elapsed, duration }
      this.zeroG = null;       // { phase, phaseElapsed, duration, recoverDur, surviveDur, warn08Sent }
      this.crystalFever = null; // { remain, duration, lockedIds: Set }
      this.tableSpin = { active: false, angle: 0, speed: 0.14, dir: 1 };
      this.microGravityTarget = 0; // 0 = 正常重力(-9.81), 1 = 微重力太空区(-4.9)
      this.microGravityCur = 0;
      this._idSeq = 1;
    }

    init() {
      const RAPIER = this.RAPIER;
      if (!RAPIER) {
        throw new Error('Rapier3D 尚未初始化');
      }
      this.world = new RAPIER.World({ x: 0.0, y: GRAVITY_Y, z: 0.0 });
      this.eventQueue = new RAPIER.EventQueue(true);

      // 固定时间步长 1/120s & 高精度求解器迭代（24次 + 6次内部PGS），消除 8 层以上底层微抖或穿模炸开
      this.world.timestep = this.fixedDt;
      if ('numSolverIterations' in this.world) {
        this.world.numSolverIterations = 24;
      }
      if ('numInternalPgsIterations' in this.world) {
        this.world.numInternalPgsIterations = 6;
      }

      // 构建桌面静态刚体（顶面精确位于 y = 0.0）
      const tableBodyDesc = RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0);
      this.tableBody = this.world.createRigidBody(tableBodyDesc);
      const tableColDesc = RAPIER.ColliderDesc.cylinder(0.5, 10.5)
        .setFriction(0.50)
        .setRestitution(0.06)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
      if (RAPIER.CoefficientCombineRule) {
        tableColDesc.setFrictionCombineRule(RAPIER.CoefficientCombineRule.Average);
        tableColDesc.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Average);
      }
      this.tableCollider = this.world.createCollider(tableColDesc, this.tableBody);

      this.diceEntries = [];
      this.colliderToEntry.clear();
      this.reactedPairs.clear();
      this.activeMagAlign = null;
      this.didNonBaseTouchTable = false;
      this.activeShake = null;
      this.activeWind = null;
      this.activeMotor = null;
      this.zeroG = null;
      this.crystalFever = null;
      this.tableSpin = { active: false, angle: 0, speed: 0.14, dir: 1 };
      this.microGravityTarget = 0;
      this.microGravityCur = 0;
      this.accumulator = 0;
    }

    reset() {
      if (this.world) {
        this.world.free();
      }
      if (this.eventQueue) {
        this.eventQueue.free();
      }
      this.init();
    }

    /**
     * 释放一颗新的动态圆角骰子
     */
    spawnDroppedDie(params) {
      const RAPIER = this.RAPIER;
      const cfg = params.config || window.DiceConfigRegistry.getDiceConfig('normal');
      const pos = params.position;
      const baseQuat = quatNormalize(params.quaternion);
      const initLinVel = params.linearVelocity || { x: 0, y: 0, z: 0 };

      // 记录放置前的局部“朝上”轴（用于精确计算相对直立状态的倾角）
      const invBase = { x: -baseQuat.x, y: -baseQuat.y, z: -baseQuat.z, w: baseQuat.w };
      const initialUpLocal = rotateVecByQuat({ x: 0, y: 1, z: 0 }, invBase);

      // 松手瞬间 0.5° ~ 1.0° 微小随机倾角扰动，打破绝对完美垂直叠罗汉
      const tiltMin = cfg.releaseTiltDegRange ? cfg.releaseTiltDegRange[0] : 0.5;
      const tiltMax = cfg.releaseTiltDegRange ? cfg.releaseTiltDegRange[1] : 1.0;
      const tiltDeg = randRange(tiltMin, tiltMax);
      const tiltRad = (tiltDeg * Math.PI) / 180;
      const hAng = randRange(0, Math.PI * 2);
      const tiltAxis = { x: Math.cos(hAng), y: 0, z: Math.sin(hAng) };
      const perturbQ = quatFromAxisAngle(tiltAxis, tiltRad);
      const finalQuat = quatNormalize(quatMul(perturbQ, baseQuat));

      const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(pos.x, pos.y, pos.z)
        .setRotation(finalQuat)
        .setLinearDamping(cfg.linearDamping != null ? cfg.linearDamping : 0.04)
        .setAngularDamping(lowAngDamp(cfg))
        .setCcdEnabled(true)
        .setCanSleep(false);

      const body = this.world.createRigidBody(bodyDesc);

      // 关键：严禁纯直角 Box！使用 roundCuboid 倒角碰撞体，支持巨无霸(1.25x)与迷你(0.72x)等比缩放
      const scale = cfg.scale || 1.0;
      const size = DIE_SIZE * scale;
      const half = size * 0.5;
      const r = Math.max(0.045, Math.min(half * 0.45, (cfg.bevelRadius || 0.165) * scale));
      const ih = half - r;

      // 偏心骰使用固定朝向金属侧的质心偏移（+25% 半宽）；其余使用 1%~2% 极微随机质心偏移
      let comOffset;
      if (cfg.fixedComOffset) {
        comOffset = {
          x: (cfg.fixedComOffset.x || 0) * scale,
          y: (cfg.fixedComOffset.y || 0) * scale,
          z: (cfg.fixedComOffset.z || 0) * scale
        };
      } else {
        const comMin = cfg.comOffsetRange ? cfg.comOffsetRange[0] : 0.01;
        const comMax = cfg.comOffsetRange ? cfg.comOffsetRange[1] : 0.02;
        const comMag = randRange(comMin, comMax) * size;
        const comDir = randomUnitVec3();
        comOffset = {
          x: comDir.x * comMag,
          y: comDir.y * comMag,
          z: comDir.z * comMag
        };
      }
      const mass = cfg.mass || 1.0;
      const inertia = (1 / 6) * mass * size * size;

      const colDesc = RAPIER.ColliderDesc.roundCuboid(ih, ih, ih, r)
        .setFriction(cfg.friction != null ? cfg.friction : 0.45)
        .setRestitution(cfg.restitution != null ? cfg.restitution : 0.08)
        .setMassProperties(
          mass,
          comOffset,
          { x: inertia, y: inertia, z: inertia },
          { x: 0, y: 0, z: 0, w: 1 }
        )
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);

      if (RAPIER.CoefficientCombineRule) {
        const mapRule = (r) => {
          if (r === 'min') return RAPIER.CoefficientCombineRule.Min;
          if (r === 'max') return RAPIER.CoefficientCombineRule.Max;
          return RAPIER.CoefficientCombineRule.Average;
        };
        colDesc.setFrictionCombineRule(mapRule(cfg.frictionCombineRule));
        colDesc.setRestitutionCombineRule(mapRule(cfg.restitutionCombineRule));
      }

      const collider = this.world.createCollider(colDesc, body);

      // 叠加微小初始线速度（含手抖惯性）与极小角速度扰动
      const angLim = cfg.releaseAngVelRange != null ? cfg.releaseAngVelRange : 0.06;
      body.setLinvel({ x: initLinVel.x, y: initLinVel.y, z: initLinVel.z }, true);
      body.setAngvel({
        x: randRange(-angLim, angLim),
        y: randRange(-angLim * 0.6, angLim * 0.6),
        z: randRange(-angLim, angLim)
      }, true);

      // 强制唤醒整座塔的所有骰子，确保冲击真实传递到底座
      this.wakeUpTower();

      const entry = {
        index: this.diceEntries.length,
        id: params.id != null ? Number(params.id) : this._idSeq++,
        body,
        collider,
        config: cfg,
        scale,
        half,
        comOffset,
        releaseTiltDeg: tiltDeg,
        initialUpLocal,
        hasCollided: false,
        touchedTable: false,
        springUsed: !cfg.springBounce,
        springT: 0,
        springBouncing: false,
        lavaState: cfg.lavaCooling ? 'molten' : null,
        lavaContactTimer: 0,
        bombState: cfg.isBomb ? 'idle' : null,
        bombRemain: 5.0,
        mysteryRevealed: !cfg.isMystery,
        hourglassShrinking: false,
        hourglassLocked: !cfg.isHourglass,
        hourglassTick: 0,
        glassState: cfg.isGlass ? 'intact' : null,
        glassCooldown: 0,
        tiltOver45Timer: 0,
        lastTopValue: getTopFaceValue(body)
      };
      if (params.id != null && Number(params.id) >= this._idSeq) {
        this._idSeq = Number(params.id) + 1;
      }
      this.diceEntries.push(entry);
      this.colliderToEntry.set(collider.handle, entry);
      return entry;
    }

    /**
     * 导出当前全塔所有骰子静止后的精确位姿快照（用于 TURN_PASSED 回合交接防漂移）
     */
    exportSettledSnapshot() {
      const round = (v) => Number((Number(v) || 0).toFixed(5));
      return this.diceEntries.map((e) => {
        const p = e.body.translation();
        const q = e.body.rotation();
        return {
          id: e.id,
          index: e.index,
          configId: (e.config && e.config.id) || 'normal',
          scale: round(e.scale || 1.0),
          lavaCooled: e.lavaState === 'cooled',
          glassState: e.glassState || null,
          bombState: e.bombState || null,
          hourglassLocked: !!e.hourglassLocked,
          faceValue: getTopFaceValue(e.body),
          p: [round(p.x), round(p.y), round(p.z)],
          q: [round(q.x), round(q.y), round(q.z), round(q.w)],
          initialUpLocal: [
            round(e.initialUpLocal.x),
            round(e.initialUpLocal.y),
            round(e.initialUpLocal.z)
          ],
          comOffset: [
            round(e.comOffset.x),
            round(e.comOffset.y),
            round(e.comOffset.z)
          ]
        };
      });
    }

    /**
     * 导出下落与晃动期间 20~30Hz 广播用的紧凑刚体位姿数组
     */
    exportLiveBodies() {
      const round = (v) => Number((Number(v) || 0).toFixed(4));
      return this.diceEntries.map((e) => {
        const p = e.body.translation();
        const q = e.body.rotation();
        return [
          e.id,
          round(p.x), round(p.y), round(p.z),
          round(q.x), round(q.y), round(q.z), round(q.w),
          (e.config && e.config.id) || 'normal'
        ];
      });
    }

    /**
     * 下一位玩家接管回合前，用权威静止快照强制重建并校准所有刚体位姿（零速度静止）
     */
    loadSettledSnapshot(snapshot) {
      this.reset();
      if (!Array.isArray(snapshot) || snapshot.length === 0) return;

      const RAPIER = this.RAPIER;
      let maxId = 0;
      for (let i = 0; i < snapshot.length; i++) {
        const item = snapshot[i];
        const cfg = window.DiceConfigRegistry.getDiceConfig(item.configId || 'normal');
        const p = item.p || [0, DIE_HALF + i * DIE_SIZE, 0];
        const q = quatNormalize({
          x: (item.q && item.q[0]) || 0,
          y: (item.q && item.q[1]) || 0,
          z: (item.q && item.q[2]) || 0,
          w: item.q && item.q[3] != null ? item.q[3] : 1
        });

        const scale = item.scale != null ? Number(item.scale) : (cfg.scale || 1.0);
        const size = DIE_SIZE * scale;
        const half = size * 0.5;
        const isLavaCooled = !!cfg.lavaCooling && (item.lavaCooled !== false);

        const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(p[0], p[1], p[2])
          .setRotation(q)
          .setLinearDamping(isLavaCooled ? (cfg.cooledLinearDamping || 0.25) : (cfg.linearDamping != null ? cfg.linearDamping : 0.05))
          .setAngularDamping(lowAngDamp(cfg))
          .setCcdEnabled(true)
          .setCanSleep(false);
        const body = this.world.createRigidBody(bodyDesc);

        const r = Math.max(0.045, Math.min(half * 0.45, (cfg.bevelRadius || 0.165) * scale));
        const ih = half - r;
        const comOffset = item.comOffset
          ? { x: item.comOffset[0], y: item.comOffset[1], z: item.comOffset[2] }
          : (cfg.fixedComOffset ? { x: cfg.fixedComOffset.x * scale, y: cfg.fixedComOffset.y * scale, z: cfg.fixedComOffset.z * scale } : { x: 0, y: 0, z: 0 });
        const mass = cfg.mass || 1.0;
        const inertia = (1 / 6) * mass * size * size;

        const colDesc = RAPIER.ColliderDesc.roundCuboid(ih, ih, ih, r)
          .setFriction(isLavaCooled ? (cfg.cooledFriction || 0.82) : (cfg.friction != null ? cfg.friction : 0.45))
          .setRestitution(cfg.restitution != null ? cfg.restitution : 0.08)
          .setMassProperties(
            mass,
            comOffset,
            { x: inertia, y: inertia, z: inertia },
            { x: 0, y: 0, z: 0, w: 1 }
          )
          .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);

        if (RAPIER.CoefficientCombineRule) {
          const mapRule = (rule) => {
            if (rule === 'min') return RAPIER.CoefficientCombineRule.Min;
            if (rule === 'max') return RAPIER.CoefficientCombineRule.Max;
            return RAPIER.CoefficientCombineRule.Average;
          };
          colDesc.setFrictionCombineRule(isLavaCooled ? RAPIER.CoefficientCombineRule.Max : mapRule(cfg.frictionCombineRule));
          colDesc.setRestitutionCombineRule(mapRule(cfg.restitutionCombineRule));
        }
        const collider = this.world.createCollider(colDesc, body);
        body.setLinvel({ x: 0, y: 0, z: 0 }, false);
        body.setAngvel({ x: 0, y: 0, z: 0 }, false);

        const id = item.id != null ? Number(item.id) : i + 1;
        if (id > maxId) maxId = id;

        const initialUpLocal = item.initialUpLocal
          ? { x: item.initialUpLocal[0], y: item.initialUpLocal[1], z: item.initialUpLocal[2] }
          : rotateVecByQuat({ x: 0, y: 1, z: 0 }, { x: -q.x, y: -q.y, z: -q.z, w: q.w });

        const entry = {
          index: i,
          id,
          body,
          collider,
          config: cfg,
          scale,
          half,
          comOffset,
          releaseTiltDeg: 0,
          initialUpLocal,
          hasCollided: true,
          touchedTable: i === 0,
          springUsed: true,
          springT: 0,
          springBouncing: false,
          lavaState: cfg.lavaCooling ? (isLavaCooled ? 'cooled' : 'molten') : null,
          lavaContactTimer: isLavaCooled ? 2.0 : 0,
          bombState: cfg.isBomb ? (item.bombState || 'defused') : null,
          bombRemain: 5.0,
          mysteryRevealed: true,
          hourglassShrinking: false,
          hourglassLocked: item.hourglassLocked != null ? !!item.hourglassLocked : !cfg.isHourglass,
          hourglassTick: 0,
          glassState: cfg.isGlass ? (item.glassState || 'intact') : null,
          glassCooldown: 0,
          tiltOver45Timer: 0,
          lastTopValue: item.faceValue || getTopFaceValue(body)
        };
        this.diceEntries.push(entry);
        this.colliderToEntry.set(collider.handle, entry);
      }
      this._idSeq = maxId + 1;
      this.didNonBaseTouchTable = false;
    }

    wakeUpTower() {
      for (let i = 0; i < this.diceEntries.length; i++) {
        const b = this.diceEntries[i].body;
        if (b && typeof b.wakeUp === 'function') {
          b.wakeUp();
        }
      }
    }

    // 在稳定性检测与外力期间持续保证整座塔保持低阈值活跃感知
    _applyEnvironmentForces(subDt) {
      if (this.activeShake) {
        this.activeShake.elapsed += subDt;
        const t = this.activeShake.elapsed / this.activeShake.duration;
        if (t >= 1) {
          this.activeShake = null;
        } else {
          const decay = 1 - t;
          const phase = this.activeShake.elapsed * 46;
          const fx = Math.sin(phase) * decay * this.activeShake.intensity * 1.45;
          const fz = Math.cos(phase * 0.77 + 1.1) * decay * this.activeShake.intensity * 1.1;
          for (let i = 0; i < this.diceEntries.length; i++) {
            const entry = this.diceEntries[i];
            const b = entry.body;
            b.wakeUp();
            const hFactor = i === 0 ? 1.0 : 0.7 + Math.min(0.6, i * 0.08);
            b.applyImpulse({ x: fx * subDt * hFactor * 14, y: 0, z: fz * subDt * hFactor * 14 }, true);
          }
        }
      }

      if (this.activeWind) {
        this.activeWind.elapsed += subDt;
        const t = this.activeWind.elapsed / this.activeWind.duration;
        if (t >= 1) {
          this.activeWind = null;
        } else {
          // 左右往复正弦波微力：先轻推再轻轻回拉，净冲量接近 0，平衡塔绝不会被吹倒
          const env = Math.sin(t * Math.PI);
          const wave = Math.sin(t * Math.PI * 2);
          const dir = this.activeWind.dir;
          const str = this.activeWind.strength * env * wave;
          const n = this.diceEntries.length;
          const startIdx = n <= 2 ? 1 : Math.max(1, Math.floor(n * 0.35));
          for (let i = startIdx; i < n; i++) {
            const entry = this.diceEntries[i];
            const b = entry.body;
            b.wakeUp();
            const frac = (i - startIdx + 1) / Math.max(1, n - startIdx);
            const hMul = 0.45 + frac * 0.75;
            const imp = str * hMul * subDt * 2.2;
            b.applyImpulse({ x: dir.x * imp, y: 0, z: dir.z * imp }, true);
            const torqueScale = imp * DIE_HALF * 0.32;
            b.applyTorqueImpulse({
              x: -dir.z * torqueScale,
              y: 0,
              z: dir.x * torqueScale
            }, true);
          }
        }
      }
    }

    // 磁吸骰：仅在极近距离（<1.25）生效的微弱磁力；异极轻吸、同极轻斥
    _applyMagnetForces(dt) {
      const es = this.diceEntries;
      const n = es.length;
      if (n < 2) return;
      let hasMag = false;
      for (let i = 0; i < n; i++) {
        if (es[i].config && es[i].config.magnetic) { hasMag = true; break; }
      }
      if (!hasMag) return;
      const R = 1.25;
      const TOUCH = DIE_SIZE;
      const MAG = 0.55;
      for (let i = 0; i < n; i++) {
        const a = es[i];
        for (let j = i + 1; j < n; j++) {
          const b = es[j];
          if (!(a.config && a.config.magnetic) && !(b.config && b.config.magnetic)) continue;
          const pa = a.body.translation();
          const pb = b.body.translation();
          const dx = pb.x - pa.x;
          const dy = pb.y - pa.y;
          const dz = pb.z - pa.z;
          const d = Math.hypot(dx, dy, dz);
          if (d > R || d < 0.3) continue;
          const k = Math.min(1, (R - d) / (R - TOUCH));
          const sign = ((a.id % 2 === 0) ? 1 : -1) * ((b.id % 2 === 0) ? 1 : -1) > 0 ? -1 : 1; // 同极斥、异极吸
          const f = MAG * k * sign * dt;
          const ix = (dx / d) * f;
          const iy = (dy / d) * f * 0.5;
          const iz = (dz / d) * f;
          a.body.applyImpulse({ x: ix, y: iy, z: iz }, true);
          b.body.applyImpulse({ x: -ix, y: -iy, z: -iz }, true);
        }
      }
    }

    // 弹簧骰：首次真实撞击时仅触发一次轻微垂直回弹
    _maybeSpring(entry, relSpeed) {
      if (!entry || entry.springUsed || !entry.config || !entry.config.springBounce) return;
      const impact = Math.max(relSpeed, entry.preSpeed || 0);
      if (impact < 0.9) return;
      relSpeed = impact;
      entry.springUsed = true;
      entry.springBouncing = true;
      entry.springT = 0;
      const lv = entry.body.linvel();
      const vy = Math.min(1.6, relSpeed * 0.3);
      entry.body.setLinearDamping(0.0);
      entry.body.setLinvel({ x: lv.x * 0.5, y: Math.max(lv.y, vy), z: lv.z * 0.5 }, true);
    }

    // 回弹结束后立刻恢复正常阻尼，落稳
    _updateSpring(dt) {
      for (let i = 0; i < this.diceEntries.length; i++) {
        const e = this.diceEntries[i];
        if (!e.springUsed && e.config && e.config.springBounce) {
          const lv = e.body.linvel();
          e.preSpeed = Math.hypot(lv.x, lv.y, lv.z);
        }
        if (!e.springBouncing) continue;
        e.springT += dt;
        if (e.springT >= 0.4) {
          e.springBouncing = false;
          e.body.setLinearDamping(e.config.linearDamping != null ? e.config.linearDamping : 0.04);
        }
      }
    }

    /**
     * 预留外力接口 1：触发桌面震动
     */
    triggerTableShake(intensity = 1.0, durationMs = 450) {
      this.wakeUpTower();
      this.activeShake = {
        intensity: Math.max(0.1, intensity),
        elapsed: 0,
        duration: Math.max(0.1, durationMs / 1000)
      };
    }

    /**
     * 「拍桌玄学救塔」核心物理：
     * 计算塔身上半部分质心偏移方向，对中上部刚体施加短促的反向微调冲量 + 轻微向上颠簸力 + 随机微扰
     * 严控最大冲量上限，绝不震飞出屏；微歪大概率震回平衡，快散架时兼具极限反杀与节目效果
     */
    applyMysticTableSlap() {
      if (this.diceEntries.length < 3) return { ok: false, leanDist: 0 };
      this.wakeUpTower();

      const sorted = this.diceEntries
        .slice()
        .sort((a, b) => a.body.translation().y - b.body.translation().y);
      const basePos = sorted[0].body.translation();
      const upperStart = Math.max(1, Math.floor(sorted.length * 0.45));
      let sumX = 0;
      let sumZ = 0;
      let upperCount = 0;
      for (let i = upperStart; i < sorted.length; i++) {
        const p = sorted[i].body.translation();
        sumX += p.x;
        sumZ += p.z;
        upperCount++;
      }
      const upperX = upperCount > 0 ? sumX / upperCount : basePos.x;
      const upperZ = upperCount > 0 ? sumZ / upperCount : basePos.z;
      const dx = upperX - basePos.x;
      const dz = upperZ - basePos.z;
      const leanDist = Math.hypot(dx, dz);

      let corrX = 0;
      let corrZ = 0;
      if (leanDist > 0.025) {
        corrX = -dx / leanDist;
        corrZ = -dz / leanDist;
      } else {
        const randAng = Math.random() * Math.PI * 2;
        corrX = Math.cos(randAng);
        corrZ = Math.sin(randAng);
      }

      const affectStart = Math.max(1, Math.floor(sorted.length * 0.28));
      const span = Math.max(1, sorted.length - 1 - affectStart);
      for (let i = affectStart; i < sorted.length; i++) {
        const e = sorted[i];
        const b = e.body;
        const m = Math.min(1.8, Math.max(0.35, b.mass()));
        const hFrac = 0.38 + 0.62 * ((i - affectStart) / span);

        // 反向微调冲量 + 轻微随机微扰（保留玄学节目效果），严格封顶防震飞
        const corrStrength = Math.min(0.46, Math.max(0.12, leanDist * 1.25)) * hFrac;
        const jitterX = (Math.random() - 0.5) * 0.16 * hFrac;
        const jitterZ = (Math.random() - 0.5) * 0.16 * hFrac;
        let ix = corrX * corrStrength + jitterX;
        let iz = corrZ * corrStrength + jitterZ;
        const horizLen = Math.hypot(ix, iz);
        const maxHoriz = 0.56;
        if (horizLen > maxHoriz) {
          ix = (ix / horizLen) * maxHoriz;
          iz = (iz / horizLen) * maxHoriz;
        }
        const iy = Math.min(0.36, (0.20 + Math.random() * 0.11) * hFrac);

        // 先轻微收敛已有角速度，再施加短促颠簸冲量
        const av = b.angvel();
        b.setAngvel({ x: av.x * 0.62, y: av.y * 0.65, z: av.z * 0.62 }, true);
        b.applyImpulse({ x: ix * m, y: iy * m, z: iz * m }, true);
        // 轻微反倾角矫正扭矩（右手定则：+Z 偏移绕 X 轴负转回正，+X 偏移绕 Z 轴正转回正）
        b.applyTorqueImpulse({
          x: -corrZ * 0.055 * hFrac * m + (Math.random() - 0.5) * 0.028 * m,
          y: (Math.random() - 0.5) * 0.02 * m,
          z: corrX * 0.055 * hFrac * m + (Math.random() - 0.5) * 0.028 * m
        }, true);
      }

      return { ok: true, leanDist };
    }

    /**
     * 预留外力接口 2：施加持续阵风
     */
    applyWind(direction = { x: 1, y: 0, z: 0 }, strength = 1.0, durationMs = 1200) {
      const len = Math.hypot(direction.x || 0, direction.y || 0, direction.z || 0) || 1;
      this.wakeUpTower();
      this.activeWind = {
        dir: {
          x: (direction.x || 0) / len,
          y: (direction.y || 0) / len,
          z: (direction.z || 0) / len
        },
        strength: Math.max(0.05, strength),
        elapsed: 0,
        duration: Math.max(0.15, durationMs / 1000)
      };
    }

    step(dt, options = {}) {
      const keepAwake = !!options.keepAwake;
      const clampedDt = Math.min(0.05, Math.max(0, dt));
      this.accumulator += clampedDt;

      let steps = 0;
      const maxSteps = 8;
      while (this.accumulator >= this.fixedDt && steps < maxSteps) {
        if (keepAwake) {
          this.wakeUpTower();
        }
        this._applyEnvironmentForces(this.fixedDt);
        this._applyMagnetForces(this.fixedDt);
        this._updateSpring(this.fixedDt);
        this._updateLava(this.fixedDt);
        this._updateThrillDice(this.fixedDt);
        this._updateZeroG(this.fixedDt);
        this._updateMagAlign(this.fixedDt);
        this._updateMicroGravity(this.fixedDt);
        this._updateCrystalFever(this.fixedDt);
        this._updateTableSpin(this.fixedDt);
        this.world.step(this.eventQueue);
        this._drainCollisions();
        this.accumulator -= this.fixedDt;
        steps++;
      }
      if (steps === maxSteps) {
        this.accumulator = 0;
      }
    }

    _drainCollisions() {
      const tableHandle = this.tableCollider ? this.tableCollider.handle : -1;
      this.eventQueue.drainCollisionEvents((h1, h2, started) => {
        if (!started) return;
        const e1 = this.colliderToEntry.get(h1);
        const e2 = this.colliderToEntry.get(h2);
        const isTable1 = h1 === tableHandle;
        const isTable2 = h2 === tableHandle;

        if ((isTable1 && e2) || (isTable2 && e1)) {
          const entry = e1 || e2;
          entry.hasCollided = true;
          entry.touchedTable = true;
          const pos = entry.body.translation();
          const v = pointVelocity(entry.body, { x: pos.x, y: 0, z: pos.z });
          const relSpeed = Math.hypot(v.x, v.y, v.z);
          this._maybeSpring(entry, relSpeed);
          this._maybeRevealMystery(entry);

          if (entry.index > 0) {
            this.didNonBaseTouchTable = true;
            if (this.onNonBaseTableHit) {
              this.onNonBaseTableHit(entry, relSpeed);
            }
          }
          if (this.onCollision) {
            this.onCollision({
              type: 'table',
              entryA: entry,
              entryB: null,
              relSpeed,
              pairKey: `t_${entry.id}`
            });
          }
        } else if (e1 && e2) {
          e1.hasCollided = true;
          e2.hasCollided = true;
          const p1 = e1.body.translation();
          const p2 = e2.body.translation();
          const mid = {
            x: (p1.x + p2.x) * 0.5,
            y: (p1.y + p2.y) * 0.5,
            z: (p1.z + p2.z) * 0.5
          };
          const v1 = pointVelocity(e1.body, mid);
          const v2 = pointVelocity(e2.body, mid);
          const relSpeed = Math.hypot(v1.x - v2.x, v1.y - v2.y, v1.z - v2.z);

          this._maybeSpring(e1, relSpeed);
          this._maybeSpring(e2, relSpeed);
          this._maybeRevealMystery(e1);
          this._maybeRevealMystery(e2);
          this._handleDicePairSpecials(e1, e2, relSpeed);
          const lo = Math.min(e1.id, e2.id);
          const hi = Math.max(e1.id, e2.id);
          if (this.onCollision) {
            this.onCollision({
              type: 'dice',
              entryA: e1,
              entryB: e2,
              relSpeed,
              pairKey: `d_${lo}_${hi}`
            });
          }
        }
      });
    }

    /**
     * 计算某颗骰子相对于其放置直立轴的倾斜角度（度）
     */
    getTiltAngleDeg(entry) {
      if (!entry || !entry.body) return 0;
      const q = entry.body.rotation();
      const upWorld = rotateVecByQuat(entry.initialUpLocal, q);
      const dot = Math.max(-1, Math.min(1, upWorld.y));
      return (Math.acos(dot) * 180) / Math.PI;
    }

    // ====== 5 种高能刺激骰子物理机制 ======
    armBomb(entryId) {
      const e = this.diceEntries.find((x) => x.id === Number(entryId));
      if (!e || !e.config || !e.config.isBomb || e.bombState === 'defused' || e.bombState === 'exploded') return null;
      e.bombState = 'armed';
      e.bombRemain = 5.0;
      return e;
    }

    getActiveBomb() {
      for (let i = this.diceEntries.length - 1; i >= 0; i--) {
        if (this.diceEntries[i].bombState === 'armed') return this.diceEntries[i];
      }
      return null;
    }

    startHourglassShrink(entryId) {
      const e = this.diceEntries.find((x) => x.id === Number(entryId));
      if (!e || !e.config || !e.config.isHourglass || e.hourglassLocked) return;
      e.hourglassShrinking = true;
      e.hourglassTick = 0;
    }

    startMotorVibration(entryId, durationMs = 2500) {
      this.wakeUpTower();
      this.activeMotor = {
        entryId: Number(entryId) || 0,
        elapsed: 0,
        duration: Math.max(0.4, (durationMs || 2500) / 1000)
      };
    }

    _maybeRevealMystery(entry) {
      if (!entry || entry.mysteryRevealed || !entry.config || !entry.config.isMystery) return;
      entry.mysteryRevealed = true;
      const targetId = window.DiceConfigRegistry && typeof window.DiceConfigRegistry.pickMysteryTarget === 'function'
        ? window.DiceConfigRegistry.pickMysteryTarget()
        : 'sponge';
      const newCfg = window.DiceConfigRegistry.getDiceConfig(targetId);
      const RAPIER = this.RAPIER;
      entry.config = newCfg;
      entry.springUsed = !newCfg.springBounce;
      if (entry.body) {
        entry.body.setLinearDamping(newCfg.linearDamping != null ? newCfg.linearDamping : 0.05);
        entry.body.setAngularDamping(lowAngDamp(newCfg));
      }
      if (entry.collider) {
        entry.collider.setFriction(newCfg.friction != null ? newCfg.friction : 0.45);
        entry.collider.setRestitution(newCfg.restitution != null ? newCfg.restitution : 0.08);
        if (RAPIER && RAPIER.CoefficientCombineRule) {
          const mapRule = (rule) => (rule === 'min' ? RAPIER.CoefficientCombineRule.Min : (rule === 'max' ? RAPIER.CoefficientCombineRule.Max : RAPIER.CoefficientCombineRule.Average));
          if (typeof entry.collider.setFrictionCombineRule === 'function') entry.collider.setFrictionCombineRule(mapRule(newCfg.frictionCombineRule));
          if (typeof entry.collider.setRestitutionCombineRule === 'function') entry.collider.setRestitutionCombineRule(mapRule(newCfg.restitutionCombineRule));
        }
        const mass = newCfg.mass || 1.0;
        const size = DIE_SIZE * (entry.scale || 1.0);
        const inertia = (1 / 6) * mass * size * size;
        if (typeof entry.collider.setMassProperties === 'function') {
          entry.collider.setMassProperties(mass, entry.comOffset || { x: 0, y: 0, z: 0 }, { x: inertia, y: inertia, z: inertia }, { x: 0, y: 0, z: 0, w: 1 });
        }
      }
      if (typeof this.onMysteryRevealed === 'function') {
        this.onMysteryRevealed(entry, newCfg);
      }
    }

    _handleDicePairSpecials(e1, e2, relSpeed) {
      const lower = e1.index < e2.index ? e1 : e2;
      const upper = e1.index < e2.index ? e2 : e1;

      // 1) 拆弹判定：新骰子盖到正在倒计时的拆弹骰上方，立刻拆弹成功！
      if (lower.bombState === 'armed' && upper.index > lower.index) {
        lower.bombState = 'defused';
        if (typeof this.onBombDefused === 'function') {
          this.onBombDefused(lower);
        }
      }

      // 2) 沙漏锁定：新骰子压到沙漏缩水骰顶面，立刻锁定尺寸停止缩水
      if (lower.hourglassShrinking && !lower.hourglassLocked && upper.index > lower.index) {
        lower.hourglassShrinking = false;
        lower.hourglassLocked = true;
        if (typeof this.onHourglassLocked === 'function') {
          this.onHourglassLocked(lower);
        }
      }

      // 3) 脆弱玻璃两段式预警：直接重砸(relSpeed >= 2.25) 或 重型骰子(heavy_iron/jumbo)落压整座塔
      const isHeavyUpper = upper.config && (upper.config.id === 'heavy_iron' || upper.config.id === 'jumbo');
      if (lower.glassState && lower.glassState !== 'shattered' && (isHeavyUpper || relSpeed >= 2.25)) {
        this._applyGlassStress(lower);
      }
      if (isHeavyUpper && relSpeed >= 0.25) {
        for (let i = 0; i < this.diceEntries.length; i++) {
          const g = this.diceEntries[i];
          if (g !== lower && g.index < upper.index && g.glassState && g.glassState !== 'shattered') {
            this._applyGlassStress(g);
          }
        }
      }

      // 4) 元素反应隐藏联动（单对接触仅触发一次）
      this._checkElementReaction(lower, upper, relSpeed);
    }

    _checkElementReaction(lower, upper, relSpeed) {
      const idA = lower.config && lower.config.id;
      const idB = upper.config && upper.config.id;
      if (!idA || !idB) return;
      const pair = [idA, idB].sort().join('+');
      let kind = null;
      if (pair === 'ice+lava') kind = 'quench_lock';
      else if (pair === 'heavy_iron+magnet') kind = 'super_mag';
      else if (pair === 'jelly+spring') kind = 'super_bounce';
      if (!kind) return;

      const lo = Math.min(lower.id, upper.id);
      const hi = Math.max(lower.id, upper.id);
      const key = `${lo}_${hi}_${kind}`;
      if (this.reactedPairs.has(key)) return;
      this.reactedPairs.add(key);

      const p1 = lower.body.translation();
      const p2 = upper.body.translation();
      const mid = { x: (p1.x + p2.x) * 0.5, y: (p1.y + p2.y) * 0.5, z: (p1.z + p2.z) * 0.5 };
      const RAPIER = this.RAPIER;

      if (kind === 'quench_lock') {
        // 淬火锁定：熔岩+冰块，两颗摩擦力瞬间提升至 0.90 形成防滑锚点
        [lower, upper].forEach((e) => {
          if (e.collider && typeof e.collider.setFriction === 'function') {
            e.collider.setFriction(0.90);
            if (RAPIER && RAPIER.CoefficientCombineRule && typeof e.collider.setFrictionCombineRule === 'function') {
              e.collider.setFrictionCombineRule(RAPIER.CoefficientCombineRule.Max);
            }
          }
          if (e.body && typeof e.body.setLinearDamping === 'function') {
            e.body.setLinearDamping(Math.max(e.body.linearDamping(), 0.25));
          }
          if (e.lavaState === 'molten') {
            e.lavaState = 'cooled';
          }
        });
      } else if (kind === 'super_mag') {
        // 超导吸合：磁吸+重铁，对上方骰子施加短暂柔和的水平居中拉正力
        this.activeMagAlign = {
          upper,
          lower,
          elapsed: 0,
          duration: 0.45
        };
      } else if (kind === 'super_bounce') {
        // 超级弹射：果冻+弹簧，触发一次更Q弹但严格受控的垂直小弹跳（防弹飞）
        const lv = upper.body.linvel();
        const vy = Math.min(2.05, Math.max(1.35, relSpeed * 0.42));
        upper.body.wakeUp();
        upper.body.setLinvel({ x: lv.x * 0.35, y: Math.max(lv.y, vy), z: lv.z * 0.35 }, true);
      }

      if (typeof this.onElementReaction === 'function') {
        this.onElementReaction({ kind, lower, upper, pos: mid });
      }
    }

    _updateMagAlign(dt) {
      const m = this.activeMagAlign;
      if (!m) return;
      m.elapsed += dt;
      if (m.elapsed >= m.duration || !m.upper.body || !m.lower.body) {
        this.activeMagAlign = null;
        return;
      }
      const env = Math.sin((m.elapsed / m.duration) * Math.PI);
      const pu = m.upper.body.translation();
      const pl = m.lower.body.translation();
      const dx = pl.x - pu.x;
      const dz = pl.z - pu.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.015 && dist < 0.85) {
        const pull = Math.min(0.42, dist * 1.8) * env * dt * m.upper.body.mass();
        m.upper.body.wakeUp();
        m.upper.body.applyImpulse({ x: (dx / dist) * pull, y: 0, z: (dz / dist) * pull }, true);
      }
    }

    _applyGlassStress(entry) {
      if (!entry || !entry.glassState || entry.glassState === 'shattered' || entry.glassCooldown > 0) return;
      entry.glassCooldown = 0.55;
      if (entry.glassState === 'intact') {
        entry.glassState = 'cracked';
        if (typeof this.onGlassCracked === 'function') {
          this.onGlassCracked(entry);
        }
      } else if (entry.glassState === 'cracked') {
        entry.glassState = 'shattered';
        const p = entry.body ? entry.body.translation() : { x: 0, y: 0.5, z: 0 };
        const pos = { x: p.x, y: p.y, z: p.z };
        if (entry.collider) {
          this.colliderToEntry.delete(entry.collider.handle);
        }
        if (entry.body) {
          this.world.removeRigidBody(entry.body);
        }
        const idx = this.diceEntries.indexOf(entry);
        if (idx !== -1) this.diceEntries.splice(idx, 1);
        this.wakeUpTower();
        if (typeof this.onGlassShattered === 'function') {
          this.onGlassShattered(entry, pos);
        }
      }
    }

    _shrinkHourglassDie(entry) {
      const RAPIER = this.RAPIER;
      const minScale = Math.max(0.80, (entry.config && entry.config.minScale) || 0.80);
      if (entry.scale <= minScale + 0.001) {
        entry.hourglassShrinking = false;
        return;
      }
      const oldHalf = entry.half || DIE_HALF;
      const newScale = Math.max(minScale, Number((entry.scale - 0.025).toFixed(4)));
      const newSize = DIE_SIZE * newScale;
      const newHalf = newSize * 0.5;
      const deltaHalf = oldHalf - newHalf;

      // 替换碰撞体为精确缩小后的圆角立方体
      if (entry.collider) {
        this.colliderToEntry.delete(entry.collider.handle);
        this.world.removeCollider(entry.collider, false);
      }
      const cfg = entry.config || {};
      const r = Math.max(0.045, Math.min(newHalf * 0.45, (cfg.bevelRadius || 0.165) * newScale));
      const ih = newHalf - r;
      const mass = cfg.mass || 0.9;
      const inertia = (1 / 6) * mass * newSize * newSize;
      const colDesc = RAPIER.ColliderDesc.roundCuboid(ih, ih, ih, r)
        .setFriction(cfg.friction != null ? cfg.friction : 0.55)
        .setRestitution(cfg.restitution != null ? cfg.restitution : 0.05)
        .setMassProperties(mass, entry.comOffset || { x: 0, y: 0, z: 0 }, { x: inertia, y: inertia, z: inertia }, { x: 0, y: 0, z: 0, w: 1 })
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
      if (RAPIER.CoefficientCombineRule) {
        colDesc.setFrictionCombineRule(RAPIER.CoefficientCombineRule.Max);
        colDesc.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min);
      }
      const newCol = this.world.createCollider(colDesc, entry.body);
      entry.collider = newCol;
      this.colliderToEntry.set(newCol.handle, entry);
      entry.scale = newScale;
      entry.half = newHalf;

      // 贴合下方支撑面，避免缩水瞬间悬空掉砸
      const curP = entry.body.translation();
      entry.body.setTranslation({ x: curP.x, y: Math.max(newHalf, curP.y - deltaHalf), z: curP.z }, true);

      if (typeof this.onHourglassShrink === 'function') {
        this.onHourglassShrink(entry);
      }
    }

    _updateThrillDice(dt) {
      // 1) 拆弹倒计时 & 沙漏缩水 & 玻璃冷却
      for (let i = 0; i < this.diceEntries.length; i++) {
        const e = this.diceEntries[i];
        if (e.glassCooldown > 0) {
          e.glassCooldown = Math.max(0, e.glassCooldown - dt);
        }
        if (e.bombState === 'armed') {
          e.bombRemain -= dt;
          if (e.bombRemain <= 0) {
            e.bombRemain = 0;
            e.bombState = 'exploded';
            const bp = e.body.translation();
            // 冲击波将整座塔炸散
            for (let j = 0; j < this.diceEntries.length; j++) {
              const t = this.diceEntries[j];
              const tp = t.body.translation();
              const dx = tp.x - bp.x + (Math.random() - 0.5) * 0.25;
              const dz = tp.z - bp.z + (Math.random() - 0.5) * 0.25;
              const d = Math.hypot(dx, dz) || 1;
              t.body.wakeUp();
              t.body.applyImpulse({ x: (dx / d) * 3.8, y: 3.2 + Math.random() * 1.4, z: (dz / d) * 3.8 }, true);
              t.body.applyTorqueImpulse({ x: (Math.random() - 0.5) * 1.6, y: (Math.random() - 0.5) * 1.2, z: (Math.random() - 0.5) * 1.6 }, true);
            }
            if (typeof this.onBombExploded === 'function') {
              this.onBombExploded(e, { x: bp.x, y: bp.y, z: bp.z });
            }
          }
        }
        if (e.hourglassShrinking && !e.hourglassLocked) {
          e.hourglassTick += dt;
          if (e.hourglassTick >= 0.2) {
            e.hourglassTick -= 0.2;
            this._shrinkHourglassDie(e);
          }
        }
      }

      // 2) 微震马达骰：2.5 秒高频低幅往复微震（平衡塔绝不倒，歪塔剧烈晃）
      if (this.activeMotor) {
        this.activeMotor.elapsed += dt;
        const mt = this.activeMotor.elapsed / this.activeMotor.duration;
        if (mt >= 1) {
          const finishedId = this.activeMotor.entryId;
          this.activeMotor = null;
          if (typeof this.onMotorFinished === 'function') {
            this.onMotorFinished(finishedId);
          }
        } else {
          const env = Math.sin(mt * Math.PI);
          const wx = Math.sin(this.activeMotor.elapsed * 56) * env;
          const wz = Math.cos(this.activeMotor.elapsed * 47) * env;
          const n = this.diceEntries.length;
          for (let i = 1; i < n; i++) {
            const e = this.diceEntries[i];
            e.body.wakeUp();
            const hMul = 0.5 + (i / Math.max(1, n)) * 0.7;
            const amp = 0.22 * hMul * dt;
            e.body.applyImpulse({ x: wx * amp, y: 0, z: wz * amp }, true);
          }
        }
      }
    }

    // 高空渡劫天雷劈中非金属骰：给塔顶施加一次可控横向微推力（稳塔扛得住，歪塔易倒）
    applyLightningJolt() {
      const n = this.diceEntries.length;
      if (n === 0) return;
      const ang = Math.random() * Math.PI * 2;
      const dx = Math.cos(ang);
      const dz = Math.sin(ang);
      const start = Math.max(1, n - 3);
      for (let i = start; i < n; i++) {
        const e = this.diceEntries[i];
        const b = e.body;
        b.wakeUp();
        const frac = (i - start + 1) / Math.max(1, n - start);
        const imp = 0.42 * frac * b.mass();
        b.applyImpulse({ x: dx * imp, y: 0, z: dz * imp }, true);
        b.applyTorqueImpulse({ x: -dz * imp * 0.14, y: 0, z: dx * imp * 0.14 }, true);
      }
    }

    // ====== 高空失重（Zero Gravity）奇遇事件 ======
    triggerZeroGravity() {
      if (this.zeroG || this.getActiveBomb()) return false;
      this.zeroG = {
        phase: 'warning',
        phaseElapsed: 0,
        warnDur: 1.0,
        activeDur: 3.5,
        recoverDur: 0.3,
        surviveDur: 1.5,
        warn08Sent: false
      };
      if (typeof this.onZeroGPhase === 'function') {
        this.onZeroGPhase('warning', { remain: 1.0 });
      }
      return true;
    }

    isZeroGActive() {
      return !!(this.zeroG && (this.zeroG.phase === 'active' || this.zeroG.phase === 'recovering'));
    }

    cancelZeroGravity() {
      if (!this.zeroG) return;
      this.zeroG = null;
      if (this.world) {
        const baseG = GRAVITY_Y * (1 - 0.50 * (this.microGravityCur || 0));
        this.world.gravity = { x: 0.0, y: baseG, z: 0.0 };
      }
      for (let i = 0; i < this.diceEntries.length; i++) {
        const e = this.diceEntries[i];
        if (e._savedLinDamp != null) {
          e.body.setLinearDamping(e._savedLinDamp);
          e._savedLinDamp = null;
        }
        if (e._savedAngDamp != null) {
          e.body.setAngularDamping(e._savedAngDamp);
          e._savedAngDamp = null;
        }
      }
    }

    _updateZeroG(dt) {
      const zg = this.zeroG;
      if (!zg) return;
      zg.phaseElapsed += dt;

      if (zg.phase === 'warning') {
        if (zg.phaseElapsed >= zg.warnDur) {
          zg.phase = 'active';
          zg.phaseElapsed = 0;
          zg.warn08Sent = false;
          this.world.gravity = { x: 0.0, y: 0.0, z: 0.0 };
          for (let i = 0; i < this.diceEntries.length; i++) {
            const e = this.diceEntries[i];
            e._savedLinDamp = e.body.linearDamping();
            e._savedAngDamp = e.body.angularDamping();
            e.body.setLinearDamping(0.85);
            e.body.setAngularDamping(0.85);
            e.body.wakeUp();
          }
          if (typeof this.onZeroGPhase === 'function') {
            this.onZeroGPhase('active', { remain: zg.activeDur });
          }
        }
      } else if (zg.phase === 'active') {
        // 前 0.5 秒给予极微弱向上浮力，让已落骰子微微浮起几毫米
        if (zg.phaseElapsed <= 0.5) {
          const env = Math.sin((zg.phaseElapsed / 0.5) * Math.PI);
          for (let i = 0; i < this.diceEntries.length; i++) {
            const e = this.diceEntries[i];
            e.body.wakeUp();
            const lift = (0.14 + Math.min(0.18, i * 0.018)) * env * dt * e.body.mass();
            e.body.applyImpulse({ x: 0, y: lift, z: 0 }, true);
          }
        }
        // 新投入的骰子在失重期也保持高阻尼缓慢飘落
        for (let i = 0; i < this.diceEntries.length; i++) {
          const e = this.diceEntries[i];
          if (e._savedLinDamp == null) {
            e._savedLinDamp = e.body.linearDamping();
            e._savedAngDamp = e.body.angularDamping();
            e.body.setLinearDamping(0.85);
            e.body.setAngularDamping(0.85);
          }
        }
        const remain = Math.max(0, zg.activeDur - zg.phaseElapsed);
        if (!zg.warn08Sent && remain <= 0.8) {
          zg.warn08Sent = true;
          if (typeof this.onZeroGPhase === 'function') {
            this.onZeroGPhase('recover_soon', { remain });
          }
        }
        if (zg.phaseElapsed >= zg.activeDur) {
          zg.phase = 'recovering';
          zg.phaseElapsed = 0;
          // 恢复阻尼，并用 0.3 秒平滑拉回正常重力（防止单帧突变炸塔）
          for (let i = 0; i < this.diceEntries.length; i++) {
            const e = this.diceEntries[i];
            if (e._savedLinDamp != null) {
              e.body.setLinearDamping(e._savedLinDamp);
              e._savedLinDamp = null;
            }
            if (e._savedAngDamp != null) {
              e.body.setAngularDamping(e._savedAngDamp);
              e._savedAngDamp = null;
            }
            e.body.wakeUp();
          }
          if (typeof this.onZeroGPhase === 'function') {
            this.onZeroGPhase('recovering', { remain: zg.recoverDur });
          }
        }
      } else if (zg.phase === 'recovering') {
        const k = Math.min(1, zg.phaseElapsed / zg.recoverDur);
        this.world.gravity = { x: 0.0, y: GRAVITY_Y * k, z: 0.0 };
        this.wakeUpTower();
        if (k >= 1) {
          this.world.gravity = { x: 0.0, y: GRAVITY_Y, z: 0.0 };
          zg.phase = 'survive_check';
          zg.phaseElapsed = 0;
          if (typeof this.onZeroGPhase === 'function') {
            this.onZeroGPhase('survive_check', { remain: zg.surviveDur });
          }
        }
      } else if (zg.phase === 'survive_check') {
        if (zg.phaseElapsed >= zg.surviveDur) {
          this.zeroG = null;
          if (typeof this.onZeroGSurvived === 'function') {
            this.onZeroGSurvived();
          }
        }
      }
    }

    // 熔岩石化骰：接触塔身稳住 2 秒后冷却石化为黑曜石（摩擦飙升至 0.82，线阻尼升至 0.25）
    _updateLava(dt) {
      const RAPIER = this.RAPIER;
      for (let i = 0; i < this.diceEntries.length; i++) {
        const e = this.diceEntries[i];
        if (e.lavaState !== 'molten' || !e.hasCollided) continue;
        e.lavaContactTimer += dt;
        if (e.lavaContactTimer >= 2.0) {
          e.lavaState = 'cooled';
          const cfg = e.config || {};
          if (e.collider && typeof e.collider.setFriction === 'function') {
            e.collider.setFriction(cfg.cooledFriction || 0.82);
            if (RAPIER && RAPIER.CoefficientCombineRule && typeof e.collider.setFrictionCombineRule === 'function') {
              e.collider.setFrictionCombineRule(RAPIER.CoefficientCombineRule.Max);
            }
          }
          if (e.body && typeof e.body.setLinearDamping === 'function') {
            e.body.setLinearDamping(cfg.cooledLinearDamping || 0.25);
          }
          if (typeof this.onLavaCooled === 'function') {
            this.onLavaCooled(e);
          }
        }
      }
    }

    /* ====== 1. 水晶焊死（Fever 6 秒静态锁定/超高阻尼） ====== */
    startCrystalFever(durationSec = 6.0) {
      const lockedIds = new Set();
      for (let i = 0; i < this.diceEntries.length; i++) {
        const e = this.diceEntries[i];
        lockedIds.add(e.id);
        if (e._feverLinDamp == null) {
          e._feverLinDamp = e.body.linearDamping();
          e._feverAngDamp = e.body.angularDamping();
        }
        e.body.setLinearDamping(18.0);
        e.body.setAngularDamping(18.0);
        e.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        e.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      }
      this.crystalFever = { remain: durationSec, duration: durationSec, lockedIds };
      return true;
    }

    lockEntryInCrystalFever(entry) {
      if (!this.crystalFever || !entry || !entry.body) return;
      this.crystalFever.lockedIds.add(entry.id);
      if (entry._feverLinDamp == null) {
        entry._feverLinDamp = entry.body.linearDamping();
        entry._feverAngDamp = entry.body.angularDamping();
      }
      entry.body.setLinearDamping(18.0);
      entry.body.setAngularDamping(18.0);
    }

    cancelCrystalFever() {
      if (!this.crystalFever) return;
      this.crystalFever = null;
      for (let i = 0; i < this.diceEntries.length; i++) {
        const e = this.diceEntries[i];
        if (e._feverLinDamp != null) {
          e.body.setLinearDamping(e._feverLinDamp);
          e._feverLinDamp = null;
        }
        if (e._feverAngDamp != null) {
          e.body.setAngularDamping(e._feverAngDamp);
          e._feverAngDamp = null;
        }
      }
    }

    _updateCrystalFever(dt) {
      if (!this.crystalFever) return;
      this.crystalFever.remain -= dt;
      for (let i = 0; i < this.diceEntries.length; i++) {
        const e = this.diceEntries[i];
        if (!this.crystalFever.lockedIds.has(e.id)) continue;
        const lv = e.body.linvel();
        const av = e.body.angvel();
        e.body.setLinvel({ x: lv.x * 0.25, y: lv.y * 0.25, z: lv.z * 0.25 }, true);
        e.body.setAngvel({ x: av.x * 0.25, y: av.y * 0.25, z: av.z * 0.25 }, true);
      }
      if (this.crystalFever.remain <= 0) {
        this.cancelCrystalFever();
      }
    }

    /* ====== 2. 高空优雅旋转圆桌（极缓平稳匀速，零离心甩飞） ====== */
    setTableSpin(active, dir = 1) {
      this.tableSpin.active = !!active;
      if (dir === -1 || dir === 1) this.tableSpin.dir = dir;
    }

    _updateTableSpin(dt) {
      if (!this.tableSpin || !this.tableSpin.active) return;
      const dTheta = this.tableSpin.speed * this.tableSpin.dir * dt;
      this.tableSpin.angle += dTheta;
      const cos = Math.cos(dTheta);
      const sin = Math.sin(dTheta);
      const halfA = dTheta * 0.5;
      const qy = Math.sin(halfA);
      const qw = Math.cos(halfA);

      for (let i = 0; i < this.diceEntries.length; i++) {
        const e = this.diceEntries[i];
        const b = e.body;
        const p = b.translation();
        const nx = p.x * cos + p.z * sin;
        const nz = -p.x * sin + p.z * cos;
        b.setTranslation({ x: nx, y: p.y, z: nz }, false);

        const q = b.rotation();
        const rqx = qw * q.x + qy * q.z;
        const rqy = qw * q.y + qy * q.w;
        const rqz = qw * q.z - qy * q.x;
        const rqw = qw * q.w - qy * q.y;
        b.setRotation({ x: rqx, y: rqy, z: rqz, w: rqw }, false);

        const v = b.linvel();
        b.setLinvel({ x: v.x * cos + v.z * sin, y: v.y, z: -v.x * sin + v.z * cos }, false);
      }
    }

    /* ====== 3. 微重力太空区（15 层以上：重力平滑降至 50%，轻飘细腻操控） ====== */
    setMicroGravity(active) {
      this.microGravityTarget = active ? 1 : 0;
    }

    _updateMicroGravity(dt) {
      const target = this.microGravityTarget || 0;
      const prev = this.microGravityCur || 0;
      const next = prev + (target - prev) * (1 - Math.exp(-3.0 * dt));
      this.microGravityCur = Math.abs(next - target) < 0.004 ? target : next;

      if (this.zeroG && (this.zeroG.phase === 'active' || this.zeroG.phase === 'recovering')) return;
      if (this.world) {
        const gY = GRAVITY_Y * (1 - 0.50 * this.microGravityCur);
        this.world.gravity = { x: 0.0, y: gY, z: 0.0 };
      }
      if (this.microGravityCur > 0.25 && !this.crystalFever) {
        for (let i = 0; i < this.diceEntries.length; i++) {
          const e = this.diceEntries[i];
          if (!e._microDampApplied) {
            e._microDampApplied = true;
            const baseLin = e.config && e.config.linearDamping != null ? e.config.linearDamping : 0.04;
            const baseAng = e.config && e.config.angularDamping != null ? e.config.angularDamping : 0.07;
            e.body.setLinearDamping(baseLin * 0.72);
            e.body.setAngularDamping(baseAng * 0.78);
          }
        }
      }
    }

    /**
     * 读取当前塔顶承接面的精确高度（兼容巨无霸 1.25x 与迷你 0.80x 实际尺寸）
     */
    getTowerTopY() {
      if (this.diceEntries.length === 0) return 0;
      let maxY = 0;
      for (let i = 0; i < this.diceEntries.length; i++) {
        const e = this.diceEntries[i];
        const y = e.body.translation().y + (e.half || DIE_HALF);
        if (y > maxY) maxY = y;
      }
      return maxY;
    }

    getTowerCenterXZ() {
      if (this.diceEntries.length === 0) return { x: 0, z: 0 };
      const top = this.diceEntries[this.diceEntries.length - 1];
      const p = top.body.translation();
      return { x: p.x, z: p.z };
    }

    getAllMotionStats() {
      let maxLin = 0;
      let maxAng = 0;
      let maxTiltDeg = 0;
      for (let i = 0; i < this.diceEntries.length; i++) {
        const e = this.diceEntries[i];
        const lv = e.body.linvel();
        const av = e.body.angvel();
        const ls = Math.hypot(lv.x, lv.y, lv.z);
        const as = Math.hypot(av.x, av.y, av.z);
        const tilt = this.getTiltAngleDeg(e);
        if (ls > maxLin) maxLin = ls;
        if (as > maxAng) maxAng = as;
        if (tilt > maxTiltDeg) maxTiltDeg = tilt;
      }
      return { maxLin, maxAng, maxTiltDeg };
    }
  }

  window.DiceStackPhysics = DiceStackPhysics;
  window.getTopFaceValue = getTopFaceValue;
})();
