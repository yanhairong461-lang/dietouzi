(function () {
  function drawRoundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = (e) => reject(e);
      img.src = src;
    });
  }

  function drawCornerAccent(ctx, cx, cy, sx, sy) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(sx, sy);
    ctx.strokeStyle = '#f0c875';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(0, 22);
    ctx.lineTo(0, 0);
    ctx.lineTo(22, 0);
    ctx.stroke();

    ctx.fillStyle = '#f0c875';
    ctx.beginPath();
    ctx.arc(8, 8, 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  async function generate(url, roomCode = '') {
    if (typeof window.qrcode !== 'function') {
      throw new Error('未加载本地二维码组件');
    }

    const W = 750;
    const H = 1240;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    // 1. Deep royal-blue velvet radial background
    const bg = ctx.createRadialGradient(W * 0.5, H * 0.42, 40, W * 0.5, H * 0.5, H * 0.72);
    bg.addColorStop(0, '#163e96');
    bg.addColorStop(0.45, '#0a2159');
    bg.addColorStop(1, '#030d28');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Subtle velvet grain texture
    for (let i = 0; i < 6500; i++) {
      const x = Math.random() * W;
      const y = Math.random() * H;
      const a = Math.random() * 0.032;
      ctx.fillStyle = Math.random() > 0.5 ? `rgba(120, 175, 255, ${a})` : `rgba(2, 8, 24, ${a})`;
      ctx.fillRect(x, y, 2, 2);
    }

    // Soft champagne-gold floating dust specks
    for (let i = 0; i < 36; i++) {
      const x = 60 + Math.random() * (W - 120);
      const y = 70 + Math.random() * (H - 140);
      const r = 1 + Math.random() * 2.6;
      const dg = ctx.createRadialGradient(x, y, 0, x, y, r * 2.5);
      dg.addColorStop(0, 'rgba(246, 214, 138, 0.34)');
      dg.addColorStop(1, 'rgba(246, 214, 138, 0)');
      ctx.fillStyle = dg;
      ctx.beginPath();
      ctx.arc(x, y, r * 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Champagne-gold double hairline borders + corner ornaments
    drawRoundRect(ctx, 30, 30, W - 60, H - 60, 34);
    ctx.strokeStyle = '#e6be68';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    drawRoundRect(ctx, 44, 44, W - 88, H - 88, 26);
    ctx.strokeStyle = 'rgba(240, 200, 117, 0.45)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    drawCornerAccent(ctx, 62, 62, 1, 1);
    drawCornerAccent(ctx, W - 62, 62, -1, 1);
    drawCornerAccent(ctx, 62, H - 62, 1, -1);
    drawCornerAccent(ctx, W - 62, H - 62, -1, -1);

    // 3. Top exclusive Logo +「来一局」title
    const logoSize = 148;
    const logoX = (W - logoSize) / 2;
    const logoY = 104;

    // Soft halo behind Logo
    const halo = ctx.createRadialGradient(W / 2, logoY + logoSize / 2, 20, W / 2, logoY + logoSize / 2, 138);
    halo.addColorStop(0, 'rgba(240, 200, 117, 0.32)');
    halo.addColorStop(1, 'rgba(240, 200, 117, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(W / 2, logoY + logoSize / 2, 138, 0, Math.PI * 2);
    ctx.fill();

    // Gold border frame for Logo
    ctx.save();
    drawRoundRect(ctx, logoX - 4, logoY - 4, logoSize + 8, logoSize + 8, 36);
    const frameGrad = ctx.createLinearGradient(logoX, logoY, logoX + logoSize, logoY + logoSize);
    frameGrad.addColorStop(0, '#f6d98c');
    frameGrad.addColorStop(0.5, '#b88a34');
    frameGrad.addColorStop(1, '#f0c875');
    ctx.fillStyle = frameGrad;
    ctx.fill();

    drawRoundRect(ctx, logoX, logoY, logoSize, logoSize, 32);
    ctx.clip();
    try {
      const logoImg = await loadImage('assets/logo.png');
      ctx.drawImage(logoImg, logoX, logoY, logoSize, logoSize);
    } catch (_) {
      ctx.fillStyle = '#0f3894';
      ctx.fillRect(logoX, logoY, logoSize, logoSize);
    }
    ctx.restore();

    // Brand title
    ctx.fillStyle = '#faf2e4';
    ctx.font = 'bold 58px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('来一局 · 叠骰子', W / 2, 314);

    // Thin gold rule under title
    const lineGrad = ctx.createLinearGradient(W / 2 - 120, 0, W / 2 + 120, 0);
    lineGrad.addColorStop(0, 'rgba(240, 200, 117, 0)');
    lineGrad.addColorStop(0.5, 'rgba(240, 200, 117, 0.85)');
    lineGrad.addColorStop(1, 'rgba(240, 200, 117, 0)');
    ctx.strokeStyle = lineGrad;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(W / 2 - 120, 360);
    ctx.lineTo(W / 2 + 120, 360);
    ctx.stroke();

    // Optional online room pill
    if (roomCode) {
      const pillW = 200;
      const pillH = 44;
      const px = (W - pillW) / 2;
      const py = 382;
      drawRoundRect(ctx, px, py, pillW, pillH, 22);
      ctx.fillStyle = 'rgba(240, 200, 117, 0.16)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(240, 200, 117, 0.65)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#f2dca6';
      ctx.font = '600 24px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(`房间 #${roomCode}`, W / 2, py + pillH / 2 + 1);
    }

    // 4. Center warm bone-china QR card + crisp local QR matrix
    const cardSize = 468;
    const cardX = (W - cardSize) / 2;
    const cardY = roomCode ? 458 : 428;

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.48)';
    ctx.shadowBlur = 34;
    ctx.shadowOffsetY = 14;
    drawRoundRect(ctx, cardX, cardY, cardSize, cardSize, 34);
    ctx.fillStyle = '#faf2e4';
    ctx.fill();
    ctx.restore();

    drawRoundRect(ctx, cardX, cardY, cardSize, cardSize, 34);
    ctx.strokeStyle = '#e6be68';
    ctx.lineWidth = 3;
    ctx.stroke();

    const qr = window.qrcode(0, 'M');
    qr.addData(String(url || window.location.href));
    qr.make();
    const count = qr.getModuleCount();
    const qrTarget = 388;
    const cell = Math.floor(qrTarget / count);
    const qrDrawSize = cell * count;
    const qx = Math.round((W - qrDrawSize) / 2);
    const qy = Math.round(cardY + (cardSize - qrDrawSize) / 2);

    ctx.fillStyle = '#081b45';
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) {
          ctx.fillRect(qx + c * cell, qy + r * cell, cell, cell);
        }
      }
    }

    // 5. Bottom prominent champagne-gold passcode pill + footer hint
    const codePillW = 396;
    const codePillH = 74;
    const codePillX = (W - codePillW) / 2;
    const codePillY = cardY + cardSize + 58;

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.38)';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 8;
    drawRoundRect(ctx, codePillX, codePillY, codePillW, codePillH, 37);
    const goldPill = ctx.createLinearGradient(codePillX, codePillY, codePillX, codePillY + codePillH);
    goldPill.addColorStop(0, '#f4d689');
    goldPill.addColorStop(1, '#d4a342');
    ctx.fillStyle = goldPill;
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = '#2d1c05';
    ctx.font = 'bold 34px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
    ctx.fillText('3D 叠骰子 · 扫码同桌叠塔', W / 2, codePillY + codePillH / 2 + 1);

    ctx.fillStyle = 'rgba(242, 220, 166, 0.84)';
    ctx.font = '500 22px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
    ctx.fillText('长按保存或直接转发微信好友 · 扫码即刻开局', W / 2, codePillY + codePillH + 54);

    return canvas.toDataURL('image/png');
  }

  window.LaiYiJuPoster = { generate };
})();
