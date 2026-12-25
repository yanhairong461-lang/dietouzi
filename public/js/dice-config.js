(function () {
  /**
   * 骰子模块化配置规范（DiceConfig）
   * 统一管理【经典模式】与【百变危楼】的所有材质物理参数、视觉表现、音效音色与合并规则。
   * 尺寸基准严格继承【大话骰（来一局）】: DIE_SIZE = 0.96, DIE_HALF = 0.48
   */
  const DIE_SIZE = 0.96;
  const DIE_HALF = DIE_SIZE / 2;

  const DICE_PRESETS = {
    // 1. 普通骨瓷骰（基准：缩放 1.0｜质量 1.0｜摩擦 0.45｜弹力 0.08｜线阻尼 0.05｜角阻尼 0.10）
    normal: {
      id: 'normal',
      category: 'normal',
      name: '普通骨瓷骰',
      shortName: '普通骰',
      icon: '🎲',
      badge: '标准',
      desc: '标准手感 · 骨瓷均衡',
      scale: 1.0,
      mass: 1.0,
      friction: 0.45,
      frictionCombineRule: 'average',
      restitution: 0.08,
      restitutionCombineRule: 'average',
      linearDamping: 0.05,
      angularDamping: 0.10,
      angDampOverride: 0.10,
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

    // 2. 冰块骰（挑战：缩放 1.0｜质量 0.9｜摩擦 0.20｜弹力 0.05｜线阻尼 0.18）
    ice: {
      id: 'ice',
      category: 'challenge',
      name: '冰块骰',
      shortName: '冰块骰',
      icon: '🧊',
      badge: '滑',
      desc: '冰蓝半透 · 慢滑可找平',
      scale: 1.0,
      mass: 0.9,
      friction: 0.20,
      frictionCombineRule: 'min',
      restitution: 0.05,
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

    // 3. 重铁骰（挑战：缩放 1.0｜质量 2.4｜摩擦 0.45｜弹力 0.05）
    heavy_iron: {
      id: 'heavy_iron',
      category: 'challenge',
      name: '重铁骰',
      shortName: '重铁骰',
      icon: '⚙️',
      badge: '重',
      desc: '暗黑金属 · 2.4倍超重压重心',
      scale: 1.0,
      mass: 2.4,
      friction: 0.45,
      frictionCombineRule: 'average',
      restitution: 0.05,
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

    // 4. 果冻骰（挑战：缩放 1.0｜质量 0.8｜摩擦 0.40｜弹力 0.32）
    jelly: {
      id: 'jelly',
      category: 'challenge',
      name: '果冻骰',
      shortName: '果冻骰',
      icon: '🍮',
      badge: '弹',
      desc: '亮色半透 · Q弹轻回弹',
      scale: 1.0,
      mass: 0.8,
      friction: 0.40,
      frictionCombineRule: 'average',
      restitution: 0.32,
      restitutionCombineRule: 'max',
      linearDamping: 0.04,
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

    // 5. 胶水骰（救场：缩放 1.0｜质量 1.0｜摩擦 0.85｜弹力 0.02，严禁焊死）
    glue: {
      id: 'glue',
      category: 'rescue',
      name: '胶水骰',
      shortName: '胶水骰',
      icon: '✨',
      badge: '稳',
      desc: '流光金色 · 超高摩擦稳固救场',
      scale: 1.0,
      mass: 1.0,
      friction: 0.85,
      frictionCombineRule: 'max',
      restitution: 0.02,
      restitutionCombineRule: 'min',
      linearDamping: 0.08,
      angularDamping: 0.10,
      angDampOverride: 0.10,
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

    // 6. 海绵骰（救场：缩放 1.0｜质量 0.35｜摩擦 0.70｜弹力 0.02｜线/角阻尼 0.35）
    sponge: {
      id: 'sponge',
      category: 'rescue',
      name: '海绵骰',
      shortName: '海绵骰',
      icon: '🧽',
      badge: '吸',
      desc: '超轻吸震 · 稳住危楼',
      scale: 1.0,
      mass: 0.35,
      friction: 0.70,
      frictionCombineRule: 'max',
      restitution: 0.02,
      restitutionCombineRule: 'min',
      linearDamping: 0.35,
      angularDamping: 0.35,
      angDampOverride: 0.35,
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

    // 7. 磁吸骰（挑战：缩放 1.0｜质量 1.1｜摩擦 0.45，近距离微弱磁力）
    magnet: {
      id: 'magnet',
      category: 'challenge',
      name: '磁吸骰',
      shortName: '磁吸骰',
      icon: '🧲',
      badge: '磁',
      desc: '近距微磁 · 异吸同斥',
      magnetic: true,
      scale: 1.0,
      mass: 1.1,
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

    // 8. 弹簧骰（挑战：缩放 1.0｜质量 1.0｜摩擦 0.45，落地轻弹一次）
    spring: {
      id: 'spring',
      category: 'challenge',
      name: '弹簧骰',
      shortName: '弹簧骰',
      icon: '🌀',
      badge: '弹1',
      desc: '落地轻弹一次',
      springBounce: true,
      scale: 1.0,
      mass: 1.0,
      friction: 0.45,
      frictionCombineRule: 'average',
      restitution: 0.04,
      restitutionCombineRule: 'average',
      linearDamping: 0.05,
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

    // 9. 变色预警骰（辅助：缩放 1.0｜质量 1.0｜摩擦 0.45，按倾角绿→黄→红）
    chameleon: {
      id: 'chameleon',
      category: 'assist',
      name: '变色预警骰',
      shortName: '变色预警骰',
      icon: '🚦',
      badge: '警',
      desc: '实时测倾角',
      scale: 1.0,
      mass: 1.0,
      friction: 0.45,
      frictionCombineRule: 'average',
      restitution: 0.08,
      restitutionCombineRule: 'average',
      linearDamping: 0.05,
      angularDamping: 0.10,
      angDampOverride: 0.10,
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

    // 10. 偏心骰（挑战：半木半铁双拼，质心向右侧金属偏移 25% 半宽，质量 1.3，摩擦 0.48）
    eccentric: {
      id: 'eccentric',
      category: 'challenge',
      name: '偏心骰',
      shortName: '偏心骰',
      icon: '⚖️',
      badge: '偏',
      desc: '半铁半木 · 金属侧更重',
      scale: 1.0,
      mass: 1.3,
      friction: 0.48,
      frictionCombineRule: 'average',
      restitution: 0.06,
      restitutionCombineRule: 'average',
      linearDamping: 0.05,
      angularDamping: 0.08,
      bevelRadius: 0.162,
      fixedComOffset: { x: DIE_HALF * 0.25, y: 0, z: 0 },
      comOffsetRange: [0.0, 0.0],
      releaseTiltDegRange: [0.45, 0.9],
      releaseAngVelRange: 0.05,
      audioPitch: 0.88,
      audioGain: 1.08,
      audioTimbre: 'heavy_iron',
      appearance: {
        bodyColor: 0xd8b384,
        metalHalfColor: 0x2c3442,
        splitWoodMetal: true,
        faceTint: '#ffffff',
        roughness: 0.36,
        metalness: 0.38,
        clearcoat: 0.35,
        clearcoatRoughness: 0.22,
        ior: 1.5,
        sheenColor: 0xf2dca6,
        sheenStrength: 0.14,
        emissive: 0x0a0d14,
        emissiveIntensity: 0.05,
        envMapIntensity: 1.2,
        opacity: 1.0,
        transparent: false,
        onePipColor: 0xe63928,
        pipColor: 0xf5ecd8
      }
    },

    // 11. 巨无霸骰（救场：1.25倍宽体大平台，质量 1.6，摩擦 0.50）
    jumbo: {
      id: 'jumbo',
      category: 'rescue',
      name: '巨无霸骰',
      shortName: '巨无霸',
      icon: '🏛️',
      badge: '大',
      desc: '1.25倍大平台 · 重建新基',
      scale: 1.25,
      mass: 1.6,
      friction: 0.50,
      frictionCombineRule: 'average',
      restitution: 0.05,
      restitutionCombineRule: 'min',
      linearDamping: 0.06,
      angularDamping: 0.10,
      angDampOverride: 0.10,
      bevelRadius: 0.16,
      comOffsetRange: [0.008, 0.015],
      releaseTiltDegRange: [0.4, 0.8],
      releaseAngVelRange: 0.04,
      audioPitch: 0.72,
      audioGain: 1.18,
      audioTimbre: 'normal',
      appearance: {
        bodyColor: 0x224066,
        faceTint: '#c8d8ee',
        roughness: 0.42,
        metalness: 0.45,
        clearcoat: 0.28,
        clearcoatRoughness: 0.25,
        ior: 1.5,
        sheenColor: 0xd4a85c,
        sheenStrength: 0.22,
        emissive: 0x0a162b,
        emissiveIntensity: 0.12,
        envMapIntensity: 1.15,
        opacity: 1.0,
        transparent: false,
        onePipColor: 0xf0c869,
        pipColor: 0xe8c980
      }
    },

    // 12. 迷你骰（挑战：0.72倍袖珍紫水晶，质量 0.45，摩擦 0.55，落稳双倍得分）
    mini: {
      id: 'mini',
      category: 'challenge',
      name: '迷你骰',
      shortName: '迷你骰',
      icon: '💎',
      badge: '×2',
      desc: '0.72倍袖珍 · 落稳双倍分',
      scale: 0.72,
      bonusScore: 2,
      mass: 0.45,
      friction: 0.55,
      frictionCombineRule: 'max',
      restitution: 0.05,
      restitutionCombineRule: 'min',
      linearDamping: 0.08,
      angularDamping: 0.08,
      bevelRadius: 0.165,
      comOffsetRange: [0.008, 0.015],
      releaseTiltDegRange: [0.45, 0.9],
      releaseAngVelRange: 0.05,
      audioPitch: 1.65,
      audioGain: 0.88,
      audioTimbre: 'ice',
      appearance: {
        bodyColor: 0xb76bff,
        faceTint: '#f2dcff',
        roughness: 0.08,
        metalness: 0.05,
        clearcoat: 1.0,
        clearcoatRoughness: 0.03,
        ior: 1.54,
        sheenColor: 0xe8c4ff,
        sheenStrength: 0.30,
        emissive: 0x4b1280,
        emissiveIntensity: 0.26,
        envMapIntensity: 1.55,
        opacity: 0.80,
        transparent: true,
        onePipColor: 0xfff0a6,
        pipColor: 0xffffff
      }
    },

    // 13. 陀螺骰（救场：带发光青色自转金属环，质量 1.2，摩擦 0.50，超高角阻尼 0.92）
    gyro: {
      id: 'gyro',
      category: 'rescue',
      name: '陀螺骰',
      shortName: '陀螺骰',
      icon: '🛸',
      badge: '稳',
      desc: '超高角阻尼 · 抗歪稳塔',
      scale: 1.0,
      mass: 1.2,
      friction: 0.50,
      frictionCombineRule: 'average',
      restitution: 0.05,
      restitutionCombineRule: 'min',
      linearDamping: 0.08,
      angularDamping: 0.92,
      angDampOverride: 0.92,
      bevelRadius: 0.16,
      comOffsetRange: [0.005, 0.010],
      releaseTiltDegRange: [0.35, 0.7],
      releaseAngVelRange: 0.03,
      audioPitch: 1.25,
      audioGain: 0.92,
      audioTimbre: 'heavy_iron',
      appearance: {
        bodyColor: 0x3b4d63,
        faceTint: '#dbe8f5',
        gyroRing: true,
        ringColor: 0x38f2ff,
        roughness: 0.22,
        metalness: 0.78,
        clearcoat: 0.65,
        clearcoatRoughness: 0.10,
        ior: 1.5,
        sheenColor: 0x67e8f9,
        sheenStrength: 0.22,
        emissive: 0x0c3448,
        emissiveIntensity: 0.24,
        envMapIntensity: 1.5,
        opacity: 1.0,
        transparent: false,
        onePipColor: 0x38f2ff,
        pipColor: 0xe0f8ff
      }
    },

    // 14. 熔岩石化骰（救场：前2秒红热岩浆摩擦0.28，稳住2秒冷却石化成黑曜石摩擦0.82/线阻尼0.25）
    lava: {
      id: 'lava',
      category: 'rescue',
      name: '熔岩石化骰',
      shortName: '熔岩骰',
      icon: '🌋',
      badge: '化',
      desc: '稳住2秒石化 · 高摩锚点',
      lavaCooling: true,
      cooledFriction: 0.82,
      cooledLinearDamping: 0.25,
      scale: 1.0,
      mass: 1.15,
      friction: 0.28,
      frictionCombineRule: 'min',
      restitution: 0.04,
      restitutionCombineRule: 'min',
      linearDamping: 0.05,
      angularDamping: 0.06,
      bevelRadius: 0.16,
      comOffsetRange: [0.01, 0.018],
      releaseTiltDegRange: [0.45, 0.9],
      releaseAngVelRange: 0.05,
      audioPitch: 0.78,
      audioGain: 1.02,
      audioTimbre: 'normal',
      appearance: {
        bodyColor: 0xff4b1a,
        faceTint: '#ffcf9e',
        lavaGlow: true,
        roughness: 0.34,
        metalness: 0.12,
        clearcoat: 0.4,
        clearcoatRoughness: 0.2,
        ior: 1.5,
        sheenColor: 0xff9a44,
        sheenStrength: 0.25,
        emissive: 0xff3b08,
        emissiveIntensity: 0.65,
        envMapIntensity: 1.1,
        opacity: 1.0,
        transparent: false,
        onePipColor: 0xfff0a0,
        pipColor: 0x380c04
      }
    },

    // 兼容保留：橡胶骰（不进入百变危楼随机池）
    rubber: {
      id: 'rubber',
      category: 'normal',
      name: '橡胶骰',
      shortName: '橡胶骰',
      icon: '🟠',
      badge: '预留',
      desc: '高弹性 · 高摩擦',
      scale: 1.0,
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
    }
  };

  // 【百变危楼】14 种骰子权重：普通 35%，救场 5 种共 30%，挑战 7 种共 30%，预警 5%
  const RESCUE_IDS = ['glue', 'sponge', 'gyro', 'jumbo', 'lava'];
  const CHALLENGE_IDS = ['ice', 'heavy_iron', 'jelly', 'magnet', 'spring', 'eccentric', 'mini'];
  const ASSIST_IDS = ['chameleon'];
  const WILD_SPECIAL_IDS = RESCUE_IDS.concat(CHALLENGE_IDS, ASSIST_IDS);
  const WILD_WEIGHTS = [
    { id: 'normal', weight: 0.35 },
    ...RESCUE_IDS.map((id) => ({ id, weight: 0.30 / RESCUE_IDS.length })),
    ...CHALLENGE_IDS.map((id) => ({ id, weight: 0.30 / CHALLENGE_IDS.length })),
    { id: 'chameleon', weight: 0.05 }
  ];

  // 防连坑随机抽牌：
  // 1) 迷你骰之后严禁紧跟重铁骰或巨无霸骰
  // 2) 严禁连续 3 颗都刷出挑战/博弈类骰子
  function pickWildDiceType(history = []) {
    const hist = Array.isArray(history) ? history : [];
    const last1 = hist.length >= 1 ? hist[hist.length - 1] : null;
    const last2 = hist.length >= 2 ? hist[hist.length - 2] : null;
    const blockHeavyAfterMini = last1 === 'mini';
    const blockChallengeStreak = last1 && last2 && CHALLENGE_IDS.includes(last1) && CHALLENGE_IDS.includes(last2);

    const candidates = WILD_WEIGHTS.filter((item) => {
      if (blockHeavyAfterMini && (item.id === 'heavy_iron' || item.id === 'jumbo')) return false;
      if (blockChallengeStreak && CHALLENGE_IDS.includes(item.id)) return false;
      return true;
    });
    const total = candidates.reduce((s, it) => s + it.weight, 0);
    if (total <= 0) return 'normal';
    let r = Math.random() * total;
    for (let i = 0; i < candidates.length; i++) {
      r -= candidates[i].weight;
      if (r <= 0) return candidates[i].id;
    }
    return candidates[candidates.length - 1].id;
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
