// extension/js/report.js — Helmet Tracker
// Transforma as respostas do host em texto legível para a área "Resultado".
// Funções puras (sem DOM, sem Premiere): também rodam nos testes do Node.

var Report = (function () {

    function num(v, digits) {
        if (typeof v !== "number") return String(v);
        var d = digits === undefined ? 4 : digits;
        return String(Math.round(v * Math.pow(10, d)) / Math.pow(10, d));
    }

    function val(v) {
        if (Array.isArray(v)) return "[" + v.map(function (x) { return num(x); }).join(", ") + "]";
        return num(v);
    }

    function t(info) {
        return info ? num(info.seconds, 4) + " s" : "?";
    }

    function inspect(data) {
        var s = data.sequence;
        var out = [];
        out.push("SEQUÊNCIA  " + s.name);
        out.push("  " + s.width + "×" + s.height + " · " + num(s.fps, 3) + " fps · timebase " + s.timebase + " ticks/frame" +
            (s.pixelAspectRatio ? " · PAR " + s.pixelAspectRatio : ""));
        if (s.playhead) out.push("  playhead: " + s.playhead.timecode + " (frame " + s.playhead.frame + ", " + t(s.playhead) + ")");
        if (s.inPoint) out.push("  in/out da sequência: " + (s.inOutSet ? t(s.inPoint) + " → " + t(s.outPoint) : "não marcado"));
        if (!data.selection.length) {
            out.push("");
            out.push("Nenhum clipe selecionado.");
            return out.join("\n");
        }
        data.selection.forEach(function (c) {
            out.push("");
            if (c.skipped) { out.push("(áudio ignorado: " + c.name + ")"); return; }
            out.push("CLIPE  " + c.name + "  (" + c.track + ")");
            out.push("  start " + c.start.timecode + " (" + t(c.start) + ") · end " + c.end.timecode + " (" + t(c.end) + ") · " + c.durationFrames + " frames");
            out.push("  inPoint " + t(c.inPoint) + " · outPoint " + t(c.outPoint) + " · velocidade " + (c.speed === undefined ? "?" : num(c.speed * 100, 2) + "%") + (c.reversed ? " invertida" : ""));
            if (c.projectItem) out.push("  item do projeto: " + c.projectItem.name + (c.projectItem.mediaPath ? " · " + c.projectItem.mediaPath : ""));
            else if (c.projectItemError) out.push("  item do projeto: " + c.projectItemError);
            if (c.playheadAsKeyTime) {
                out.push("  playhead como tempo de keyframe → mídia " + t(c.playheadAsKeyTime.media) +
                    " · clipe " + t(c.playheadAsKeyTime.clip) + " · sequência " + t(c.playheadAsKeyTime.sequence) +
                    (c.playheadInsideClip ? "" : "  (playhead FORA do clipe)"));
            }
            if (c.motionCheck) {
                if (c.motionCheck.ok) {
                    var n = c.motionCheck.names;
                    out.push("  Movimento OK: " + ["position", "scale", "rotation"].map(function (k) {
                        return n[k].index + "=\"" + n[k].displayName + "\"" + (n[k].knownName ? "" : " (nome não reconhecido!)");
                    }).join(" · "));
                } else {
                    out.push("  Movimento: PROBLEMA — " + c.motionCheck.error);
                }
            }
            c.components.forEach(function (comp) {
                out.push("  [" + comp.index + "] " + comp.displayName + "  ‹" + comp.matchName + "›" + (comp.isMotion ? "  ← Movimento" : ""));
                (comp.properties || []).forEach(function (p) {
                    var line = "      " + p.index + " " + p.displayName + ": ";
                    if (p.timeVarying) {
                        line += p.keyCount + " keyframes";
                        if (p.keys && p.keys.length) {
                            var a = p.keys[0], b = p.keys[p.keys.length - 1];
                            line += " · 1º em " + t(a) + " = " + val(a.value) + " · último em " + t(b) + " = " + val(b.value);
                        }
                    } else if (p.valueError) {
                        line += "(valor ilegível: " + p.valueError + ")";
                    } else {
                        line += val(p.value);
                    }
                    if (p.keyframesSupported === false) line += "  (sem keyframes)";
                    out.push(line);
                });
            });
        });
        return out.join("\n");
    }

    function apply(r, backupFile) {
        var out = [];
        out.push("TESTE APLICADO: " + r.frames + " frames × 3 propriedades" +
            (r.frames < r.requestedFrames ? "  (pedido: " + r.requestedFrames + "; o clipe não tinha frames suficientes)" : ""));
        out.push("  modo de tempo: " + r.timeMode + " · Posição tratada como " + (r.normalizedPosition ? "NORMALIZADA (0 a 1)" : "PIXELS"));
        out.push("  tempo gasto: " + r.ms + " ms (" + r.msPerFrame + " ms por frame)");
        out.push("");
        out.push("  1º frame:     sequência " + r.first.timecode + " · keyframe em " + t(r.first.key));
        out.push("                Posição " + val(r.first.value.position) + " · Escala " + num(r.first.value.scale, 3) + " · Rotação " + num(r.first.value.rotation, 3) + "°");
        out.push("  último frame: sequência " + r.last.timecode + " · keyframe em " + t(r.last.key));
        out.push("                Posição " + val(r.last.value.position) + " · Escala " + num(r.last.value.scale, 3) + " · Rotação " + num(r.last.value.rotation, 3) + "°");
        var extra = r.extraKeysRemoved || {};
        var extraTotal = (extra.position || 0) + (extra.scale || 0) + (extra.rotation || 0);
        if (extraTotal) out.push("  O Premiere criou " + extraTotal + " keyframe(s) a mais ao ligar a animação; foram removidos.");
        out.push("");
        if (r.problems.length) {
            out.push("  CONFERÊNCIA: PROBLEMAS");
            r.problems.forEach(function (p) { out.push("   - " + p); });
        } else {
            out.push("  Conferência: os valores lidos de volta batem com os gravados.");
        }
        if (backupFile) out.push("  Backup para Restaurar: " + backupFile);
        return out.join("\n");
    }

    function restore(r) {
        var out = [];
        out.push("RESTAURADO: " + r.clip + "  (sequência " + r.sequence + ")");
        ["position", "scale", "rotation"].forEach(function (k) {
            var s = r.restored[k];
            out.push("  " + k + ": " + (s.varying ? s.keyCount + " keyframes" : "valor fixo"));
        });
        if (r.problems.length) {
            out.push("  CONFERÊNCIA: PROBLEMAS");
            r.problems.forEach(function (p) { out.push("   - " + p); });
        } else {
            out.push("  Conferência: igual ao backup.");
        }
        if (r.note) out.push("  Atenção: " + r.note);
        return out.join("\n");
    }

    // clip: { range, video, probe, problems }
    function clip(c, bytes) {
        var r = c.range, p = c.probe, out = [];
        var fps = Number(r.ticksPerSecond) / Number(r.timebase);
        out.push(c.problems.length ? "TRECHO EXPORTADO, COM DIFERENÇAS" : "TRECHO CARREGADO");
        out.push("  sequência: " + r.sequenceName);
        out.push("  in " + r.inTimecode + " · out " + r.outTimecode);
        out.push("  último frame exportado: " + r.lastTimecode + " (o frame do out fica de fora)");
        out.push("");
        out.push("               timeline        arquivo");
        out.push("  resolução    " + (r.width + "×" + r.height + "                ").slice(0, 16) + p.width + "×" + p.height);
        out.push("  fps          " + (fps.toFixed(3) + "                ").slice(0, 16) + p.fps.toFixed(3));
        out.push("  frames       " + (r.frames + "                ").slice(0, 16) + p.frameCount);
        out.push("");
        c.problems.concat(r.warnings).forEach(function (t) { out.push("  ATENÇÃO: " + t); });
        if (!c.problems.length) out.push("  Conferência: resolução, fps e frames batem.");
        out.push("  início em ticks " + r.inTicks + " · timebase " + r.timebase);
        out.push("  exportação: " + num(r.exportMs / 1000, 1) + " s · " + num(bytes / 1048576, 1) + " MB");
        out.push("  arquivo: " + c.video);
        return out.join("\n");
    }

    return { clip: clip, inspect: inspect, apply: apply, restore: restore };
})();

if (typeof module !== "undefined" && module.exports) module.exports = Report;
