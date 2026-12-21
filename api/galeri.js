/* ANXERO - tambahan untuk index.html (berdiri sendiri, tidak mengubah kode lain):
   1) Galeri aplikasi: gambar tampil utuh (tidak terpotong) dan bisa diketuk untuk dibuka + di-zoom.
   2) Menu samping: nama tautan komunitas + tautan Donate Admin dan Buy Akun Premium (WhatsApp admin). */
(function () {
  if (window.__anxeroGaleri) return;
  window.__anxeroGaleri = 1;

  /* ---------- CSS ---------- */
  var css =
    ".gallery{align-items:start}" +
    ".gallery img{height:auto!important;max-height:none!important;object-fit:contain!important;object-position:center!important;cursor:zoom-in}" +
    "#lb{position:fixed;inset:0;z-index:70;background:#000000f2;opacity:0;visibility:hidden;transition:opacity .2s,visibility .2s;touch-action:none;-webkit-user-select:none;user-select:none}" +
    "#lb.show{opacity:1;visibility:visible}" +
    "#lb .lb-stage{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;overflow:hidden;touch-action:none}" +
    "#lb .lb-stage img{max-width:100%;max-height:100%;width:auto;height:auto;object-fit:contain;transform-origin:50% 50%;will-change:transform;pointer-events:none;-webkit-user-drag:none}" +
    "#lb .lb-btn{position:absolute;width:44px;height:44px;padding:0;border-radius:14px;border:1px solid #34465d;background:#172438e6;color:#eaf4ff;display:grid;place-items:center;cursor:pointer;z-index:2}" +
    "#lb .lb-btn:hover{filter:brightness(1.2)}" +
    "#lb .lb-close{top:calc(14px + env(safe-area-inset-top));right:14px}" +
    "#lb .lb-prev{left:12px;top:50%;margin-top:-22px}" +
    "#lb .lb-next{right:12px;top:50%;margin-top:-22px}" +
    "#lb .lb-count{position:absolute;top:calc(22px + env(safe-area-inset-top));left:16px;z-index:2;font-size:12px;font-weight:750;color:#c6d4e7;background:#172438e6;border:1px solid #34465d;padding:5px 11px;border-radius:999px}" +
    "#lb .lb-count:empty{display:none}" +
    "#lb .lb-zoom{position:absolute;left:50%;bottom:calc(18px + env(safe-area-inset-bottom));transform:translateX(-50%);display:flex;gap:10px;z-index:2}" +
    "#lb .lb-zoom .lb-btn{position:static}";
  var st = document.createElement("style");
  st.textContent = css;
  document.head.appendChild(st);

  /* ---------- Keadaan ---------- */
  var MIN = 1, MAX = 5;
  var lb, stage, im, cnt, bPrev, bNext;
  var list = [], alts = [], idx = 0;
  var S = 1, X = 0, Y = 0;
  var ptrs = new Map(), g = null, lastTap = { t: 0, x: 0, y: 0 };
  var lastFocus = null, oldOverflow = "";

  function svg(d) {
    return '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>";
  }
  function mk(tag, cls, html, label) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html) e.innerHTML = html;
    if (label) e.setAttribute("aria-label", label);
    if (tag === "button") e.setAttribute("type", "button");
    return e;
  }

  /* ---------- Transformasi ---------- */
  function apply(anim) {
    im.style.transition = anim ? "transform .2s ease" : "none";
    im.style.transform = "translate(" + X + "px," + Y + "px) scale(" + S + ")";
  }
  function limits() {
    var w = im.clientWidth * S, h = im.clientHeight * S;
    return { x: Math.max(0, (w - stage.clientWidth) / 2), y: Math.max(0, (h - stage.clientHeight) / 2) };
  }
  function clampPos() {
    var l = limits();
    X = Math.min(l.x, Math.max(-l.x, X));
    Y = Math.min(l.y, Math.max(-l.y, Y));
  }
  function rel(px, py) {
    var r = stage.getBoundingClientRect();
    return { x: px - (r.left + r.width / 2), y: py - (r.top + r.height / 2) };
  }
  function zoomAt(cx, cy, s2, anim) {
    s2 = Math.min(MAX, Math.max(MIN, s2));
    var k = s2 / S;
    X = cx - (cx - X) * k;
    Y = cy - (cy - Y) * k;
    S = s2;
    clampPos();
    apply(anim);
  }
  function reset(anim) { S = 1; X = 0; Y = 0; apply(anim); }

  /* ---------- Tampilan ---------- */
  function show(i) {
    idx = (i + list.length) % list.length;
    S = 1; X = 0; Y = 0; apply(false);
    im.src = list[idx];
    im.alt = alts[idx] || "";
    cnt.textContent = list.length > 1 ? (idx + 1) + " / " + list.length : "";
    bPrev.style.display = bNext.style.display = list.length > 1 ? "" : "none";
  }
  function go(d) { if (list.length > 1) show(idx + d); }

  function open(imgs, i) {
    if (!lb) build();
    list = imgs.map(function (x) { return x.currentSrc || x.src; });
    alts = imgs.map(function (x) { return x.alt || ""; });
    lastFocus = document.activeElement;
    oldOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    lb.classList.add("show");
    show(i);
  }
  function close() {
    if (!lb || !lb.classList.contains("show")) return;
    lb.classList.remove("show");
    document.documentElement.style.overflow = oldOverflow;
    ptrs.clear(); g = null;
    if (lastFocus && lastFocus.focus) { try { lastFocus.focus({ preventScroll: true }); } catch (e) {} }
  }
  function isOpen() { return !!lb && lb.classList.contains("show"); }

  /* ---------- Gestur ---------- */
  function dist(a) { return Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); }

  function down(e) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    try { stage.setPointerCapture(e.pointerId); } catch (x) {}
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 1) {
      g = { mode: "one", x0: e.clientX, y0: e.clientY, X0: X, Y0: Y, moved: false, pinch: false };
    } else if (ptrs.size === 2) {
      var a = Array.from(ptrs.values());
      var m = rel((a[0].x + a[1].x) / 2, (a[0].y + a[1].y) / 2);
      g = { mode: "two", d0: dist(a) || 1, S0: S, X0: X, Y0: Y, mx: m.x, my: m.y };
    }
  }
  function move(e) {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!g) return;
    if (g.mode === "two" && ptrs.size >= 2) {
      var a = Array.from(ptrs.values());
      var m = rel((a[0].x + a[1].x) / 2, (a[0].y + a[1].y) / 2);
      var s2 = Math.min(MAX, Math.max(MIN, g.S0 * (dist(a) / g.d0)));
      X = m.x - (g.mx - g.X0) * (s2 / g.S0);
      Y = m.y - (g.my - g.Y0) * (s2 / g.S0);
      S = s2;
      clampPos();
      apply(false);
    } else if (g.mode === "one") {
      var dx = e.clientX - g.x0, dy = e.clientY - g.y0;
      if (!g.moved && Math.hypot(dx, dy) > 8) g.moved = true;
      if (!g.moved) return;
      if (S > 1.01) { X = g.X0 + dx; Y = g.Y0 + dy; clampPos(); apply(false); }
      else if (list.length > 1 && !g.pinch) { X = dx; Y = 0; apply(false); }
    }
  }
  function up(e) {
    if (!ptrs.has(e.pointerId)) return;
    var was = g;
    ptrs.delete(e.pointerId);
    if (was && was.mode === "two" && ptrs.size === 1) {
      /* satu jari diangkat: lanjut menggeser dengan jari yang tersisa */
      var r = Array.from(ptrs.values())[0];
      g = { mode: "one", x0: r.x, y0: r.y, X0: X, Y0: Y, moved: true, pinch: true };
      return;
    }
    if (ptrs.size > 0) return;
    g = null;
    if (!was) return;
    if (was.mode === "two" || was.pinch) {
      if (S < 1.05) { S = 1; X = 0; Y = 0; }
      apply(true);
      return;
    }
    var dx = e.clientX - was.x0, dy = e.clientY - was.y0;
    if (was.moved) {
      if (S <= 1.01 && list.length > 1 && Math.abs(dx) > Math.max(50, stage.clientWidth * 0.15) && Math.abs(dx) > Math.abs(dy) * 1.5) {
        go(dx < 0 ? 1 : -1);
        return;
      }
      if (S <= 1.01) { X = 0; Y = 0; }
      apply(true);
      return;
    }
    /* ketukan */
    var now = Date.now();
    if (now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 32) {
      lastTap.t = 0;
      if (S > 1.01) reset(true);
      else { var c = rel(e.clientX, e.clientY); zoomAt(c.x, c.y, 2.5, true); }
      return;
    }
    lastTap = { t: now, x: e.clientX, y: e.clientY };
    var b = im.getBoundingClientRect();
    if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) close();
  }
  function cancel(e) {
    ptrs.delete(e.pointerId);
    if (!ptrs.size) { g = null; if (S < 1.05) { S = 1; X = 0; Y = 0; } apply(true); }
  }
  function wheel(e) {
    e.preventDefault();
    var c = rel(e.clientX, e.clientY);
    zoomAt(c.x, c.y, S * Math.exp(-e.deltaY * 0.0018), false);
  }

  /* ---------- Bangun elemen (sekali saja) ---------- */
  function build() {
    lb = mk("div"); lb.id = "lb";
    lb.setAttribute("role", "dialog"); lb.setAttribute("aria-modal", "true"); lb.setAttribute("aria-label", "Tampilan gambar");
    stage = mk("div", "lb-stage");
    im = mk("img"); im.setAttribute("draggable", "false"); im.alt = "";
    stage.appendChild(im);
    cnt = mk("span", "lb-count");
    var bClose = mk("button", "lb-btn lb-close", svg('<path d="m6 6 12 12M18 6 6 18"/>'), "Tutup");
    bPrev = mk("button", "lb-btn lb-prev", svg('<path d="m15 5-7 7 7 7"/>'), "Gambar sebelumnya");
    bNext = mk("button", "lb-btn lb-next", svg('<path d="m9 5 7 7-7 7"/>'), "Gambar berikutnya");
    var zoom = mk("div", "lb-zoom");
    var bMin = mk("button", "lb-btn", svg('<path d="M5 12h14"/>'), "Perkecil");
    var bPlus = mk("button", "lb-btn", svg('<path d="M12 5v14M5 12h14"/>'), "Perbesar");
    zoom.appendChild(bMin); zoom.appendChild(bPlus);
    [stage, cnt, bClose, bPrev, bNext, zoom].forEach(function (n) { lb.appendChild(n); });
    document.body.appendChild(lb);

    stage.addEventListener("pointerdown", down);
    stage.addEventListener("pointermove", move);
    stage.addEventListener("pointerup", up);
    stage.addEventListener("pointercancel", cancel);
    stage.addEventListener("wheel", wheel, { passive: false });
    bClose.addEventListener("click", close);
    bPrev.addEventListener("click", function () { go(-1); });
    bNext.addEventListener("click", function () { go(1); });
    bMin.addEventListener("click", function () { zoomAt(0, 0, S / 1.5, true); });
    bPlus.addEventListener("click", function () { zoomAt(0, 0, S * 1.5, true); });
  }

  /* ---------- Pemicu ---------- */
  document.addEventListener("click", function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var pic = t.closest(".gallery img");
    if (!pic) return;
    var all = Array.prototype.filter.call(pic.closest(".gallery").querySelectorAll("img"), function (x) { return x.style.display !== "none"; });
    var i = all.indexOf(pic);
    if (i < 0) return;
    open(all, i);
  });
  document.addEventListener("keydown", function (e) {
    if (!isOpen()) return;
    if (e.key === "Escape") close();
    else if (e.key === "ArrowLeft") go(-1);
    else if (e.key === "ArrowRight") go(1);
    else if (e.key === "+" || e.key === "=") zoomAt(0, 0, S * 1.5, true);
    else if (e.key === "-") zoomAt(0, 0, S / 1.5, true);
  });
  /* tombol Back / pindah halaman: tutup tampilan gambar */
  window.addEventListener("popstate", close);
  window.addEventListener("hashchange", close);
  /* ---------- Menu samping: nama tautan komunitas + tautan admin ---------- */
  (function () {
    var NOMOR = "6285136446443"; /* WhatsApp admin: 0851-3644-6443 */
    var nama = { waLink: "Saluran WhatsApp", tgLink: "Saluran Telegram", ytLink: "Akun YouTube", ttLink: "Akun TikTok" };
    Object.keys(nama).forEach(function (id) {
      var a = document.getElementById(id);
      if (a) a.textContent = nama[id];
    });
    var tt = document.getElementById("ttLink");
    if (!tt || document.getElementById("adminDonate")) return;
    function wa(teks) { return "https://wa.me/" + NOMOR + "?text=" + encodeURIComponent(teks); }
    tt.insertAdjacentHTML("afterend",
      '<p class="menu-label">Admin</p>' +
      '<a class="menu-link" id="adminDonate" href="' + wa("Halo admin, saya ingin donasi untuk ANXERO. Bagaimana caranya?") + '" target="_blank" rel="noopener">Donate Admin</a>' +
      '<a class="menu-link" id="adminPremium" href="' + wa("Halo admin, saya mau beli akun premium.") + '" target="_blank" rel="noopener">Buy Akun Premium</a>');
  })();
})();
