(function () {
  /**
   * 骰子模块化配置规范（DiceConfig）
   * 所有物理参数、质心偏移区间、松手扰动、音效音调与 PBR 材质外观统一抽象至此，
   * 后续可直接通过 registerDiceConfig() / setNextDiceType() 扩展新玩法骰子。
   *
   * 尺寸基准严格继承【大话骰（来一局）】: DIE_SIZE = 0.96, DIE_HALF = 0.48
   */
  const DIE_SIZE = 0.96;
  const DIE_HALF = DIE_SIZE / 2;

  const DICE_PRESETS = {
    // 默认启用：与【大话骰】100% 一致的羊脂骨瓷 / 亚克力清漆普通骰子
    normal: {
      id: 'normal',
      name: '普通骨瓷骰',
      badge: '标准',
      mass: 1.0,
      friction: 0.45,           // 0.35 ~ 0.55 亚克力/骨瓷质感，不粘死也不滑飞
      restitution: 0.08,        // 0.05 ~ 0.12 低弹性，压低弹跳保留微磕颤动
      linearDamping: 0.04,
      angularDamping: 0.09,     // 0.05 ~ 0.15 让歪掉的骰子顺畅倾倒
      bevelRadius: 0.165,       // 圆角倒角半径（roundCuboid 外包总边长 = 2 * (ih + r) = 0.96）
      comOffsetRange: [0.01, 0.02],     // 随机质心偏移占边长比例（1% ~ 2%）
      releaseTiltDegRange: [0.5, 1.0],  // 松手瞬间随机微倾角扰动（0.5° ~ 1.0°）
      releaseAngVelRange: 0.06,         // 松手瞬间随机角速度微扰 (rad/s)
      audioPitch: 1.0,
      audioGain: 1.0,
      appearance: {
        bodyColor: 0xf8f6f2,
        faceTint: '#ffffff',
        roughness: 0.11,
        metalness: 0.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.03,
        ior: 1.56,
        sheenColor: 0xffffff,
        sheenStrength: 0.18,
        envMapIntensity: 1.25,
        opacity: 1.0,
        transparent: false,
        onePipColor: 0xc81d15,
        pipColor: 0x0b1a3d
      }
    },

    // 预留：重铁骰（高密度、低重心冲击感强，压到底层易放大偏移）
    heavy_iron: {
      id: 'heavy_iron',
      name: '重铁骰',
      badge: '预留',
      mass: 2.8,
      friction: 0.50,
      restitution: 0.05,
      linearDamping: 0.05,
      angularDamping: 0.07,
      bevelRadius: 0.155,
      comOffsetRange: [0.01, 0.018],
      releaseTiltDegRange: [0.4, 0.9],
      releaseAngVelRange: 0.04,
      audioPitch: 0.62,
      audioGain: 1.25,
      appearance: {
        bodyColor: 0x4b5563,
        faceTint: '#cbd5e1',
        roughness: 0.30,
        metalness: 0.85,
        clearcoat: 0.35,
        clearcoatRoughness: 0.18,
        ior: 1.5,
        sheenColor: 0x94a3b8,
        sheenStrength: 0.05,
        envMapIntensity: 1.45,
        opacity: 1.0,
        transparent: false,
        onePipColor: 0xe6be68,
        pipColor: 0x0f172a
      }
    },

    // 预留：冰块骰（超低摩擦，极易沿圆角侧滑）
    ice: {
      id: 'ice',
      name: '冰块骰',
      badge: '预留',
      mass: 0.78,
      friction: 0.10,
      restitution: 0.06,
      linearDamping: 0.02,
      angularDamping: 0.05,
      bevelRadius: 0.175,
      comOffsetRange: [0.012, 0.022],
      releaseTiltDegRange: [0.5, 1.0],
      releaseAngVelRange: 0.07,
      audioPitch: 1.38,
      audioGain: 0.92,
      appearance: {
        bodyColor: 0xbfe7ff,
        faceTint: '#e0f4ff',
        roughness: 0.07,
        metalness: 0.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.02,
        ior: 1.31,
        sheenColor: 0xe0f2fe,
        sheenStrength: 0.2,
        envMapIntensity: 1.4,
        opacity: 0.78,
        transparent: true,
        onePipColor: 0xef4444,
        pipColor: 0x0c4a6e
      }
    },

    // 预留：橡胶骰（高弹性 + 高摩擦）
    rubber: {
      id: 'rubber',
      name: '橡胶骰',
      badge: '预留',
      mass: 0.92,
      friction: 0.85,
      restitution: 0.56,
      linearDamping: 0.06,
      angularDamping: 0.12,
      bevelRadius: 0.165,
      comOffsetRange: [0.01, 0.02],
      releaseTiltDegRange: [0.5, 1.0],
      releaseAngVelRange: 0.08,
      audioPitch: 0.55,
      audioGain: 0.75,
      appearance: {
        bodyColor: 0xd9431a,
        faceTint: '#ffd8cc',
        roughness: 0.72,
        metalness: 0.0,
        clearcoat: 0.08,
        clearcoatRoughness: 0.55,
        ior: 1.48,
        sheenColor: 0xffb4a2,
        sheenStrength: 0.12,
        envMapIntensity: 0.45,
        opacity: 1.0,
        transparent: false,
        onePipColor: 0xfaf6ee,
        pipColor: 0xfff8eb
      }
    },

    // 预留：偏心骰（显著质心偏移，落地后极易自发翻倒）
    eccentric: {
      id: 'eccentric',
      name: '偏心骰',
      badge: '预留',
      mass: 1.15,
      friction: 0.44,
      restitution: 0.09,
      linearDamping: 0.04,
      angularDamping: 0.08,
      bevelRadius: 0.168,
      comOffsetRange: [0.08, 0.14],     // 显著偏移 8% ~ 14%
      releaseTiltDegRange: [0.7, 1.4],
      releaseAngVelRange: 0.09,
      audioPitch: 1.08,
      audioGain: 1.05,
      appearance: {
        bodyColor: 0xf4e3be,
        faceTint: '#fff5dd',
        roughness: 0.13,
        metalness: 0.04,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
        ior: 1.56,
        sheenColor: 0xf2dca6,
        sheenStrength: 0.24,
        envMapIntensity: 1.3,
        opacity: 1.0,
        transparent: false,
        onePipColor: 0xc81d15,
        pipColor: 0x3b2408
      }
    }
  };

  let activeNextType = 'normal';

  function cloneConfig(cfg) {
    return {
      ...cfg,
      comOffsetRange: cfg.comOffsetRange.slice(),
      releaseTiltDegRange: cfg.releaseTiltDegRange.slice(),
      appearance: { ...cfg.appearance }
    };
  }

  function getDiceConfig(id) {
    const key = id && DICE_PRESETS[id] ? id : activeNextType;
    return cloneConfig(DICE_PRESETS[key] || DICE_PRESETS.normal);
  }

  function registerDiceConfig(cfg) {
    if (!cfg || !cfg.id) {
      throw new Error('DiceConfig 必须包含有效的 id 字段');
    }
    DICE_PRESETS[cfg.id] = {
      ...cloneConfig(DICE_PRESETS.normal),
      ...cfg,
      appearance: {
        ...DICE_PRESETS.normal.appearance,
        ...(cfg.appearance || {})
      }
    };
    return getDiceConfig(cfg.id);
  }

  function setNextDiceType(id) {
    if (!DICE_PRESETS[id]) {
      throw new Error(`未知的骰子类型: ${id}`);
    }
    activeNextType = id;
    return activeNextType;
  }

  function listDiceConfigs() {
    return Object.keys(DICE_PRESETS).map((k) => getDiceConfig(k));
  }

  window.DiceConfigRegistry = {
    DIE_SIZE,
    DIE_HALF,
    presets: DICE_PRESETS,
    getDiceConfig,
    registerDiceConfig,
    setNextDiceType,
    getActiveType: () => activeNextType,
    listDiceConfigs
  };
})();
