(function () {
  /**
   * 骰子模块化配置规范（DiceConfig）
   * 统一管理【经典模式】与【百变危楼】的所有材质物理参数、视觉表现、音效音色与合并规则。
   * 尺寸基准严格继承【大话骰（来一局）】: DIE_SIZE = 0.96, DIE_HALF = 0.48
   */
  const DIE_SIZE = 0.96;
  const DIE_HALF = DIE_SIZE / 2;

  const DICE_PRESETS = {
    // 默认：与【大话骰】100% 一致的羊脂骨瓷 / 亚克力清漆普通骰子
    normal: {
      id: 'normal',
      name: '普通骨瓷骰',
      shortName: '普通骰',
      icon: '🎲',
      badge: '标准',
      desc: '标准手感 · 骨瓷均衡',
      mass: 1.0,
      friction: 0.45,
      frictionCombineRule: 'average',
      restitution: 0.08,
      restitutionCombineRule: 'average',
      linearDamping: 0.04,
      angularDamping: 0.09,
      bevelRadius: 0.165,
      comOffsetRange: [0.01, 0.02],
      releaseTiltDegRange: [0.5, 1.0],
      releaseAngVelRange: 0.06,
      audioPitch: 1.0,
      audioGain: 1.0,
      audioTimbre: 'normal',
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
        emissive: 0x000000,
        emissiveIntensity: 0.0,
        envMapIntensity: 1.25,
        opacity: 1.0,
        transparent: false,
        onePipColor: 0xc81d15,
        pipColor: 0x0b1a3d
      }
    },

    // 冰块骰：冰蓝半透明，极低摩擦力（易滑动）
    ice: {
      id: 'ice',
      name: '冰块骰',
      shortName: '冰块骰',
      icon: '🧊',
      badge: '滑',
      desc: '冰蓝半透 · 低摩擦微滑考验找平',
      mass: 0.85,
      friction: 0.22,
      frictionCombineRule: 'min',
      restitution: 0.0,
      restitutionCombineRule: 'min',
      linearDamping: 0.18,
      angularDamping: 0.05,
      bevelRadius: 0.175,
      comOffsetRange: [0.012, 0.022],
      releaseTiltDegRange: [0.5, 1.0],
      releaseAngVelRange: 0.07,
      audioPitch: 1.38,
      audioGain: 0.95,
      audioTimbre: 'ice',
      appearance: {
        bodyColor: 0x8fd8ff,
        faceTint: '#e0f4ff',
        roughness: 0.05,
        metalness: 0.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.02,
        ior: 1.31,
        sheenColor: 0xe0f2fe,
        sheenStrength: 0.24,
        emissive: 0x164e63,
        emissiveIntensity: 0.14,
        envMapIntensity: 1.48,
        opacity: 0.72,
        transparent: true,
        onePipColor: 0xef4444,
        pipColor: 0x0c4a6e
      }
    },

    // 重铁骰：暗黑金属，重量为普通骰 3 倍（极易压斜塔身）
    heavy_iron: {
      id: 'heavy_iron',
      name: '重铁骰',
      shortName: '重铁骰',
      icon: '⚙️',
      badge: '重',
      desc: '暗黑金属 · 超重压重心（正常摩擦）',
      mass: 2.7,
      friction: 0.45,
      frictionCombineRule: 'average',
      restitution: 0.04,
      restitutionCombineRule: 'min',
      linearDamping: 0.05,
      angularDamping: 0.06,
      bevelRadius: 0.155,
      comOffsetRange: [0.01, 0.02],
      releaseTiltDegRange: [0.45, 0.95],
      releaseAngVelRange: 0.04,
      audioPitch: 0.62,
      audioGain: 1.28,
      audioTimbre: 'heavy_iron',
      appearance: {
        bodyColor: 0x2f3640,
        faceTint: '#94a3b8',
        roughness: 0.24,
        metalness: 0.90,
        clearcoat: 0.30,
        clearcoatRoughness: 0.16,
        ior: 1.5,
        sheenColor: 0x94a3b8,
        sheenStrength: 0.06,
        emissive: 0x0f172a,
        emissiveIntensity: 0.08,
        envMapIntensity: 1.55,
        opacity: 1.0,
        transparent: false,
        onePipColor: 0xf0c875,
        pipColor: 0x0b1120
      }
    },

    // 果冻骰：亮色半透明，高弹性（落地回弹震动塔身）
    jelly: {
      id: 'jelly',
      name: '果冻骰',
      shortName: '果冻骰',
      icon: '🍮',
      badge: '弹',
      desc: '亮色半透 · 高弹性回弹震塔',
      mass: 0.88,
      friction: 0.42,
      frictionCombineRule: 'average',
      restitution: 0.30,
      restitutionCombineRule: 'max',
      linearDamping: 0.03,
      angularDamping: 0.08,
      bevelRadius: 0.172,
      comOffsetRange: [0.01, 0.02],
      releaseTiltDegRange: [0.5, 1.0],
      releaseAngVelRange: 0.08,
      audioPitch: 1.0,
      audioGain: 1.0,
      audioTimbre: 'jelly',
      appearance: {
        bodyColor: 0xff5c8a,
        faceTint: '#ffe0ea',
        roughness: 0.10,
        metalness: 0.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
        ior: 1.42,
        sheenColor: 0xffb3c8,
        sheenStrength: 0.25,
        emissive: 0x6b1030,
        emissiveIntensity: 0.18,
        envMapIntensity: 1.32,
        opacity: 0.76,
        transparent: true,
        onePipColor: 0xfff8f0,
        pipColor: 0xfff1f5
      }
    },

    // 胶水骰：流光金色，超高摩擦力（可稳固救场）
    glue: {
      id: 'glue',
      name: '胶水骰',
      shortName: '胶水骰',
      icon: '✨',
      badge: '稳',
      desc: '流光金色 · 超高摩擦稳固救场',
      mass: 1.05,
      friction: 1.1,
      frictionCombineRule: 'max',
      restitution: 0.02,
      restitutionCombineRule: 'min',
      linearDamping: 0.09,
      angularDamping: 0.18,
      bevelRadius: 0.160,
      comOffsetRange: [0.008, 0.014],
      releaseTiltDegRange: [0.35, 0.7],
      releaseAngVelRange: 0.03,
      audioPitch: 0.84,
      audioGain: 0.90,
      audioTimbre: 'glue',
      appearance: {
        bodyColor: 0xf0c869,
        faceTint: '#fff2cc',
        roughness: 0.16,
        metalness: 0.48,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
        ior: 1.54,
        sheenColor: 0xffe9a8,
        sheenStrength: 0.26,
        emissive: 0x7c4a08,
        emissiveIntensity: 0.24,
        envMapIntensity: 1.5,
        opacity: 1.0,
        transparent: false,
        onePipColor: 0xc81d15,
        pipColor: 0x3b2408
      }
    },

    // 海绵骰：暖黄哑光，1/3 重量，高防滑 + 吸震阻尼（吸收塔身晃动）
    sponge: {
      id: 'sponge',
      name: '海绵骰',
      shortName: '海绵骰',
      icon: '🧽',
      badge: '吸',
      desc: '超轻吸震 · 稳住危楼',
      mass: 0.33,
      friction: 0.95,
      frictionCombineRule: 'max',
      restitution: 0.0,
      restitutionCombineRule: 'min',
      linearDamping: 0.55,
      angularDamping: 0.05,
      angDampOverride: 1.1,
      bevelRadius: 0.175,
      comOffsetRange: [0.008, 0.014],
      releaseTiltDegRange: [0.4, 0.8],
      releaseAngVelRange: 0.03,
      audioPitch: 0.62,
      audioGain: 0.5,
      audioTimbre: 'normal',
      appearance: {
        bodyColor: 0xf2c94c,
        faceTint: '#fff0b8',
        roughness: 0.94,
        metalness: 0.0,
        clearcoat: 0.0,
        clearcoatRoughness: 0.8,
        ior: 1.3,
        sheenColor: 0xffe08a,
        sheenStrength: 0.35,
        emissive: 0x000000,
        emissiveIntensity: 0.0,
        envMapIntensity: 0.32,
        opacity: 1.0,
        transparent: false,
        onePipColor: 0xb4281c,
        pipColor: 0x5a3a10
      }
    },

    // 磁吸骰：红蓝双色金属，近距离微弱磁力（异极吸、同极斥）
    magnet: {
      id: 'magnet',
      name: '磁吸骰',
      shortName: '磁吸骰',
      icon: '🧲',
      badge: '磁',
      desc: '近距微磁 · 异吸同斥',
      magnetic: true,
      mass: 1.2,
      friction: 0.45,
      frictionCombineRule: 'average',
      restitution: 0.05,
      restitutionCombineRule: 'average',
      linearDamping: 0.05,
      angularDamping: 0.05,
      bevelRadius: 0.16,
      comOffsetRange: [0.01, 0.02],
      releaseTiltDegRange: [0.5, 1.0],
      releaseAngVelRange: 0.05,
      audioPitch: 1.35,
      audioGain: 0.8,
      audioTimbre: 'heavy_iron',
      appearance: {
        bodyColor: 0xd23a3a,
        bodyColor2: 0x2f6fe0,
        dualTone: true,
        faceTint: '#ffffff',
        roughness: 0.28,
        metalness: 0.85,
        clearcoat: 0.6,
        clearcoatRoughness: 0.12,
        ior: 1.5,
        sheenColor: 0xffffff,
        sheenStrength: 0.08,
        emissive: 0x1a0a2a,
        emissiveIntensity: 0.1,
        envMapIntensity: 1.5,
        opacity: 1.0,
        transparent: false,
        onePipColor: 0xf6f0e0,
        pipColor: 0xf6f0e0
      }
    },

    // 弹簧骰：银灰金属环纹，落地仅一次轻微垂直回弹
    spring: {
      id: 'spring',
      name: '弹簧骰',
      shortName: '弹簧骰',
      icon: '🌀',
      badge: '弹1',
      desc: '落地轻弹一次',
      springBounce: true,
      mass: 1.0,
      friction: 0.45,
      frictionCombineRule: 'average',
      restitution: 0.04,
      restitutionCombineRule: 'average',
      linearDamping: 0.04,
      angularDamping: 0.05,
      bevelRadius: 0.16,
      comOffsetRange: [0.01, 0.02],
      releaseTiltDegRange: [0.5, 1.0],
      releaseAngVelRange: 0.05,
      audioPitch: 1.7,
      audioGain: 0.7,
      audioTimbre: 'heavy_iron',
      appearance: {
        bodyColor: 0xb9c0ca,
        faceTint: '#f2f4f8',
        rings: true,
        ringColor: 0xd9b45a,
        roughness: 0.26,
        metalness: 0.92,
        clearcoat: 0.4,
        clearcoatRoughness: 0.14,
        ior: 1.5,
        sheenColor: 0xdfe5ee,
        sheenStrength: 0.08,
        emissive: 0x0a0e14,
        emissiveIntensity: 0.06,
        envMapIntensity: 1.6,
        opacity: 1.0,
        transparent: false,
        onePipColor: 0xc81d15,
        pipColor: 0x1a2130
      }
    },

    // 变色预警骰：物理与普通骰一致，按塔身倾斜/承重风险实时变色（绿→黄→红）
    chameleon: {
      id: 'chameleon',
      name: '变色预警骰',
      shortName: '变色预警骰',
      icon: '🚦',
      badge: '警',
      desc: '实时测倾角',
      mass: 1.0,
      friction: 0.45,
      frictionCombineRule: 'average',
      restitution: 0.08,
      restitutionCombineRule: 'average',
      linearDamping: 0.04,
      angularDamping: 0.09,
      bevelRadius: 0.165,
      comOffsetRange: [0.01, 0.02],
      releaseTiltDegRange: [0.5, 1.0],
      releaseAngVelRange: 0.06,
      audioPitch: 1.0,
      audioGain: 1.0,
      audioTimbre: 'normal',
      appearance: {
        bodyColor: 0x4ee08a,
        faceTint: '#ffffff',
        dynamicGlow: true,
        roughness: 0.14,
        metalness: 0.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
        ior: 1.5,
        sheenColor: 0xffffff,
        sheenStrength: 0.2,
        emissive: 0x1fbf63,
        emissiveIntensity: 0.55,
        envMapIntensity: 1.1,
        opacity: 1.0,
        transparent: false,
        onePipColor: 0xc81d15,
        pipColor: 0x0b1a3d
      }
    },

    // 兼容保留：橡胶骰
    rubber: {
      id: 'rubber',
      name: '橡胶骰',
      shortName: '橡胶骰',
      icon: '🟠',
      badge: '预留',
      desc: '高弹性 · 高摩擦',
      mass: 0.92,
      friction: 0.85,
      frictionCombineRule: 'average',
      restitution: 0.56,
      restitutionCombineRule: 'average',
      linearDamping: 0.06,
      angularDamping: 0.12,
      bevelRadius: 0.165,
      comOffsetRange: [0.01, 0.02],
      releaseTiltDegRange: [0.5, 1.0],
      releaseAngVelRange: 0.08,
      audioPitch: 0.55,
      audioGain: 0.75,
      audioTimbre: 'jelly',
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
        emissive: 0x000000,
        emissiveIntensity: 0.0,
        envMapIntensity: 0.45,
        opacity: 1.0,
        transparent: false,
        onePipColor: 0xfaf6ee,
        pipColor: 0xfff8eb
      }
    },

    // 兼容保留：偏心骰
    eccentric: {
      id: 'eccentric',
      name: '偏心骰',
      shortName: '偏心骰',
      icon: '⚖️',
      badge: '预留',
      desc: '显著质心偏移',
      mass: 1.15,
      friction: 0.44,
      frictionCombineRule: 'average',
      restitution: 0.09,
      restitutionCombineRule: 'average',
      linearDamping: 0.04,
      angularDamping: 0.08,
      bevelRadius: 0.168,
      comOffsetRange: [0.08, 0.14],
      releaseTiltDegRange: [0.7, 1.4],
      releaseAngVelRange: 0.09,
      audioPitch: 1.08,
      audioGain: 1.05,
      audioTimbre: 'normal',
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
        emissive: 0x000000,
        emissiveIntensity: 0.0,
        envMapIntensity: 1.3,
        opacity: 1.0,
        transparent: false,
        onePipColor: 0xc81d15,
        pipColor: 0x3b2408
      }
    }
  };

  // 【百变危楼】权重：普通骰 50%，8 种特殊材质均分 50%（各 6.25%）
  const WILD_SPECIAL_IDS = ['ice', 'heavy_iron', 'jelly', 'glue', 'sponge', 'magnet', 'spring', 'chameleon'];
  const WILD_WEIGHTS = [{ id: 'normal', weight: 0.50 }].concat(
    WILD_SPECIAL_IDS.map((id) => ({ id, weight: 0.50 / WILD_SPECIAL_IDS.length }))
  );

  function pickWildDiceType() {
    const r = Math.random();
    let acc = 0;
    for (let i = 0; i < WILD_WEIGHTS.length; i++) {
      acc += WILD_WEIGHTS[i].weight;
      if (r < acc) return WILD_WEIGHTS[i].id;
    }
    return 'normal';
  }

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
    wildWeights: WILD_WEIGHTS,
    wildSpecialIds: WILD_SPECIAL_IDS,
    pickWildDiceType,
    getDiceConfig,
    registerDiceConfig,
    setNextDiceType,
    getActiveType: () => activeNextType,
    listDiceConfigs
  };
})();
