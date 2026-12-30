// extension/js/motion.js — Helmet Tracker
// A matemática do Aplicar. Funções puras: sem DOM, Node ou Premiere. Tudo em pixels da SEQUÊNCIA.
//
//   k     = escala_alvo(f) / escala_alvo(r)          C = posição do alvo   r = frame de referência
//   theta = rotação_alvo(f) − rotação_alvo(r)        P, S, A = posição, escala e rotação do gráfico
//   P(f) = C(f) + k · R(theta) · (P(r) − C(r))       S(f) = S(r) · k       A(f) = A(r) + theta
//
// Centralizar alvo é o contrário: o vídeo se move para o alvo ficar parado no ponto D da tela.
//   P0, S0, A0 = valores do vídeo quando o trecho foi exportado (é onde C foi medido)
//   k = zoom, dividido pelo tamanho do alvo se ele for travado · theta = menos o giro do alvo, se travado
//   P(f) = D − k · R(theta) · (C(f) − P0)             S(f) = S0 · k         A(f) = A0 + theta

var Motion = (function () {
    var rotate = (typeof TrackModel !== "undefined" ? TrackModel : require("./track-model.js")).rotate;

    // Um erro de escala ou rotação é medido em pixels na borda de um gráfico deste raio.
    var EDGE_RADIUS = 200;

    // O caminho do alvo, do primeiro ao último frame rastreado, sem buracos: onde não há tracking
    // vai em linha reta até o próximo frame bom. good[i] diz quais são rastreados de verdade.
    // targetAt(f) → { x, y, scale, rotation } ou null · sx, sy: pixels da sequência por pixel do vídeo
    function series(frameCount, targetAt, sx, sy) {
        var s = { first: -1, x: [], y: [], logScale: [], rotation: [], good: [], gaps: [] };
        var last = null, lastIndex = -1;
        for (var f = 0; f < frameCount; f++) {
            var t = targetAt(f);
            if (!t) continue;
            if (s.first < 0) s.first = f;
            var i = f - s.first;
            var now = { x: t.x * sx, y: t.y * sy, logScale: Math.log(t.scale), rotation: t.rotation };
            if (last && i > lastIndex + 1) s.gaps.push([s.first + lastIndex + 1, f - 1]);
            for (var j = lastIndex + 1; j <= i; j++) {
                var u = last ? (j - lastIndex) / (i - lastIndex) : 1;
                ["x", "y", "logScale", "rotation"].forEach(function (c) { s[c][j] = last ? last[c] + (now[c] - last[c]) * u : now[c]; });
                s.good[j] = j === i;
            }
            last = now;
            lastIndex = i;
        }
        return s;
    }

    // Suavização: em cada frame, a reta que melhor passa pelos vizinhos (pesos em sino, "amount"
    // frames de largura). Um movimento reto continua exatamente igual, inclusive nas pontas.
    function smoothChannel(v, amount) {
        var n = v.length, reach = Math.ceil(amount * 3), w = [], out = new Array(n);
        for (var d = 0; d <= reach; d++) w[d] = Math.exp(-0.5 * d * d / (amount * amount));
        for (var i = 0; i < n; i++) {
            var s0 = 0, s1 = 0, s2 = 0, t0 = 0, t1 = 0;
            for (var j = Math.max(0, i - reach); j <= Math.min(n - 1, i + reach); j++) {
                var x = j - i, wj = w[Math.abs(x)];
                s0 += wj; s1 += wj * x; s2 += wj * x * x; t0 += wj * v[j]; t1 += wj * x * v[j];
            }
            var det = s0 * s2 - s1 * s1;
            out[i] = det > 1e-9 * s0 * s0 ? (s2 * t0 - s1 * t1) / det : t0 / s0;
        }
        return out;
    }

    // Devolve outra série; a original não muda.
    function smooth(s, amount) {
        if (!(amount > 0)) return s;
        return {
            first: s.first, good: s.good, gaps: s.gaps,
            x: smoothChannel(s.x, amount), y: smoothChannel(s.y, amount),
            logScale: smoothChannel(s.logScale, amount), rotation: smoothChannel(s.rotation, amount)
        };
    }

    // Maior distância entre duas séries, em pixels (quanto a suavização afasta o gráfico do alvo).
    function maxDistance(a, b) {
        var m = 0;
        for (var i = 0; i < a.x.length; i++) if (a.good[i]) m = Math.max(m, Math.hypot(a.x[i] - b.x[i], a.y[i] - b.y[i]));
        return m;
    }

    function isGood(s, f) { return s.first >= 0 && s.good[f - s.first] === true; }

    // Valores do gráfico no frame f. base: { x, y, scale, rotation } no frame r.
    // use: { position, scale, rotation } — desligado vale k = 1 ou theta = 0 também na posição.
    function valueAt(s, r, base, use, f) {
        var i = f - s.first, j = r - s.first;
        var k = use.scale ? Math.exp(s.logScale[i] - s.logScale[j]) : 1;
        var theta = use.rotation ? s.rotation[i] - s.rotation[j] : 0;
        var d = rotate((base.x - s.x[j]) * k, (base.y - s.y[j]) * k, theta);
        return { position: [s.x[i] + d.x, s.y[i] + d.y], scale: base.scale * k, rotation: base.rotation + theta };
    }

    // Escolhe os keyframes necessários para que a reta entre eles nunca erre mais que a tolerância.
    // points: [{ f, v }] em ordem · keep: frame que não pode sair · error(a, b) em pixels
    function reduce(points, tolerance, keep, mix, error) {
        if (!(tolerance > 0) || points.length < 3) return points;
        var used = {}, stack = [], n = points.length;
        used[0] = used[n - 1] = true;
        var k = points.findIndex(function (p) { return p.f === keep; });
        if (k > 0 && k < n - 1) { used[k] = true; stack.push([0, k], [k, n - 1]); } else stack.push([0, n - 1]);
        while (stack.length) {
            var seg = stack.pop(), a = points[seg[0]], b = points[seg[1]], worst = tolerance, at = -1;
            for (var i = seg[0] + 1; i < seg[1]; i++) {
                var e = error(points[i].v, mix(a.v, b.v, (points[i].f - a.f) / (b.f - a.f)));
                if (e > worst) { worst = e; at = i; }
            }
            if (at >= 0) { used[at] = true; stack.push([seg[0], at], [at, seg[1]]); }
        }
        return points.filter(function (p, i) { return used[i]; });
    }

    function mixNumber(a, b, u) { return a + (b - a) * u; }
    function mixPoint(a, b, u) { return [mixNumber(a[0], b[0], u), mixNumber(a[1], b[1], u)]; }

    // Os keyframes de cada propriedade ligada, só em frames rastreados e entre from e to.
    // Devolve { position: [{ f, v }], … } com a posição em pixels da sequência.
    function keyframes(s, r, base, use, from, to, tolerance) {
        return pick(s, r, function (f) { return valueAt(s, r, base, use, f); }, use, from, to, tolerance, Math.abs(base.scale), EDGE_RADIUS);
    }

    // size: escala que corresponde a "radius" pixels, para medir em pixels o erro de escala e rotação
    function pick(s, r, valueOf, use, from, to, tolerance, size, radius) {
        var all = { position: [], scale: [], rotation: [] };
        for (var i = 0; i < s.x.length; i++) {
            var f = s.first + i;
            if (!s.good[i] || f < from || f > to) continue;
            var v = valueOf(f);
            for (var c in all) all[c].push({ f: f, v: v[c] });
        }
        var out = {};
        size = Math.max(size, 1e-6);
        if (use.position) out.position = reduce(all.position, tolerance, r, mixPoint, function (a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); });
        if (use.scale) out.scale = reduce(all.scale, tolerance, r, mixNumber, function (a, b) { return Math.abs(a - b) / size * radius; });
        if (use.rotation) out.rotation = reduce(all.rotation, tolerance, r, mixNumber, function (a, b) { return Math.abs(a - b) * Math.PI / 180 * radius; });
        return out;
    }

    // ---------- centralizar alvo ----------
    // c: { base: { x, y, scale, rotation }   o vídeo como estava na exportação
    //      at: { x, y }                      onde o alvo fica na tela
    //      frame: { w, h }                   tamanho da sequência
    //      lock: { scale, rotation }, ref    ref: frame em que tamanho e giro ficam como são }

    // Tamanho e giro que o vídeo recebe no frame f, além do zoom.
    function counter(s, c, f) {
        var i = f - s.first, j = c.ref - s.first;
        return {
            k: c.lock.scale ? Math.exp(s.logScale[j] - s.logScale[i]) : 1,
            theta: c.lock.rotation ? s.rotation[j] - s.rotation[i] : 0
        };
    }

    function centerAt(s, c, zoom, f) {
        var i = f - s.first, m = counter(s, c, f), k = zoom * m.k;
        var d = rotate((s.x[i] - c.base.x) * k, (s.y[i] - c.base.y) * k, m.theta);
        return { position: [c.at.x - d.x, c.at.y - d.y], scale: c.base.scale * k, rotation: c.base.rotation + m.theta };
    }

    function centerKeyframes(s, c, zoom, from, to, tolerance) {
        return pick(s, c.ref, function (f) { return centerAt(s, c, zoom, f); },
            { position: true, scale: c.lock.scale, rotation: c.lock.rotation }, from, to, tolerance,
            Math.abs(c.base.scale) * zoom, Math.hypot(c.frame.w, c.frame.h) / 2);
    }

    // Os 4 cantos da tela, com folga "margin", a partir do ponto onde o alvo fica, desfeitos o giro e o tamanho.
    function cornersFrom(s, c, f, margin) {
        var m = counter(s, c, f), l = -margin - c.at.x, t = -margin - c.at.y, r = c.frame.w + margin - c.at.x, b = c.frame.h + margin - c.at.y;
        return [[l, t], [r, t], [r, b], [l, b]].map(function (p) { return rotate(p[0] / m.k, p[1] / m.k, -m.theta); });
    }

    // O pedaço da imagem exportada que vai aparecer na tela no frame f: 4 cantos em pixels da sequência.
    function visibleAt(s, c, zoom, f) {
        var i = f - s.first;
        return cornersFrom(s, c, f, 0).map(function (v) { return { x: s.x[i] + v.x / zoom, y: s.y[i] + v.y / zoom }; });
    }

    // Onde há imagem, no sistema da sequência durante a exportação: um retângulo { x0, y0, x1, y1 }
    // girado "rotation" em torno da origem (ox, oy). size: tamanho da mídia, ou null.
    // Com "Scale to Frame Size" o Premiere ajusta a mídia ao quadro antes da escala, e a API não diz se está
    // ligado: vale o MENOR dos dois tamanhos que cubra a tela. known = false: não dá para saber, vale o quadro.
    function imageBox(base, anchor, size, frame) {
        var whole = { ox: 0, oy: 0, rotation: 0, x0: 0, y0: 0, x1: frame.w, y1: frame.h, known: false };
        if (!size) return whole;
        var fit = Math.min(frame.w / size.w, frame.h / size.h);
        var found = [1, fit].map(function (q) {
            var w = size.w * q * base.scale / 100, h = size.h * q * base.scale / 100;
            return { ox: base.x, oy: base.y, rotation: base.rotation, x0: -anchor.x * w, y0: -anchor.y * h, x1: (1 - anchor.x) * w, y1: (1 - anchor.y) * h, known: true };
        }).filter(function (b) {
            return [[0, 0], [frame.w, 0], [frame.w, frame.h], [0, frame.h]].every(function (p) {
                var q = rotate(p[0] - b.ox, p[1] - b.oy, -b.rotation);
                return q.x >= b.x0 - 2 && q.x <= b.x1 + 2 && q.y >= b.y0 - 2 && q.y <= b.y1 + 2;
            });
        }).sort(function (a, b) { return (a.x1 - a.x0) - (b.x1 - b.x0); });
        return found[0] || whole;
    }

    // Zoom mínimo de cada frame rastreado entre from e to para não aparecer borda.
    // [{ f, zoom }]; Infinity = o alvo está na borda da imagem e zoom nenhum resolve.
    function zoomNeeds(s, c, box, from, to, margin) {
        var out = [];
        for (var i = 0; i < s.x.length; i++) {
            var f = s.first + i;
            if (!s.good[i] || f < from || f > to) continue;
            var a = rotate(s.x[i] - box.ox, s.y[i] - box.oy, -box.rotation), t = 1; // t = 1 / zoom
            cornersFrom(s, c, f, margin).forEach(function (v) {
                var b = rotate(v.x, v.y, -box.rotation);
                if (b.x) t = Math.min(t, ((b.x > 0 ? box.x1 : box.x0) - a.x) / b.x);
                if (b.y) t = Math.min(t, ((b.y > 0 ? box.y1 : box.y0) - a.y) / b.y);
            });
            out.push({ f: f, zoom: t > 0 ? 1 / t : Infinity });
        }
        return out;
    }

    // Evitar borda: outra série, em que o ponto levado ao destino se afasta do alvo só o necessário para a
    // imagem continuar cobrindo a tela. No sistema da imagem isso é um limite simples em cada eixo.
    // Devolve { series, fit, off }: fit = zoom mínimo para caber em todos os frames (abaixo dele sobra borda,
    // dividida entre os dois lados) · off = [{ f, distance }], quanto o alvo sai do destino, em pixels da tela.
    function keepCovered(s, c, box, zoom, from, to, margin) {
        var out = { first: s.first, good: s.good, gaps: s.gaps, x: s.x.slice(), y: s.y.slice(), logScale: s.logScale, rotation: s.rotation };
        var fit = 0, off = [];
        function shift(a, v, lo, hi) {
            var min = Math.min.apply(null, v), max = Math.max.apply(null, v);
            fit = Math.max(fit, (max - min) / (hi - lo));
            var least = lo - a - min / zoom, most = hi - a - max / zoom;
            return least > most ? (least + most) / 2 : Math.min(most, Math.max(least, 0));
        }
        for (var i = 0; i < s.x.length; i++) {
            var f = s.first + i;
            if (!s.good[i] || f < from || f > to) continue;
            var a = rotate(s.x[i] - box.ox, s.y[i] - box.oy, -box.rotation);
            var v = cornersFrom(s, c, f, margin).map(function (p) { return rotate(p.x, p.y, -box.rotation); });
            var dx = shift(a.x, v.map(function (p) { return p.x; }), box.x0, box.x1);
            var dy = shift(a.y, v.map(function (p) { return p.y; }), box.y0, box.y1);
            var d = rotate(dx, dy, box.rotation);
            out.x[i] += d.x;
            out.y[i] += d.y;
            off.push({ f: f, distance: Math.hypot(dx, dy) * zoom * counter(s, c, f).k });
        }
        return { series: out, fit: fit, off: off };
    }

    // Valor entre keyframes, como o Premiere deve calcular (reta; parado antes do 1º e depois do último).
    function between(keys, f) {
        if (f <= keys[0].f) return keys[0].v;
        for (var i = 1; i < keys.length; i++) {
            if (f <= keys[i].f) return (Array.isArray(keys[i].v) ? mixPoint : mixNumber)(keys[i - 1].v, keys[i].v, (f - keys[i - 1].f) / (keys[i].f - keys[i - 1].f));
        }
        return keys[keys.length - 1].v;
    }

    return {
        series: series, smooth: smooth, maxDistance: maxDistance, isGood: isGood, valueAt: valueAt,
        keyframes: keyframes, between: between,
        centerAt: centerAt, centerKeyframes: centerKeyframes, visibleAt: visibleAt, imageBox: imageBox, zoomNeeds: zoomNeeds, keepCovered: keepCovered
    };
})();

if (typeof module !== "undefined" && module.exports) module.exports = Motion;
