(function () {
  "use strict";

  var rootEl = document.getElementById("cw-ticker");
  if (!rootEl) return;

  var btnEl = document.getElementById("cw-ticker-btn");
  var menuEl = document.getElementById("cw-ticker-menu");
  var listEl = document.getElementById("cw-ticker-list");
  var footerEl = document.getElementById("cw-ticker-footer");
  var slotEl = document.getElementById("cw-athlete-slot");
  var avatarEl = document.getElementById("cw-ticker-avatar");
  var symEl = document.getElementById("cw-ticker-sym");
  var priceEl = document.getElementById("cw-ticker-price");
  var chgEl = document.getElementById("cw-ticker-chg");

  var FALLBACK_URL = rootEl.getAttribute("data-fallback-url") || "/assets/data/prices-fallback.json";
  var AVATAR_BASE = rootEl.getAttribute("data-avatar-base") || "/assets/avatars/";
  var CHOICE_KEY = "cw-ticker-coin";
  var CACHE_KEY = "cw-ticker-cache-v1";
  var CACHE_TTL_MS = 60 * 1000;

  var COIN_DEFS = [
    { id: "bitcoin", symbol: "BTC", name: "Bitcoin", avatar: "coin-btc.png" },
    { id: "ethereum", symbol: "ETH", name: "Ethereum", avatar: "coin-eth.png" },
    { id: "binancecoin", symbol: "BNB", name: "BNB", avatar: "coin-bnb.png" },
    { id: "ripple", symbol: "XRP", name: "XRP", avatar: "coin-xrp.png" },
    { id: "solana", symbol: "SOL", name: "Solana", avatar: "coin-sol.png" },
    { id: "tron", symbol: "TRX", name: "TRON", avatar: "coin-trx.png" },
    { id: "hyperliquid", symbol: "HYPE", name: "Hyperliquid", avatar: "coin-hyperliquid.png" },
    { id: "zcash", symbol: "ZEC", name: "Zcash", avatar: "coin-zec.png" },
    { id: "dogecoin", symbol: "DOGE", name: "Dogecoin", avatar: "coin-doge.png" },
    { id: "monero", symbol: "XMR", name: "Monero", avatar: "coin-xmr.png" }
  ];

  var coins = [];
  var selectedId = null;
  var sourceLabel = "Source: CoinGecko";
  var currentState = "walk_up";
  var currentPct = 0;
  var trans = null;
  var reducedMotion = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  function stateFromChange(pct) {
    if (pct >= 8) return "climb_up";
    if (pct >= 2) return "bike_up";
    if (pct >= 0) return "walk_up";
    if (pct > -2) return "walk_down";
    if (pct > -8) return "bike_down";
    return "chute_down";
  }

  function detectSeason() {
    var d = new Date();
    var m = d.getMonth() + 1;
    var day = d.getDate();
    if (m === 12 && day >= 15) return "christmas";
    if (m === 1 || m === 2) return "winter";
    if (m >= 3 && m <= 5) return "spring";
    if (m >= 6 && m <= 8) return "summer";
    return "autumn";
  }

  function fmtUsd(p) {
    if (p >= 1000) return "$" + Math.round(p).toLocaleString("en-US");
    if (p >= 1) return "$" + p.toFixed(2);
    if (p >= 0.1) return "$" + p.toFixed(4);
    return "$" + p.toFixed(5);
  }

  function fmtPct(pct) {
    return (pct >= 0 ? "+" : "") + pct.toFixed(2) + "%";
  }

  function fmtUtc(isoOrDate) {
    var dt = isoOrDate ? new Date(isoOrDate) : new Date();
    var hh = String(dt.getUTCHours()).padStart(2, "0");
    var mm = String(dt.getUTCMinutes()).padStart(2, "0");
    return hh + ":" + mm + " UTC";
  }

  function easeOutBack(x) {
    var c1 = 1.70158;
    var c3 = c1 + 1;
    return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
  }

  function easeInOutCubic(x) {
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  }

  // Ramp angle (SVG degrees; negative = uphill to the right) from the live 24h % change.
  // 0% = flat 0°, ±8% = ±30°, capped at ±32°.
  function rampAngleFromPct(pct) {
    return -Math.max(-32, Math.min(32, (pct / 8) * 30));
  }

  // Cliff steepness for the climb scene: 60° at +8%, up to 82° at +20% and beyond.
  function cliffSteepFromPct(pct) {
    var t = Math.max(0, Math.min(1, (pct - 8) / 12));
    return 60 + t * 22;
  }

  var GRAIN = [0, -0.9, 0.5, 1.1, -0.4, -1.2, 0.3, 0.9, -0.7, 0.2, 1.2, -0.5, -1.0, 0.6, 0.1, -0.8, 1.0, -0.3, 0.7, -1.1, 0.4];

  function gmod(i, n) { return ((i % n) + n) % n; }
  function grainAt(k, seed) { return GRAIN[gmod(k + seed, GRAIN.length)]; }

  // Scrolling grainy ramp in ramp-local coordinates (x along the ramp, y = 0 on the surface).
  // Sampled on a fixed world grid shifted by the scroll offset, so the loop has no seam.
  function scrollTerrainPath(scroll, seed, amp) {
    var step = 4.4;
    var kStart = Math.floor((scroll - 80) / step);
    var kEnd = Math.ceil((scroll + 80) / step);
    var pts = [];
    for (var k = kStart; k <= kEnd; k++) {
      var x = k * step - scroll;
      pts.push((k === kStart ? "M " : "L ") + x.toFixed(2) + " " + (grainAt(k, seed) * amp).toFixed(2));
    }
    return pts.join(" ");
  }

  function scrollSpeckles(scroll, seed, color) {
    var gap = 8.6;
    var kStart = Math.floor((scroll - 80) / gap);
    var kEnd = Math.ceil((scroll + 80) / gap);
    var out = "";
    for (var k = kStart; k <= kEnd; k++) {
      var x = k * gap - scroll + grainAt(k * 3, seed) * 1.4;
      var y = 3.6 + Math.abs(grainAt(k * 5, seed)) * 2.2;
      if (gmod(k, 3) === 0) {
        out += '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="0.9" fill="' + color + '" opacity="0.7"/>';
      } else {
        out += '<line x1="' + x.toFixed(1) + '" y1="' + y.toFixed(1) + '" x2="' + (x + 2.6).toFixed(1) + '" y2="' + (y + grainAt(k, seed) * 0.4).toFixed(1) + '" stroke="' + color + '" stroke-width="1.1" stroke-linecap="round" opacity="0.75"/>';
      }
    }
    return out;
  }

  // Surface height of the scrolling ramp at local x, so feet and wheels stay planted on the moving bumps.
  function surfaceY(x, scroll, seed, amp) {
    var step = 4.4;
    var u = (x + scroll) / step;
    var k = Math.floor(u);
    var f = u - k;
    return (grainAt(k, seed) * (1 - f) + grainAt(k + 1, seed) * f) * amp;
  }

  // Walking gait: planted foot slides backward with the ground, swing foot steps forward with a lift.
  function gaitFoot(u, half) {
    if (u < 0.5) {
      var s = u / 0.5;
      return { off: half - 2 * half * s, lift: 0 };
    }
    var t = (u - 0.5) / 0.5;
    var e = t * t * (3 - 2 * t);
    return { off: -half + 2 * half * e, lift: Math.sin(Math.PI * t) * 4.2 };
  }

  // Seasonal scene behind the athlete; elements drift slowly leftward (parallax) for continuous motion.
  function seasonBgSvg(season, phase, pal) {
    var out = "";
    var i;
    if (season === "christmas" || season === "winter") {
      if (season === "christmas") {
        var tx = 8;
        out += '<g transform="translate(' + tx.toFixed(1) + ',56)" opacity="0.6"><polygon points="8,0 1,14 15,14" fill="#1f9e89" opacity="0.8"/>' +
          '<polygon points="8,6 0,20 16,20" fill="#1f9e89"/><rect x="6.5" y="20" width="3" height="4" fill="#8b5a2b"/><circle cx="8" cy="1" r="1.5" fill="#f4d35e"/></g>';
      }
      var flakes = [[14, 16, 0.1, 1.8], [34, 13, 0.45, 1.5], [58, 18, 0.72, 1.9], [82, 14, 0.25, 1.6], [92, 15, 0.88, 1.4]];
      var snow = pal.bg === "#fbfaf6" ? "#8fa8c8" : "#e8f1ff";
      for (i = 0; i < flakes.length; i++) {
        var f = flakes[i];
        var fy = ((phase * f[1] + f[2] * 90) % 86) + 2;
        var fx = (((f[0] - phase * 5 + Math.sin(phase * 2 + i) * 3.5) % 104) + 104) % 104 - 2;
        out += '<circle cx="' + fx.toFixed(1) + '" cy="' + fy.toFixed(1) + '" r="' + f[3] + '" fill="' + snow + '" opacity="0.65"/>';
      }
    } else if (season === "summer") {
      var sunRot = (phase * 22) % 360;
      out += '<g transform="translate(16,15)"><circle cx="0" cy="0" r="6" fill="#f4b942"/><g transform="rotate(' + sunRot.toFixed(1) + ')">';
      [0, 45, 90, 135, 180, 225, 270, 315].forEach(function (deg) {
        out += '<line x1="8.5" y1="0" x2="11.5" y2="0" stroke="#f4b942" stroke-width="1.8" stroke-linecap="round" transform="rotate(' + deg + ')"/>';
      });
      out += '</g></g>';
    } else if (season === "spring") {
      out += '<circle cx="15" cy="14" r="4.5" fill="#f4c95d" opacity="0.8"/>';
      var petals = [[18, 0.1], [52, 0.5], [84, 0.8]];
      for (i = 0; i < petals.length; i++) {
        var py = ((phase * 14 + petals[i][1] * 80) % 80) + 4;
        var px0 = petals[i][0] + Math.sin(phase * 2.4 + i * 2) * 5;
        var px = (((px0 - phase * 6) % 104) + 104) % 104 - 2;
        out += '<ellipse cx="' + px.toFixed(1) + '" cy="' + py.toFixed(1) + '" rx="2.6" ry="1.4" fill="#f29cb8" opacity="0.85" transform="rotate(' + ((phase * 60 + i * 40) % 360).toFixed(0) + ' ' + px.toFixed(1) + ' ' + py.toFixed(1) + ')"/>';
      }
    } else {
      var leaves = [[16, 0.15, "#d97736"], [48, 0.55, "#c84b31"], [80, 0.82, "#e09f3e"]];
      for (i = 0; i < leaves.length; i++) {
        var l = leaves[i];
        var ly = ((phase * 17 + l[1] * 82) % 82) + 4;
        var lx = ((((l[0] - phase * 7 + Math.sin(phase * 2.1 + i * 1.7) * 6) % 104) + 104) % 104) - 2;
        out += '<path d="M -3 0 Q 0 -3 3 0 Q 0 3 -3 0 Z" fill="' + l[2] + '" opacity="0.85" transform="translate(' + lx.toFixed(1) + ',' + ly.toFixed(1) + ') rotate(' + (Math.sin(phase * 3 + i) * 35).toFixed(0) + ')"/>';
      }
    }
    return out;
  }

  function getPalette() {
    var cs = getComputedStyle(document.documentElement);
    return {
      bg: (cs.getPropertyValue("--bg") || "#fbfaf6").trim(),
      ink: (cs.getPropertyValue("--text") || "#1d2230").trim(),
      muted: (cs.getPropertyValue("--muted") || "#5d6475").trim(),
      border: (cs.getPropertyValue("--border") || "#e6e3da").trim(),
      up: (cs.getPropertyValue("--accent") || "#1f9e89").trim(),
      down: (cs.getPropertyValue("--accent-2") || "#d1495b").trim()
    };
  }

  function headGearSvg(season, hx, hy, tilt) {
    var tr = 'transform="translate(' + hx.toFixed(1) + ',' + hy.toFixed(1) + ') rotate(' + tilt.toFixed(1) + ')"';
    if (season === "christmas") {
      return '<g ' + tr + '><path d="M -7 -5 Q -2 -17 9 -10 L 6 -5 Z" fill="#d1495b"/>' +
        '<rect x="-8" y="-7.5" width="15" height="3.2" rx="1.6" fill="#fff"/>' +
        '<circle cx="9.5" cy="-10" r="2.5" fill="#fff"/></g>';
    }
    if (season === "winter") {
      return '<g ' + tr + '><path d="M -7 -5 C -7 -14 7 -14 7 -5 Z" fill="#1f9e89"/>' +
        '<rect x="-8" y="-7" width="16" height="3" rx="1.5" fill="#d1495b"/>' +
        '<circle cx="0" cy="-13.5" r="2.4" fill="#d1495b"/></g>';
    }
    if (season === "summer") {
      return '<g ' + tr + '><rect x="-5.5" y="-2.5" width="4.5" height="3" rx="0.8" fill="#111"/>' +
        '<rect x="1" y="-2.5" width="4.5" height="3" rx="0.8" fill="#111"/>' +
        '<line x1="-1" y1="-1" x2="1" y2="-1" stroke="#111" stroke-width="1.2"/></g>';
    }
    if (season === "autumn") {
      return '<g ' + tr + '><path d="M -7 -5 C -6 -12 6 -12 7 -5 Z" fill="#c86d3b"/>' +
        '<line x1="-7" y1="-5" x2="10" y2="-4.5" stroke="#8f451d" stroke-width="2.2" stroke-linecap="round"/></g>';
    }
    return "";
  }

  function renderAthleteSvg(state, phase, transProgress, season, pct) {
    var pal = getPalette();
    var isUp = state === "walk_up" || state === "bike_up" || state === "climb_up";
    var accent = isUp ? pal.up : pal.down;
    var inTrans = transProgress < 1;
    var tp = inTrans ? easeInOutCubic(transProgress) : 1;
    var pop = inTrans ? easeOutBack(Math.min(1, transProgress * 1.15)) : 1;
    var hopArc = inTrans ? -Math.sin(transProgress * Math.PI) * 14 : 0;
    var body = "";

    if (state === "walk_up" || state === "walk_down") {
      var up = state === "walk_up";
      var slope = rampAngleFromPct(pct) * tp;
      var walkSpeed = 17;
      var half = 8;
      var scroll = phase * walkSpeed;
      var u1 = (phase * walkSpeed) / (4 * half);
      var f1 = gaitFoot(u1 - Math.floor(u1), half);
      var u2 = u1 + 0.5;
      var f2 = gaitFoot(u2 - Math.floor(u2), half);
      var bob = Math.abs(Math.sin(u1 * Math.PI * 2)) * 1.1;
      var by = 50 - bob;
      var hx = 50 + (up ? 2.5 : -1.5);
      var hy = by - 19;
      var fx1 = 50 + f1.off;
      var fx2 = 50 + f2.off;
      var fy1 = 74 + surfaceY(fx1, scroll, 2, 0.9) - f1.lift;
      var fy2 = 74 + surfaceY(fx2, scroll, 2, 0.9) - f2.lift;
      var arm = (f1.off / half) * 7;
      body =
        '<g transform="translate(50,74) rotate(' + slope.toFixed(1) + ')"><path d="' + scrollTerrainPath(scroll, 2, 0.9) + '" fill="none" stroke="' + accent + '" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>' + scrollSpeckles(scroll, 1, pal.muted) + '</g>' +
        '<g transform="translate(50,74) rotate(' + slope.toFixed(1) + ') translate(-50,-74) translate(0,' + hopArc.toFixed(1) + ')">' +
        '<line x1="' + (50 + (up ? 2 : -1)) + '" y1="' + (by - 12).toFixed(1) + '" x2="50" y2="' + (by + 6).toFixed(1) + '" stroke="' + pal.ink + '" stroke-width="3.2" stroke-linecap="round"/>' +
        '<polyline points="50,' + (by + 6).toFixed(1) + ' ' + ((50 + fx2) / 2 + (f2.lift > 0 ? 3 : -1)).toFixed(1) + ',' + ((by + 6 + fy2) / 2).toFixed(1) + ' ' + fx2.toFixed(1) + ',' + fy2.toFixed(1) + '" fill="none" stroke="' + pal.ink + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" opacity="0.8"/>' +
        '<line x1="50" y1="' + (by - 8).toFixed(1) + '" x2="' + (50 + arm).toFixed(1) + '" y2="' + (by + 2).toFixed(1) + '" stroke="' + pal.ink + '" stroke-width="2.8" stroke-linecap="round"/>' +
        '<line x1="50" y1="' + (by - 8).toFixed(1) + '" x2="' + (50 - arm).toFixed(1) + '" y2="' + (by + 2).toFixed(1) + '" stroke="' + pal.ink + '" stroke-width="2.8" stroke-linecap="round" opacity="0.8"/>' +
        '<polyline points="50,' + (by + 6).toFixed(1) + ' ' + ((50 + fx1) / 2 + (f1.lift > 0 ? 3 : -1)).toFixed(1) + ',' + ((by + 6 + fy1) / 2).toFixed(1) + ' ' + fx1.toFixed(1) + ',' + fy1.toFixed(1) + '" fill="none" stroke="' + pal.ink + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<circle cx="' + hx.toFixed(1) + '" cy="' + hy.toFixed(1) + '" r="6.8" fill="' + pal.bg + '" stroke="' + pal.ink + '" stroke-width="3"/>' +
        '<circle cx="' + (hx + 2.2).toFixed(1) + '" cy="' + (hy - 0.8).toFixed(1) + '" r="1.1" fill="' + pal.ink + '"/>' +
        headGearSvg(season, hx, hy, up ? 4 : -3) +
        '</g>';
    } else if (state === "bike_up" || state === "bike_down") {
      var bup = state === "bike_up";
      var bslope = rampAngleFromPct(pct) * tp;
      var bikeSpeed = bup ? 34 : 54;
      var bscroll = phase * bikeSpeed;
      var spd = bikeSpeed / 9.5;
      var wdeg = (phase * spd * 57.3) % 360;
      var px = Math.cos(phase * spd) * 4.5;
      var py = Math.sin(phase * spd) * 4.5;
      var sc = (0.85 + 0.15 * Math.min(1.1, pop)).toFixed(3);
      var bx = 50 + (inTrans ? (1 - tp) * -18 : 0);
      var blift = surfaceY(0, bscroll, 5, 1.0);
      body =
        '<g transform="translate(50,74) rotate(' + bslope.toFixed(1) + ')"><path d="' + scrollTerrainPath(bscroll, 5, 1.0) + '" fill="none" stroke="' + accent + '" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>' + scrollSpeckles(bscroll, 4, pal.muted) + '</g>' +
        '<g transform="translate(' + bx.toFixed(1) + ',' + (66 + blift + hopArc * 0.6).toFixed(1) + ') rotate(' + bslope.toFixed(1) + ') scale(' + sc + ')">' +
        '<g transform="translate(-15,-2) rotate(' + wdeg.toFixed(1) + ')"><circle cx="0" cy="0" r="9.5" fill="none" stroke="' + pal.ink + '" stroke-width="2.6"/><line x1="-9" y1="0" x2="9" y2="0" stroke="' + pal.border + '" stroke-width="1.4"/></g>' +
        '<g transform="translate(15,-2) rotate(' + wdeg.toFixed(1) + ')"><circle cx="0" cy="0" r="9.5" fill="none" stroke="' + pal.ink + '" stroke-width="2.6"/><line x1="-9" y1="0" x2="9" y2="0" stroke="' + pal.border + '" stroke-width="1.4"/></g>' +
        '<path d="M -15 -2 L -2 -2 L 10 -14 L -6 -14 Z M 15 -2 L 9 -18 L 14 -19" fill="none" stroke="' + accent + '" stroke-width="2.6" stroke-linejoin="round"/>' +
        '<line x1="-6" y1="-15" x2="' + (-2 + px).toFixed(1) + '" y2="' + (-2 + py).toFixed(1) + '" stroke="' + pal.ink + '" stroke-width="2.8" stroke-linecap="round"/>' +
        '<line x1="-6" y1="-15" x2="' + (bup ? 3 : 6) + '" y2="' + (bup ? -28 : -25) + '" stroke="' + pal.ink + '" stroke-width="3.2" stroke-linecap="round"/>' +
        '<line x1="' + (bup ? 2 : 4) + '" y1="' + (bup ? -25 : -23) + '" x2="11" y2="-18" stroke="' + pal.ink + '" stroke-width="2.6" stroke-linecap="round"/>' +
        '<circle cx="' + (bup ? 6 : 10) + '" cy="' + (bup ? -34 : -30) + '" r="6.4" fill="' + pal.bg + '" stroke="' + pal.ink + '" stroke-width="2.8"/>' +
        '<circle cx="' + (bup ? 8.5 : 12.5) + '" cy="' + (bup ? -34.5 : -30.5) + '" r="1.1" fill="' + pal.ink + '"/>' +
        headGearSvg(season, bup ? 6 : 10, bup ? -34 : -30, bup ? 10 : 18) +
        '</g>';
    } else if (state === "climb_up") {
      var cslide = inTrans ? (1 - tp) * 18 : 0;
      var cliffRun = 82 / Math.tan((cliffSteepFromPct(pct) * Math.PI) / 180);
      var cliffX = function (y) { return 58 + ((88 - y) / 82) * cliffRun; };
      var faceLen = Math.hypot(cliffRun, 82);
      // Unit vector pointing UP the face, and the normal pointing to the rock side (right of the line).
      var ux = cliffRun / faceLen;
      var uy = -82 / faceLen;
      var nxr = -uy;
      var nyr = ux;
      // Continuous upward climb: the rock face scrolls DOWN the face at a steady speed.
      var climbSpeed = 15;
      var cscroll = phase * climbSpeed;
      // One continuous grainy climbing line: sampled on a fixed world grid (arc distance) shifted by the scroll.
      var step = 4.4;
      var amp = 1.0;
      var dMin = -40;
      var dMax = faceLen + 40;
      var kA = Math.floor((cscroll + dMin) / step);
      var kB = Math.ceil((cscroll + dMax) / step);
      var faceGrain = function (d) {
        var u = (d + cscroll) / step;
        var k = Math.floor(u);
        var f = u - k;
        return (grainAt(k, 3) * (1 - f) + grainAt(k + 1, 3) * f) * amp;
      };
      var surfPt = function (d, into) {
        var bx = cliffX(88) + ux * d;
        var by = 88 + uy * d;
        var g = faceGrain(d) + into;
        return { x: bx + nxr * g, y: by + nyr * g };
      };
      var linePts = [];
      for (var k = kA; k <= kB; k++) {
        var lp = surfPt(k * step - cscroll, 0);
        linePts.push((k === kA ? "M " : "L ") + lp.x.toFixed(2) + " " + lp.y.toFixed(2));
      }
      var climbLine = linePts.join(" ");
      // Speckles / pebbles tucked into the rock side, scrolling with the line.
      var gap = 8.6;
      var gA = Math.floor((cscroll + dMin) / gap);
      var gB = Math.ceil((cscroll + dMax) / gap);
      var climbSpeckles = "";
      for (var gk = gA; gk <= gB; gk++) {
        var sd = gk * gap - cscroll + grainAt(gk * 3, 1) * 1.4;
        var sp = surfPt(sd, 3.6 + Math.abs(grainAt(gk * 5, 1)) * 2.2);
        if (gmod(gk, 3) === 0) {
          climbSpeckles += '<circle cx="' + sp.x.toFixed(1) + '" cy="' + sp.y.toFixed(1) + '" r="0.9" fill="' + pal.muted + '" opacity="0.7"/>';
        } else {
          var tilt = grainAt(gk, 1) * 0.4;
          climbSpeckles += '<line x1="' + sp.x.toFixed(1) + '" y1="' + sp.y.toFixed(1) + '" x2="' + (sp.x + ux * 2.6).toFixed(1) + '" y2="' + (sp.y + uy * 2.6 + tilt).toFixed(1) + '" stroke="' + pal.muted + '" stroke-width="1.1" stroke-linecap="round" opacity="0.75"/>';
        }
      }
      var cliffTopX = cliffX(6);
      var cby = 48 + hopArc * 0.5;
      var spacing = 11;
      var cyc = (phase * climbSpeed) / (2 * spacing);
      var limb = function (offset, reachUp, pullDown) {
        var u = cyc + offset - Math.floor(cyc + offset);
        if (u < 0.5) {
          var s = u / 0.5;
          return { dy: -reachUp + (reachUp + pullDown) * s, dx: 0 };
        }
        var t = (u - 0.5) / 0.5;
        var e = t * t * (3 - 2 * t);
        return { dy: pullDown - (reachUp + pullDown) * e, dx: -Math.sin(Math.PI * t) * 3.5 };
      };
      var hA = limb(0, 9, 6);
      var hB = limb(0.5, 9, 6);
      var ftA = limb(0.25, 5, 5);
      var ftB = limb(0.75, 5, 5);
      var pickSwing = Math.sin(cyc * Math.PI * 2) * 14;
      // Grip points sit directly on the grainy line at each limb's height.
      var grip = function (y, dx, inset) {
        var pt = surfPt(((88 - y) * faceLen) / 82, -inset);
        return { x: pt.x + dx, y: y };
      };
      var gA1 = grip(cby - 16 + hA.dy, hA.dx, 1);
      var gB1 = grip(cby - 2 + hB.dy, hB.dx, 1);
      var gA2 = grip(cby + 18 + ftA.dy, ftA.dx * 0.6, 1.2);
      var gB2 = grip(cby + 24 + ftB.dy, ftB.dx * 0.6, 1.2);
      var poly = function (pts, w, op) {
        return '<polyline points="' + pts + '" fill="none" stroke="' + pal.ink + '" stroke-width="' + w + '" stroke-linecap="round" stroke-linejoin="round"' + (op ? ' opacity="' + op + '"' : '') + '/>';
      };
      body =
        // Single continuous grainy climbing line with tucked-in speckles, scrolling downward
        '<g transform="translate(' + cslide.toFixed(1) + ',0)">' +
        '<path d="' + climbLine + '" fill="none" stroke="' + accent + '" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>' +
        climbSpeckles +
        '</g>' +
        '<line x1="' + cliffTopX.toFixed(1) + '" y1="6" x2="' + cliffTopX.toFixed(1) + '" y2="17" stroke="' + pal.ink + '" stroke-width="1.8"/>' +
        '<polygon points="' + cliffTopX.toFixed(1) + ',6 ' + (cliffTopX + 10).toFixed(1) + ',9.5 ' + cliffTopX.toFixed(1) + ',13" fill="' + accent + '"/>' +
        poly('50,' + (cby - 7).toFixed(1) + ' 48,' + (cby + 8).toFixed(1), 3.2) +
        poly('50,' + (cby - 5).toFixed(1) + ' ' + ((50 + gA1.x) / 2 - 2).toFixed(1) + ',' + ((cby - 5 + gA1.y) / 2 + 3).toFixed(1) + ' ' + gA1.x.toFixed(1) + ',' + gA1.y.toFixed(1), 2.8) +
        '<g transform="translate(' + gA1.x.toFixed(1) + ',' + gA1.y.toFixed(1) + ') rotate(' + pickSwing.toFixed(0) + ')"><line x1="0" y1="0" x2="7" y2="-4" stroke="' + accent + '" stroke-width="2.4" stroke-linecap="round"/><line x1="5" y1="-6" x2="9" y2="-1" stroke="' + pal.ink + '" stroke-width="2" stroke-linecap="round"/></g>' +
        poly('50,' + (cby - 4).toFixed(1) + ' ' + ((50 + gB1.x) / 2 - 2).toFixed(1) + ',' + ((cby - 4 + gB1.y) / 2 + 3).toFixed(1) + ' ' + gB1.x.toFixed(1) + ',' + gB1.y.toFixed(1), 2.6, 0.85) +
        poly('48,' + (cby + 8).toFixed(1) + ' ' + ((48 + gA2.x) / 2 + 3).toFixed(1) + ',' + ((cby + 8 + gA2.y) / 2).toFixed(1) + ' ' + gA2.x.toFixed(1) + ',' + gA2.y.toFixed(1), 3) +
        poly('48,' + (cby + 8).toFixed(1) + ' ' + ((48 + gB2.x) / 2 + 3).toFixed(1) + ',' + ((cby + 8 + gB2.y) / 2).toFixed(1) + ' ' + gB2.x.toFixed(1) + ',' + gB2.y.toFixed(1), 3, 0.85) +
        '<circle cx="52" cy="' + (cby - 14).toFixed(1) + '" r="6.6" fill="' + pal.bg + '" stroke="' + pal.ink + '" stroke-width="3"/>' +
        '<circle cx="54.5" cy="' + (cby - 15.2).toFixed(1) + '" r="1.1" fill="' + pal.ink + '"/>' +
        headGearSvg(season, 52, cby - 14, -12);
    } else {
      // Ski (<= -8%): downhill skiing, facing right, always moving forward.
      // Steep declining grainy ramp scrolls fast backward (up-left along the slope).
      var skiSpeed = 46;
      var skiScroll = phase * skiSpeed;
      var skiSlope = rampAngleFromPct(pct) * tp;
      var skiSeed = 7;
      var skiAmp = 0.9;
      var skiLift = surfaceY(0, skiScroll, skiSeed, skiAmp) + hopArc * 0.5;
      var skiScale = inTrans ? 0.8 + 0.2 * Math.min(1.1, pop) : 1;
      var poleU = phase * 1.6;
      var poleAng = function (u) {
        var f = u - Math.floor(u);
        if (f < 0.55) return 18 + (f / 0.55) * 50;
        var r = (f - 0.55) / 0.45;
        var e = r * r * (3 - 2 * r);
        return 68 - e * 50;
      };
      var polePlanted = function (u) { return u - Math.floor(u) < 0.55; };
      var pA = poleAng(poleU);
      var pB = poleAng(poleU + 0.5);
      var crouch = Math.sin(poleU * Math.PI * 2) * 0.7;
      var hipX = -6;
      var hipY = -13 + crouch;
      var shX = 1;
      var shY = -26 + crouch;
      var hdX = 4.5;
      var hdY = -32 + crouch;
      var hdAX = 8;
      var hdAY = -18 + crouch;
      var hdBX = 6;
      var hdBY = -17 + crouch;
      var poleLen = 19;
      var tip = function (hx, hy, ang, planted) {
        var tx = hx - Math.sin((ang * Math.PI) / 180) * poleLen;
        var ty = hy + Math.cos((ang * Math.PI) / 180) * poleLen;
        return { x: tx, y: planted ? Math.min(ty, -0.3) : ty - 3 };
      };
      var tA = tip(hdAX, hdAY, pA, polePlanted(poleU));
      var tB = tip(hdBX, hdBY, pB, polePlanted(poleU + 0.5));
      var puffs = "";
      for (var pi = 0; pi < 4; pi++) {
        var pu = phase * 1.9 + pi * 0.25;
        var pf = pu - Math.floor(pu);
        puffs += '<circle cx="' + (-17 - pf * 16 - pi * 1.5).toFixed(1) + '" cy="' + (-1.5 - pf * 7 - (pi % 2) * 1.5).toFixed(1) + '" r="' + (1.2 + pf * 2.6).toFixed(1) + '" fill="' + (pal.bg === "#fbfaf6" ? "#b9c3d1" : "#dfe6f0") + '" stroke="' + pal.muted + '" stroke-width="0.6" opacity="' + ((1 - pf) * 0.75).toFixed(2) + '"/>';
      }
      var streaks = "";
      for (var si = 0; si < 3; si++) {
        var sx = 4 + ((phase * 60 + si * 17) % 22);
        var sy = 14 + si * 9;
        streaks += '<line x1="' + sx.toFixed(1) + '" y1="' + sy + '" x2="' + (sx + 11).toFixed(1) + '" y2="' + (sy + 5) + '" stroke="' + pal.down + '" stroke-width="1.6" stroke-linecap="round"/>';
      }
      var f1 = function (v) { return v.toFixed(1); };
      body =
        // Steep declining grainy ramp, scrolling fast backward up the slope
        '<g transform="translate(50,76) rotate(' + skiSlope.toFixed(1) + ')"><path d="' + scrollTerrainPath(skiScroll, skiSeed, skiAmp) + '" fill="none" stroke="' + pal.down + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' + scrollSpeckles(skiScroll, 6, pal.muted) + '</g>' +
        '<g opacity="0.7">' + streaks + '</g>' +
        // Skier aligned to the live slope, in profile facing right
        '<g transform="translate(50,76) rotate(' + skiSlope.toFixed(1) + ') translate(0,' + skiLift.toFixed(2) + ') scale(' + skiScale.toFixed(3) + ')">' +
        puffs +
        '<line x1="' + hdBX + '" y1="' + f1(hdBY) + '" x2="' + tB.x.toFixed(1) + '" y2="' + tB.y.toFixed(1) + '" stroke="' + pal.ink + '" stroke-width="1.6" stroke-linecap="round" opacity="0.7"/>' +
        '<path d="M -15 -1.2 L 14 -1.2 Q 18 -1.4 19.5 -4.6" fill="none" stroke="' + pal.ink + '" stroke-width="2" stroke-linecap="round" opacity="0.7"/>' +
        '<polyline points="' + hipX + ',' + f1(hipY) + ' ' + (hipX + 8) + ',' + f1(-6 + crouch * 0.5) + ' -1,-2" fill="none" stroke="' + pal.ink + '" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" opacity="0.8"/>' +
        '<path d="M -17 0 L 15 0 Q 19.5 -0.2 21 -4" fill="none" stroke="' + pal.ink + '" stroke-width="2.4" stroke-linecap="round"/>' +
        '<polyline points="' + hipX + ',' + f1(hipY) + ' ' + (hipX + 11) + ',' + f1(-6.5 + crouch * 0.5) + ' 2,-2" fill="none" stroke="' + pal.ink + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<line x1="-2.5" y1="-2.2" x2="4" y2="-2.2" stroke="' + pal.ink + '" stroke-width="3" stroke-linecap="round"/>' +
        '<line x1="' + hipX + '" y1="' + f1(hipY) + '" x2="' + shX + '" y2="' + f1(shY) + '" stroke="' + pal.ink + '" stroke-width="3.2" stroke-linecap="round"/>' +
        '<polyline points="' + shX + ',' + f1(shY + 1) + ' ' + (shX + 6) + ',' + f1(shY + 6) + ' ' + hdBX + ',' + f1(hdBY) + '" fill="none" stroke="' + pal.ink + '" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" opacity="0.8"/>' +
        '<polyline points="' + shX + ',' + f1(shY + 1) + ' ' + (shX + 7) + ',' + f1(shY + 5) + ' ' + hdAX + ',' + f1(hdAY) + '" fill="none" stroke="' + pal.ink + '" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<line x1="' + hdAX + '" y1="' + f1(hdAY) + '" x2="' + tA.x.toFixed(1) + '" y2="' + tA.y.toFixed(1) + '" stroke="' + pal.ink + '" stroke-width="1.6" stroke-linecap="round"/>' +
        '<circle cx="' + hdX + '" cy="' + f1(hdY) + '" r="6.2" fill="' + pal.bg + '" stroke="' + pal.ink + '" stroke-width="2.8"/>' +
        '<circle cx="' + (hdX + 2.6) + '" cy="' + f1(hdY - 1) + '" r="1.05" fill="' + pal.ink + '"/>' +
        '<path d="M ' + (hdX + 5.8) + ' ' + f1(hdY - 0.2) + ' L ' + (hdX + 7.6) + ' ' + f1(hdY + 1) + ' L ' + (hdX + 5.8) + ' ' + f1(hdY + 1.8) + '" fill="none" stroke="' + pal.ink + '" stroke-width="1.1" stroke-linejoin="round" stroke-linecap="round"/>' +
        '<path d="M ' + (hdX + 2.6) + ' ' + f1(hdY + 2.8) + ' Q ' + (hdX + 4) + ' ' + f1(hdY + 3.6) + ' ' + (hdX + 5.2) + ' ' + f1(hdY + 2.7) + '" fill="none" stroke="' + pal.ink + '" stroke-width="1.1" stroke-linecap="round"/>' +
        headGearSvg(season, hdX, hdY, 14) +
        '</g>';
    }
    return '<svg width="34" height="34" viewBox="0 0 100 92" aria-hidden="true" style="overflow:hidden">' +
      '<defs><clipPath id="cw-athlete-clip"><rect x="-2" y="-2" width="104" height="96"/></clipPath></defs>' +
      '<g clip-path="url(#cw-athlete-clip)">' + seasonBgSvg(season, phase, pal) + body + '</g></svg>';
  }

  function setCoin(id, persist) {
    var coin = null;
    for (var i = 0; i < coins.length; i++) {
      if (coins[i].id === id) { coin = coins[i]; break; }
    }
    if (!coin && coins.length) coin = coins[0];
    if (!coin) return;

    selectedId = coin.id;
    if (persist) {
      try { localStorage.setItem(CHOICE_KEY, coin.id); } catch (e) {}
    }

    avatarEl.src = AVATAR_BASE + coin.avatar;
    avatarEl.alt = coin.name;
    symEl.textContent = coin.symbol;
    priceEl.textContent = fmtUsd(coin.price_usd);
    chgEl.textContent = fmtPct(coin.change_24h);
    chgEl.className = "cw-ticker-chg " + (coin.change_24h >= 0 ? "is-up" : "is-down");

    currentPct = coin.change_24h;
    var nextState = stateFromChange(coin.change_24h);
    if (nextState !== currentState) {
      trans = { from: currentState, to: nextState, startMs: performance.now(), durationMs: 550 };
      currentState = nextState;
    }

    renderList();
    if (reducedMotion) {
      slotEl.innerHTML = renderAthleteSvg(currentState, 0.4, 1, detectSeason(), currentPct);
    }
  }

  function renderList() {
    listEl.innerHTML = "";
    for (var i = 0; i < coins.length; i++) {
      (function (c) {
        var row = document.createElement("button");
        row.type = "button";
        row.className = "cw-ticker-row";
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", c.id === selectedId ? "true" : "false");

        var left = document.createElement("span");
        left.className = "cw-row-left";
        var img = document.createElement("img");
        img.className = "cw-ticker-avatar";
        img.src = AVATAR_BASE + c.avatar;
        img.alt = "";
        img.width = 22;
        img.height = 22;
        var sym = document.createElement("strong");
        sym.className = "cw-row-sym";
        sym.textContent = c.symbol;
        var nm = document.createElement("span");
        nm.className = "cw-row-name";
        nm.textContent = c.name;
        left.appendChild(img);
        left.appendChild(sym);
        left.appendChild(nm);

        var right = document.createElement("span");
        right.className = "cw-row-right";
        var pr = document.createElement("span");
        pr.className = "cw-row-price";
        pr.textContent = fmtUsd(c.price_usd);
        var ch = document.createElement("span");
        ch.className = "cw-row-chg " + (c.change_24h >= 0 ? "is-up" : "is-down");
        ch.textContent = fmtPct(c.change_24h);
        right.appendChild(pr);
        right.appendChild(ch);

        row.appendChild(left);
        row.appendChild(right);
        row.addEventListener("click", function () {
          setCoin(c.id, true);
          closeMenu();
        });
        listEl.appendChild(row);
      })(coins[i]);
    }
    footerEl.textContent = "";
    var srcSpan = document.createElement("span");
    srcSpan.className = "cw-ticker-footer-source";
    srcSpan.textContent = sourceLabel;
    var frameSpan = document.createElement("span");
    frameSpan.className = "cw-ticker-footer-frame";
    frameSpan.textContent = "24h change";
    footerEl.appendChild(srcSpan);
    footerEl.appendChild(frameSpan);
  }

  function openMenu() {
    document.dispatchEvent(new CustomEvent("cw:menu-open", { detail: "ticker" }));
    menuEl.hidden = false;
    btnEl.setAttribute("aria-expanded", "true");
  }

  function closeMenu() {
    menuEl.hidden = true;
    btnEl.setAttribute("aria-expanded", "false");
  }

  btnEl.addEventListener("click", function () {
    if (menuEl.hidden) openMenu(); else closeMenu();
  });

  document.addEventListener("click", function (e) {
    if (!menuEl.hidden && !rootEl.contains(e.target)) closeMenu();
  });

  document.addEventListener("cw:menu-open", function (e) {
    if (e.detail !== "ticker") closeMenu();
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !menuEl.hidden) {
      closeMenu();
      btnEl.focus();
    }
  });

  function applyMarketData(list, label) {
    coins = list;
    sourceLabel = label;
    var saved = null;
    try { saved = localStorage.getItem(CHOICE_KEY); } catch (e) {}
    if (saved) {
      setCoin(saved, false);
    } else {
      var randIdx = Math.floor(Math.random() * coins.length);
      setCoin(coins[randIdx].id, false);
    }
  }

  function loadFallback() {
    return fetch(FALLBACK_URL)
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var list = (data.coins || []).map(function (c) {
          return {
            id: c.id,
            symbol: c.symbol,
            name: c.name,
            avatar: (c.avatar || "").split("/").pop(),
            price_usd: Number(c.price_usd),
            change_24h: Number(c.change_24h)
          };
        });
        applyMarketData(list, "Source: CoinGecko · snapshot " + fmtUtc(data.updated_utc));
      });
  }

  function loadLive() {
    try {
      var raw = sessionStorage.getItem(CACHE_KEY);
      if (raw) {
        var cached = JSON.parse(raw);
        if (Date.now() - cached.ts < CACHE_TTL_MS && cached.coins && cached.coins.length) {
          applyMarketData(cached.coins, "Source: CoinGecko · " + fmtUtc(cached.ts));
          return;
        }
      }
    } catch (e) {}

    var ids = COIN_DEFS.map(function (c) { return c.id; }).join(",");
    var url = "https://api.coingecko.com/api/v3/simple/price?ids=" + encodeURIComponent(ids) + "&vs_currencies=usd&include_24hr_change=true";

    fetch(url)
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (data) {
        var list = [];
        for (var i = 0; i < COIN_DEFS.length; i++) {
          var def = COIN_DEFS[i];
          var entry = data[def.id];
          if (!entry || typeof entry.usd !== "number") continue;
          list.push({
            id: def.id,
            symbol: def.symbol,
            name: def.name,
            avatar: def.avatar,
            price_usd: entry.usd,
            change_24h: typeof entry.usd_24h_change === "number" ? entry.usd_24h_change : 0
          });
        }
        if (list.length < 5) throw new Error("Incomplete response");
        var now = Date.now();
        try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ ts: now, coins: list })); } catch (e) {}
        applyMarketData(list, "Source: CoinGecko · " + fmtUtc(now));
      })
      .catch(function () {
        loadFallback();
      });
  }

  // Start animation loop
  var season = detectSeason();
  if (reducedMotion) {
    slotEl.innerHTML = renderAthleteSvg(currentState, 0.4, 1, season, currentPct);
  } else {
    var t0 = performance.now();
    var loop = function (now) {
      var phase = (now - t0) / 1000;
      var tp = 1;
      if (trans) {
        tp = Math.min(1, (now - trans.startMs) / trans.durationMs);
        if (tp >= 1) trans = null;
      }
      slotEl.innerHTML = renderAthleteSvg(currentState, phase, tp, season, currentPct);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  loadLive();
})();

/* CrowdWhisper language dropdown.
 * Uses plain Google Translate links (translate.goog); no third-party scripts are loaded.
 * English  -> https://crowdwhisper.github.io<path>
 * Others   -> https://crowdwhisper-github-io.translate.goog<path>?_x_tr_sl=en&_x_tr_tl=<code>&_x_tr_hl=<code>
 */
(function () {
  "use strict";

  var dd = document.getElementById("cw-lang-dd");
  if (!dd) return;

  var btn = document.getElementById("cw-lang-btn");
  var menu = document.getElementById("cw-lang-menu");
  var enLink = document.getElementById("cw-lang-en");
  var nativeLink = document.getElementById("cw-lang-native");
  var nativeLabel = document.getElementById("cw-lang-native-label");
  var selectBtn = document.getElementById("cw-lang-select");
  var list = document.getElementById("cw-lang-list");
  var caret = btn.querySelector(".cw-lang-caret");

  var ORIGIN_HOST = "crowdwhisper.github.io";
  var TRANSLATE_HOST = "crowdwhisper-github-io.translate.goog";

  var LANGS = [
    { code: "nl", native: "Nederlands", en: "Dutch" },
    { code: "de", native: "Deutsch", en: "German" },
    { code: "fr", native: "Français", en: "French" },
    { code: "es", native: "Español", en: "Spanish" },
    { code: "pt", native: "Português", en: "Portuguese" },
    { code: "it", native: "Italiano", en: "Italian" },
    { code: "pl", native: "Polski", en: "Polish" },
    { code: "sv", native: "Svenska", en: "Swedish" },
    { code: "da", native: "Dansk", en: "Danish" },
    { code: "no", native: "Norsk", en: "Norwegian" },
    { code: "fi", native: "Suomi", en: "Finnish" },
    { code: "tr", native: "Türkçe", en: "Turkish" },
    { code: "uk", native: "Українська", en: "Ukrainian" },
    { code: "ru", native: "Русский", en: "Russian" },
    { code: "ar", native: "العربية", en: "Arabic" },
    { code: "hi", native: "हिन्दी", en: "Hindi" },
    { code: "ja", native: "日本語", en: "Japanese" },
    { code: "ko", native: "한국어", en: "Korean" },
    { code: "zh-CN", native: "中文", en: "Chinese" }
  ];

  function onTranslateHost() {
    return /(^|.)translate.goog$/i.test(location.hostname);
  }

  function cleanSearch() {
    var params;
    try { params = new URLSearchParams(location.search); } catch (e) { return ""; }
    var keep = [];
    params.forEach(function (v, k) {
      if (k.indexOf("_x_tr_") !== 0) keep.push(encodeURIComponent(k) + "=" + encodeURIComponent(v));
    });
    return keep.length ? "?" + keep.join("&") : "";
  }

  function currentPath() {
    return location.pathname || "/";
  }

  function englishUrl() {
    return "https://" + ORIGIN_HOST + currentPath() + cleanSearch() + location.hash;
  }

  function translateUrl(code) {
    var q = cleanSearch();
    q += (q ? "&" : "?") + "_x_tr_sl=en&_x_tr_tl=" + encodeURIComponent(code) + "&_x_tr_hl=" + encodeURIComponent(code);
    return "https://" + TRANSLATE_HOST + currentPath() + q + location.hash;
  }

  function currentTl() {
    if (!onTranslateHost()) return "";
    try { return (new URLSearchParams(location.search).get("_x_tr_tl") || "").toLowerCase(); } catch (e) { return ""; }
  }

  function browserLang() {
    var raw = "";
    try { raw = (navigator.languages && navigator.languages[0]) || navigator.language || ""; } catch (e) {}
    return String(raw || "en");
  }

  function nativeCode() {
    var raw = browserLang();
    var lower = raw.toLowerCase();
    if (lower === "zh-tw" || lower === "zh-hk" || lower === "zh-hant" || lower.indexOf("zh-hant") === 0) return "zh-TW";
    if (lower.indexOf("zh") === 0) return "zh-CN";
    if (lower === "nb" || lower === "nn" || lower.indexOf("nb-") === 0 || lower.indexOf("nn-") === 0) return "no";
    var primary = lower.split("-")[0].replace(/[^a-z]/g, "");
    return primary || "en";
  }

  function isEnglishCode(code) {
    return !code || code.toLowerCase().split("-")[0] === "en";
  }

  function mark(el, on) {
    if (!el) return;
    el.classList.toggle("is-active", !!on);
    if (on) el.setAttribute("aria-current", "true"); else el.removeAttribute("aria-current");
  }

  function setup() {
    var translated = onTranslateHost();
    var tl = currentTl();
    var nat = nativeCode();
    var natEnglish = isEnglishCode(nat);

    enLink.href = englishUrl();
    mark(enLink, !translated);

    nativeLabel.textContent = "Native (" + (natEnglish ? "EN" : nat.split("-")[0].toUpperCase()) + ")";
    if (natEnglish) {
      nativeLink.href = englishUrl();
      mark(nativeLink, !translated);
    } else {
      nativeLink.href = translateUrl(nat);
      mark(nativeLink, translated && tl === nat.toLowerCase());
    }

    list.innerHTML = "";
    LANGS.forEach(function (l) {
      var a = document.createElement("a");
      a.className = "cw-lang-opt";
      a.setAttribute("role", "menuitem");
      a.href = translateUrl(l.code);
      a.setAttribute("lang", l.code);
      a.setAttribute("hreflang", l.code);
      var name = document.createElement("span");
      name.className = "cw-lang-native-name";
      name.textContent = l.native + " / " + l.en;
      var code = document.createElement("span");
      code.className = "cw-lang-code";
      code.textContent = l.code.split("-")[0].toUpperCase();
      a.appendChild(name);
      a.appendChild(code);
      if (translated && tl === l.code.toLowerCase()) a.classList.add("is-active");
      list.appendChild(a);
    });
  }

  function closeList() {
    list.hidden = true;
    selectBtn.setAttribute("aria-expanded", "false");
    var c = selectBtn.querySelector(".cw-lang-caret");
    if (c) c.textContent = "▾";
  }

  function closeMenu() {
    if (menu.hidden) return;
    menu.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    if (caret) caret.textContent = "▾";
    closeList();
  }

  function openMenu() {
    document.dispatchEvent(new CustomEvent("cw:menu-open", { detail: "lang" }));
    setup();
    menu.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    if (caret) caret.textContent = "▴";
  }

  btn.addEventListener("click", function () {
    if (menu.hidden) openMenu(); else closeMenu();
  });

  selectBtn.addEventListener("click", function () {
    if (list.hidden) {
      list.hidden = false;
      selectBtn.setAttribute("aria-expanded", "true");
      var c = selectBtn.querySelector(".cw-lang-caret");
      if (c) c.textContent = "▴";
    } else {
      closeList();
    }
  });

  enLink.addEventListener("click", function (e) {
    if (!onTranslateHost()) {
      // Already on the English site (or a local preview): just mark English and close.
      e.preventDefault();
      closeMenu();
    }
  });

  nativeLink.addEventListener("click", function (e) {
    if (isEnglishCode(nativeCode()) && !onTranslateHost()) {
      e.preventDefault();
      closeMenu();
    }
  });

  document.addEventListener("click", function (e) {
    if (!menu.hidden && !dd.contains(e.target)) closeMenu();
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !menu.hidden) {
      closeMenu();
      btn.focus();
    }
  });

  document.addEventListener("cw:menu-open", function (e) {
    if (e.detail !== "lang") closeMenu();
  });

  setup();
})();
