// extension/js/view-math.js — Helmet Tracker
// Contas da visualização: zoom, tela ↔ vídeo e edição da caixa. Funções puras.
//
// Tudo é guardado em pixels do VÍDEO. A imagem mostrada é reduzida, mas é desenhada esticada
// para o tamanho do vídeo, então a conversão é uma só:  tela = vídeo × s + deslocamento.

var ViewMath = (function () {
    var rotate = (typeof TrackModel !== "undefined" ? TrackModel : require("./track-model.js")).rotate;
    var MAX_ZOOM = 16;
    var MIN_BOX = 16;

    // view: { zoom, ox, oy } — ox/oy = posição do canto do vídeo na tela
    function scaleOf(view, box) { return Math.min(box.w / box.vw, box.h / box.vh) * view.zoom; }

    function clampOffset(o, size, room) {
        return size <= room ? (room - size) / 2 : Math.min(0, Math.max(room - size, o));
    }

    // box: { w, h, vw, vh } — tela e vídeo
    function clampView(view, box) {
        var zoom = Math.min(MAX_ZOOM, Math.max(1, view.zoom));
        var s = scaleOf({ zoom: zoom }, box);
        return { zoom: zoom, ox: clampOffset(view.ox, box.vw * s, box.w), oy: clampOffset(view.oy, box.vh * s, box.h) };
    }

    function toVideo(view, box, p) {
        var s = scaleOf(view, box);
        return { x: (p.x - view.ox) / s, y: (p.y - view.oy) / s };
    }

    function toScreen(view, box, p) {
        var s = scaleOf(view, box);
        return { x: p.x * s + view.ox, y: p.y * s + view.oy };
    }

    // Zoom mantendo parado o ponto do vídeo que está embaixo do cursor.
    function zoomAt(view, box, p, factor) {
        var v = toVideo(view, box, p);
        var zoom = Math.min(MAX_ZOOM, Math.max(1, view.zoom * factor));
        var s = scaleOf({ zoom: zoom }, box);
        return clampView({ zoom: zoom, ox: p.x - v.x * s, oy: p.y - v.y * s }, box);
    }

    function copy(t) { var o = {}; for (var k in t) o[k] = t[k]; return o; }

    // Cantos: 0 sup. esq., 1 sup. dir., 2 inf. dir., 3 inf. esq. (no sistema da caixa girada)
    function corners(t) {
        return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(function (c) {
            var d = rotate(c[0] * t.w / 2, c[1] * t.h / 2, t.angle);
            return { x: t.cx + d.x, y: t.cy + d.y };
        });
    }

    // O que está embaixo de p (pixels do vídeo): "corner0".."corner3", "point", "body" ou null.
    function hit(t, p, tolerance) {
        var cs = corners(t);
        for (var i = 0; i < 4; i++) if (Math.hypot(cs[i].x - p.x, cs[i].y - p.y) <= tolerance) return "corner" + i;
        if (Math.hypot(t.x - p.x, t.y - p.y) <= tolerance) return "point";
        var d = rotate(p.x - t.cx, p.y - t.cy, -t.angle);
        return Math.abs(d.x) <= t.w / 2 && Math.abs(d.y) <= t.h / 2 ? "body" : null;
    }

    function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

    // Arrasta a partir do alvo original t0. part = o que foi pego; from/to em pixels do vídeo.
    //   corpo: move caixa e cruz juntas · cruz: só a cruz · canto: só o tamanho da caixa
    function drag(t0, part, from, to, video) {
        var t = copy(t0), dx = to.x - from.x, dy = to.y - from.y;
        if (part === "body") {
            // o centro da caixa não sai do quadro
            dx = clamp(t0.cx + dx, 0, video.w) - t0.cx;
            dy = clamp(t0.cy + dy, 0, video.h) - t0.cy;
            t.x += dx; t.y += dy; t.cx += dx; t.cy += dy;
        } else if (part === "point") {
            t.x = clamp(t0.x + dx, 0, video.w);
            t.y = clamp(t0.y + dy, 0, video.h);
        } else if (part.indexOf("corner") === 0) {
            var i = Number(part.slice(6)), cs = corners(t0), fixed = cs[(i + 2) % 4];
            var sx = i === 1 || i === 2 ? 1 : -1, sy = i >= 2 ? 1 : -1;
            // posição do canto arrastado vista do canto oposto, sem o giro da caixa
            var d = rotate(cs[i].x + dx - fixed.x, cs[i].y + dy - fixed.y, -t0.angle);
            t.w = Math.max(MIN_BOX, d.x * sx);
            t.h = Math.max(MIN_BOX, d.y * sy);
            var c = rotate(sx * t.w / 2, sy * t.h / 2, t0.angle);
            t.cx = fixed.x + c.x; t.cy = fixed.y + c.y;
        }
        return t;
    }

    return { MIN_BOX: MIN_BOX, clampView: clampView, scaleOf: scaleOf, toVideo: toVideo, toScreen: toScreen, zoomAt: zoomAt, corners: corners, hit: hit, drag: drag };
})();

if (typeof module !== "undefined" && module.exports) module.exports = ViewMath;
