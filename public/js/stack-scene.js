(function () {
  /**
   * 3D 叠骰子 · Three.js 舞台与视觉模块
   * 视觉风格、几何体、凹槽法线、PBR 材质、影棚灯光、天鹅绒圆桌、香槟金尘
   * 100% 继承并直接复用【大话骰（来一局）】(tabletop-hub/public/js/dice-scene.js)。
   */
  const DIE_SIZE = window.DiceConfigRegistry ? window.DiceConfigRegistry.DIE_SIZE : 0.96;
  const DIE_HALF = DIE_SIZE / 2;
  const DROP_GAP = 0.44; // 保留约半颗骰子的下落冲击高度，放大之前叠歪的隐患

  const PIP_MAP = {
    1: [[0.5, 0.5]],
    2: [[0.27, 0.27], [0.73, 0.73]],
    3: [[0.27, 0.27], [0.5, 0.5], [0.73, 0.73]],
    4: [[0.27, 0.27], [0.73, 0.27], [0.27, 0.73], [0.73, 0.73]],
    5: [[0.27, 0.27], [0.73, 0.27], [0.5, 0.5], [0.27, 0.73], [0.73, 0.73]],
    6: [[0.27, 0.22], [0.73, 0.22], [0.27, 0.5], [0.73, 0.5], [0.27, 0.78], [0.73, 0.78]]
  };

  // BoxGeometry 材质顺序: 0:+X(3), 1:-X(4), 2:+Y(1), 3:-Y(6), 4:+Z(2), 5:-Z(5)
  const FACE_ROTATIONS = {
    1: [0, 0],
    6: [Math.PI, 0],
    2: [-Math.PI / 2, 0],
    5: [Math.PI / 2, 0],
    3: [0, Math.PI / 2],
    4: [0, -Math.PI / 2]
  };

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  /* ====== 完全复用【大话骰】圆角骰子几何与物理点数凹槽 ====== */
  function createRoundedBoxGeometry(width, height, depth, radius, segments) {
    const THREE = window.THREE;
    const segs = Math.max(2, segments || 8);
    const geom = new THREE.BoxGeometry(width, height, depth, segs, segs, segs);
    const pos = geom.attributes.position;
    const hw = width / 2;
    const hh = height / 2;
    const hd = depth / 2;
    const r = Math.min(radius, hw, hh, hd);
    const ix = hw - r;
    const iy = hh - r;
    const iz = hd - r;
    const v = new THREE.Vector3();
    const clamped = new THREE.Vector3();

    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      clamped.set(
        clamp(v.x, -ix, ix),
        clamp(v.y, -iy, iy),
        clamp(v.z, -iz, iz)
      );
      v.sub(clamped);
      const len = v.length();
      if (len > 0.0001) {
        v.multiplyScalar(r / len).add(clamped);
        pos.setXYZ(i, v.x, v.y, v.z);
      }
    }
    geom.computeVertexNormals();
    return geom;
  }

  const PIP_DENT_SCALE = 1.32;
  function pipDentAt(face, u, v, size) {
    const pips = PIP_MAP[face];
    if (!pips) return null;
    const rUv = face === 1 ? 0.175 : 0.104;
    const rd = rUv * PIP_DENT_SCALE;
    const D = size * 0.072;
    for (let i = 0; i < pips.length; i++) {
      const du = u - pips[i][0];
      const dv = v - pips[i][1];
      const d = Math.hypot(du, dv);
      if (d < rd) {
        const t = d / rd;
        return {
          depth: D * 0.5 * (1 + Math.cos(Math.PI * t)),
          slope: -D * 0.5 * Math.PI * Math.sin(Math.PI * t) / (rd * size),
          ru: d > 1e-7 ? du / d : 0,
          rv: d > 1e-7 ? dv / d : 0,
          d,
          rUv
        };
      }
    }
    return null;
  }

  function applyDiePipDents(geom, size) {
    const faceOrder = [3, 4, 1, 6, 2, 5];
    const normals = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    const pos = geom.attributes.position;
    const uv = geom.attributes.uv;
    const perFace = pos.count / 6;
    for (let k = 0; k < 6; k++) {
      const n = normals[k];
      for (let i = k * perFace; i < (k + 1) * perFace; i++) {
        const dent = pipDentAt(faceOrder[k], uv.getX(i), 1 - uv.getY(i), size);
        if (!dent) continue;
        const pocket = (dent.d < dent.rUv * 1.02)
          ? 0.0055 * (1 - Math.pow(dent.d / (dent.rUv * 1.02), 2))
          : 0;
        const totalDepth = dent.depth + pocket;
        pos.setXYZ(
          i,
          pos.getX(i) - n[0] * totalDepth,
          pos.getY(i) - n[1] * totalDepth,
          pos.getZ(i) - n[2] * totalDepth
        );
      }
    }
    pos.needsUpdate = true;
    geom.computeVertexNormals();
    return geom;
  }

  function createDiePipGeometries(size, radius) {
    const THREE = window.THREE;
    const H = size / 2;
    const r = Math.min(radius, H);
    const inner = H - r;
    const surfaceOffset = 0.0022;
    const rings = [0.2, 0.4, 0.6, 0.8, 1.0];
    const segs = 32;

    const faces = [
      { face: 3, v0: [H, H, H], du: [0, 0, -size], dv: [0, -size, 0], n: [1, 0, 0] },
      { face: 4, v0: [-H, H, -H], du: [0, 0, size], dv: [0, -size, 0], n: [-1, 0, 0] },
      { face: 1, v0: [-H, H, -H], du: [size, 0, 0], dv: [0, 0, size], n: [0, 1, 0] },
      { face: 6, v0: [-H, -H, H], du: [size, 0, 0], dv: [0, 0, -size], n: [0, -1, 0] },
      { face: 2, v0: [-H, H, H], du: [size, 0, 0], dv: [0, -size, 0], n: [0, 0, 1] },
      { face: 5, v0: [H, H, -H], du: [-size, 0, 0], dv: [0, -size, 0], n: [0, 0, -1] }
    ];

    const redPos = [], redNorm = [], redCol = [];
    const bluePos = [], blueNorm = [], blueCol = [];

    const projectToRounded = (f, u, v, shade) => {
      const px = f.v0[0] + f.du[0] * u + f.dv[0] * v;
      const py = f.v0[1] + f.du[1] * u + f.dv[1] * v;
      const pz = f.v0[2] + f.du[2] * u + f.dv[2] * v;
      const cx = clamp(px, -inner, inner);
      const cy = clamp(py, -inner, inner);
      const cz = clamp(pz, -inner, inner);
      const dx = px - cx, dy = py - cy, dz = pz - cz;
      const len = Math.hypot(dx, dy, dz) || 1;
      const nx = dx / len, ny = dy / len, nz = dz / len;
      let bx = cx + nx * r, by = cy + ny * r, bz = cz + nz * r;
      let mx = nx, my = ny, mz = nz;
      const dent = pipDentAt(f.face, u, v, size);
      if (dent) {
        bx -= f.n[0] * dent.depth;
        by -= f.n[1] * dent.depth;
        bz -= f.n[2] * dent.depth;
        const rx = (f.du[0] * dent.ru + f.dv[0] * dent.rv) / size;
        const ry = (f.du[1] * dent.ru + f.dv[1] * dent.rv) / size;
        const rz = (f.du[2] * dent.ru + f.dv[2] * dent.rv) / size;
        mx += rx * dent.slope;
        my += ry * dent.slope;
        mz += rz * dent.slope;
        const ml = Math.hypot(mx, my, mz) || 1;
        mx /= ml; my /= ml; mz /= ml;
      }
      return [bx + mx * surfaceOffset, by + my * surfaceOffset, bz + mz * surfaceOffset, mx, my, mz, shade];
    };

    const pushTri = (posArr, normArr, colArr, a, b, c, flip) => {
      const p1 = flip ? c : b;
      const p2 = flip ? b : c;
      posArr.push(a[0], a[1], a[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
      normArr.push(a[3], a[4], a[5], p1[3], p1[4], p1[5], p2[3], p2[4], p2[5]);
      colArr.push(a[6], a[6], a[6], p1[6], p1[6], p1[6], p2[6], p2[6], p2[6]);
    };

    faces.forEach((f) => {
      const cx = f.du[1] * f.dv[2] - f.du[2] * f.dv[1];
      const cy = f.du[2] * f.dv[0] - f.du[0] * f.dv[2];
      const cz = f.du[0] * f.dv[1] - f.du[1] * f.dv[0];
      const flip = (cx * f.n[0] + cy * f.n[1] + cz * f.n[2]) < 0;

      const isOne = f.face === 1;
      const rUv = isOne ? 0.175 : 0.104;
      const posArr = isOne ? redPos : bluePos;
      const normArr = isOne ? redNorm : blueNorm;
      const colArr = isOne ? redCol : blueCol;
      const pips = PIP_MAP[f.face] || [];

      pips.forEach(([pu, pv]) => {
        const center = projectToRounded(f, pu, pv, 1.0);
        const ringVerts = rings.map((rf) => {
          const shade = rf <= 0.45 ? 1.0 : lerp(1.0, isOne ? 0.72 : 0.65, Math.pow((rf - 0.45) / 0.55, 1.35));
          const verts = [];
          for (let s = 0; s < segs; s++) {
            const ang = (s / segs) * Math.PI * 2;
            const u = pu + Math.cos(ang) * rUv * rf;
            const v = pv + Math.sin(ang) * rUv * rf;
            verts.push(projectToRounded(f, u, v, shade));
          }
          return verts;
        });

        const innerRing = ringVerts[0];
        for (let s = 0; s < segs; s++) {
          const sNext = (s + 1) % segs;
          pushTri(posArr, normArr, colArr, center, innerRing[s], innerRing[sNext], flip);
        }
        for (let ri = 0; ri < ringVerts.length - 1; ri++) {
          const r0 = ringVerts[ri];
          const r1 = ringVerts[ri + 1];
          for (let s = 0; s < segs; s++) {
            const sNext = (s + 1) % segs;
            pushTri(posArr, normArr, colArr, r0[s], r1[s], r1[sNext], flip);
            pushTri(posArr, normArr, colArr, r0[s], r1[sNext], r0[sNext], flip);
          }
        }
      });
    });

    const buildGeo = (posArr, normArr, colArr) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(normArr, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(colArr, 3));
      return geo;
    };

    return {
      redGeo: buildGeo(redPos, redNorm, redCol),
      blueGeo: buildGeo(bluePos, blueNorm, blueCol)
    };
  }

  /* ====== 迷幻霓虹夜景（Cyber-Neon Night City）程序化贴图与环境 ====== */
  function makeStudioBackdropTexture() {
    const THREE = window.THREE;
    const w = 512, h = 512;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');

    // 深紫、暗蓝与青靛色交织的赛博夜幕
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0.0, '#050414');
    bg.addColorStop(0.32, '#0d092b');
    bg.addColorStop(0.62, '#141545');
    bg.addColorStop(0.84, '#0c234d');
    bg.addColorStop(1.0, '#06081a');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // 远方柔和的霓虹紫/青靛天际泛光
    const glowMagenta = ctx.createRadialGradient(w * 0.28, h * 0.68, 8, w * 0.28, h * 0.68, w * 0.48);
    glowMagenta.addColorStop(0, 'rgba(217, 70, 239, 0.24)');
    glowMagenta.addColorStop(0.5, 'rgba(126, 34, 206, 0.10)');
    glowMagenta.addColorStop(1, 'rgba(126, 34, 206, 0)');
    ctx.fillStyle = glowMagenta;
    ctx.fillRect(0, 0, w, h);

    const glowCyan = ctx.createRadialGradient(w * 0.74, h * 0.64, 10, w * 0.74, h * 0.64, w * 0.50);
    glowCyan.addColorStop(0, 'rgba(34, 211, 238, 0.22)');
    glowCyan.addColorStop(0.5, 'rgba(14, 116, 144, 0.09)');
    glowCyan.addColorStop(1, 'rgba(14, 116, 144, 0)');
    ctx.fillStyle = glowCyan;
    ctx.fillRect(0, 0, w, h);

    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  // 科技感暗色黑曜石/金属发光圆台贴图（含未来感青蓝/粉紫发光刻度线与细微拉丝反光）
  function makeCyberPedestalTextures() {
    const THREE = window.THREE;
    const size = 512;
    const cx = size / 2;
    const cy = size / 2;

    const cColor = document.createElement('canvas');
    cColor.width = size;
    cColor.height = size;
    const ctx = cColor.getContext('2d');

    // 深色磨砂黑曜石/枪灰金属径向基底
    const baseGrad = ctx.createRadialGradient(cx, cy, size * 0.03, cx, cy, size * 0.5);
    baseGrad.addColorStop(0.0, '#182038');
    baseGrad.addColorStop(0.35, '#101528');
    baseGrad.addColorStop(0.75, '#090c1a');
    baseGrad.addColorStop(1.0, '#050712');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, size, size);

    // 细微同心圆拉丝金属光泽纹理
    ctx.lineWidth = 1;
    for (let r = 8; r < size * 0.49; r += 3) {
      const alpha = (r % 9 === 0) ? 0.045 : 0.022;
      ctx.strokeStyle = (r % 6 === 0) ? `rgba(120, 210, 255, ${alpha})` : `rgba(255, 255, 255, ${alpha * 0.7})`;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 自发光贴图（未来感刻度环、细十字准星与角标）
    const cEmissive = document.createElement('canvas');
    cEmissive.width = size;
    cEmissive.height = size;
    const eCtx = cEmissive.getContext('2d');
    eCtx.fillStyle = '#000000';
    eCtx.fillRect(0, 0, size, size);

    const drawTechOverlay = (g, isEmissive) => {
      const cyan = isEmissive ? 'rgba(34, 243, 255, 0.72)' : 'rgba(56, 242, 255, 0.42)';
      const cyanSoft = isEmissive ? 'rgba(34, 243, 255, 0.28)' : 'rgba(56, 242, 255, 0.18)';
      const mag = isEmissive ? 'rgba(232, 69, 255, 0.64)' : 'rgba(232, 69, 255, 0.36)';

      // 多层同心科技刻度环
      const rings = [
        { r: size * 0.10, col: cyan, lw: 1.8 },
        { r: size * 0.19, col: mag, lw: 1.2 },
        { r: size * 0.31, col: cyanSoft, lw: 1.2 },
        { r: size * 0.43, col: cyan, lw: 1.6 },
        { r: size * 0.475, col: mag, lw: 2.2 }
      ];
      rings.forEach((rg) => {
        g.strokeStyle = rg.col;
        g.lineWidth = rg.lw;
        g.beginPath();
        g.arc(cx, cy, rg.r, 0, Math.PI * 2);
        g.stroke();
      });

      // 外圈未来感放射刻度线（每 5° 短刻度，每 30° 长刻度）
      for (let deg = 0; deg < 360; deg += 5) {
        const a = (deg * Math.PI) / 180;
        const major = deg % 30 === 0;
        const rIn = major ? size * 0.405 : size * 0.422;
        const rOut = size * 0.448;
        g.strokeStyle = major ? cyan : cyanSoft;
        g.lineWidth = major ? 2.0 : 1.0;
        g.beginPath();
        g.moveTo(cx + Math.cos(a) * rIn, cy + Math.sin(a) * rIn);
        g.lineTo(cx + Math.cos(a) * rOut, cy + Math.sin(a) * rOut);
        g.stroke();
      }

      // 四向柔和中心准星射线
      g.strokeStyle = cyanSoft;
      g.lineWidth = 1.2;
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2;
        g.beginPath();
        g.moveTo(cx + Math.cos(a) * (size * 0.12), cy + Math.sin(a) * (size * 0.12));
        g.lineTo(cx + Math.cos(a) * (size * 0.39), cy + Math.sin(a) * (size * 0.39));
        g.stroke();
      }
    };

    drawTechOverlay(ctx, false);
    drawTechOverlay(eCtx, true);

    const map = new THREE.CanvasTexture(cColor);
    map.encoding = THREE.sRGBEncoding;
    map.anisotropy = 8;

    const emissiveMap = new THREE.CanvasTexture(cEmissive);
    emissiveMap.encoding = THREE.sRGBEncoding;
    emissiveMap.anisotropy = 4;

    return { map, emissiveMap };
  }

  // 360° 轻量化赛博霓虹夜景天际线贴图（柔和虚化 Bokeh 摩天大楼窗火 + 霓虹广告牌微光）
  function makeCyberSkylineTexture() {
    const THREE = window.THREE;
    const w = 1024, h = 256;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, w, h);

    // 底部地平线紫色/青色氛围薄雾
    const haze = ctx.createLinearGradient(0, h * 0.32, 0, h);
    haze.addColorStop(0, 'rgba(18, 12, 48, 0)');
    haze.addColorStop(0.55, 'rgba(30, 16, 72, 0.42)');
    haze.addColorStop(0.85, 'rgba(15, 38, 78, 0.72)');
    haze.addColorStop(1.0, 'rgba(5, 7, 20, 0.96)');
    ctx.fillStyle = haze;
    ctx.fillRect(0, 0, w, h);

    // 确定性伪随机，保证建筑轮廓美观自然
    let seed = 0x2f6e2b1;
    const rand = () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 0) / 4294967296;
    };

    // 远层剪影摩天楼（更暗更朦胧，形成景深）
    let x = 0;
    while (x < w) {
      const bw = 16 + Math.floor(rand() * 28);
      const bh = 48 + Math.floor(rand() * 108);
      const by = h - bh;
      ctx.fillStyle = 'rgba(13, 14, 40, 0.85)';
      ctx.fillRect(x, by, bw - 2, bh);
      // 极淡的远楼顶灯
      if (rand() > 0.55) {
        const ledCol = rand() > 0.5 ? 'rgba(56, 242, 255, 0.45)' : 'rgba(232, 69, 255, 0.45)';
        ctx.fillStyle = ledCol;
        ctx.fillRect(x + 2, by + 2, bw - 6, 2);
      }
      x += bw + Math.floor(rand() * 6);
    }

    // 近层剪影摩天楼 + 柔和虚化窗火 & 霓虹广告牌微光
    const winColors = [
      'rgba(103, 232, 249, 0.65)',
      'rgba(240, 171, 252, 0.58)',
      'rgba(253, 224, 150, 0.52)',
      'rgba(147, 197, 253, 0.56)'
    ];
    x = 4;
    while (x < w) {
      const bw = 20 + Math.floor(rand() * 34);
      const bh = 36 + Math.floor(rand() * 94);
      const by = h - bh;
      ctx.fillStyle = 'rgba(7, 9, 24, 0.94)';
      ctx.fillRect(x, by, bw - 2, bh);

      // 细微发光窗格
      for (let wy = by + 8; wy < h - 10; wy += 7) {
        for (let wx = x + 4; wx < x + bw - 6; wx += 6) {
          if (rand() > 0.62) {
            ctx.fillStyle = winColors[Math.floor(rand() * winColors.length)];
            ctx.fillRect(wx, wy, 3, 3);
          }
        }
      }

      // 柔和霓虹广告牌微光（带径向晕染，模拟长焦景深 Bokeh）
      if (rand() > 0.48) {
        const isCyan = rand() > 0.48;
        const bx = x + bw * 0.5;
        const bby = by + 14 + rand() * Math.max(12, bh * 0.45);
        const br = 12 + rand() * 16;
        const rg = ctx.createRadialGradient(bx, bby, 1, bx, bby, br);
        if (isCyan) {
          rg.addColorStop(0, 'rgba(34, 243, 255, 0.55)');
          rg.addColorStop(0.45, 'rgba(14, 165, 233, 0.20)');
          rg.addColorStop(1, 'rgba(14, 165, 233, 0)');
        } else {
          rg.addColorStop(0, 'rgba(244, 114, 182, 0.55)');
          rg.addColorStop(0.45, 'rgba(192, 38, 211, 0.20)');
          rg.addColorStop(1, 'rgba(192, 38, 211, 0)');
        }
        ctx.fillStyle = rg;
        ctx.beginPath();
        ctx.arc(bx, bby, br, 0, Math.PI * 2);
        ctx.fill();
      }
      x += bw + Math.floor(rand() * 10);
    }

    // 散景虚化霓虹光斑（Bokeh 氛围光球）
    for (let i = 0; i < 42; i++) {
      const bx = rand() * w;
      const by = h * 0.44 + rand() * (h * 0.50);
      const br = 5 + rand() * 14;
      const palette = [
        ['rgba(56, 242, 255, 0.34)', 'rgba(56, 242, 255, 0)'],
        ['rgba(232, 69, 255, 0.30)', 'rgba(232, 69, 255, 0)'],
        ['rgba(167, 139, 250, 0.28)', 'rgba(167, 139, 250, 0)'],
        ['rgba(251, 191, 36, 0.24)', 'rgba(251, 191, 36, 0)']
      ];
      const pal = palette[i % palette.length];
      const bg2 = ctx.createRadialGradient(bx, by, 1, bx, by, br);
      bg2.addColorStop(0, pal[0]);
      bg2.addColorStop(0.6, pal[0].replace(/0\.\d+\)/, '0.10)'));
      bg2.addColorStop(1, pal[1]);
      ctx.fillStyle = bg2;
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  function makeTableVignetteTexture() {
    const THREE = window.THREE;
    const size = 512;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(size / 2, size / 2, size * 0.06, size / 2, size / 2, size * 0.5);
    g.addColorStop(0.0, 'rgba(3, 10, 32, 0.0)');
    g.addColorStop(0.28, 'rgba(3, 10, 32, 0.14)');
    g.addColorStop(0.60, 'rgba(3, 10, 32, 0.58)');
    g.addColorStop(1.0, 'rgba(3, 10, 32, 0.90)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  function makeBrushedMetalBump() {
    const THREE = window.THREE;
    const w = 256, h = 256;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y++) {
      const v = 112 + Math.floor(Math.random() * 32);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(0, y, w, 1);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 3);
    return tex;
  }

  function makeGoldDustTexture() {
    const THREE = window.THREE;
    const size = 64;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255, 255, 255, 1)');
    g.addColorStop(0.35, 'rgba(210, 235, 255, 0.50)');
    g.addColorStop(1, 'rgba(180, 220, 255, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  function makeWalnutTexture() {
    const THREE = window.THREE;
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#3a2114';
    ctx.fillRect(0, 0, 512, 256);

    for (let y = 0; y < 256; y += 2) {
      const band = Math.sin(y * 0.13) * 18 + Math.sin(y * 0.29) * 10 + Math.cos(y * 0.05) * 9;
      const r = clamp(76 + band, 34, 122);
      const g = clamp(42 + band * 0.55, 16, 70);
      const b = clamp(24 + band * 0.34, 8, 40);
      ctx.fillStyle = `rgb(${r | 0},${g | 0},${b | 0})`;
      ctx.fillRect(0, y, 512, 2);
    }

    ctx.lineWidth = 2;
    for (let k = 0; k < 24; k++) {
      const baseY = (k / 24) * 256;
      ctx.strokeStyle = k % 3 === 0 ? 'rgba(150, 92, 52, 0.26)' : 'rgba(28, 12, 5, 0.4)';
      ctx.beginPath();
      for (let x = 0; x <= 512; x += 16) {
        const y = baseY + Math.sin(x * 0.018 + k * 1.1) * 7;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(6, 1);
    tex.anisotropy = 4;
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  function makeDieFaceTextures(face) {
    const THREE = window.THREE;
    const size = 512;
    const cColor = document.createElement('canvas');
    cColor.width = size;
    cColor.height = size;
    const g = cColor.getContext('2d');

    const baseGrad = g.createRadialGradient(size * 0.42, size * 0.38, size * 0.08, size * 0.5, size * 0.5, size * 0.76);
    baseGrad.addColorStop(0, '#ffffff');
    baseGrad.addColorStop(0.68, '#fbfaf7');
    baseGrad.addColorStop(1, '#efede8');
    g.fillStyle = baseGrad;
    g.fillRect(0, 0, size, size);

    g.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    g.lineWidth = 10;
    roundRectPath(g, 18, 18, size - 36, size - 36, 54);
    g.stroke();

    g.strokeStyle = 'rgba(60, 64, 76, 0.12)';
    g.lineWidth = 6;
    roundRectPath(g, 6, 6, size - 12, size - 12, 60);
    g.stroke();

    const isOne = face === 1;
    const r = isOne ? size * 0.175 : size * 0.104;
    const pips = PIP_MAP[face] || PIP_MAP[1];

    pips.forEach(([px, py]) => {
      const cx = px * size;
      const cy = py * size;
      const rim = g.createRadialGradient(cx, cy, r * 0.94, cx, cy, r * 1.08);
      rim.addColorStop(0, 'rgba(24, 32, 52, 0.10)');
      rim.addColorStop(1, 'rgba(24, 32, 52, 0)');
      g.fillStyle = rim;
      g.beginPath();
      g.arc(cx, cy, r * 1.08, 0, Math.PI * 2);
      g.fill();

      const pg = g.createRadialGradient(cx + r * 0.14, cy + r * 0.16, r * 0.08, cx, cy, r);
      if (isOne) {
        pg.addColorStop(0, '#D02018');
        pg.addColorStop(0.65, '#B01610');
        pg.addColorStop(1, '#7A0B05');
      } else {
        pg.addColorStop(0, '#0D1E45');
        pg.addColorStop(0.65, '#0B1A3D');
        pg.addColorStop(1, '#050D22');
      }
      g.fillStyle = pg;
      g.beginPath();
      g.arc(cx, cy, r, 0, Math.PI * 2);
      g.fill();

      g.strokeStyle = 'rgba(0, 0, 0, 0.32)';
      g.lineWidth = 4;
      g.beginPath();
      g.arc(cx, cy, r * 0.94, Math.PI * 0.95, Math.PI * 1.65);
      g.stroke();
    });

    const nSize = 256;
    const cNorm = document.createElement('canvas');
    cNorm.width = nSize;
    cNorm.height = nSize;
    const nCtx = cNorm.getContext('2d');
    const img = nCtx.createImageData(nSize, nSize);
    const data = img.data;
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 128;
      data[i + 1] = 128;
      data[i + 2] = 255;
      data[i + 3] = 255;
    }
    const rN = (isOne ? 0.175 : 0.104) * nSize * 1.34;
    const rNCeil = Math.ceil(rN);
    pips.forEach(([px, py]) => {
      const cx = px * nSize;
      const cy = py * nSize;
      const x0 = Math.max(0, Math.floor(cx - rNCeil));
      const x1 = Math.min(nSize - 1, Math.ceil(cx + rNCeil));
      const y0 = Math.max(0, Math.floor(cy - rNCeil));
      const y1 = Math.min(nSize - 1, Math.ceil(cy + rNCeil));
      for (let y = y0; y <= y1; y++) {
        const dy = y - cy;
        for (let x = x0; x <= x1; x++) {
          const dx = x - cx;
          const d = Math.hypot(dx, dy);
          const t = d / rN;
          if (t > 0.001 && t < 1) {
            const sinT = 0.68 * Math.sin(Math.PI * t);
            const cosT = Math.sqrt(Math.max(0.05, 1 - sinT * sinT));
            const ux = dx / d;
            const uy = dy / d;
            const nx = -ux * sinT;
            const ny = uy * sinT;
            const nz = cosT;
            const idx = (y * nSize + x) * 4;
            data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
            data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
            data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
            data[idx + 3] = 255;
          }
        }
      }
    });
    nCtx.putImageData(img, 0, 0);

    const map = new THREE.CanvasTexture(cColor);
    map.encoding = THREE.sRGBEncoding;
    map.anisotropy = 4;
    const normalMap = new THREE.CanvasTexture(cNorm);
    normalMap.anisotropy = 4;
    return { map, normalMap };
  }

  function makeShadowDiscTexture(opacity) {
    const THREE = window.THREE;
    const size = 256;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(size / 2, size / 2, size * 0.08, size / 2, size / 2, size * 0.49);
    g.addColorStop(0, `rgba(2, 7, 18, ${opacity})`);
    g.addColorStop(0.5, `rgba(2, 7, 18, ${(opacity * 0.46).toFixed(3)})`);
    g.addColorStop(1, 'rgba(2, 7, 18, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    return new THREE.CanvasTexture(c);
  }

  // 柔和落点香槟金对准光斑贴图
  function makeAimReticleTexture() {
    const THREE = window.THREE;
    const size = 256;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');

    // 柔和外光晕
    const rad = ctx.createRadialGradient(size / 2, size / 2, size * 0.08, size / 2, size / 2, size * 0.48);
    rad.addColorStop(0, 'rgba(242, 220, 166, 0.36)');
    rad.addColorStop(0.55, 'rgba(240, 200, 117, 0.14)');
    rad.addColorStop(1, 'rgba(240, 200, 117, 0)');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, size, size);

    // 与圆角骰子底面同比例的香槟金细线投影框
    ctx.strokeStyle = 'rgba(242, 220, 166, 0.88)';
    ctx.lineWidth = 4.5;
    roundRectPath(ctx, 42, 42, size - 84, size - 84, 32);
    ctx.stroke();

    // 细微中心十字准星
    ctx.strokeStyle = 'rgba(255, 246, 214, 0.72)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(size / 2 - 14, size / 2);
    ctx.lineTo(size / 2 + 14, size / 2);
    ctx.moveTo(size / 2, size / 2 - 14);
    ctx.lineTo(size / 2, size / 2 + 14);
    ctx.stroke();

    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  function buildStudioEnvironment(renderer) {
    const THREE = window.THREE;
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x12102c);

    const addStrip = (w, h, r, g, b, pos, lookAt) => {
      const col = new THREE.Color();
      col.setRGB(r, g, b);
      const mat = new THREE.MeshBasicMaterial({ color: col });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.lookAt(lookAt[0], lookAt[1], lookAt[2]);
      envScene.add(mesh);
    };

    // 底部暗紫青反光 + 顶部纯净暖白主柔光箱 + 左右冷青/粉紫赛博霓虹轮廓灯带
    addStrip(26, 26, 0.06, 0.08, 0.22, [0, -10, 0], [0, 0, 0]);
    addStrip(13, 2.4, 9.6, 9.2, 8.8, [-4.8, 11.2, 2.6], [0, 0.8, 0]);
    addStrip(2.6, 13, 9.8, 8.6, 7.6, [-10.8, 4.4, 4.8], [0, 1.2, 0]);
    addStrip(11, 2.4, 1.4, 7.6, 9.8, [7.2, 7.4, -7.8], [0, 1.2, 0]);
    addStrip(9.5, 2.2, 8.2, 1.8, 7.8, [-6.5, 5.2, -9.2], [0, 1.2, 0]);
    addStrip(18, 14, 0.08, 0.16, 0.34, [9.2, 2.4, 2.2], [0, 1.2, 0]);

    const rt = pmrem.fromScene(envScene, 0.018);
    pmrem.dispose();
    return rt.texture;
  }

  class StackScene3D {
    constructor(mountEl, onProgress, onLost) {
      const THREE = window.THREE;
      this.mountEl = mountEl;
      this.onProgress = onProgress || (() => {});
      this.onLost = onLost || null;
      this.time = 0;

      // 环绕相机状态（默认 ~32° 微俯角，支持右键/双指旋转、90° 快捷切换、随塔升高平滑爬升）
      this.orbitYaw = 0.32;
      this.targetOrbitYaw = 0.32;
      this.orbitPitch = 0.56;
      this.targetOrbitPitch = 0.56;
      this.orbitDist = 6.2;
      this.targetOrbitDist = 6.2;
      this.camLookY = 0.9;
      this.targetCamLookY = 0.9;
      this.isOverviewMode = false;
      this._savedGameCamera = null;

      // 悬空瞄准与手抖状态
      this.aimX = 0;
      this.aimZ = 0;
      this.aimAnchorX = 0;
      this.aimAnchorZ = 0;
      this.hoverYaw = 0;
      this.hoverBaseY = DIE_HALF + DROP_GAP;
      this.hoverTargetSurfaceY = 0;
      this.hoverLevel = 1;
      this.hoverVisible = false;
      this.isRemoteHover = false;
      this.remoteHoverPos = new THREE.Vector3();
      this.remoteHoverQuat = new THREE.Quaternion();
      this.hoverBaseQuat = new THREE.Quaternion();
      this.hoverCurPos = new THREE.Vector3(0, DIE_HALF + DROP_GAP, 0);
      this.hoverPrevPos = new THREE.Vector3(0, DIE_HALF + DROP_GAP, 0);
      this.hoverCurQuat = new THREE.Quaternion();
      this.hoverHandVel = new THREE.Vector3();

      this.dynamicMeshes = []; // { id, mesh, shadow, entry, netTargetPos?, netTargetQuat? }
      this.remoteRenderMode = false;
      this._materialCache = new Map();

      this.renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance'
      });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.outputEncoding = THREE.sRGBEncoding;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.02;
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.VSMShadowMap;
      this.renderer.setClearColor(0x090b22, 1);

      this.mountEl.innerHTML = '';
      this.mountEl.appendChild(this.renderer.domElement);

      this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        if (this.onLost) this.onLost(new Error('WebGL 上下文已丢失'));
      }, false);

      this.onProgress(40);

      this.scene = new THREE.Scene();
      this.scene.background = makeStudioBackdropTexture();
      this.scene.fog = new THREE.FogExp2(0x090b22, 0.017);
      this.scene.environment = buildStudioEnvironment(this.renderer);

      this.camera = new THREE.PerspectiveCamera(35, 1, 0.1, 120);

      this.goldMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(0xe6be68).convertSRGBToLinear(),
        metalness: 0.62,
        roughness: 0.28,
        emissive: new THREE.Color(0x3a2506).convertSRGBToLinear(),
        emissiveIntensity: 0.32,
        bumpMap: makeBrushedMetalBump(),
        bumpScale: 0.008,
        envMapIntensity: 1.1
      });

      this.buildLights();
      this.buildNeonSkyline();
      this.buildGoldDust();
      this.buildTable();
      this.onProgress(75);
      this.prepareDiceSharedAssets();
      this.buildAimGuide();
      this.buildBasePad();
      this.resize();
      this.onProgress(100);
    }

    buildLights() {
      const THREE = window.THREE;
      // 迷幻霓虹夜景光照：深紫蓝环境光 + 暖调侧主光 + 冷青蓝逆光 + 粉紫辅轮廓光
      const amb = new THREE.AmbientLight(0x3a2e6e, 0.52);
      this.ambientLight = amb;
      this.scene.add(amb);

      const hemi = new THREE.HemisphereLight(0x88d8ff, 0x3b1558, 0.48);
      this.hemiLight = hemi;
      this.scene.add(hemi);

      // 暖调侧主光（凸显 19 种骰子本色与立体明暗，绝不发黑）
      const key = new THREE.DirectionalLight(0xffe9cf, 2.35);
      key.position.set(-8.8, 7.6, 4.2);
      key.castShadow = true;
      key.shadow.mapSize.set(2048, 2048);
      key.shadow.camera.near = 1.5;
      key.shadow.camera.far = 56;
      const sc = 6.2;
      key.shadow.camera.left = -sc;
      key.shadow.camera.right = sc;
      key.shadow.camera.top = sc;
      key.shadow.camera.bottom = -sc;
      key.shadow.bias = -0.0004;
      key.shadow.normalBias = 0.025;
      key.shadow.radius = 4;
      key.shadow.blurSamples = 16;
      this.keyLight = key;
      this.keyLightTarget = key.target;
      this.scene.add(key);
      this.scene.add(key.target);

      // 顶部柔和补光，确保塔顶朝上点数清晰锐利
      const spot = new THREE.SpotLight(0xf5f0ff, 0.24, 42, Math.PI / 4.0, 0.82, 1.35);
      spot.position.set(-4.2, 12.8, 3.0);
      spot.target.position.set(0, 0.6, 0);
      this.spotLight = spot;
      this.scene.add(spot);
      this.scene.add(spot.target);

      // 冷调青蓝逆光（勾勒骰子倒角与点数凹槽边缘的赛博霓虹高光轮廓）
      const rim = new THREE.DirectionalLight(0x38e8ff, 1.05);
      rim.position.set(6.5, 5.4, -6.2);
      this.rimLight = rim;
      this.scene.add(rim);

      // 柔和粉紫侧逆光（与青蓝交织出冷暖赛博层次）
      const magRim = new THREE.DirectionalLight(0xe845ff, 0.55);
      magRim.position.set(-5.8, 3.8, -6.8);
      this.magentaRimLight = magRim;
      this.scene.add(magRim);
    }

    buildNeonSkyline() {
      const THREE = window.THREE;
      // 360° 轻量级虚化霓虹都市天际线圆柱环（单 Draw Call，稳 60 帧）
      const skyTex = makeCyberSkylineTexture();
      this._neonSkylineMat = new THREE.MeshBasicMaterial({
        map: skyTex,
        transparent: true,
        opacity: 0.92,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false
      });
      const cylGeo = new THREE.CylinderGeometry(42, 42, 24, 40, 1, true);
      this._neonSkylineMesh = new THREE.Mesh(cylGeo, this._neonSkylineMat);
      this._neonSkylineMesh.position.y = 4.2;
      this._neonSkylineMesh.renderOrder = -6;
      this.scene.add(this._neonSkylineMesh);
    }

    buildGoldDust() {
      const THREE = window.THREE;
      // 空气中极微弱的赛博霓虹微光尘埃（青蓝 / 粉紫 / 淡薰衣草）
      const count = 42;
      const positions = new Float32Array(count * 3);
      const colors = new Float32Array(count * 3);
      const dustPal = [
        [0.22, 0.92, 1.0],
        [0.95, 0.42, 0.92],
        [0.76, 0.72, 1.0]
      ];
      this.dustMeta = [];
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const r = 1.4 + Math.random() * 4.6;
        const x = Math.cos(angle) * r;
        const y = 0.5 + Math.random() * 8.5;
        const z = Math.sin(angle) * r;
        positions[i * 3] = x;
        positions[i * 3 + 1] = y;
        positions[i * 3 + 2] = z;
        const dc = dustPal[i % dustPal.length];
        colors[i * 3] = dc[0];
        colors[i * 3 + 1] = dc[1];
        colors[i * 3 + 2] = dc[2];
        this.dustMeta.push({
          bx: x, by: y, bz: z,
          phase: Math.random() * Math.PI * 2,
          speed: 0.28 + Math.random() * 0.35,
          amp: 0.14 + Math.random() * 0.24
        });
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const mat = new THREE.PointsMaterial({
        map: makeGoldDustTexture(),
        vertexColors: true,
        size: 0.17,
        transparent: true,
        opacity: 0.34,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      this.goldDust = new THREE.Points(geo, mat);
      this.scene.add(this.goldDust);
    }

    buildTable() {
      const THREE = window.THREE;
      // 科技感暗色黑曜石/金属发光圆台（带未来感刻度线、微弱彩色反光与柔和阴影）
      const { map: pedMap, emissiveMap: pedEmissive } = makeCyberPedestalTextures();
      const tableMat = new THREE.MeshPhysicalMaterial({
        map: pedMap,
        emissive: new THREE.Color(0xffffff),
        emissiveMap: pedEmissive,
        emissiveIntensity: 0.85,
        roughness: 0.24,
        metalness: 0.42,
        clearcoat: 0.65,
        clearcoatRoughness: 0.14,
        envMapIntensity: 1.35
      });
      const tableMesh = new THREE.Mesh(new THREE.CircleGeometry(10.5, 72), tableMat);
      tableMesh.rotation.x = -Math.PI / 2;
      tableMesh.position.y = 0;
      tableMesh.receiveShadow = true;
      this.scene.add(tableMesh);

      const vignetteMat = new THREE.MeshBasicMaterial({
        map: makeTableVignetteTexture(),
        transparent: true,
        opacity: 0.72,
        depthWrite: false
      });
      const vignetteMesh = new THREE.Mesh(new THREE.CircleGeometry(10.5, 72), vignetteMat);
      vignetteMesh.rotation.x = -Math.PI / 2;
      vignetteMesh.position.y = 0.002;
      this.scene.add(vignetteMesh);

      // 深色黑曜石金属外边框（取代原胡桃木桌沿）
      const obsidianRimMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0x11172a).convertSRGBToLinear(),
        roughness: 0.26,
        metalness: 0.78,
        clearcoat: 0.85,
        clearcoatRoughness: 0.12,
        envMapIntensity: 1.25
      });
      const rimMesh = new THREE.Mesh(new THREE.TorusGeometry(10.72, 0.38, 20, 96), obsidianRimMat);
      rimMesh.rotation.x = Math.PI / 2;
      rimMesh.position.y = 0.04;
      rimMesh.receiveShadow = true;
      this.scene.add(rimMesh);

      // 边缘呼吸霓虹 LED 灯带（外圈青蓝 Cyan + 内圈粉紫 Magenta）
      this._neonCyanLedMat = new THREE.MeshBasicMaterial({
        color: 0x22f3ff,
        transparent: true,
        opacity: 0.92
      });
      const cyanLedRing = new THREE.Mesh(new THREE.TorusGeometry(10.42, 0.062, 12, 96), this._neonCyanLedMat);
      cyanLedRing.rotation.x = Math.PI / 2;
      cyanLedRing.position.y = 0.08;
      this.scene.add(cyanLedRing);

      this._neonMagLedMat = new THREE.MeshBasicMaterial({
        color: 0xe845ff,
        transparent: true,
        opacity: 0.76
      });
      const magLedRing = new THREE.Mesh(new THREE.TorusGeometry(10.18, 0.036, 12, 96), this._neonMagLedMat);
      magLedRing.rotation.x = Math.PI / 2;
      magLedRing.position.y = 0.04;
      this.scene.add(magLedRing);
    }

    // 圆台中央霓虹青蓝/粉紫落点基准光环，烘托未来露台叠塔仪式感
    buildBasePad() {
      const THREE = window.THREE;
      this._basePadInnerMat = new THREE.MeshBasicMaterial({
        color: 0x22f3ff,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.84, 0.89, 64), this._basePadInnerMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.005;
      this.scene.add(ring);

      this._basePadOuterMat = new THREE.MeshBasicMaterial({
        color: 0xe845ff,
        transparent: true,
        opacity: 0.26,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const outerRing = new THREE.Mesh(new THREE.RingGeometry(1.54, 1.575, 64), this._basePadOuterMat);
      outerRing.rotation.x = -Math.PI / 2;
      outerRing.position.y = 0.005;
      this.scene.add(outerRing);
    }

    prepareDiceSharedAssets() {
      const THREE = window.THREE;
      this.dieGeom = applyDiePipDents(createRoundedBoxGeometry(DIE_SIZE, DIE_SIZE, DIE_SIZE, 0.175, 32), DIE_SIZE);
      const { redGeo, blueGeo } = createDiePipGeometries(DIE_SIZE, 0.175);
      this.redPipGeo = redGeo;
      this.bluePipGeo = blueGeo;
      this.faceOrder = [3, 4, 1, 6, 2, 5];
      this.faceTextures = this.faceOrder.map((f) => makeDieFaceTextures(f));
      this.dieShadowTex = makeShadowDiscTexture(0.76);
      this.diceRoot = new THREE.Group();
      this.scene.add(this.diceRoot);
    }

    _getMysteryBoxTex() {
      if (this._mysteryBoxTex) return this._mysteryBoxTex;
      const THREE = window.THREE;
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 256;
      const g = c.getContext('2d');
      const grad = g.createLinearGradient(0, 0, 256, 256);
      grad.addColorStop(0, '#7c3aed');
      grad.addColorStop(0.5, '#ec4899');
      grad.addColorStop(1, '#3b82f6');
      g.fillStyle = grad;
      g.fillRect(0, 0, 256, 256);
      // 礼盒金色丝带十字
      g.fillStyle = 'rgba(253, 224, 71, 0.35)';
      g.fillRect(114, 0, 28, 256);
      g.fillRect(0, 114, 256, 28);
      // 居中高亮 "?"
      g.font = '900 148px sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.lineWidth = 10;
      g.strokeStyle = 'rgba(24, 12, 54, 0.85)';
      g.strokeText('?', 128, 138);
      g.fillStyle = '#fef08a';
      g.fillText('?', 128, 138);
      const tex = new THREE.CanvasTexture(c);
      tex.encoding = THREE.sRGBEncoding;
      this._mysteryBoxTex = tex;
      return tex;
    }

    _getGlassCrackTex() {
      if (this._glassCrackTex) return this._glassCrackTex;
      const THREE = window.THREE;
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 256;
      const g = c.getContext('2d');
      g.fillStyle = '#dff6ff';
      g.fillRect(0, 0, 256, 256);
      // 蜘蛛网裂纹
      g.strokeStyle = 'rgba(255, 255, 255, 0.96)';
      g.lineWidth = 3;
      const cx = 128, cy = 128;
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2 + 0.15;
        g.beginPath();
        g.moveTo(cx, cy);
        const mx = cx + Math.cos(a) * 62 + (i % 2 ? 10 : -10);
        const my = cy + Math.sin(a) * 62 + (i % 2 ? -8 : 8);
        g.lineTo(mx, my);
        g.lineTo(cx + Math.cos(a) * 124, cy + Math.sin(a) * 124);
        g.stroke();
      }
      g.lineWidth = 2;
      g.strokeStyle = 'rgba(180, 230, 255, 0.85)';
      for (const rad of [34, 68, 100]) {
        g.beginPath();
        g.arc(cx, cy, rad, 0, Math.PI * 2);
        g.stroke();
      }
      const tex = new THREE.CanvasTexture(c);
      tex.encoding = THREE.sRGBEncoding;
      this._glassCrackTex = tex;
      return tex;
    }

    _getSplitWoodMetalTex() {
      if (this._splitWoodMetalTex) return this._splitWoodMetalTex;
      const THREE = window.THREE;
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 256;
      const g = c.getContext('2d');
      // 左半边(-X)：浅色暖木纹
      const woodGrad = g.createLinearGradient(0, 0, 128, 256);
      woodGrad.addColorStop(0, '#e3c396');
      woodGrad.addColorStop(0.5, '#d4ab74');
      woodGrad.addColorStop(1, '#c79a61');
      g.fillStyle = woodGrad;
      g.fillRect(0, 0, 128, 256);
      g.strokeStyle = 'rgba(130, 82, 34, 0.18)';
      g.lineWidth = 2;
      for (let x = 14; x < 124; x += 18) {
        g.beginPath();
        g.moveTo(x, 0);
        g.bezierCurveTo(x + 4, 85, x - 4, 170, x + 2, 256);
        g.stroke();
      }
      // 右半边(+X)：暗黑拉丝金属
      const metGrad = g.createLinearGradient(128, 0, 256, 256);
      metGrad.addColorStop(0, '#3a4556');
      metGrad.addColorStop(0.5, '#222a36');
      metGrad.addColorStop(1, '#191f2a');
      g.fillStyle = metGrad;
      g.fillRect(128, 0, 128, 256);
      // 中缝香槟金细线，一眼分清轻重两侧
      g.fillStyle = '#e6c278';
      g.fillRect(126, 0, 4, 256);
      const tex = new THREE.CanvasTexture(c);
      tex.encoding = THREE.sRGBEncoding;
      this._splitWoodMetalTex = tex;
      return tex;
    }

    getMaterialSetForConfig(cfg) {
      const THREE = window.THREE;
      const id = cfg.id || 'normal';
      if (this._materialCache.has(id)) {
        return this._materialCache.get(id);
      }
      const ap = cfg.appearance || {};
      const splitTex = ap.splitWoodMetal ? this._getSplitWoodMetalTex() : null;
      const mysteryTex = ap.mysteryBox ? this._getMysteryBoxTex() : null;
      const bodyMats = this.faceTextures.map(({ map, normalMap }, faceIdx) => {
        // BoxGeometry 面顺序: 0:+X(右/重金属), 1:-X(左/轻木), 2:+Y, 3:-Y, 4:+Z, 5:-Z
        let faceColor = ap.bodyColor != null ? ap.bodyColor : 0xf8f6f2;
        let faceMap = map;
        let faceMetal = ap.metalness != null ? ap.metalness : 0.0;
        let faceRough = ap.roughness != null ? ap.roughness : 0.11;
        if (ap.mysteryBox) {
          faceColor = 0xffffff;
          faceMap = mysteryTex;
        } else if (ap.dualTone && faceIdx % 2 === 1 && ap.bodyColor2 != null) {
          faceColor = ap.bodyColor2;
        } else if (ap.splitWoodMetal) {
          if (faceIdx === 0) {
            faceColor = ap.metalHalfColor != null ? ap.metalHalfColor : 0x2c3442;
            faceMetal = 0.88;
            faceRough = 0.24;
          } else if (faceIdx === 1) {
            faceColor = ap.bodyColor != null ? ap.bodyColor : 0xd8b384;
            faceMetal = 0.04;
            faceRough = 0.56;
          } else {
            faceColor = 0xffffff;
            faceMap = splitTex;
          }
        }
        return new THREE.MeshPhysicalMaterial({
          map: faceMap,
          color: new THREE.Color(faceColor).convertSRGBToLinear(),
          normalMap,
          normalScale: new THREE.Vector2(0.65, 0.65),
          roughness: faceRough,
          metalness: faceMetal,
          clearcoat: ap.clearcoat != null ? ap.clearcoat : 1.0,
          clearcoatRoughness: ap.clearcoatRoughness != null ? ap.clearcoatRoughness : 0.03,
          ior: ap.ior != null ? ap.ior : 1.56,
          sheen: new THREE.Color(ap.sheenColor != null ? ap.sheenColor : 0xffffff).multiplyScalar(ap.sheenStrength != null ? ap.sheenStrength : 0.18),
          emissive: new THREE.Color(ap.emissive != null ? ap.emissive : 0x000000).convertSRGBToLinear(),
          emissiveIntensity: ap.emissiveIntensity != null ? ap.emissiveIntensity : 0.0,
          envMapIntensity: ap.envMapIntensity != null ? ap.envMapIntensity : 1.25,
          transparent: !!ap.transparent,
          opacity: ap.opacity != null ? ap.opacity : 1.0
        });
      });

      const bluePipMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(ap.pipColor != null ? ap.pipColor : 0x0b1a3d).convertSRGBToLinear(),
        vertexColors: true,
        metalness: 0.0,
        roughness: 0.42,
        clearcoat: 0.0,
        envMapIntensity: 0.1,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1
      });

      const redPipMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(ap.onePipColor != null ? ap.onePipColor : 0xc81d15).convertSRGBToLinear(),
        vertexColors: true,
        metalness: 0.0,
        roughness: 0.38,
        clearcoat: 0.0,
        envMapIntensity: 0.1,
        emissive: new THREE.Color(0x4a0402).convertSRGBToLinear(),
        emissiveIntensity: ap.onePipColor === 0xc81d15 || ap.onePipColor == null ? 0.06 : 0.02,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1
      });

      const set = { bodyMats, bluePipMat, redPipMat };
      this._materialCache.set(id, set);
      return set;
    }

    createDieMesh(cfg) {
      const THREE = window.THREE;
      const safeCfg = cfg || window.DiceConfigRegistry.getDiceConfig('normal');
      const mats = this.getMaterialSetForConfig(safeCfg);
      const apx = safeCfg.appearance || {};
      let bodyMats = mats.bodyMats;
      if (apx.dynamicGlow || apx.lavaGlow || apx.glassCracks) {
        bodyMats = mats.bodyMats.map((m) => m.clone());
      }
      const mesh = new THREE.Mesh(this.dieGeom, bodyMats);
      const baseScale = safeCfg.scale || 1.0;
      mesh.userData.baseScale = baseScale;
      if (baseScale !== 1.0) {
        mesh.scale.setScalar(baseScale);
      }
      if (apx.dynamicGlow) {
        mesh.userData.glowMats = bodyMats;
        if (!this._glowMeshes) this._glowMeshes = [];
        this._glowMeshes.push(mesh);
      }
      if (apx.lavaGlow) {
        mesh.userData.lavaMats = bodyMats;
        mesh.userData.lavaCoolProgress = 0; // 0 = 红热岩浆, 1 = 黑曜石
      }
      if (apx.glassCracks) {
        mesh.userData.glassMats = bodyMats;
      }
      if (apx.bombLight) {
        if (!this._bombLedGeo) this._bombLedGeo = new THREE.SphereGeometry(0.11, 14, 14);
        const ledMat = new THREE.MeshBasicMaterial({ color: 0xff2222 });
        const led = new THREE.Mesh(this._bombLedGeo, ledMat);
        led.position.set(0, 0.50, 0);
        mesh.add(led);
        mesh.userData.bombLedMat = ledMat;
      }
      if (apx.motorArc) {
        if (!this._motorArcGeo) this._motorArcGeo = new THREE.TorusGeometry(0.51, 0.022, 8, 28);
        const arcMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.72 });
        const arc = new THREE.Mesh(this._motorArcGeo, arcMat);
        arc.rotation.x = Math.PI / 2;
        mesh.add(arc);
        mesh.userData.motorArcMat = arcMat;
      }
      if (apx.rings) {
        if (!this._ringGeo) this._ringGeo = new THREE.TorusGeometry(0.5, 0.02, 8, 28);
        if (!this._ringMat) {
          this._ringMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(apx.ringColor || 0xd9b45a).convertSRGBToLinear(), metalness: 1.0, roughness: 0.25 });
        }
        for (const ry of [-0.41, 0.41]) {
          const ring = new THREE.Mesh(this._ringGeo, this._ringMat);
          ring.rotation.x = Math.PI / 2;
          ring.position.y = ry;
          mesh.add(ring);
        }
      }
      if (apx.gyroRing) {
        if (!this._gyroRingGeo) this._gyroRingGeo = new THREE.TorusGeometry(0.56, 0.028, 10, 32);
        if (!this._gyroRingMat) {
          this._gyroRingMat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(apx.ringColor || 0x38f2ff).convertSRGBToLinear(),
            emissive: new THREE.Color(0x00d8ff).convertSRGBToLinear(),
            emissiveIntensity: 0.9,
            metalness: 0.85,
            roughness: 0.18
          });
        }
        const gRing = new THREE.Mesh(this._gyroRingGeo, this._gyroRingMat);
        gRing.rotation.x = Math.PI / 2;
        mesh.add(gRing);
        if (!this._gyroRings) this._gyroRings = [];
        this._gyroRings.push(gRing);
      }
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      const bluePips = new THREE.Mesh(this.bluePipGeo, mats.bluePipMat);
      bluePips.castShadow = false;
      bluePips.receiveShadow = true;
      mesh.add(bluePips);

      const redPip = new THREE.Mesh(this.redPipGeo, mats.redPipMat);
      redPip.castShadow = false;
      redPip.receiveShadow = true;
      mesh.add(redPip);

      return mesh;
    }

    buildAimGuide() {
      const THREE = window.THREE;
      this.aimGroup = new THREE.Group();
      this.aimGroup.visible = false;
      this.scene.add(this.aimGroup);

      // 实时落点射线检测器（向下检测最高接触面：底座或已落骰子顶面）
      this.aimRaycaster = new THREE.Raycaster();
      this._rayOrigin = new THREE.Vector3();
      this._rayDown = new THREE.Vector3(0, -1, 0);
      this._aimColorGold = new THREE.Color(0xf2dca6);
      this._aimColorGreen = new THREE.Color(0x4ade80);

      // 与骰子底面等大的半透明高亮落点投影框（含清晰边框）
      this.aimBoxGroup = new THREE.Group();
      this.aimGroup.add(this.aimBoxGroup);

      this.aimBoxFillMat = new THREE.MeshBasicMaterial({
        color: 0xf2dca6,
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2
      });
      const fillMesh = new THREE.Mesh(new THREE.PlaneGeometry(DIE_SIZE, DIE_SIZE), this.aimBoxFillMat);
      fillMesh.rotation.x = -Math.PI / 2;
      this.aimBoxGroup.add(fillMesh);

      const h = DIE_HALF;
      const borderPts = [
        new THREE.Vector3(-h, 0.002, -h),
        new THREE.Vector3(h, 0.002, -h),
        new THREE.Vector3(h, 0.002, h),
        new THREE.Vector3(-h, 0.002, h)
      ];
      const borderGeo = new THREE.BufferGeometry().setFromPoints(borderPts);
      this.aimBoxBorderMat = new THREE.LineBasicMaterial({
        color: 0xf2dca6,
        transparent: true,
        opacity: 0.92,
        depthWrite: false
      });
      this.aimBoxBorder = new THREE.LineLoop(borderGeo, this.aimBoxBorderMat);
      this.aimBoxGroup.add(this.aimBoxBorder);

      // 柔和的投影暗影斑，增强悬空高度感知
      this.aimShadowMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(DIE_SIZE * 1.32, DIE_SIZE * 1.32),
        new THREE.MeshBasicMaterial({
          map: makeShadowDiscTexture(0.55),
          transparent: true,
          opacity: 0.62,
          depthWrite: false
        })
      );
      this.aimShadowMesh.rotation.x = -Math.PI / 2;
      this.aimGroup.add(this.aimShadowMesh);

      // 4 条极细半透明垂直对齐虚线（连接待落骰子底面四角到投影框四角）
      const segPts = [];
      for (let i = 0; i < 8; i++) segPts.push(new THREE.Vector3(0, 0, 0));
      const cornerGeo = new THREE.BufferGeometry().setFromPoints(segPts);
      this.aimCornerMat = new THREE.LineDashedMaterial({
        color: 0xf2dca6,
        transparent: true,
        opacity: 0.48,
        dashSize: 0.065,
        gapSize: 0.055,
        depthWrite: false
      });
      this.aimCornerLines = new THREE.LineSegments(cornerGeo, this.aimCornerMat);
      this.aimCornerLines.computeLineDistances();
      this.aimGroup.add(this.aimCornerLines);
    }

    /**
     * 准备下一颗悬空待落骰子
     */
    prepareHoverDie(options = {}) {
      const THREE = window.THREE;
      if (this.hoverMesh) {
        this.scene.remove(this.hoverMesh);
        this.hoverMesh = null;
      }
      const cfg = options.config || window.DiceConfigRegistry.getDiceConfig('normal');
      this.hoverConfig = cfg;
      this.hoverDieScale = cfg.scale || 1.0;
      this.hoverDieHalf = DIE_HALF * this.hoverDieScale;
      this.hoverLevel = options.level || 1;
      this.hoverTargetSurfaceY = options.surfaceY || 0;
      this.hoverBaseY = this.hoverTargetSurfaceY + this.hoverDieHalf + DROP_GAP;

      // 悬空起始水平位置继承上一颗塔顶中心（轻微偏离迫使玩家手动校对）
      const startX = clamp(options.startX || 0, -2.4, 2.4);
      const startZ = clamp(options.startZ || 0, -2.4, 2.4);
      this.aimX = startX;
      this.aimZ = startZ;
      this.aimAnchorX = options.anchorX != null ? options.anchorX : startX;
      this.aimAnchorZ = options.anchorZ != null ? options.anchorZ : startZ;

      // 支持传入指定初始点数/朝向与远程观战模式（确保多端悬空骰完全一致）
      const face = options.face != null ? options.face : (1 + Math.floor(Math.random() * 6));
      const rot = FACE_ROTATIONS[face] || [0, 0];
      const yaw = options.yaw != null ? options.yaw : (Math.random() * Math.PI * 2);
      this.hoverYaw = yaw;
      const eFace = new THREE.Euler(rot[0], 0, rot[1], 'XYZ');
      const qFace = new THREE.Quaternion().setFromEuler(eFace);
      const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      this.hoverBaseQuat.copy(qYaw).multiply(qFace).normalize();

      this.hoverMesh = this.createDieMesh(cfg);
      this.hoverMesh.position.set(this.aimX, this.hoverBaseY, this.aimZ);
      this.hoverMesh.quaternion.copy(this.hoverBaseQuat);
      this.scene.add(this.hoverMesh);

      this.isRemoteHover = !!options.isRemote;
      this.hoverCurPos.set(this.aimX, this.hoverBaseY, this.aimZ);
      this.hoverPrevPos.copy(this.hoverCurPos);
      this.hoverCurQuat.copy(this.hoverBaseQuat);
      this.remoteHoverPos.copy(this.hoverCurPos);
      this.remoteHoverQuat.copy(this.hoverCurQuat);
      this.hoverVisible = true;
      this.aimGroup.visible = true;
      this.setTowerFocusHeight(this.hoverTargetSurfaceY);

      return { face, yaw, config: cfg };
    }

    setRemoteHoverTarget(p, q, surfaceY) {
      if (Array.isArray(p) && p.length === 3) {
        this.remoteHoverPos.set(p[0], p[1], p[2]);
      }
      if (Array.isArray(q) && q.length === 4) {
        this.remoteHoverQuat.set(q[0], q[1], q[2], q[3]).normalize();
      }
      if (typeof surfaceY === 'number') {
        this.hoverTargetSurfaceY = surfaceY;
      }
    }

    getCurrentHoverPacket() {
      const round = (v) => Number((Number(v) || 0).toFixed(4));
      return {
        p: [round(this.hoverCurPos.x), round(this.hoverCurPos.y), round(this.hoverCurPos.z)],
        q: [round(this.hoverCurQuat.x), round(this.hoverCurQuat.y), round(this.hoverCurQuat.z), round(this.hoverCurQuat.w)],
        surfaceY: round(this.hoverTargetSurfaceY)
      };
    }

    /**
     * 用校准后的权威静止物理刚体列表重建全部 3D 骰子网格
     */
    rebuildFromSettledSnapshot(physicsEntries) {
      this.remoteRenderMode = false;
      for (let i = 0; i < this.dynamicMeshes.length; i++) {
        this.diceRoot.remove(this.dynamicMeshes[i].mesh);
        this.diceRoot.remove(this.dynamicMeshes[i].shadow);
      }
      this.dynamicMeshes = [];
      let maxTopY = 0;
      for (let i = 0; i < physicsEntries.length; i++) {
        const entry = physicsEntries[i];
        const node = this.addDynamicDieMesh(entry);
        if (entry.scale && entry.scale !== 1.0 && node && node.mesh) {
          node.mesh.scale.setScalar(entry.scale);
          node.mesh.userData.baseScale = entry.scale;
        }
        if (entry.lavaState === 'cooled' && node && node.mesh && node.mesh.userData.lavaMats) {
          this._applyObsidianStyle(node.mesh.userData.lavaMats, 1.0);
          node.mesh.userData.lavaCoolProgress = 1.0;
        }
        if (entry.glassState === 'cracked') {
          this.setGlassCracked(entry.id);
        }
        if (entry.bombState === 'defused' && node && node.mesh && node.mesh.userData.bombLedMat) {
          node.mesh.userData.bombLedMat.color.setHex(0x22c55e);
        }
        const topY = entry.body.translation().y + (entry.half || DIE_HALF);
        if (topY > maxTopY) maxTopY = topY;
      }
      this.setTowerFocusHeight(maxTopY);
    }

    /**
     * 观战端纯渲染插值模式：接收权威端 25Hz 刚体快照
     */
    applyRemotePhysicsSnapshot(bodies) {
      if (!Array.isArray(bodies)) return;
      const THREE = window.THREE;
      this.remoteRenderMode = true;
      let maxTopY = 0;
      for (let i = 0; i < bodies.length; i++) {
        const row = bodies[i];
        if (!Array.isArray(row) || row.length < 8) continue;
        const id = Number(row[0]);
        const px = row[1], py = row[2], pz = row[3];
        const qx = row[4], qy = row[5], qz = row[6], qw = row[7];
        const cfgId = row[8] || 'normal';
        if (py + DIE_HALF > maxTopY) maxTopY = py + DIE_HALF;

        let node = this.dynamicMeshes.find((n) => n.id === id);
        if (!node) {
          const cfg = window.DiceConfigRegistry.getDiceConfig(cfgId);
          const mesh = this.createDieMesh(cfg);
          const shadow = new THREE.Mesh(
            new THREE.PlaneGeometry(DIE_SIZE * 1.48, DIE_SIZE * 1.48),
            new THREE.MeshBasicMaterial({
              map: this.dieShadowTex,
              transparent: true,
              opacity: 0.75,
              depthWrite: false
            })
          );
          shadow.rotation.x = -Math.PI / 2;
          shadow.position.y = 0.008;
          mesh.position.set(px, py, pz);
          mesh.quaternion.set(qx, qy, qz, qw);
          this.diceRoot.add(mesh);
          this.diceRoot.add(shadow);
          node = {
            id,
            mesh,
            shadow,
            entry: null,
            netTargetPos: new THREE.Vector3(px, py, pz),
            netTargetQuat: new THREE.Quaternion(qx, qy, qz, qw)
          };
          this.dynamicMeshes.push(node);
        } else {
          if (!node.netTargetPos) node.netTargetPos = new THREE.Vector3();
          if (!node.netTargetQuat) node.netTargetQuat = new THREE.Quaternion();
          node.netTargetPos.set(px, py, pz);
          node.netTargetQuat.set(qx, qy, qz, qw).normalize();
        }
      }
      this.setTowerFocusHeight(maxTopY);
    }

    spawnRemoteReleasedDie(id, p, q, cfgId = 'normal') {
      const THREE = window.THREE;
      this.hoverVisible = false;
      this.aimGroup.visible = false;
      if (this.hoverMesh) {
        this.scene.remove(this.hoverMesh);
        this.hoverMesh = null;
      }
      this.remoteRenderMode = true;
      const numId = Number(id);
      if (this.dynamicMeshes.find((n) => n.id === numId)) return;
      const cfg = window.DiceConfigRegistry.getDiceConfig(cfgId);
      const mesh = this.createDieMesh(cfg);
      const shadow = new THREE.Mesh(
        new THREE.PlaneGeometry(DIE_SIZE * 1.48, DIE_SIZE * 1.48),
        new THREE.MeshBasicMaterial({
          map: this.dieShadowTex,
          transparent: true,
          opacity: 0.75,
          depthWrite: false
        })
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = 0.008;
      mesh.position.set(p[0], p[1], p[2]);
      mesh.quaternion.set(q[0], q[1], q[2], q[3]);
      this.diceRoot.add(mesh);
      this.diceRoot.add(shadow);
      this.dynamicMeshes.push({
        id: numId,
        mesh,
        shadow,
        entry: null,
        netTargetPos: new THREE.Vector3(p[0], p[1], p[2]),
        netTargetQuat: new THREE.Quaternion(q[0], q[1], q[2], q[3])
      });
    }

    hideHoverAndGetReleasePose() {
      this.hoverVisible = false;
      this.aimGroup.visible = false;
      if (this.hoverMesh) {
        this.scene.remove(this.hoverMesh);
        this.hoverMesh = null;
      }
      return {
        position: {
          x: this.hoverCurPos.x,
          y: this.hoverCurPos.y,
          z: this.hoverCurPos.z
        },
        quaternion: {
          x: this.hoverCurQuat.x,
          y: this.hoverCurQuat.y,
          z: this.hoverCurQuat.z,
          w: this.hoverCurQuat.w
        },
        linearVelocity: {
          x: this.hoverHandVel.x * 0.30,
          y: 0,
          z: this.hoverHandVel.z * 0.30
        },
        config: this.hoverConfig
      };
    }

    addDynamicDieMesh(physicsEntry) {
      const THREE = window.THREE;
      const mesh = this.createDieMesh(physicsEntry.config);
      const shadow = new THREE.Mesh(
        new THREE.PlaneGeometry(DIE_SIZE * 1.48, DIE_SIZE * 1.48),
        new THREE.MeshBasicMaterial({
          map: this.dieShadowTex,
          transparent: true,
          opacity: 0.75,
          depthWrite: false
        })
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = 0.008;
      this.diceRoot.add(mesh);
      this.diceRoot.add(shadow);

      const p = physicsEntry.body.translation();
      const q = physicsEntry.body.rotation();
      mesh.position.set(p.x, p.y, p.z);
      mesh.quaternion.set(q.x, q.y, q.z, q.w);

      const node = { id: physicsEntry.id, mesh, shadow, entry: physicsEntry };
      this.dynamicMeshes.push(node);
      return node;
    }

    clearDynamicDice() {
      for (let i = 0; i < this.dynamicMeshes.length; i++) {
        this.diceRoot.remove(this.dynamicMeshes[i].mesh);
        this.diceRoot.remove(this.dynamicMeshes[i].shadow);
      }
      this.dynamicMeshes = [];
      if (this.hoverMesh) {
        this.scene.remove(this.hoverMesh);
        this.hoverMesh = null;
      }
      this.hoverVisible = false;
      this.aimGroup.visible = false;
      this.targetCamLookY = 0.85;
      this.targetOrbitDist = 6.2;
    }

    // 相对当前相机水平朝向拖动瞄准点（左右滑动=相机左右，上下滑动=相机水平前后，旋转 90° 后自动适配）
    nudgeAimByScreenDelta(dxPx, dyPx) {
      const sens = clamp(this.orbitDist * 0.00105, 0.0038, 0.0095);
      const yaw = this.orbitYaw;
      const rightX = Math.cos(yaw);
      const rightZ = -Math.sin(yaw);
      const fwdX = -Math.sin(yaw);
      const fwdZ = -Math.cos(yaw);

      const fwdScale = 1.12;
      this.aimX += (dxPx * rightX - dyPx * fwdX * fwdScale) * sens;
      this.aimZ += (dxPx * rightZ - dyPx * fwdZ * fwdScale) * sens;

      // 限制移动范围在当前塔顶四周合理边界内（防止轻轻一划飞出塔顶太远）
      const relX = this.aimX - (this.aimAnchorX || 0);
      const relZ = this.aimZ - (this.aimAnchorZ || 0);
      const relDist = Math.hypot(relX, relZ);
      const maxLocalR = 1.45;
      if (relDist > maxLocalR) {
        const s = maxLocalR / relDist;
        this.aimX = (this.aimAnchorX || 0) + relX * s;
        this.aimZ = (this.aimAnchorZ || 0) + relZ * s;
      }
      const maxR = 2.6;
      const dist = Math.hypot(this.aimX, this.aimZ);
      if (dist > maxR) {
        const s = maxR / dist;
        this.aimX *= s;
        this.aimZ *= s;
      }
    }

    orbitByScreenDelta(dxPx, dyPx) {
      this.targetOrbitYaw -= dxPx * 0.0072;
      this.targetOrbitPitch = clamp(this.targetOrbitPitch + dyPx * 0.0056, 0.14, 1.18);
    }

    zoomByDelta(delta) {
      const maxDist = this.isOverviewMode ? 42.0 : 14.5;
      this.targetOrbitDist = clamp(this.targetOrbitDist + delta * 0.0045, 4.4, maxDist);
    }

    rotateCameraBy90() {
      this.targetOrbitYaw += Math.PI / 2;
    }

    // 一键平滑回正默认视角（保持当前塔顶高度 topY，绝不拉回地面）
    resetCameraToDefault(towerTopY = 0) {
      this.isOverviewMode = false;
      this._savedGameCamera = null;
      const { normalLookY, normalDist } = this._computeNormalFraming(towerTopY);
      // 最短角路径回到默认水平角 0.32，避免多圈旋转后倒转数圈
      const defaultYaw = 0.32;
      const twoPi = Math.PI * 2;
      let diff = (defaultYaw - this.orbitYaw) % twoPi;
      if (diff > Math.PI) diff -= twoPi;
      if (diff < -Math.PI) diff += twoPi;
      this.targetOrbitYaw = this.orbitYaw + diff;
      this.targetOrbitPitch = 0.56;
      this.targetOrbitDist = normalDist;
      this.targetCamLookY = normalLookY;
    }

    _computeNormalFraming(towerTopY) {
      const topY = Math.max(0, Number(towerTopY) || 0);
      const isPortrait = this.camera && this.camera.aspect < 0.85;
      // 1:1 严格跟随塔顶高度，确保任意层数下上方待落骰与最上 3~4 层始终完整居中入画
      const normalLookY = Math.max(0.85, topY - 0.82);
      const baseDist = isPortrait ? 7.2 : 6.2;
      const tallDist = isPortrait ? 9.6 : 8.4;
      const t = clamp(topY / 3.5, 0, 1);
      const normalDist = baseDist + (tallDist - baseDist) * t;
      return { normalLookY, normalDist };
    }

    setOverviewMode(enabled, towerTopY = 0) {
      const next = !!enabled;
      const effH = Math.max(DIE_SIZE, towerTopY || 0);
      if (next) {
        if (!this.isOverviewMode) {
          this._savedGameCamera = {
            targetOrbitYaw: this.targetOrbitYaw,
            targetOrbitPitch: this.targetOrbitPitch,
            targetOrbitDist: this.targetOrbitDist,
            targetCamLookY: this.targetCamLookY
          };
        }
        this.isOverviewMode = true;
        const isPortrait = this.camera && this.camera.aspect < 0.85;
        this.targetCamLookY = Math.max(0.55, effH * 0.5);
        // 动态拉远距离：保证从底座到塔顶完整入画（含高塔）
        const distMul = isPortrait ? 2.45 : 2.15;
        this.targetOrbitDist = clamp(Math.max(8.8, effH * distMul + 4.8), 8.8, 40.0);
        this.targetOrbitPitch = clamp(this.targetOrbitPitch, 0.20, 0.46);
      } else {
        this.isOverviewMode = false;
        const { normalLookY, normalDist } = this._computeNormalFraming(towerTopY);
        if (this._savedGameCamera) {
          this.targetOrbitYaw = this._savedGameCamera.targetOrbitYaw;
          this.targetOrbitPitch = this._savedGameCamera.targetOrbitPitch;
          this._savedGameCamera = null;
        }
        this.targetCamLookY = normalLookY;
        this.targetOrbitDist = normalDist;
      }
    }

    setTowerFocusHeight(towerTopY) {
      const { normalLookY, normalDist } = this._computeNormalFraming(towerTopY);
      if (this.isOverviewMode) {
        const effH = Math.max(DIE_SIZE, towerTopY || 0);
        const isPortrait = this.camera && this.camera.aspect < 0.85;
        this.targetCamLookY = Math.max(0.55, effH * 0.5);
        this.targetOrbitDist = clamp(Math.max(8.8, effH * (isPortrait ? 2.45 : 2.15) + 4.8), 8.8, 40.0);
        if (this._savedGameCamera) {
          this._savedGameCamera.targetCamLookY = normalLookY;
          this._savedGameCamera.targetOrbitDist = normalDist;
        }
        return;
      }
      this.targetCamLookY = normalLookY;
      this.targetOrbitDist = Math.max(normalDist, Math.min(this.targetOrbitDist, normalDist + 2.4));
    }

    syncPhysicsMeshes() {
      for (let i = 0; i < this.dynamicMeshes.length; i++) {
        const node = this.dynamicMeshes[i];
        const b = node.entry.body;
        const p = b.translation();
        const q = b.rotation();
        node.mesh.position.set(p.x, p.y, p.z);
        node.mesh.quaternion.set(q.x, q.y, q.z, q.w);

        node.shadow.position.x = p.x;
        node.shadow.position.z = p.z;
        const h = Math.max(0, p.y - DIE_HALF);
        const fade = clamp(1 - h / 3.2, 0.08, 1);
        node.shadow.material.opacity = 0.72 * fade * fade;
        const sc = 1 + h * 0.12;
        node.shadow.scale.set(sc, sc, 1);
      }
    }

    /* ====== 轻量级材质落地特效 / 相机震动 / 危楼预警 ====== */
    _initFx() {
      const THREE = window.THREE;
      this._fxInit = true;
      const N = 140;
      this.fxMax = N;
      this.fxPos = new Float32Array(N * 3);
      this.fxCol = new Float32Array(N * 3);
      this.fxVel = new Float32Array(N * 3);
      this.fxLife = new Float32Array(N);
      this.fxMaxLife = new Float32Array(N).fill(1);
      this.fxGrav = new Float32Array(N);
      this.fxCursor = 0;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(this.fxPos, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(this.fxCol, 3));
      const mat = new THREE.PointsMaterial({
        size: 0.12,
        vertexColors: true,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true
      });
      this.fxPoints = new THREE.Points(geo, mat);
      this.fxPoints.frustumCulled = false;
      this.scene.add(this.fxPoints);
      this.shakeAmp = 0;

      this.dangerMat = new THREE.MeshBasicMaterial({
        color: 0xff2a1a,
        transparent: true,
        opacity: 0,
        side: THREE.BackSide,
        depthWrite: false
      });
      this.dangerMesh = new THREE.Mesh(this.dieGeom, this.dangerMat);
      this.dangerMesh.scale.setScalar(1.07);
      this.dangerMesh.visible = false;
      this.dangerMesh.renderOrder = 3;
      this.scene.add(this.dangerMesh);
      this._dangerLevel = 0;
      this._creakCd = 0;
      this.onCreak = this.onCreak || null;
    }

    _emitFx(x, y, z, count, o) {
      if (!this._fxInit) this._initFx();
      for (let n = 0; n < count; n++) {
        const i = this.fxCursor;
        this.fxCursor = (this.fxCursor + 1) % this.fxMax;
        const a = Math.random() * Math.PI * 2;
        const sp = o.speed * (0.45 + Math.random() * 0.75);
        this.fxPos[i * 3] = x + (Math.random() - 0.5) * 0.3;
        this.fxPos[i * 3 + 1] = y;
        this.fxPos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.3;
        this.fxVel[i * 3] = Math.cos(a) * sp;
        this.fxVel[i * 3 + 1] = o.up * (0.5 + Math.random() * 0.7);
        this.fxVel[i * 3 + 2] = Math.sin(a) * sp;
        this.fxCol[i * 3] = o.color[0];
        this.fxCol[i * 3 + 1] = o.color[1];
        this.fxCol[i * 3 + 2] = o.color[2];
        this.fxLife[i] = this.fxMaxLife[i] = o.life * (0.75 + Math.random() * 0.5);
        this.fxGrav[i] = o.grav;
      }
    }

    // 按材质触发落地反馈（粒子数量刻意很少，避免手机发烫）
    spawnLandingFx(cfgId, pos, strength = 1) {
      if (!pos) return;
      const s = Math.max(0.5, Math.min(2.2, strength));
      const y = Math.max(0.05, pos.y - DIE_HALF * 0.85);
      if (cfgId === 'ice') {
        this._emitFx(pos.x, y, pos.z, 9, { color: [0.62, 0.88, 1.0], speed: 1.5 * s, up: 1.5, life: 0.55, grav: 5.5 });
      } else if (cfgId === 'heavy_iron') {
        if (!this._fxInit) this._initFx();
        this.shakeAmp = Math.max(this.shakeAmp, Math.min(0.085, 0.03 + 0.02 * s));
        this._emitFx(pos.x, y, pos.z, 8, { color: [1.0, 0.56, 0.18], speed: 2.2 * s, up: 1.3, life: 0.42, grav: 7 });
      } else if (cfgId === 'jelly') {
        // Q 弹形变由 triggerSquash 负责
      }
    }

    spawnGlueSparkles(pos) {
      if (!pos) return;
      this._emitFx(pos.x, pos.y + 0.1, pos.z, 10, { color: [1.0, 0.82, 0.36], speed: 0.8, up: 0.9, life: 0.95, grav: -0.35 });
    }

    // ====== 「冲出大气层」4 阶段海拔视觉奇观（平滑插值，对象池 <= 135 粒子） ======
    _ensureAltitudeVisuals() {
      if (this._altInit) return;
      this._altInit = true;
      const THREE = window.THREE;
      this._targetAltLayer = 0;
      this._curAltLayer = 0;

      // 1) 轻量化天空渐变球壳（第 7 层起平滑淡入，承载都市夜空 → 金辉云海晚霞 → 宇宙深空）
      const skyGeo = new THREE.SphereGeometry(64, 16, 12);
      const posAttr = skyGeo.attributes.position;
      const vCols = new Float32Array(posAttr.count * 3);
      skyGeo.setAttribute('color', new THREE.BufferAttribute(vCols, 3));
      this._skyMat = new THREE.MeshBasicMaterial({
        vertexColors: true,
        side: THREE.BackSide,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        fog: false
      });
      this._skyDome = new THREE.Mesh(skyGeo, this._skyMat);
      this._skyDome.visible = false;
      this._skyDome.renderOrder = -10;
      this.scene.add(this._skyDome);

      // 2) 阶段 2（7~13层）：远景微缩都市天际线 + 霓虹灯火粒子（32 颗）
      this._cityGroup = new THREE.Group();
      this._cityGroup.visible = false;
      const cPos = new Float32Array(32 * 3);
      const cCol = new Float32Array(32 * 3);
      const neonPal = [[0.22, 0.88, 1.0], [1.0, 0.68, 0.25], [1.0, 0.32, 0.68], [0.65, 0.45, 1.0]];
      for (let i = 0; i < 32; i++) {
        const a = (i / 32) * Math.PI * 2 + (Math.random() - 0.5) * 0.12;
        const rad = 18 + Math.random() * 14;
        cPos[i * 3] = Math.cos(a) * rad;
        cPos[i * 3 + 1] = -2.5 + Math.random() * 4.2;
        cPos[i * 3 + 2] = Math.sin(a) * rad;
        const nc = neonPal[i % neonPal.length];
        cCol[i * 3] = nc[0];
        cCol[i * 3 + 1] = nc[1];
        cCol[i * 3 + 2] = nc[2];
      }
      const cGeo = new THREE.BufferGeometry();
      cGeo.setAttribute('position', new THREE.BufferAttribute(cPos, 3));
      cGeo.setAttribute('color', new THREE.BufferAttribute(cCol, 3));
      this._cityMat = new THREE.PointsMaterial({
        size: 0.42,
        vertexColors: true,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false
      });
      this._cityGroup.add(new THREE.Points(cGeo, this._cityMat));
      this.scene.add(this._cityGroup);

      // 3) 阶段 3（14~21层）：柔和云海面片 + 两侧飘过云雾粒子池（38 颗）
      this._cloudGroup = new THREE.Group();
      this._cloudGroup.visible = false;
      const clCanvas = document.createElement('canvas');
      clCanvas.width = 128;
      clCanvas.height = 128;
      const cg = clCanvas.getContext('2d');
      const crg = cg.createRadialGradient(64, 64, 8, 64, 64, 60);
      crg.addColorStop(0, 'rgba(255, 224, 198, 0.72)');
      crg.addColorStop(0.5, 'rgba(255, 186, 168, 0.34)');
      crg.addColorStop(1, 'rgba(255, 186, 168, 0)');
      cg.fillStyle = crg;
      cg.fillRect(0, 0, 128, 128);
      const cloudTex = new THREE.CanvasTexture(clCanvas);

      const clPos = new Float32Array(38 * 3);
      this._cloudMeta = [];
      for (let i = 0; i < 38; i++) {
        const ang = Math.random() * Math.PI * 2;
        const rad = 5.5 + Math.random() * 14.0;
        const yOff = -4.5 + Math.random() * 8.5;
        clPos[i * 3] = Math.cos(ang) * rad;
        clPos[i * 3 + 1] = yOff;
        clPos[i * 3 + 2] = Math.sin(ang) * rad;
        this._cloudMeta.push({ ang, rad, yOff, speed: 0.05 + Math.random() * 0.08 });
      }
      const clGeo = new THREE.BufferGeometry();
      clGeo.setAttribute('position', new THREE.BufferAttribute(clPos, 3));
      this._cloudMat = new THREE.PointsMaterial({
        map: cloudTex,
        size: 3.4,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        fog: false
      });
      this._cloudPoints = new THREE.Points(clGeo, this._cloudMat);
      this._cloudPoints.frustumCulled = false;
      this._cloudGroup.add(this._cloudPoints);

      // 下方远景云海圆盘
      const seaMat = new THREE.MeshBasicMaterial({
        map: cloudTex,
        color: 0xffc6a8,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
        fog: false
      });
      this._cloudSeaMat = seaMat;
      const seaMesh = new THREE.Mesh(new THREE.PlaneGeometry(46, 46), seaMat);
      seaMesh.rotation.x = -Math.PI / 2;
      seaMesh.position.y = -4.5;
      this._cloudGroup.add(seaMesh);
      this.scene.add(this._cloudGroup);

      // 4) 阶段 4（22层+）：璀璨星河粒子池（65 颗）+ 下方蓝色地球弧线 + 偶尔流星
      this._spaceGroup = new THREE.Group();
      this._spaceGroup.visible = false;
      const sPos = new Float32Array(65 * 3);
      const sCol = new Float32Array(65 * 3);
      for (let i = 0; i < 65; i++) {
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        const rad = 34 + Math.random() * 18;
        sPos[i * 3] = rad * Math.sin(phi) * Math.cos(theta);
        sPos[i * 3 + 1] = rad * Math.cos(phi);
        sPos[i * 3 + 2] = rad * Math.sin(phi) * Math.sin(theta);
        const tint = i % 5 === 0 ? [0.65, 0.85, 1.0] : (i % 7 === 0 ? [1.0, 0.88, 0.65] : [0.96, 0.98, 1.0]);
        sCol[i * 3] = tint[0];
        sCol[i * 3 + 1] = tint[1];
        sCol[i * 3 + 2] = tint[2];
      }
      const sGeo = new THREE.BufferGeometry();
      sGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
      sGeo.setAttribute('color', new THREE.BufferAttribute(sCol, 3));
      this._spaceStarMat = new THREE.PointsMaterial({
        size: 0.42,
        vertexColors: true,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false
      });
      this._spaceGroup.add(new THREE.Points(sGeo, this._spaceStarMat));

      // 下方极简弧形地球轮廓（蓝色大气微光）
      const earthGeo = new THREE.SphereGeometry(26, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.42);
      this._earthMat = new THREE.MeshBasicMaterial({
        color: 0x164e9a,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        fog: false
      });
      this._earthMesh = new THREE.Mesh(earthGeo, this._earthMat);
      this._earthMesh.position.set(0, -32.5, 0);
      this._spaceGroup.add(this._earthMesh);

      // 流星（每隔 6~9s 远景划过）
      const mGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(-2.6, 0.9, 0)
      ]);
      this._meteorMat = new THREE.LineBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0, fog: false });
      this._meteor = new THREE.Line(mGeo, this._meteorMat);
      this._spaceGroup.add(this._meteor);
      this._meteorTimer = 4.5;
      this._meteorState = null;

      this.scene.add(this._spaceGroup);
    }

    setAltitudeLayers(layers) {
      this._ensureAltitudeVisuals();
      this._targetAltLayer = Math.max(0, Number(layers) || 0);
    }

    _updateAltitudeVisuals(dt) {
      if (!this._altInit) return;
      const THREE = window.THREE;
      this._curAltLayer = THREE.MathUtils.lerp(this._curAltLayer, this._targetAltLayer, 1 - Math.exp(-2.2 * dt));
      const lv = this._curAltLayer;

      // 计算 4 阶段平滑权重（无缝过渡）
      const tCity = THREE.MathUtils.clamp((lv - 6.0) / 2.2, 0, 1);
      const tCloud = THREE.MathUtils.clamp((lv - 13.0) / 2.2, 0, 1);
      const tSpace = THREE.MathUtils.clamp((lv - 21.0) / 2.2, 0, 1);

      // 1) 天空渐变球壳（跟随相机中心：7~13层穿透霓虹高空 → 14~21层霓虹紫红金橙云海晚霞 → 22层+深空星河）
      this._skyDome.position.set(0, this.camLookY, 0);
      this._skyDome.visible = tCity > 0.01;
      if (this._skyDome.visible) {
        this._skyMat.opacity = tCity;
        const cTop = new THREE.Color(0x060418).lerp(new THREE.Color(0x321254), tCloud).lerp(new THREE.Color(0x02030b), tSpace);
        const cMid = new THREE.Color(0x131144).lerp(new THREE.Color(0xc83c78), tCloud).lerp(new THREE.Color(0x070c22), tSpace);
        const cBot = new THREE.Color(0x0e2a54).lerp(new THREE.Color(0xf79d52), tCloud).lerp(new THREE.Color(0x0a1c42), tSpace);
        const pos = this._skyDome.geometry.attributes.position;
        const col = this._skyDome.geometry.attributes.color;
        const tmp = this._altTmpCol || (this._altTmpCol = new THREE.Color());
        for (let i = 0; i < pos.count; i++) {
          const ny = THREE.MathUtils.clamp(pos.getY(i) / 64, -1, 1);
          if (ny >= 0) tmp.copy(cMid).lerp(cTop, ny);
          else tmp.copy(cMid).lerp(cBot, -ny);
          col.setXYZ(i, tmp.r, tmp.g, tmp.b);
        }
        col.needsUpdate = true;
      }

      // 1b) 初始 1~6 层霓虹都市天际线随攀升平滑下沉，冲入云海后渐隐
      if (this._neonSkylineMesh && this._neonSkylineMat) {
        const skyAlpha = 1 - tCloud;
        this._neonSkylineMesh.visible = skyAlpha > 0.02;
        if (this._neonSkylineMesh.visible) {
          this._neonSkylineMesh.position.y = 4.2 + this.camLookY * 0.42 - tCity * 3.8;
          this._neonSkylineMat.opacity = 0.92 * skyAlpha;
        }
      }

      // 2) 雾效与主光/环境光平滑插值（衔接 1~6 层霓虹夜景 → 高空 → 霓虹云海 → 太空）
      const zeroGActive = this._zeroGInit && this._zeroGCur > 0.05;
      if (this.scene.fog && !zeroGActive) {
        const fogCol = new THREE.Color(0x090b22)
          .lerp(new THREE.Color(0x0a1338), tCity)
          .lerp(new THREE.Color(0x5a2448), tCloud)
          .lerp(new THREE.Color(0x02030c), tSpace);
        this.scene.fog.color.copy(fogCol);
        this.scene.fog.density = THREE.MathUtils.lerp(0.017, 0.014, tCity) * (1 - tSpace * 0.65);
      }
      if (this.keyLight) {
        const keyCol = new THREE.Color(0xffe9cf)
          .lerp(new THREE.Color(0xeef5ff), tCity)
          .lerp(new THREE.Color(0xffd2b8), tCloud)
          .lerp(new THREE.Color(0xdbeafe), tSpace);
        this.keyLight.color.copy(keyCol);
      }
      if (this.hemiLight) {
        this.hemiLight.intensity = THREE.MathUtils.lerp(0.48, 0.54, tCloud) * (1 - tSpace * 0.18);
      }

      // 3) 霓虹都市远景（7~13层最显眼，进云海后渐隐）
      const cityAlpha = tCity * (1 - tCloud);
      this._cityGroup.visible = cityAlpha > 0.02;
      if (this._cityGroup.visible) {
        this._cityGroup.position.y = Math.max(0, this.camLookY - 4.5);
        this._cityGroup.rotation.y += dt * 0.015;
        this._cityMat.opacity = cityAlpha * (0.72 + Math.sin(this.time * 4.2) * 0.16);
      }

      // 4) 金辉云海与飘过云雾粒子（14~21层最显眼，进太空后渐隐）
      const cloudAlpha = tCloud * (1 - tSpace);
      this._cloudGroup.visible = cloudAlpha > 0.02;
      if (this._cloudGroup.visible) {
        this._cloudGroup.position.y = this.camLookY;
        this._cloudMat.opacity = cloudAlpha * 0.65;
        this._cloudSeaMat.opacity = cloudAlpha * 0.52;
        const pArr = this._cloudPoints.geometry.attributes.position.array;
        for (let i = 0; i < this._cloudMeta.length; i++) {
          const m = this._cloudMeta[i];
          m.ang += m.speed * dt;
          pArr[i * 3] = Math.cos(m.ang) * m.rad;
          pArr[i * 3 + 1] = m.yOff + Math.sin(this.time * 0.6 + i) * 0.22;
          pArr[i * 3 + 2] = Math.sin(m.ang) * m.rad;
        }
        this._cloudPoints.geometry.attributes.position.needsUpdate = true;
      }

      // 5) 璀璨宇宙太空（22层+：星空 + 下方蓝色地球弧线 + 偶尔流星）
      this._spaceGroup.visible = tSpace > 0.02;
      if (this._spaceGroup.visible) {
        this._spaceGroup.position.y = this.camLookY;
        this._spaceStarMat.opacity = tSpace * (0.85 + Math.sin(this.time * 2.4) * 0.12);
        this._earthMat.opacity = tSpace * 0.68;
        this._earthMesh.rotation.y += dt * 0.02;

        if (!this._meteorState) {
          this._meteorTimer -= dt;
          if (this._meteorTimer <= 0) {
            this._meteorTimer = 6.5 + Math.random() * 3.5;
            this._meteorState = { t: 0, dur: 0.9, sx: -16 + Math.random() * 12, sy: 9 + Math.random() * 6, sz: -26 };
          }
          this._meteorMat.opacity = 0;
        } else {
          this._meteorState.t += dt;
          const k = this._meteorState.t / this._meteorState.dur;
          if (k >= 1) {
            this._meteorState = null;
            this._meteorMat.opacity = 0;
          } else {
            this._meteor.position.set(
              this._meteorState.sx + k * 24,
              this._meteorState.sy - k * 9,
              this._meteorState.sz
            );
            this._meteorMat.opacity = tSpace * Math.sin(k * Math.PI) * 0.9;
          }
        }
      }
    }

    // ====== 高空渡劫：乌云变暗 + 红色落雷锁定光环 + 3D 闪电光柱 ======
    _ensureLightningVisuals() {
      if (this._boltInit) return;
      this._boltInit = true;
      const THREE = window.THREE;
      this._stormDarkTarget = 0;
      this._stormDarkCur = 0;

      // 红色闪烁落雷锁定光环
      const ringGeo = new THREE.RingGeometry(0.56, 0.72, 32);
      this._lockRingMat = new THREE.MeshBasicMaterial({
        color: 0xff2d2d,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      this._lockRing = new THREE.Mesh(ringGeo, this._lockRingMat);
      this._lockRing.rotation.x = -Math.PI / 2;
      this._lockRing.visible = false;
      this._lockRing.renderOrder = 4;
      this.scene.add(this._lockRing);

      // 锯齿闪电光柱
      const pts = [];
      for (let i = 0; i < 10; i++) pts.push(new THREE.Vector3(0, i * 1.2, 0));
      const boltGeo = new THREE.BufferGeometry().setFromPoints(pts);
      this._boltMat = new THREE.LineBasicMaterial({
        color: 0xe0f8ff,
        transparent: true,
        opacity: 0,
        depthWrite: false
      });
      this._boltLine = new THREE.Line(boltGeo, this._boltMat);
      this._boltLine.visible = false;
      this._boltLine.renderOrder = 5;
      this.scene.add(this._boltLine);
      this._boltAnim = null;
    }

    setStormDarkVisual(active) {
      this._ensureLightningVisuals();
      this._stormDarkTarget = active ? 1 : 0;
    }

    setLightningLockRing(visible, pos = null) {
      this._ensureLightningVisuals();
      this._lockRing.visible = !!visible;
      if (visible && pos) {
        this._lockRing.position.set(pos.x, pos.y + 0.04, pos.z);
        const pulse = 0.92 + Math.sin(this.time * 18) * 0.14;
        this._lockRing.scale.setScalar(pulse);
        this._lockRingMat.opacity = 0.55 + Math.sin(this.time * 18) * 0.38;
      }
    }

    triggerLightningStrike(pos, absorbed = false) {
      this._ensureLightningVisuals();
      if (!pos) return;
      const attr = this._boltLine.geometry.attributes.position;
      for (let i = 0; i < 10; i++) {
        const y = pos.y + i * 1.25;
        const jitter = i === 0 ? 0 : (Math.random() - 0.5) * 0.65;
        const jitterZ = i === 0 ? 0 : (Math.random() - 0.5) * 0.65;
        attr.setXYZ(i, pos.x + jitter, y, pos.z + jitterZ);
      }
      attr.needsUpdate = true;
      this._boltMat.color.setHex(absorbed ? 0x67e8f9 : 0xfef08a);
      this._boltMat.opacity = 1.0;
      this._boltLine.visible = true;
      this._boltAnim = { t: 0, dur: 0.42 };
      this._lockRing.visible = false;

      this._emitFx(pos.x, pos.y + 0.15, pos.z, absorbed ? 22 : 16, {
        color: absorbed ? [0.42, 0.95, 1.0] : [1.0, 0.92, 0.45],
        speed: absorbed ? 2.6 : 2.1,
        up: 1.9,
        life: 0.72,
        grav: 2.8
      });
      if (!this._fxInit) this._initFx();
      this.shakeAmp = Math.max(this.shakeAmp || 0, absorbed ? 0.05 : 0.11);
    }

    // ====== 高空不速之客 3D 发光飞碟（UFO） ======
    _ensureUfoMesh() {
      if (this._ufoGroup) return;
      const THREE = window.THREE;
      const grp = new THREE.Group();
      const bodyGeo = new THREE.CylinderGeometry(0.42, 0.72, 0.20, 24);
      const bodyMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(0xcbd5e1).convertSRGBToLinear(),
        metalness: 0.88,
        roughness: 0.20,
        emissive: new THREE.Color(0x1e293b).convertSRGBToLinear(),
        emissiveIntensity: 0.25
      });
      const body = new THREE.Mesh(bodyGeo, bodyMat);
      grp.add(body);

      const domeGeo = new THREE.SphereGeometry(0.36, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.55);
      const domeMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0x38f2ff).convertSRGBToLinear(),
        emissive: new THREE.Color(0x06b6d4).convertSRGBToLinear(),
        emissiveIntensity: 0.85,
        roughness: 0.08,
        transparent: true,
        opacity: 0.82
      });
      const dome = new THREE.Mesh(domeGeo, domeMat);
      dome.position.y = 0.06;
      grp.add(dome);

      const rimGeo = new THREE.TorusGeometry(0.68, 0.032, 8, 28);
      const rimMat = new THREE.MeshBasicMaterial({ color: 0xf43f5e });
      const rim = new THREE.Mesh(rimGeo, rimMat);
      rim.rotation.x = Math.PI / 2;
      rim.position.y = -0.02;
      grp.add(rim);
      this._ufoRimMat = rimMat;

      grp.visible = false;
      this.scene.add(grp);
      this._ufoGroup = grp;
    }

    setUfoTransform(visible, pos = null, rotZ = 0) {
      this._ensureUfoMesh();
      this._ufoGroup.visible = !!visible;
      if (visible && pos) {
        this._ufoGroup.position.set(pos.x, pos.y, pos.z);
        this._ufoGroup.rotation.y = this.time * 3.2;
        this._ufoGroup.rotation.z = rotZ;
        if (this._ufoRimMat) {
          this._ufoRimMat.color.setHex(Math.sin(this.time * 18) > 0 ? 0x38f2ff : 0xf43f5e);
        }
      }
    }

    triggerUfoCrashFx(pos) {
      if (!pos) return;
      this._emitFx(pos.x, pos.y, pos.z, 22, {
        color: [1.0, 0.84, 0.32],
        speed: 3.1,
        up: 2.2,
        life: 0.85,
        grav: 4.5
      });
      this._emitFx(pos.x, pos.y + 0.1, pos.z, 12, {
        color: [0.42, 0.48, 0.56],
        speed: 1.4,
        up: 1.5,
        life: 0.95,
        grav: -0.4
      });
      if (!this._fxInit) this._initFx();
      this.shakeAmp = Math.max(this.shakeAmp || 0, 0.09);
    }

    // 元素反应粒子特效（淬火锁定白烟 / 超导吸合青蓝电弧 / 超级弹射Q弹彩光）
    spawnReactionFx(kind, pos) {
      if (!pos) return;
      if (kind === 'quench_lock') {
        this._emitFx(pos.x, pos.y + 0.06, pos.z, 16, {
          color: [0.92, 0.96, 1.0],
          speed: 1.15,
          up: 1.65,
          life: 0.95,
          grav: -0.5
        });
      } else if (kind === 'super_mag') {
        this._emitFx(pos.x, pos.y + 0.06, pos.z, 16, {
          color: [0.22, 0.88, 1.0],
          speed: 2.1,
          up: 1.1,
          life: 0.55,
          grav: 1.4
        });
      } else if (kind === 'super_bounce') {
        this._emitFx(pos.x, pos.y + 0.06, pos.z, 14, {
          color: [1.0, 0.52, 0.78],
          speed: 1.85,
          up: 2.0,
          life: 0.68,
          grav: 4.0
        });
      }
    }

    // 完美对齐连击微光扩散 + 金色星点
    spawnPerfectRing(pos, combo = 1) {
      if (!pos) return;
      this.spawnRecordRing(pos);
      const cnt = Math.min(12, 5 + (combo || 1) * 2);
      this._emitFx(pos.x, pos.y + 0.12, pos.z, cnt, {
        color: [1.0, 0.88, 0.42],
        speed: 1.2,
        up: 1.3,
        life: 0.72,
        grav: 1.8
      });
    }

    // 破纪录持续刷新时的微弱星光粒子
    spawnRecordSparkles(pos) {
      if (!pos) return;
      this._emitFx(pos.x, pos.y + 0.15, pos.z, 8, { color: [1.0, 0.88, 0.45], speed: 1.05, up: 1.35, life: 0.85, grav: 1.2 });
    }

    // 首次破纪录：在刚落稳的骰子周围扩散一圈金色光环
    spawnRecordRing(pos) {
      if (!pos) return;
      const THREE = window.THREE;
      if (!this._recordRing) {
        const geo = new THREE.RingGeometry(0.46, 0.58, 36);
        const mat = new THREE.MeshBasicMaterial({
          color: 0xf7d778,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending
        });
        this._recordRing = new THREE.Mesh(geo, mat);
        this._recordRing.rotation.x = -Math.PI / 2;
        this._recordRing.visible = false;
        this._recordRing.renderOrder = 4;
        this.scene.add(this._recordRing);
      }
      this._recordRing.position.set(pos.x, pos.y, pos.z);
      this._recordRing.scale.setScalar(1.0);
      this._recordRing.material.opacity = 0.95;
      this._recordRing.visible = true;
      this._recordRingFx = { elapsed: 0, duration: 1.05 };
    }

    // 3D 空间历史最高纪录虚线（BEST 线）
    _ensureBestLine() {
      if (this._bestLine) return;
      const THREE = window.THREE;
      const pts = [new THREE.Vector3(-2.15, 0, 0), new THREE.Vector3(2.15, 0, 0)];
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      this._bestLineMat = new THREE.LineDashedMaterial({
        color: 0xf0c869,
        transparent: true,
        opacity: 0.48,
        dashSize: 0.18,
        gapSize: 0.12,
        depthWrite: false
      });
      this._bestLine = new THREE.Line(geo, this._bestLineMat);
      this._bestLine.computeLineDistances();
      this._bestLine.visible = false;
      this._bestLine.renderOrder = 1;
      this.scene.add(this._bestLine);
      this._bestLineY = 0;
      this._bestFlashFx = null;
    }

    setBestLineHeight(bestLayers) {
      this._ensureBestLine();
      const n = Math.max(0, Math.floor(Number(bestLayers) || 0));
      if (n <= 0) {
        this._bestLine.visible = false;
        this._bestLineY = 0;
        return;
      }
      this._bestLineY = n * DIE_SIZE;
      this._bestLine.position.set(0, this._bestLineY, 0);
      this._bestLine.visible = true;
    }

    flashBestLine() {
      this._ensureBestLine();
      if (!this._bestLine.visible) return;
      this._bestFlashFx = { elapsed: 0, duration: 1.35 };
    }

    // 将 3D 世界坐标投影到 2D 屏幕坐标（用于塔旁层数标签、BEST 标注与飘字）
    projectWorldToScreen(x, y, z) {
      if (!this.camera || !this.mountEl) return { x: 0, y: 0, visible: false };
      const THREE = window.THREE;
      const v = this._projVec || (this._projVec = new THREE.Vector3());
      v.set(x, y, z).project(this.camera);
      const w = this.mountEl.clientWidth || window.innerWidth;
      const h = this.mountEl.clientHeight || window.innerHeight;
      const visible = v.z >= -1 && v.z <= 1;
      return {
        x: (v.x * 0.5 + 0.5) * w,
        y: (-v.y * 0.5 + 0.5) * h,
        visible
      };
    }

    // 获取指定骰子顶部的 2D 屏幕坐标（用于拆弹倒计时数字显示）
    getDieTopScreenAnchor(id) {
      const node = this.dynamicMeshes.find((n) => n.id === Number(id));
      if (!node || !node.mesh) return null;
      const p = node.mesh.position;
      const half = DIE_HALF * ((node.mesh.userData && node.mesh.userData.baseScale) || 1.0);
      return this.projectWorldToScreen(p.x, p.y + half + 0.34, p.z);
    }

    // 沙漏缩水时同步刷新悬空待落骰基准高度
    refreshHoverSurfaceHeight(newSurfaceY) {
      this.hoverTargetSurfaceY = Math.max(0, Number(newSurfaceY) || 0);
      this.hoverBaseY = this.hoverTargetSurfaceY + (this.hoverDieHalf || DIE_HALF) + DROP_GAP;
    }

    // 5 种高能刺激骰视觉更新接口
    setBombVisualState(id, state, remain = 5.0) {
      const node = this.dynamicMeshes.find((n) => n.id === Number(id));
      const p = node && node.mesh ? node.mesh.position : null;
      if (node && node.mesh && node.mesh.userData.bombLedMat) {
        const led = node.mesh.userData.bombLedMat;
        if (state === 'armed') {
          const freq = remain <= 1.8 ? 24 : (remain <= 3.2 ? 14 : 7);
          const blink = Math.sin(this.time * freq) > 0;
          led.color.setHex(blink ? 0xff2222 : 0x450a0a);
        } else if (state === 'defused') {
          led.color.setHex(0x22c55e);
        } else if (state === 'exploded') {
          led.color.setHex(0xff8800);
        }
      }
      if (state === 'defused' && p) {
        this._emitFx(p.x, p.y + 0.2, p.z, 14, { color: [0.28, 0.95, 0.52], speed: 1.6, up: 1.5, life: 0.75, grav: 1.8 });
      } else if (state === 'exploded' && p) {
        if (!this._fxInit) this._initFx();
        this.shakeAmp = Math.max(this.shakeAmp || 0, 0.14);
        this._emitFx(p.x, p.y + 0.1, p.z, 22, { color: [1.0, 0.42, 0.12], speed: 3.4, up: 2.6, life: 0.75, grav: 5.5 });
      }
    }

    transformDieMesh(id, newCfg) {
      const node = this.dynamicMeshes.find((n) => n.id === Number(id));
      if (!node || !node.mesh || !newCfg) return;
      const oldMesh = node.mesh;
      const pos = oldMesh.position.clone();
      const quat = oldMesh.quaternion.clone();
      this.diceRoot.remove(oldMesh);
      const newMesh = this.createDieMesh(newCfg);
      newMesh.position.copy(pos);
      newMesh.quaternion.copy(quat);
      this.diceRoot.add(newMesh);
      node.mesh = newMesh;
      this._emitFx(pos.x, pos.y + 0.15, pos.z, 14, { color: [1.0, 0.85, 0.35], speed: 1.8, up: 1.8, life: 0.72, grav: 3.2 });
    }

    setDieScale(id, newScale) {
      const node = this.dynamicMeshes.find((n) => n.id === Number(id));
      if (!node || !node.mesh) return;
      const s = Math.max(0.5, Number(newScale) || 1.0);
      node.mesh.scale.setScalar(s);
      node.mesh.userData.baseScale = s;
      const p = node.mesh.position;
      this._emitFx(p.x, p.y, p.z, 4, { color: [0.95, 0.78, 0.38], speed: 0.55, up: 0.45, life: 0.45, grav: 2.8 });
    }

    setMotorActive(id, active) {
      const node = this.dynamicMeshes.find((n) => n.id === Number(id));
      if (!node || !node.mesh) return;
      node.motorVibrating = !!active;
    }

    setGlassCracked(id) {
      const node = this.dynamicMeshes.find((n) => n.id === Number(id));
      if (!node || !node.mesh || !node.mesh.userData.glassMats) return;
      const crackTex = this._getGlassCrackTex();
      const mats = node.mesh.userData.glassMats;
      for (let i = 0; i < mats.length; i++) {
        mats[i].map = crackTex;
        mats[i].opacity = 0.72;
        mats[i].needsUpdate = true;
      }
      const p = node.mesh.position;
      this._emitFx(p.x, p.y + 0.1, p.z, 8, { color: [0.85, 0.96, 1.0], speed: 1.2, up: 1.0, life: 0.45, grav: 4.5 });
    }

    shatterGlassMesh(id, pos) {
      const idx = this.dynamicMeshes.findIndex((n) => n.id === Number(id));
      let p = pos;
      if (idx !== -1) {
        const node = this.dynamicMeshes[idx];
        if (!p && node.mesh) p = node.mesh.position.clone();
        this.diceRoot.remove(node.mesh);
        this.diceRoot.remove(node.shadow);
        this.dynamicMeshes.splice(idx, 1);
      }
      if (p) {
        this._emitFx(p.x, p.y, p.z, 18, { color: [0.84, 0.96, 1.0], speed: 2.6, up: 1.6, life: 0.78, grav: 6.2 });
      }
    }

    // 获取塔顶右侧空白处锚点（沿当前相机屏幕右方向偏移，永不遮挡骰子）
    getTowerRightScreenAnchor() {
      if (this.dynamicMeshes.length === 0) return null;
      let topNode = this.dynamicMeshes[0];
      for (let i = 1; i < this.dynamicMeshes.length; i++) {
        if (this.dynamicMeshes[i].mesh.position.y > topNode.mesh.position.y) {
          topNode = this.dynamicMeshes[i];
        }
      }
      const p = topNode.mesh.position;
      const rightX = Math.cos(this.orbitYaw);
      const rightZ = -Math.sin(this.orbitYaw);
      const off = DIE_HALF + 0.42;
      return this.projectWorldToScreen(p.x + rightX * off, p.y, p.z + rightZ * off);
    }

    // 获取 BEST 虚线右端 2D 屏幕锚点
    getBestLineRightScreenAnchor() {
      if (!this._bestLine || !this._bestLine.visible || this._bestLineY <= 0) return null;
      const rightX = Math.cos(this.orbitYaw);
      const rightZ = -Math.sin(this.orbitYaw);
      return this.projectWorldToScreen(rightX * 1.65, this._bestLineY, rightZ * 1.65);
    }

    // ====== 高空失重（Zero Gravity）宇宙星空氛围 + 对象池星光粒子 ======
    _ensureZeroGVisuals() {
      if (this._zeroGInit) return;
      this._zeroGInit = true;
      const THREE = window.THREE;
      this._zeroGTarget = 0;
      this._zeroGCur = 0;
      this._spaceBgCol = new THREE.Color(0x06041a);
      this._origBgCol = this.scene.background ? this.scene.background.clone() : new THREE.Color(0x061028);
      this._origFogCol = this.scene.fog ? this.scene.fog.color.clone() : null;

      // 轻量级青紫边缘科幻补光（失重时平滑亮起）
      this._zeroGRimLight = new THREE.PointLight(0x6d5cff, 0, 18, 1.5);
      this._zeroGRimLight.position.set(2.4, 3.5, 2.2);
      this.scene.add(this._zeroGRimLight);

      // 对象池：56 颗向上缓缓漂浮的青/紫/白星光粒子
      const N = 56;
      const pos = new Float32Array(N * 3);
      const col = new Float32Array(N * 3);
      this._zeroGStarMeta = [];
      const palette = [[0.42, 0.92, 1.0], [0.72, 0.56, 1.0], [0.95, 0.97, 1.0]];
      for (let i = 0; i < N; i++) {
        const ang = Math.random() * Math.PI * 2;
        const rad = 1.2 + Math.random() * 4.4;
        const y = Math.random() * 8.5;
        pos[i * 3] = Math.cos(ang) * rad;
        pos[i * 3 + 1] = y;
        pos[i * 3 + 2] = Math.sin(ang) * rad;
        const c = palette[i % palette.length];
        col[i * 3] = c[0];
        col[i * 3 + 1] = c[1];
        col[i * 3 + 2] = c[2];
        this._zeroGStarMeta.push({
          x: pos[i * 3],
          z: pos[i * 3 + 2],
          yOff: y,
          speed: 0.65 + Math.random() * 0.9,
          phase: Math.random() * Math.PI * 2
        });
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      this._zeroGStarMat = new THREE.PointsMaterial({
        size: 0.14,
        vertexColors: true,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true
      });
      this._zeroGStars = new THREE.Points(geo, this._zeroGStarMat);
      this._zeroGStars.frustumCulled = false;
      this._zeroGStars.visible = false;
      this.scene.add(this._zeroGStars);
    }

    setZeroGVisual(active) {
      this._ensureZeroGVisuals();
      this._zeroGTarget = active ? 1 : 0;
    }

    // 侧风视听特效：半透明白色风线掠过 + 相机轻度左右摇晃后平滑回正
    _initWindStreaks() {
      const THREE = window.THREE;
      this._windGroup = new THREE.Group();
      this._windGroup.visible = false;
      this._windStreaks = [];
      const count = 9;
      for (let i = 0; i < count; i++) {
        const len = 1.6 + Math.random() * 1.4;
        const geo = new THREE.PlaneGeometry(len, 0.036 + Math.random() * 0.02);
        const mat = new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending
        });
        const mesh = new THREE.Mesh(geo, mat);
        this._windGroup.add(mesh);
        this._windStreaks.push({
          mesh,
          mat,
          offset: (i / count) * 8.5 - 4.2,
          yOff: -0.6 + (i / count) * 3.0 + (Math.random() - 0.5) * 0.35,
          zOff: (Math.random() - 0.5) * 2.8,
          speed: 7.5 + Math.random() * 4.5,
          maxOp: 0.26 + Math.random() * 0.24
        });
      }
      this.scene.add(this._windGroup);
      this._windFx = null;
      this._windCamSway = 0;
    }

    triggerWindEffect(dir = { x: 1, y: 0, z: 0 }, durationMs = 1500) {
      if (!this._windGroup) this._initWindStreaks();
      const len = Math.hypot(dir.x || 0, dir.z || 0) || 1;
      const dx = (dir.x || 1) / len;
      const dz = (dir.z || 0) / len;
      this._windFx = {
        elapsed: 0,
        duration: Math.max(0.6, (durationMs || 1500) / 1000),
        dirX: dx,
        dirZ: dz,
        yaw: Math.atan2(-dz, dx)
      };
      this._windGroup.rotation.y = this._windFx.yaw;
      this._windGroup.visible = true;
      for (let i = 0; i < this._windStreaks.length; i++) {
        const st = this._windStreaks[i];
        st.offset = -4.2 - Math.random() * 3.2;
      }
    }

    // 熔岩石化骰冷却过渡（红热岩浆 → 暗黑微紫黑曜石 + 白烟蒸汽）
    _applyObsidianStyle(mats, k) {
      if (!mats) return;
      const THREE = window.THREE;
      const cHot = this._cLavaHot || (this._cLavaHot = new THREE.Color(0xff4b1a).convertSRGBToLinear());
      const cCool = this._cLavaCool || (this._cLavaCool = new THREE.Color(0x1e152b).convertSRGBToLinear());
      const eHot = this._eLavaHot || (this._eLavaHot = new THREE.Color(0xff3b08).convertSRGBToLinear());
      const eCool = this._eLavaCool || (this._eLavaCool = new THREE.Color(0x4b1d78).convertSRGBToLinear());
      const cCur = this._cLavaCur || (this._cLavaCur = new THREE.Color());
      const eCur = this._eLavaCur || (this._eLavaCur = new THREE.Color());
      cCur.copy(cHot).lerp(cCool, k);
      eCur.copy(eHot).lerp(eCool, k);
      for (let i = 0; i < mats.length; i++) {
        mats[i].color.copy(cCur);
        mats[i].emissive.copy(eCur);
        mats[i].emissiveIntensity = 0.65 + (0.18 - 0.65) * k;
        mats[i].roughness = 0.34 + (0.18 - 0.34) * k;
      }
    }

    triggerLavaCooled(id, pos) {
      const node = this.dynamicMeshes.find((n) => n.id === Number(id));
      if (node && node.mesh && node.mesh.userData.lavaMats) {
        node.lavaCoolAnim = { t: 0, dur: 0.65 };
      }
      const p = pos || (node ? node.mesh.position : null);
      if (p) {
        this._emitFx(p.x, p.y + 0.15, p.z, 12, {
          color: [0.92, 0.94, 0.98],
          speed: 0.75,
          up: 1.4,
          life: 0.95,
          grav: -0.45
        });
      }
    }

    triggerSquash(id, strength = 1) {
      const node = this.dynamicMeshes.find((n) => n.id === Number(id));
      if (!node) return;
      node.sq = { t: 0, amp: Math.max(0.12, Math.min(0.32, 0.14 * strength + 0.06)) };
    }

    triggerCameraShake(amp = 0.14) {
      if (!this._fxInit) this._initFx();
      this.shakeAmp = Math.max(this.shakeAmp || 0, Math.min(0.24, Math.max(0.02, amp)));
    }

    _updateFx(dt) {
      if (!this._fxInit) this._initFx();
      const THREE = window.THREE;

      // 粒子
      let any = false;
      for (let i = 0; i < this.fxMax; i++) {
        if (this.fxLife[i] <= 0) continue;
        any = true;
        this.fxLife[i] -= dt;
        if (this.fxLife[i] <= 0) {
          this.fxCol[i * 3] = this.fxCol[i * 3 + 1] = this.fxCol[i * 3 + 2] = 0;
          continue;
        }
        this.fxVel[i * 3 + 1] -= this.fxGrav[i] * dt;
        this.fxPos[i * 3] += this.fxVel[i * 3] * dt;
        this.fxPos[i * 3 + 1] = Math.max(0.02, this.fxPos[i * 3 + 1] + this.fxVel[i * 3 + 1] * dt);
        this.fxPos[i * 3 + 2] += this.fxVel[i * 3 + 2] * dt;
        const f = this.fxLife[i] / this.fxMaxLife[i];
        const base = this.fxCol;
        base[i * 3] *= 1 - dt * 1.4 * (1 - f);
        base[i * 3 + 1] *= 1 - dt * 1.4 * (1 - f);
        base[i * 3 + 2] *= 1 - dt * 1.4 * (1 - f);
      }
      if (any) {
        this.fxPoints.geometry.attributes.position.needsUpdate = true;
        this.fxPoints.geometry.attributes.color.needsUpdate = true;
      }

      // 果冻 Q 弹挤压拉伸（兼容缩放尺寸）
      for (let i = 0; i < this.dynamicMeshes.length; i++) {
        const node = this.dynamicMeshes[i];
        const bs = (node.mesh.userData && node.mesh.userData.baseScale) || 1.0;
        if (node.sq) {
          node.sq.t += dt;
          if (node.sq.t > 0.7) {
            node.mesh.scale.set(bs, bs, bs);
            node.sq = null;
          } else {
            const s = node.sq.amp * Math.exp(-7 * node.sq.t) * Math.cos(24 * node.sq.t);
            node.mesh.scale.set(bs * (1 + s * 0.6), bs * (1 - s), bs * (1 + s * 0.6));
          }
        }
        if (node.lavaCoolAnim && node.mesh.userData && node.mesh.userData.lavaMats) {
          node.lavaCoolAnim.t += dt;
          const k = Math.min(1, node.lavaCoolAnim.t / node.lavaCoolAnim.dur);
          this._applyObsidianStyle(node.mesh.userData.lavaMats, k);
          if (k >= 1) {
            node.mesh.userData.lavaCoolProgress = 1;
            node.lavaCoolAnim = null;
          }
        }
        if (node.mesh.userData && node.mesh.userData.motorArcMat) {
          const am = node.mesh.userData.motorArcMat;
          if (node.motorVibrating) {
            am.color.setHex(Math.sin(this.time * 42) > 0 ? 0x38f2ff : 0xfacc15);
            am.opacity = 0.95;
          } else {
            am.color.setHex(0x38bdf8);
            am.opacity = 0.55;
          }
        }
      }

      // 陀螺骰发光金属环缓慢自转
      if (this._gyroRings && this._gyroRings.length) {
        this._gyroRings = this._gyroRings.filter((r) => r.parent && r.parent.parent);
        for (let i = 0; i < this._gyroRings.length; i++) {
          this._gyroRings[i].rotation.z += dt * 2.4;
        }
      }

      // 危楼重心预警：给晃动最剧烈且倾斜明显的骰子加红色边缘泛光
      this._creakCd = Math.max(0, this._creakCd - dt);
      let best = null;
      let bestScore = 0;
      let bestTilt = 0;
      const ax = this._tmpAxis || (this._tmpAxis = new THREE.Vector3());
      for (let i = 0; i < this.dynamicMeshes.length; i++) {
        const node = this.dynamicMeshes[i];
        const m = node.mesh;
        let rate = 0;
        if (node._pq && dt > 0.0001) {
          rate = node._pq.angleTo(m.quaternion) / dt;
          const lin = node._pp.distanceTo(m.position) / dt;
          rate = rate + lin * 0.6;
        } else {
          node._pq = new THREE.Quaternion();
          node._pp = new THREE.Vector3();
        }
        node._pq.copy(m.quaternion);
        node._pp.copy(m.position);

        let maxUp = 0;
        for (let k = 0; k < 3; k++) {
          ax.set(k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0).applyQuaternion(m.quaternion);
          if (Math.abs(ax.y) > maxUp) maxUp = Math.abs(ax.y);
        }
        const tilt = (Math.acos(Math.min(1, maxUp)) * 180) / Math.PI;
        if (tilt >= 18 && rate + tilt * 0.01 > bestScore) {
          bestScore = rate + tilt * 0.01;
          best = node;
          bestTilt = tilt;
        }
      }
      // 变色预警骰：按整座塔倾斜角 + 偏移风险实时变色（绿→黄→红）
      if (this._glowMeshes && this._glowMeshes.length) {
        let maxTiltAll = 0;
        let baseN = null;
        let topN = null;
        for (let i = 0; i < this.dynamicMeshes.length; i++) {
          const nd = this.dynamicMeshes[i];
          if (!baseN || nd.mesh.position.y < baseN.mesh.position.y) baseN = nd;
          if (!topN || nd.mesh.position.y > topN.mesh.position.y) topN = nd;
          let mu = 0;
          for (let k = 0; k < 3; k++) {
            ax.set(k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0).applyQuaternion(nd.mesh.quaternion);
            if (Math.abs(ax.y) > mu) mu = Math.abs(ax.y);
          }
          const tl = (Math.acos(Math.min(1, mu)) * 180) / Math.PI;
          if (tl > maxTiltAll) maxTiltAll = tl;
        }
        let lean = 0;
        if (baseN && topN && baseN !== topN) {
          lean = Math.hypot(topN.mesh.position.x - baseN.mesh.position.x, topN.mesh.position.z - baseN.mesh.position.z);
        }
        const riskT = Math.max(0, Math.min(1, Math.max(maxTiltAll / 32, lean / 0.62)));
        this._towerRisk = (this._towerRisk || 0) + (riskT - (this._towerRisk || 0)) * (1 - Math.exp(-5 * dt));
        const r = this._towerRisk;
        const col = this._glowCol || (this._glowCol = new THREE.Color());
        const cg = [0.12, 0.88, 0.42], cy = [1.0, 0.82, 0.14], cr = [1.0, 0.16, 0.12];
        const a = r < 0.5 ? cg : cy, b = r < 0.5 ? cy : cr, u = r < 0.5 ? r / 0.5 : (r - 0.5) / 0.5;
        col.setRGB(a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u);
        this._glowMeshes = this._glowMeshes.filter((m) => m.parent);
        for (const gm of this._glowMeshes) {
          for (const mt of gm.userData.glowMats) {
            mt.color.copy(col).lerp(new THREE.Color(1, 1, 1), 0.25);
            mt.emissive.copy(col);
            mt.emissiveIntensity = 0.55 + 0.35 * r;
          }
        }
      }

      let target = 0;
      if (best) {
        const tiltK = Math.max(0, Math.min(1, (bestTilt - 18) / 18));
        const moveK = Math.max(0, Math.min(1, bestScore / 1.2));
        target = tiltK * (0.4 + 0.6 * moveK);
        this.dangerMesh.position.copy(best.mesh.position);
        this.dangerMesh.quaternion.copy(best.mesh.quaternion);
        this.dangerMesh.scale.copy(best.mesh.scale).multiplyScalar(1.07);
        if (target > 0.35 && moveK > 0.2 && this._creakCd <= 0) {
          this._creakCd = 0.85;
          if (typeof this.onCreak === 'function') this.onCreak(target);
        }
      }
      this._dangerLevel += (target - this._dangerLevel) * (1 - Math.exp(-8 * dt));
      if (this._dangerLevel > 0.04) {
        this.dangerMesh.visible = true;
        this.dangerMat.opacity = (0.10 + 0.30 * this._dangerLevel) * (0.78 + 0.22 * Math.sin(this.time * 15));
      } else {
        this.dangerMesh.visible = false;
      }
    }

    getCurrentTremorAmplitude() {
      // 随叠放层数升高，手抖幅度微微增大
      return Math.min(0.115, 0.0085 + Math.max(0, this.hoverLevel - 1) * 0.0095);
    }

    update(dt) {
      const THREE = window.THREE;
      this.time += dt;

      // 1. 悬空骰子：本地操作端使用双频/三频手抖晃动，观战端对 18Hz 网络位置平滑插值
      if (this.hoverVisible && this.hoverMesh) {
        const t = this.time;
        if (this.isRemoteHover) {
          const lerpA = 1 - Math.exp(-18 * dt);
          this.hoverPrevPos.copy(this.hoverCurPos);
          this.hoverCurPos.lerp(this.remoteHoverPos, lerpA);
          this.hoverCurQuat.slerp(this.remoteHoverQuat, lerpA);
        } else {
          const amp = this.getCurrentTremorAmplitude();
          const jx = (Math.sin(t * 2.31) * 0.56 + Math.sin(t * 5.73 + 1.1) * 0.30 + Math.sin(t * 9.17 + 2.4) * 0.14) * amp;
          const jz = (Math.cos(t * 2.87 + 0.5) * 0.56 + Math.sin(t * 6.31 + 2.0) * 0.30 + Math.cos(t * 8.63 + 0.8) * 0.14) * amp;
          const jy = Math.sin(t * 1.95) * 0.018;

          this.hoverPrevPos.copy(this.hoverCurPos);
          this.hoverCurPos.set(this.aimX + jx, this.hoverBaseY + jy, this.aimZ + jz);
          if (dt > 0.001) {
            this.hoverHandVel.copy(this.hoverCurPos).sub(this.hoverPrevPos).divideScalar(dt);
            this.hoverHandVel.x = clamp(this.hoverHandVel.x, -1.2, 1.2);
            this.hoverHandVel.z = clamp(this.hoverHandVel.z, -1.2, 1.2);
          }

          // 细微的手腕微倾摇晃
          const tiltAmp = 0.012 + Math.min(0.032, (this.hoverLevel - 1) * 0.0025);
          const rx = Math.sin(t * 2.13 + 0.4) * tiltAmp;
          const rz = Math.cos(t * 2.59 + 1.3) * tiltAmp;
          const qWobble = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, rz, 'XYZ'));
          this.hoverCurQuat.copy(qWobble).multiply(this.hoverBaseQuat).normalize();
        }

        this.hoverMesh.position.copy(this.hoverCurPos);
        this.hoverMesh.quaternion.copy(this.hoverCurQuat);

        // 实时射线检测正下方最高接触面（已落骰子顶面或桌面底座 y = 0），兼容 1.25x 与 0.72x 缩放
        const curScale = this.hoverDieScale || 1.0;
        const curHalf = this.hoverDieHalf || DIE_HALF;
        const dieBottomY = this.hoverCurPos.y - curHalf;
        let contactY = 0;
        let hitCenterX = 0;
        let hitCenterZ = 0;
        let hasDieUnder = false;
        if (this.aimRaycaster && this.dynamicMeshes.length > 0) {
          this._rayOrigin.set(this.hoverCurPos.x, dieBottomY + 0.04, this.hoverCurPos.z);
          this.aimRaycaster.set(this._rayOrigin, this._rayDown);
          const targets = this.dynamicMeshes.map((n) => n.mesh);
          const hits = this.aimRaycaster.intersectObjects(targets, false);
          if (hits.length > 0) {
            contactY = Math.max(0, hits[0].point.y);
            const hitMesh = hits[0].object;
            hitCenterX = hitMesh.position.x;
            hitCenterZ = hitMesh.position.z;
            hasDieUnder = true;
          }
        }
        const sy = contactY + 0.01;

        // 等大投影框与柔和阴影紧贴接触面（自动匹配巨无霸 1.25x / 迷你 0.72x 尺寸）
        const yaw = this.hoverYaw || 0;
        this.aimBoxGroup.position.set(this.hoverCurPos.x, sy, this.hoverCurPos.z);
        this.aimBoxGroup.rotation.y = yaw;
        this.aimBoxGroup.scale.set(curScale, 1, curScale);
        this.aimShadowMesh.position.set(this.hoverCurPos.x, sy - 0.004, this.hoverCurPos.z);
        this.aimShadowMesh.scale.set(curScale, curScale, 1);

        // 对齐中心时投影框轻微泛绿提示
        const alignDist = hasDieUnder
          ? Math.hypot(this.hoverCurPos.x - hitCenterX, this.hoverCurPos.z - hitCenterZ)
          : (this.dynamicMeshes.length === 0 ? Math.hypot(this.hoverCurPos.x, this.hoverCurPos.z) : 99);
        const isAligned = alignDist <= 0.13;
        const targetCol = isAligned ? this._aimColorGreen : this._aimColorGold;
        this.aimBoxBorderMat.color.lerp(targetCol, 0.25);
        this.aimBoxFillMat.color.lerp(targetCol, 0.25);
        this.aimCornerMat.color.lerp(targetCol, 0.25);
        this.aimBoxFillMat.opacity = isAligned ? (0.24 + Math.sin(t * 5.0) * 0.05) : (0.14 + Math.sin(t * 3.8) * 0.03);
        this.aimBoxBorderMat.opacity = isAligned ? 0.98 : 0.85;

        // 4 条极细半透明垂直对齐虚线（待落骰底面四角 → 投影框四角）
        const cosY = Math.cos(yaw);
        const sinY = Math.sin(yaw);
        const h = curHalf;
        const corners = [
          [-h, -h],
          [h, -h],
          [h, h],
          [-h, h]
        ];
        const linePos = this.aimCornerLines.geometry.attributes.position;
        for (let i = 0; i < 4; i++) {
          const lx = corners[i][0];
          const lz = corners[i][1];
          const wx = this.hoverCurPos.x + (lx * cosY + lz * sinY);
          const wz = this.hoverCurPos.z + (-lx * sinY + lz * cosY);
          linePos.setXYZ(i * 2, wx, dieBottomY, wz);
          linePos.setXYZ(i * 2 + 1, wx, sy, wz);
        }
        linePos.needsUpdate = true;
        this.aimCornerLines.computeLineDistances();
      }

      // 1b. 观战端纯渲染插值（将 25Hz 快照丝滑补间到 60/120Hz 屏幕）
      if (this.remoteRenderMode) {
        const netA = 1 - Math.exp(-26 * dt);
        for (let i = 0; i < this.dynamicMeshes.length; i++) {
          const node = this.dynamicMeshes[i];
          if (!node.netTargetPos || !node.netTargetQuat) continue;
          node.mesh.position.lerp(node.netTargetPos, netA);
          node.mesh.quaternion.slerp(node.netTargetQuat, netA);

          const p = node.mesh.position;
          node.shadow.position.x = p.x;
          node.shadow.position.z = p.z;
          const h = Math.max(0, p.y - DIE_HALF);
          const fade = clamp(1 - h / 3.2, 0.08, 1);
          node.shadow.material.opacity = 0.72 * fade * fade;
          const sc = 1 + h * 0.12;
          node.shadow.scale.set(sc, sc, 1);
        }
      }

      // 2. 漂浮香槟金尘粒子
      if (this.goldDust && this.dustMeta) {
        const pos = this.goldDust.geometry.attributes.position.array;
        for (let i = 0; i < this.dustMeta.length; i++) {
          const m = this.dustMeta[i];
          pos[i * 3] = m.bx + Math.sin(this.time * m.speed + m.phase) * m.amp;
          pos[i * 3 + 1] = m.by + this.camLookY * 0.55 + Math.cos(this.time * m.speed * 0.72 + m.phase) * m.amp * 0.85;
          pos[i * 3 + 2] = m.bz + Math.cos(this.time * m.speed * 0.6 + m.phase) * m.amp * 0.7;
        }
        this.goldDust.geometry.attributes.position.needsUpdate = true;
      }

      // 2b. 圆台边缘霓虹 LED 灯带与中心光环柔和呼吸脉冲
      const neonPulse = 0.5 + 0.5 * Math.sin(this.time * 1.9);
      if (this._neonCyanLedMat) this._neonCyanLedMat.opacity = 0.72 + neonPulse * 0.26;
      if (this._neonMagLedMat) this._neonMagLedMat.opacity = 0.58 + (1 - neonPulse) * 0.28;
      if (this._basePadInnerMat) this._basePadInnerMat.opacity = 0.30 + neonPulse * 0.18;
      if (this._basePadOuterMat) this._basePadOuterMat.opacity = 0.18 + (1 - neonPulse) * 0.14;

      // 3. 相机平滑阻尼追踪（环绕旋转 + 随塔抬升）
      const alpha = 1 - Math.exp(-8.5 * dt);
      this.orbitYaw = lerp(this.orbitYaw, this.targetOrbitYaw, alpha);
      this.orbitPitch = lerp(this.orbitPitch, this.targetOrbitPitch, alpha);
      this.orbitDist = lerp(this.orbitDist, this.targetOrbitDist, alpha);
      this.camLookY = lerp(this.camLookY, this.targetCamLookY, 1 - Math.exp(-5.0 * dt));

      const horiz = Math.cos(this.orbitPitch) * this.orbitDist;
      const cx = Math.sin(this.orbitYaw) * horiz;
      const cy = Math.max(0.45, this.camLookY + Math.sin(this.orbitPitch) * this.orbitDist);
      const cz = Math.cos(this.orbitYaw) * horiz;

      let shx = 0, shy = 0, shz = 0;
      if (this.shakeAmp > 0.0008) {
        shx = (Math.random() - 0.5) * this.shakeAmp;
        shy = (Math.random() - 0.5) * this.shakeAmp;
        shz = (Math.random() - 0.5) * this.shakeAmp;
        this.shakeAmp *= Math.exp(-9 * dt);
      }
      // 侧风白色风线与相机左右摇晃更新
      let targetWindSway = 0;
      if (this._windFx && this._windGroup) {
        this._windFx.elapsed += dt;
        const wt = this._windFx.elapsed / this._windFx.duration;
        if (wt >= 1) {
          this._windFx = null;
          this._windGroup.visible = false;
        } else {
          const env = Math.sin(wt * Math.PI);
          // 先左后右再轻微回弹的紧张相机晃动
          targetWindSway = env * Math.sin(wt * Math.PI * 2.5) * 0.24;
          const baseY = Math.max(0.8, this.camLookY);
          for (let i = 0; i < this._windStreaks.length; i++) {
            const st = this._windStreaks[i];
            st.offset += st.speed * dt;
            if (st.offset > 4.6) st.offset = -4.6;
            st.mesh.position.set(st.offset, Math.max(0.25, baseY + st.yOff), st.zOff);
            const edgeFade = 1 - Math.min(1, Math.abs(st.offset) / 4.6);
            st.mat.opacity = st.maxOp * env * edgeFade;
          }
        }
      }
      this._windCamSway = (this._windCamSway || 0) + (targetWindSway - (this._windCamSway || 0)) * (1 - Math.exp(-7.5 * dt));
      if (Math.abs(this._windCamSway) < 0.0005 && !this._windFx) {
        this._windCamSway = 0;
      }
      const swayRightX = Math.cos(this.orbitYaw) * (this._windCamSway || 0);
      const swayRightZ = -Math.sin(this.orbitYaw) * (this._windCamSway || 0);

      this.camera.position.set(cx + shx + swayRightX, cy + shy, cz + shz + swayRightZ);
      this.camera.lookAt(swayRightX * 0.35, this.camLookY, swayRightZ * 0.35);

      // 更新 3D BEST 虚线朝向与破纪录闪烁 / 金色扩散光环
      if (this._bestLine && this._bestLine.visible) {
        this._bestLine.rotation.y = this.orbitYaw;
        if (this._bestFlashFx) {
          this._bestFlashFx.elapsed += dt;
          const ft = this._bestFlashFx.elapsed / this._bestFlashFx.duration;
          if (ft >= 1) {
            this._bestFlashFx = null;
            this._bestLineMat.opacity = 0.48;
            this._bestLineMat.color.setHex(0xf0c869);
          } else {
            const pulse = 0.5 + 0.5 * Math.sin(ft * Math.PI * 6);
            this._bestLineMat.opacity = 0.55 + 0.45 * pulse * (1 - ft * 0.5);
            this._bestLineMat.color.setHex(pulse > 0.5 ? 0xfff3b0 : 0xf0c869);
          }
        }
      }
      if (this._recordRing && this._recordRingFx) {
        this._recordRingFx.elapsed += dt;
        const rt = this._recordRingFx.elapsed / this._recordRingFx.duration;
        if (rt >= 1) {
          this._recordRingFx = null;
          this._recordRing.visible = false;
        } else {
          const ease = 1 - Math.pow(1 - rt, 3);
          this._recordRing.scale.setScalar(1.0 + ease * 2.6);
          this._recordRing.material.opacity = 0.92 * (1 - rt);
        }
      }

      // 更新高空失重宇宙背景、青紫微光与向上漂浮星光粒子池
      if (this._zeroGInit) {
        this._zeroGCur += (this._zeroGTarget - this._zeroGCur) * (1 - Math.exp(-3.6 * dt));
        if (this._zeroGCur < 0.005 && this._zeroGTarget === 0) this._zeroGCur = 0;
        const zg = this._zeroGCur;
        if (this.scene.fog && this._origFogCol) {
          this.scene.fog.color.copy(this._origFogCol).lerp(this._spaceBgCol, zg * 0.85);
        }
        if (this._zeroGRimLight) {
          this._zeroGRimLight.intensity = zg * 2.8;
          this._zeroGRimLight.position.y = Math.max(2.0, this.camLookY + 1.2);
        }
        if (this._zeroGStars) {
          this._zeroGStars.visible = zg > 0.02;
          if (this._zeroGStars.visible) {
            this._zeroGStarMat.opacity = zg * 0.88;
            const pArr = this._zeroGStars.geometry.attributes.position.array;
            const baseY = Math.max(0, this.camLookY - 3.6);
            for (let i = 0; i < this._zeroGStarMeta.length; i++) {
              const m = this._zeroGStarMeta[i];
              m.yOff = (m.yOff + m.speed * dt) % 8.5;
              pArr[i * 3] = m.x + Math.sin(this.time * 1.4 + m.phase) * 0.14;
              pArr[i * 3 + 1] = baseY + m.yOff;
              pArr[i * 3 + 2] = m.z + Math.cos(this.time * 1.2 + m.phase) * 0.14;
            }
            this._zeroGStars.geometry.attributes.position.needsUpdate = true;
          }
        }
      }

      // 更新高空渡劫乌云暗化与闪电消散
      if (this._boltInit) {
        this._stormDarkCur += (this._stormDarkTarget - this._stormDarkCur) * (1 - Math.exp(-4.5 * dt));
        if (this._stormDarkCur > 0.02 && this.keyLight) {
          this.keyLight.intensity = 2.35 * (1 - this._stormDarkCur * 0.48);
        } else if (this.keyLight && this.keyLight.intensity < 2.34) {
          this.keyLight.intensity = 2.35;
        }
        if (this._boltAnim) {
          this._boltAnim.t += dt;
          const k = this._boltAnim.t / this._boltAnim.dur;
          if (k >= 1) {
            this._boltAnim = null;
            this._boltLine.visible = false;
          } else {
            this._boltMat.opacity = (1 - k) * (0.65 + 0.35 * Math.sin(this.time * 65));
          }
        }
      }

      this._updateAltitudeVisuals(dt);
      this._updateFx(dt);

      // 主光与阴影正交框跟随塔高平滑上移，保证高塔顶部与底座阴影始终清晰锐利
      const focusY = Math.max(0, this.camLookY - 0.85);
      this.keyLightTarget.position.set(0, focusY, 0);
      this.keyLight.position.set(-8.8, 7.6 + focusY, 4.2);
      const desiredSc = clamp(6.2 + focusY * 0.85, 6.2, this.isOverviewMode ? 16.0 : 14.0);
      if (Math.abs(this.keyLight.shadow.camera.right - desiredSc) > 0.15) {
        this.keyLight.shadow.camera.left = -desiredSc;
        this.keyLight.shadow.camera.right = desiredSc;
        this.keyLight.shadow.camera.top = desiredSc;
        this.keyLight.shadow.camera.bottom = -desiredSc;
        this.keyLight.shadow.camera.updateProjectionMatrix();
      }
      if (this.spotLight) {
        this.spotLight.position.y = 12.8 + focusY;
        this.spotLight.target.position.y = 0.6 + focusY;
      }

      this.renderer.render(this.scene, this.camera);
    }

    resize() {
      const w = Math.max(1, Math.round(this.mountEl.clientWidth || this.mountEl.getBoundingClientRect().width || window.innerWidth));
      const h = Math.max(1, Math.round(this.mountEl.clientHeight || this.mountEl.getBoundingClientRect().height || window.innerHeight));
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h, false);
    }
  }

  window.StackScene3D = StackScene3D;
  window.STACK_FACE_ROTATIONS = FACE_ROTATIONS;
})();
