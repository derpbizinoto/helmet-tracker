// extension/js/motion.js — Helmet Tracker
// A matemática do Aplicar. Funções puras: sem DOM, Node ou Premiere. Tudo em pixels da SEQUÊNCIA.
//
//   k     = escala_alvo(f) / escala_alvo(r)          C = posição do alvo   r = frame de referência
//   theta = rotação_alvo(f) − rotação_alvo(r)        P, S, A = posição, escala e rotação do gráfico
//   P(f) = C(f) + k · R(theta) · (P(r) − C(r))       S(f) = S(r) · k       A(f) = A(r) + theta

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
        var all = { position: [], scale: [], rotation: [] };
        for (var i = 0; i < s.x.length; i++) {
            var f = s.first + i;
            if (!s.good[i] || f < from || f > to) continue;
            var v = valueAt(s, r, base, use, f);
            for (var c in all) all[c].push({ f: f, v: v[c] });
        }
        var size = Math.max(Math.abs(base.scale), 1e-6), out = {};
        if (use.position) out.position = reduce(all.position, tolerance, r, mixPoint, function (a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); });
        if (use.scale) out.scale = reduce(all.scale, tolerance, r, mixNumber, function (a, b) { return Math.abs(a - b) / size * EDGE_RADIUS; });
        if (use.rotation) out.rotation = reduce(all.rotation, tolerance, r, mixNumber, function (a, b) { return Math.abs(a - b) * Math.PI / 180 * EDGE_RADIUS; });
        return out;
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
        keyframes: keyframes, between: between
    };
})();

if (typeof module !== "undefined" && module.exports) module.exports = Motion;
