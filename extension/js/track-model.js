// extension/js/track-model.js — Helmet Tracker
// Os dados do tracking e a correção manual. Funções puras: sem DOM, Node ou Premiere.
//
// "alvo" (target) é o que se vê na tela em um frame:
//   x, y              o ponto que o gráfico vai seguir (a cruz)
//   cx, cy, w, h, angle   a caixa: a área onde o motor procura o alvo
//   scale, rotation   escala e rotação acumuladas desde o começo
//
// O tracking é feito de emendas (segments). Cada uma guarda a caixa usada no seu frame inicial;
// nos outros frames a caixa é calculada pelo movimento. Uma emenda nova HERDA escala e rotação
// do frame bom em que começou, e por isso a correção não dá salto nesses canais.

var TrackModel = (function () {
    var SCHEMA_VERSION = 1;
    var KIND = "helmet-tracker-track";

    function create(frameCount) {
        return { frameCount: frameCount, frames: new Array(frameCount), segments: [] };
    }

    function rotate(x, y, degrees) {
        var a = degrees * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
        return { x: x * c - y * s, y: x * s + y * c }; // y para baixo: positivo = horário
    }

    // Alvo desenhado pela primeira vez, a partir de dois cantos.
    function targetFromRect(a, b) {
        var cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
        return { x: cx, y: cy, cx: cx, cy: cy, w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y), angle: 0, scale: 1, rotation: 0 };
    }

    // Alvo rastreado no frame f, ou null.
    function targetAt(track, f) {
        var e = track.frames[f];
        if (!e) return null;
        var seg = track.segments[e.seg];
        // o modo CSRT não mede rotação: vale a que a emenda tinha ao começar
        var rotation = e.rotation === null ? seg.rotation : e.rotation;
        var k = e.scale / seg.scale, th = rotation - seg.rotation;
        var d = rotate(seg.box.dx * k, seg.box.dy * k, th);
        return {
            x: e.x, y: e.y, cx: e.x + d.x, cy: e.y + d.y, w: seg.box.w * k, h: seg.box.h * k,
            angle: seg.box.angle + th, scale: e.scale, rotation: rotation
        };
    }

    // Frame bom mais próximo de f (no empate, o anterior), ou -1.
    function nearestGood(track, f) {
        for (var d = 0; d < track.frameCount; d++) {
            if (track.frames[f - d]) return f - d;
            if (track.frames[f + d]) return f + d;
        }
        return -1;
    }

    // Onde a caixa estava no frame bom mais próximo: ponto de partida para corrigir à mão.
    function ghostAt(track, f) {
        var k = nearestGood(track, f);
        return k < 0 ? null : targetAt(track, k);
    }

    // Prepara o rastreamento a partir do alvo no frame f. Devolve { segment, job }.
    function begin(track, target, f, direction, mode) {
        if (direction === "forward" ? f >= track.frameCount - 1 : f <= 0) {
            throw new Error(direction === "forward" ? "Este já é o último frame do trecho." : "Este já é o primeiro frame do trecho.");
        }
        return {
            segment: {
                start: f, direction: direction, mode: mode, scale: target.scale, rotation: target.rotation,
                box: { dx: target.cx - target.x, dy: target.cy - target.y, w: target.w, h: target.h, angle: target.angle }
            },
            job: {
                schemaVersion: 1,
                startFrame: f,
                endFrame: direction === "forward" ? track.frameCount - 1 : 0,
                direction: direction,
                region: { x: target.cx - target.w / 2, y: target.cy - target.h / 2, width: target.w, height: target.h, angle: target.angle },
                anchor: { x: target.x, y: target.y },
                initial: { scale: target.scale, rotation: target.rotation },
                mode: mode
            }
        };
    }

    // Junta o resultado do motor. Não altera o track recebido (é o que permite desfazer).
    // Só os frames realmente rastreados substituem os antigos: o resto fica preservado.
    function merge(track, segment, resultFrames) {
        var good = resultFrames.filter(function (r) { return r.status !== "lost"; });
        if (!good.length) return track;
        var next = { frameCount: track.frameCount, frames: track.frames.slice(), segments: track.segments.concat([segment]) };
        good.forEach(function (r) {
            if (r.frame < 0 || r.frame >= track.frameCount) throw new Error("O motor devolveu um frame fora do trecho: " + r.frame);
            next.frames[r.frame] = { x: r.x, y: r.y, scale: r.scale, rotation: r.rotation, confidence: r.confidence, seg: next.segments.length - 1 };
        });
        return next;
    }

    function countGood(track) {
        var n = 0;
        for (var f = 0; f < track.frameCount; f++) if (track.frames[f]) n++;
        return n;
    }

    // clip: { sequenceID, sequenceName, inTicks, outTicks, timebase, frames, width, height, … }
    function serialize(track, clip) {
        var list = [];
        for (var f = 0; f < track.frameCount; f++) {
            var e = track.frames[f];
            if (e) list.push({ frame: f, x: e.x, y: e.y, scale: e.scale, rotation: e.rotation, confidence: e.confidence, seg: e.seg });
        }
        return JSON.stringify({ kind: KIND, schemaVersion: SCHEMA_VERSION, clip: clip, frameCount: track.frameCount, segments: track.segments, frames: list }, null, 1);
    }

    function isNum(v) { return typeof v === "number" && isFinite(v); }

    // Lê um arquivo salvo, conferindo tudo que o resto do painel usa. Devolve { track, clip }.
    function parse(text) {
        var bad = function (why) { throw new Error("Este arquivo não é um tracking válido do Helmet Tracker (" + why + ")."); };
        var d;
        try { d = JSON.parse(text); } catch (e) { bad("não é JSON"); }
        if (!d || d.kind !== KIND) bad("tipo desconhecido");
        if (d.schemaVersion !== SCHEMA_VERSION) bad("versão " + d.schemaVersion);
        if (!d.clip || !/^\d+$/.test(d.clip.inTicks) || !/^\d+$/.test(d.clip.timebase)) bad("faltam os dados do trecho");
        if (!isNum(d.frameCount) || d.frameCount < 1 || d.frameCount > 1e6 || d.frameCount % 1) bad("quantidade de frames");
        if (!Array.isArray(d.segments) || !Array.isArray(d.frames)) bad("faltam frames");
        d.segments.forEach(function (s) {
            var b = s && s.box;
            if (!b || ![s.scale, s.rotation, b.dx, b.dy, b.w, b.h, b.angle].every(isNum) || s.scale <= 0) bad("emenda");
        });
        var track = create(d.frameCount);
        track.segments = d.segments;
        d.frames.forEach(function (e) {
            if (!e || !(e.frame >= 0 && e.frame < d.frameCount) || e.frame % 1 || ![e.x, e.y, e.scale, e.confidence].every(isNum) ||
                e.scale <= 0 || !(e.rotation === null || isNum(e.rotation)) || !d.segments[e.seg]) bad("frame");
            track.frames[e.frame] = { x: e.x, y: e.y, scale: e.scale, rotation: e.rotation, confidence: e.confidence, seg: e.seg };
        });
        return { track: track, clip: d.clip };
    }

    return {
        create: create, rotate: rotate, targetFromRect: targetFromRect, targetAt: targetAt, ghostAt: ghostAt, nearestGood: nearestGood,
        begin: begin, merge: merge, countGood: countGood, serialize: serialize, parse: parse
    };
})();

if (typeof module !== "undefined" && module.exports) module.exports = TrackModel;
