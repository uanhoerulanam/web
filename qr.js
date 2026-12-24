/* ANXERO - QR "Bagikan Aplikasi" di setiap halaman aplikasi.
   Berdiri sendiri: pembuat QR ada di file ini (tanpa library luar / tanpa internet). */
(function () {
  "use strict";

  /* ================= Pembuat QR (level koreksi M, mode byte, versi 1-20) ================= */
  var ECC_PER_BLOCK = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26];
  var NUM_BLOCKS = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14];
  var MAX_VER = 19;

  function rawModules(v) {
    var r = (16 * v + 128) * v + 64;
    if (v >= 2) { var n = Math.floor(v / 7) + 2; r -= (25 * n - 10) * n - 55; if (v >= 7) r -= 36; }
    return r;
  }
  function dataCapacity(v) {
    return Math.floor(rawModules(v) / 8) - ECC_PER_BLOCK[v] * NUM_BLOCKS[v];
  }
  function utf8(s) {
    var out = [], b = unescape(encodeURIComponent(s));
    for (var i = 0; i < b.length; i++) out.push(b.charCodeAt(i));
    return out;
  }
  function gfMul(x, y) {
    var z = 0;
    for (var i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; }
    return z;
  }
  function rsDivisor(deg) {
    var r = [], i, j;
    for (i = 0; i < deg - 1; i++) r.push(0);
    r.push(1);
    var root = 1;
    for (i = 0; i < deg; i++) {
      for (j = 0; j < deg; j++) {
        r[j] = gfMul(r[j], root);
        if (j + 1 < deg) r[j] ^= r[j + 1];
      }
      root = gfMul(root, 2);
    }
    return r;
  }
  function rsRemainder(data, div) {
    var r = div.map(function () { return 0; });
    data.forEach(function (b) {
      var f = b ^ r.shift();
      r.push(0);
      div.forEach(function (c, i) { r[i] ^= gfMul(c, f); });
    });
    return r;
  }
  function alignPos(v) {
    if (v === 1) return [];
    var n = Math.floor(v / 7) + 2, size = v * 4 + 17;
    var step = Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2;
    var res = [6];
    for (var p = size - 7; res.length < n; p -= step) res.splice(1, 0, p);
    return res;
  }

  function make(text) {
    var bytes = utf8(text), ver = 0, i, j;
    for (var v = 1; v <= MAX_VER; v++) {
      var cc = v <= 9 ? 8 : 16;
      if (4 + cc + bytes.length * 8 <= dataCapacity(v) * 8) { ver = v; break; }
    }
    if (!ver) throw new Error("Teks terlalu panjang untuk QR");
    var size = ver * 4 + 17;

    /* --- bit data --- */
    var bits = [];
    function put(val, len) { for (var k = len - 1; k >= 0; k--) bits.push((val >>> k) & 1); }
    put(4, 4);
    put(bytes.length, ver <= 9 ? 8 : 16);
    bytes.forEach(function (b) { put(b, 8); });
    var capBits = dataCapacity(ver) * 8;
    put(0, Math.min(4, capBits - bits.length));
    put(0, (8 - bits.length % 8) % 8);
    for (var pad = 0xec; bits.length < capBits; pad ^= 0xec ^ 0x11) put(pad, 8);
    var data = [];
    for (i = 0; i < bits.length; i += 8) {
      var by = 0;
      for (j = 0; j < 8; j++) by = (by << 1) | bits[i + j];
      data.push(by);
    }

    /* --- koreksi kesalahan + interleave --- */
    var nb = NUM_BLOCKS[ver], eccLen = ECC_PER_BLOCK[ver];
    var raw = Math.floor(rawModules(ver) / 8);
    var nShort = nb - raw % nb, shortLen = Math.floor(raw / nb);
    var div = rsDivisor(eccLen), blocks = [], k = 0;
    for (i = 0; i < nb; i++) {
      var dat = data.slice(k, k + shortLen - eccLen + (i < nShort ? 0 : 1));
      k += dat.length;
      var ecc = rsRemainder(dat, div);
      if (i < nShort) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    var all = [];
    for (i = 0; i < blocks[0].length; i++) {
      for (j = 0; j < nb; j++) {
        if (i !== shortLen - eccLen || j >= nShort) all.push(blocks[j][i]);
      }
    }

    /* --- matriks --- */
    var m = [], fn = [];
    for (i = 0; i < size; i++) { m.push(new Array(size).fill(false)); fn.push(new Array(size).fill(false)); }
    function setF(x, y, dark) { m[y][x] = dark; fn[y][x] = true; }

    for (i = 0; i < size; i++) { setF(6, i, i % 2 === 0); setF(i, 6, i % 2 === 0); }
    function finder(cx, cy) {
      for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
        var d = Math.max(Math.abs(dx), Math.abs(dy)), x = cx + dx, y = cy + dy;
        if (x >= 0 && x < size && y >= 0 && y < size) setF(x, y, d !== 2 && d !== 4);
      }
    }
    finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
    var ap = alignPos(ver), na = ap.length;
    for (i = 0; i < na; i++) for (j = 0; j < na; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === na - 1) || (i === na - 1 && j === 0)) continue;
      for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) {
        setF(ap[i] + dx, ap[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
    function drawFormat(mask) {
      var d = (0 << 3) | mask, r = d; /* level M = 0 */
      for (var q = 0; q < 10; q++) r = (r << 1) ^ ((r >>> 9) * 0x537);
      var f = ((d << 10) | r) ^ 0x5412;
      function bit(n) { return ((f >>> n) & 1) !== 0; }
      for (var a = 0; a <= 5; a++) setF(8, a, bit(a));
      setF(8, 7, bit(6)); setF(8, 8, bit(7)); setF(7, 8, bit(8));
      for (var b = 9; b < 15; b++) setF(14 - b, 8, bit(b));
      for (var c = 0; c < 8; c++) setF(size - 1 - c, 8, bit(c));
      for (var e = 8; e < 15; e++) setF(8, size - 15 + e, bit(e));
      setF(8, size - 8, true);
    }
    drawFormat(0);
    if (ver >= 7) {
      var rr = ver;
      for (i = 0; i < 12; i++) rr = (rr << 1) ^ ((rr >>> 11) * 0x1f25);
      var vb = (ver << 12) | rr;
      for (i = 0; i < 18; i++) {
        var dk = ((vb >>> i) & 1) !== 0, a = size - 11 + i % 3, b = Math.floor(i / 3);
        setF(a, b, dk); setF(b, a, dk);
      }
    }

    /* --- tempatkan data --- */
    var idx = 0;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) {
        for (j = 0; j < 2; j++) {
          var x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - vert : vert;
          if (!fn[y][x] && idx < all.length * 8) {
            m[y][x] = ((all[idx >>> 3] >>> (7 - (idx & 7))) & 1) !== 0;
            idx++;
          }
        }
      }
    }

    /* --- pilih mask terbaik --- */
    function applyMask(mask) {
      for (var y = 0; y < size; y++) for (var x = 0; x < size; x++) {
        var inv;
        switch (mask) {
          case 0: inv = (x + y) % 2 === 0; break;
          case 1: inv = y % 2 === 0; break;
          case 2: inv = x % 3 === 0; break;
          case 3: inv = (x + y) % 3 === 0; break;
          case 4: inv = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
          case 5: inv = x * y % 2 + x * y % 3 === 0; break;
          case 6: inv = (x * y % 2 + x * y % 3) % 2 === 0; break;
          default: inv = ((x + y) % 2 + x * y % 3) % 2 === 0;
        }
        if (!fn[y][x] && inv) m[y][x] = !m[y][x];
      }
    }
    function penalty() {
      var p = 0, x, y, run, c, line;
      function runs(get) {
        for (var a = 0; a < size; a++) {
          run = 1; line = [];
          for (var b = 0; b < size; b++) {
            c = get(a, b); line.push(c);
            if (b > 0 && c === get(a, b - 1)) { run++; if (run === 5) p += 3; else if (run > 5) p++; }
            else run = 1;
          }
          var s = line.map(function (t) { return t ? "1" : "0"; }).join("");
          var t1 = s.split("00001011101").length - 1, t2 = s.split("10111010000").length - 1;
          p += (t1 + t2) * 40;
        }
      }
      runs(function (a, b) { return m[a][b]; });
      runs(function (a, b) { return m[b][a]; });
      for (y = 0; y < size - 1; y++) for (x = 0; x < size - 1; x++) {
        var col = m[y][x];
        if (col === m[y][x + 1] && col === m[y + 1][x] && col === m[y + 1][x + 1]) p += 3;
      }
      var dark = 0;
      m.forEach(function (row) { row.forEach(function (t) { if (t) dark++; }); });
      var total = size * size;
      p += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
      return p;
    }
    var best = 0, bestP = Infinity;
    for (var mk = 0; mk < 8; mk++) {
      applyMask(mk); drawFormat(mk);
      var pn = penalty();
      if (pn < bestP) { bestP = pn; best = mk; }
      applyMask(mk);
    }
    applyMask(best); drawFormat(best);
    return m;
  }

  if (typeof module !== "undefined" && module.exports) { module.exports = { make: make }; return; }
  if (typeof document === "undefined") return;

  /* ================= Tampilan: tombol + popup ================= */
  if (window.__anxeroQR) return;
  window.__anxeroQR = 1;

  var css =
    ".qr-row{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-top:14px}" +
    ".qr-badge{display:inline-flex;align-items:center;gap:9px;height:44px;padding:0 15px 0 8px;border-radius:12px;border:1px solid #1f5c4d;background:#0f2a26;color:#8ff0cf;font-size:13px;font-weight:800;animation:qrIn .5s .25s cubic-bezier(.2,.8,.2,1) backwards}" +
    ".qr-tick{position:relative;width:26px;height:26px;border-radius:50%;background:#31d6a2;display:grid;place-items:center;flex:none;animation:qrRing 2.4s 1s infinite}" +
    ".qr-tick svg{width:16px;height:16px;fill:none;stroke:#06251d;stroke-width:3;stroke-linecap:round;stroke-linejoin:round}" +
    ".qr-tick path{stroke-dasharray:24;stroke-dashoffset:0;animation:qrDraw .55s .6s ease-out backwards}" +
    "@keyframes qrIn{from{opacity:0;transform:translateX(-10px) scale(.9)}to{opacity:1;transform:none}}" +
    "@keyframes qrDraw{from{stroke-dashoffset:24}to{stroke-dashoffset:0}}" +
    "@keyframes qrRing{0%{box-shadow:0 0 0 0 #31d6a290}70%,100%{box-shadow:0 0 0 9px #31d6a200}}" +
    ".qr-open svg{width:18px;height:18px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}" +
    /* popup lebih ramping, selalu muat di layar */
    ".qr-box{width:min(100%,340px)}" +
    ".modal-box.qr-box{padding:14px 14px 12px;max-height:calc(100vh - 20px);max-height:calc(100dvh - 20px);overflow-y:auto;-webkit-overflow-scrolling:touch}" +
    ".qr-title{font-size:15px;font-weight:800;padding:0 40px 8px 2px;line-height:1.3}" +
    ".qr-app{display:flex;align-items:center;gap:10px;padding:2px 2px 10px;min-width:0}" +
    ".qr-app img,.qr-app .qr-fb{width:42px;height:42px;border-radius:11px;object-fit:cover;flex:none;background:#1d3e67;border:1px solid #ffffff1a;display:grid;place-items:center;font-weight:900;font-size:18px;color:#d9ecff}" +
    ".qr-app b{display:block;font-size:13.5px;line-height:1.3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
    ".qr-app span{display:block;font-size:10.5px;color:#8bbaff;margin-top:2px;line-height:1.4}" +
    ".qr-app div{min-width:0}" +
    ".qr-frame{background:#fff;border-radius:14px;padding:9px;width:fit-content;margin:2px auto 0;max-width:100%;line-height:0}" +
    ".qr-frame canvas{display:block;image-rendering:pixelated}" +
    ".qr-hint{font-size:11px;color:#a8b5c5;text-align:center;line-height:1.5;margin:10px 4px 9px}" +
    ".qr-url{display:flex;align-items:center;gap:8px;padding:6px 6px 6px 10px;border:1px solid #29394d;border-radius:11px;background:#111a27}" +
    ".qr-url span{flex:1;min-width:0;font-size:11px;color:#c6d4e7;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
    ".qr-box .qr-url .button{padding:7px 12px;font-size:12px;flex:none}" +
    ".qr-box .qr-save{width:100%;margin-top:8px;padding:10px 14px;font-size:13px}" +
    "@media (max-height:640px){.qr-hint{display:none}.qr-app{padding-bottom:6px}.qr-title{padding-bottom:4px}}" +
    "@media (max-height:520px){.qr-app span{display:none}}";
  var st = document.createElement("style");
  st.textContent = css;
  document.head.appendChild(st);

  var ICON_QR = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3m4 0v4h-4m-3-1v1m0-4v0"/></svg>';
  var ICON_X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* Gambar QR dengan modul berukuran piksel bulat sesuai kerapatan layar (tajam di DPI rendah maupun tinggi) */
  function drawQR(canvas, text, maxCss) {
    var mt = make(text), n = mt.length, quiet = 2;
    var dpr = window.devicePixelRatio || 1;
    var target = Math.max(n + quiet * 2, Math.floor(maxCss * dpr));
    var cell = Math.max(2, Math.floor(target / (n + quiet * 2)));
    var s = cell * (n + quiet * 2);
    canvas.width = canvas.height = s;
    canvas.style.width = canvas.style.height = (s / dpr) + "px";
    var ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = "#000";
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) {
      if (mt[y][x]) ctx.fillRect((x + quiet) * cell, (y + quiet) * cell, cell, cell);
    }
  }

  function info() {
    var h1 = document.querySelector(".detail-title h1");
    var logo = document.querySelector(".detail-head img.detail-logo");
    var f = {};
    document.querySelectorAll(".detail-title .fact").forEach(function (el) {
      var sp = el.querySelector("span"), b = el.querySelector("b");
      if (sp && b) f[sp.textContent.trim().toLowerCase()] = b.textContent.trim();
    });
    var meta = [
      f.versi ? "v" + f.versi : "",
      f.ukuran,
      f.build ? f.build.replace(/, /g, " / ") : ""
    ].filter(Boolean).join(" · ");
    return {
      name: h1 ? h1.textContent.trim() : document.title,
      logo: logo ? logo.getAttribute("src") : "",
      meta: meta,
      url: location.origin + location.pathname
    };
  }

  function copy(text, btn) {
    function done(ok) {
      var old = btn.textContent;
      btn.textContent = ok ? "Tersalin" : "Gagal";
      setTimeout(function () { btn.textContent = old; }, 1400);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { fallback(); });
    } else fallback();
    function fallback() {
      var t = document.createElement("textarea");
      t.value = text; t.style.cssText = "position:fixed;opacity:0";
      document.body.appendChild(t); t.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e) {}
      t.remove(); done(ok);
    }
  }

  function savePNG(text, name) {
    var mt = make(text), n = mt.length, cell = Math.ceil(1000 / (n + 8)), quiet = 4;
    var s = cell * (n + quiet * 2), c = document.createElement("canvas");
    c.width = c.height = s;
    var ctx = c.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = "#000";
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) {
      if (mt[y][x]) ctx.fillRect((x + quiet) * cell, (y + quiet) * cell, cell, cell);
    }
    var file = "qr-" + (name || "aplikasi").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + ".png";
    c.toBlob(function (blob) {
      if (!blob) return;
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = file;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    }, "image/png");
  }

  function openModal(site) {
    var d = site ? { name: "ANXERO", logo: "/logo.png", meta: "Katalog Aplikasi", url: location.origin + "/" } : info();
    var judul = site ? "Bagikan Website" : "Bagikan Aplikasi";
    var old = document.getElementById("qrModal");
    if (old) old.remove();
    var m = document.createElement("div");
    m.id = "qrModal"; m.className = "modal";
    var first = (d.name || "A").charAt(0).toUpperCase();
    m.innerHTML =
      '<div class="modal-box qr-box" role="dialog" aria-modal="true" aria-label="' + judul + '">' +
      '<button type="button" class="modal-close" aria-label="Tutup">' + ICON_X + "</button>" +
      '<div class="qr-title">' + judul + '</div>' +
      '<div class="qr-app">' +
      (d.logo ? '<img src="' + esc(d.logo) + '" alt="Logo ' + esc(d.name) + '">' : '<div class="qr-fb">' + esc(first) + "</div>") +
      "<div><b>" + esc(d.name) + "</b><span>" + esc(d.meta) + "</span></div></div>" +
      '<div class="qr-frame"><canvas id="qrCanvas" aria-label="QR code ' + esc(d.name) + '"></canvas></div>' +
      '<p class="qr-hint">Scan QR ini untuk membuka ' + (site ? "website ANXERO" : "halaman aplikasi") + ' langsung.</p>' +
      '<div class="qr-url"><span>' + esc(d.url) + '</span><button type="button" class="button button-secondary" data-copy>Salin</button></div>' +
      '<button type="button" class="button button-primary qr-save" data-save>Simpan QR</button></div>';
    var fb = m.querySelector(".qr-app img");
    if (fb) fb.addEventListener("error", function () {
      var f = document.createElement("div"); f.className = "qr-fb"; f.textContent = first;
      fb.replaceWith(f);
    });
    function close() {
      m.classList.remove("show");
      document.removeEventListener("keydown", onKey);
      setTimeout(function () { m.remove(); }, 220);
    }
    function onKey(e) { if (e.key === "Escape") close(); }
    m.addEventListener("click", function (e) {
      if (e.target === m || e.target.closest(".modal-close")) return close();
      if (e.target.closest("[data-copy]")) return copy(d.url, e.target.closest("[data-copy]"));
      if (e.target.closest("[data-save]")) return savePNG(d.url, d.name);
    });
    document.addEventListener("keydown", onKey);
    document.body.appendChild(m);
    try {
      /* ukuran QR mengikuti lebar dan tinggi layar, maksimal 200 px */
      var vw = window.innerWidth || 360, vh = window.innerHeight || 640;
      var ukuran = Math.max(140, Math.floor(Math.min(vw * 0.5, vh * 0.32, 200)));
      drawQR(m.querySelector("#qrCanvas"), d.url, ukuran);
    }
    catch (e) { m.querySelector(".qr-frame").innerHTML = '<p style="color:#333;font-size:12px;padding:20px;line-height:1.5">QR tidak dapat dibuat.</p>'; }
    requestAnimationFrame(function () { m.classList.add("show"); });
  }

  /* tombol + badge dipasang di setiap halaman aplikasi (di dalam kartu judul, tidak mengubah tata letak lain) */
  var DEFAULT_BADGE = "Premium Terbuka";
  var dataP = null;
  function loadData() {
    if (!dataP) dataP = fetch("/apps.json?v=" + Date.now(), { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
    return dataP;
  }
  /* teks badge: bisa diubah per aplikasi lewat apps.json -> "badge": "Pro Terbuka"; "badge": false untuk menyembunyikan */
  function badgeText(data) {
    if (!data || !Array.isArray(data.apps)) return DEFAULT_BADGE;
    var path = decodeURIComponent(location.pathname).replace(/^\/|\/$/g, "").toLowerCase();
    var a = data.apps.filter(function (x) {
      return String(x.slug || x.id).toLowerCase() === path || String(x.id).toLowerCase() === path;
    })[0];
    if (!a) return DEFAULT_BADGE;
    if (a.badge === false || a.badge === "") return "";
    return typeof a.badge === "string" && a.badge.trim() ? a.badge.trim() : DEFAULT_BADGE;
  }
  function mount() {
    var box = document.querySelector(".detail-head .detail-title");
    if (!box || box.querySelector(".qr-row")) return;
    var row = document.createElement("div");
    row.className = "qr-row";
    var b = document.createElement("button");
    b.type = "button";
    b.className = "button button-secondary qr-open";
    b.innerHTML = ICON_QR + " Bagikan Aplikasi (QR)";
    row.appendChild(b);
    box.appendChild(row);
    loadData().then(function (data) {
      if (!row.isConnected || row.querySelector(".qr-badge")) return;
      var t = badgeText(data);
      if (!t) return;
      var el = document.createElement("span");
      el.className = "qr-badge";
      el.innerHTML = '<span class="qr-tick"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></span><span>' + esc(t) + "</span>";
      row.appendChild(el);
    });
  }
  /* tombol QR website di pojok kanan atas */
  var top = document.querySelector(".top-inner");
  if (top) {
    var w = document.createElement("button");
    w.type = "button";
    w.className = "icon-btn qr-open qr-site";
    w.setAttribute("aria-label", "QR website");
    w.innerHTML = ICON_QR;
    top.appendChild(w);
  }
  /* menu Chat Admin (WhatsApp) */
  var donate = document.getElementById("adminDonate");
  if (donate) {
    var chat = document.createElement("a");
    chat.className = "menu-link";
    chat.href = "https://wa.me/6285136446443?text=" + encodeURIComponent("Halo admin ANXERO");
    chat.target = "_blank";
    chat.rel = "noopener";
    chat.textContent = "Chat Admin (WhatsApp)";
    donate.before(chat);
  }
  var view = document.getElementById("view");
  if (view) new MutationObserver(mount).observe(view, { childList: true, subtree: true });
  mount();
  document.addEventListener("click", function (e) {
    var t = e.target.closest && e.target.closest(".qr-open");
    if (t) openModal(t.classList.contains("qr-site"));
  });
})();
