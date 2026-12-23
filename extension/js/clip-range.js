// extension/js/clip-range.js — Helmet Tracker
// Contas e conferências do trecho exportado. Funções puras (sem DOM, sem Premiere).
//
// Regra: frame k do vídeo exportado = inTicks + k × timebase. Tudo em ticks inteiros; o fps
// (23,976…) só serve para comparar com o que o arquivo diz.

var ClipRange = (function () {
    var FPS_TOLERANCE = 0.005; // separa 23,976 de 24 e 29,97 de 30

    function fpsOf(range) { return Number(range.ticksPerSecond) / Number(range.timebase); }

    // Ticks na sequência do frame k do vídeo exportado (0 = primeiro).
    function ticksOfFrame(range, k) {
        return String(Number(range.inTicks) + k * Number(range.timebase));
    }

    // Compara o arquivo com o que a timeline prometia.
    function compare(range, probe) {
        var problems = [];
        if (probe.width !== range.width || probe.height !== range.height) {
            problems.push("Resolução " + probe.width + "×" + probe.height + ", mas a sequência é " + range.width + "×" + range.height +
                ". O preset precisa usar a resolução da sequência (Match Source).");
        }
        var fps = fpsOf(range);
        if (Math.abs(probe.fps - fps) > FPS_TOLERANCE) {
            problems.push("O arquivo saiu a " + probe.fps.toFixed(3) + " fps, mas a sequência é " + fps.toFixed(3) +
                " fps. O preset precisa usar o fps da sequência (Match Source).");
        }
        var diff = probe.frameCount - range.frames;
        if (diff !== 0) {
            problems.push("O arquivo tem " + probe.frameCount + " frames, mas o trecho tem " + range.frames +
                " (" + (diff > 0 ? "+" : "") + diff + ").");
        }
        return problems;
    }

    return { fpsOf: fpsOf, ticksOfFrame: ticksOfFrame, compare: compare };
})();

if (typeof module !== "undefined" && module.exports) module.exports = ClipRange;
