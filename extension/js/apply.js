// extension/js/apply.js — Helmet Tracker
// Aplicar o movimento ao gráfico selecionado, com prévia, e Restaurar.
// As contas estão em motion.js; quem grava no Premiere é o host.jsx.

var Apply = (function () {
    var $ = UI.$;
    var CHUNK = 60;        // frames gravados por chamada (o Premiere respira entre uma e outra)
    var MAX_SAMPLES = 24;  // valores lidos de volta para conferir
    var PROPS = ["position", "scale", "rotation"];
    var NAMES = { position: "Posição", scale: "Escala", rotation: "Rotação" };
    var CHECKS = { position: "usePosition", scale: "useScale", rotation: "useRotation" };

    var cache = null; // última série calculada: { track, amount, raw, smooth }

    // ---------- opções e prévia ----------

    function options() {
        var use = {};
        PROPS.forEach(function (p) { use[p] = $(CHECKS[p]).checked === true; });
        return { use: use, smoothing: Number($("smoothing").value) || 0, tolerance: Number($("tolerance").value) || 0 };
    }

    // Série do tracking em pixels da sequência; refaz só quando o tracking ou a suavização muda.
    function seriesOf(track, clip, amount) {
        if (!cache || cache.track !== track || cache.amount !== amount) {
            var raw = Motion.series(track.frameCount, function (f) { return TrackModel.targetAt(track, f); },
                clip.range.width / clip.probe.width, clip.range.height / clip.probe.height);
            cache = { track: track, amount: amount, raw: raw, smooth: Motion.smooth(raw, amount) };
        }
        return cache;
    }

    // Caminho suavizado em pixels do VÍDEO, para o visualizador. null = nada diferente do tracking.
    function preview(track, clip) {
        var amount = options().smoothing;
        if (!amount || !TrackModel.countGood(track)) return null;
        var s = seriesOf(track, clip, amount).smooth;
        var sx = clip.probe.width / clip.range.width, sy = clip.probe.height / clip.range.height;
        return {
            first: s.first, length: s.x.length,
            at: function (f) { var i = f - s.first; return i >= 0 && i < s.x.length ? { x: s.x[i] * sx, y: s.y[i] * sy } : null; }
        };
    }

    function px(n) { return (Math.round(n * 10) / 10).toString().replace(".", ","); }

    function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }

    // Chamado pelo tracking.js sempre que a tela muda.
    function refresh() {
        var o = options(), st = Tracking.current();
        $("smoothingValue").textContent = o.smoothing ? plural(o.smoothing, "frame", "frames") : "desligada";
        $("toleranceValue").textContent = o.tolerance ? "erro até " + px(o.tolerance) + " px" : "todos";
        var ready = !!st && !st.busy && TrackModel.countGood(st.track) > 0;
        var any = o.use.position || o.use.scale || o.use.rotation;
        UI.enable("btnApplyMotion", ready && any);
        var text = "";
        if (!ready) text = "Rastreie um alvo primeiro.";
        else if (!any) text = "Ligue pelo menos uma: posição, escala ou rotação.";
        else {
            var s = seriesOf(st.track, st.clip, o.smoothing), lines = [];
            if (o.smoothing) lines.push("Linha branca: o caminho suavizado. Ele se afasta até " + px(Motion.maxDistance(s.raw, s.smooth)) + " px do alvo.");
            if (s.raw.gaps.length) {
                lines.push("Sem tracking em " + s.raw.gaps.map(function (g) { return g[0] === g[1] ? "frame " + g[0] : "frames " + g[0] + " a " + g[1]; }).join(", ") +
                    ": ali o gráfico vai em linha reta.");
            }
            text = lines.join(" ");
        }
        $("applyInfo").textContent = text;
        $("applyInfo").hidden = !text;
    }

    // ---------- aplicar ----------

    // Confere tudo e monta o que será gravado, sem mexer em nada.
    function plan(t, st, o) {
        var r = st.clip.range, tb = Number(r.timebase), inT = Number(r.inTicks);
        if (t.sequence.sequenceID !== r.sequenceID) throw new Error("Este tracking é da sequência \"" + r.sequenceName + "\". Abra essa sequência na timeline.");
        if (t.sequence.timebase !== r.timebase || t.sequence.width !== r.width || t.sequence.height !== r.height) {
            throw new Error("O tamanho ou o fps da sequência mudou depois que o trecho foi carregado. Carregue o trecho e rastreie de novo.");
        }
        var sx = r.width / st.clip.probe.width, sy = r.height / st.clip.probe.height;
        if (Math.abs(sx / sy - 1) > 0.005) throw new Error("O vídeo exportado tem proporção diferente da sequência. Confira o preset de exportação.");
        var pixel = t.sequence.pixelAspectRatio;
        if (pixel && pixel !== "1:1" && (o.use.scale || o.use.rotation)) {
            throw new Error("A sequência usa pixels não quadrados (" + pixel + "). A V1 só aplica escala e rotação em pixels quadrados.");
        }
        if (!t.playheadInside) throw new Error("O playhead está fora do gráfico \"" + t.name + "\". Coloque o playhead sobre ele, em um frame rastreado.");

        var s = seriesOf(st.track, st.clip, o.smoothing).smooth;
        var ref = Math.round((Number(t.playhead) - inT) / tb);
        if (!Motion.isGood(s, ref)) {
            throw new Error("O playhead está em um frame sem tracking. Leve-o a um frame rastreado (use Ir na timeline), posicione o gráfico ali e clique em Aplicar de novo.");
        }
        if (o.use.scale && t.uniformScale === false) {
            throw new Error("O gráfico está com Uniform Scale desligado. Ligue-o em Effect Controls, ou desligue a Escala aqui no painel.");
        }

        // frames em que o clipe existe: do primeiro inteiro dentro dele ao último
        var start = Number(t.start), end = Number(t.end), inPoint = Number(t.inPoint), slack = tb / 1000;
        var from = Math.ceil((start - slack - inT) / tb), to = Math.ceil((end - slack - inT) / tb) - 1;
        var v = t.values;
        var base = { x: v.position[0] * r.width, y: v.position[1] * r.height, scale: v.scale, rotation: v.rotation };
        var keys = Motion.keyframes(s, ref, base, o.use, from, to, o.tolerance);
        var keyTime = function (f) { return inPoint + (inT + f * tb - start); };
        var toHost = { position: function (p) { return [p[0] / r.width, p[1] / r.height]; }, scale: Number, rotation: Number };
        var first = s.first, last = s.first + s.x.length - 1;
        return {
            ref: ref, base: base, keys: keys, keyTime: keyTime, toHost: toHost, tolerance: o.tolerance,
            // onde o gráfico deveria estar no frame f, em pixels; null onde não há tracking
            ideal: function (f) { return Motion.isGood(s, f) ? Motion.valueAt(s, ref, base, o.use, f).position : null; },
            from: Math.max(from, first), to: Math.min(to, last),
            before: Math.max(0, first - from), after: Math.max(0, to - last),
            gaps: s.gaps.filter(function (g) { return g[0] >= from && g[1] <= to; })
        };
    }

    // Pontos para conferir: a referência, as pontas e o meio dos maiores espaços entre keyframes.
    function samplesOf(p) {
        var out = [];
        Object.keys(p.keys).forEach(function (prop) {
            var k = p.keys[prop], picks = [p.ref, k[0].f, k[k.length - 1].f];
            k.slice(1).map(function (b, i) { return [k[i].f, b.f]; })
                .filter(function (g) { return g[1] - g[0] > 1; })
                .sort(function (a, b) { return (b[1] - b[0]) - (a[1] - a[0]); })
                .slice(0, MAX_SAMPLES / 3 - 3)
                .forEach(function (g) { picks.push(Math.floor((g[0] + g[1]) / 2)); });
            picks.forEach(function (f) {
                var q = { prop: prop, f: f, want: Motion.between(k, f), limit: prop === "position" ? 0.5 : 0.05, ticks: String(Math.round(p.keyTime(f))) };
                // O Premiere curva de leve a Posição entre keyframes distantes: o que vale é a distância
                // até o alvo, dentro do erro que o usuário aceitou, e não até a reta.
                var ideal = prop === "position" && !k.some(function (key) { return key.f === f; }) ? p.ideal(f) : null;
                if (ideal) { q.want = ideal; q.limit = p.tolerance + 0.5; }
                out.push(q);
            });
        });
        return out;
    }

    // Diferença entre o que o Premiere devolveu e o esperado. Texto do problema, ou null.
    function checkSample(q, got, r) {
        var bad = q.prop === "position"
            ? Math.hypot(got[0] * r.width - q.want[0], got[1] * r.height - q.want[1]) > q.limit
            : Math.abs(got - q.want) > q.limit;
        if (!bad) return null;
        var show = function (v) { return Array.isArray(v) ? v.map(function (n) { return n.toFixed(1); }).join(" / ") : v.toFixed(3); };
        return NAMES[q.prop] + " no frame " + q.f + ": o Premiere mostra " + show(q.prop === "position" ? [got[0] * r.width, got[1] * r.height] : got) + ", e o esperado é " + show(q.want) + ".";
    }

    // Grava em partes. Cada parte leva os keyframes de um pedaço do tempo, das três propriedades.
    function writeKeys(p) {
        var props = Object.keys(p.keys), total = 0, done = 0;
        props.forEach(function (k) { total += p.keys[k].length; });
        function part(from) {
            if (from > p.to) return Promise.resolve(total);
            var keys = {}, n = 0;
            props.forEach(function (k) {
                keys[k] = p.keys[k].filter(function (e) { return e.f >= from && e.f < from + CHUNK; })
                    .map(function (e) { return [String(Math.round(p.keyTime(e.f))), p.toHost[k](e.v)]; });
                n += keys[k].length;
            });
            return (n ? Bridge.call("applyKeys", { keys: keys }) : Promise.resolve()).then(function () {
                done += n;
                $("applyBar").style.width = 100 * done / total + "%";
                $("applyPercent").textContent = done + " de " + total;
                return part(from + CHUNK);
            });
        }
        return part(p.from);
    }

    function apply() {
        var st = Tracking.current(), o = options();
        var t, p, backup = null, fresh = false, started = false;
        return Bridge.call("target").then(function (target) {
            t = target;
            p = plan(t, st, o);
            // Aplicar de novo no mesmo clipe mantém o backup ORIGINAL, de antes do primeiro Aplicar.
            var pending = Snapshots.pendingFor(t.snapshot);
            var applied = pending ? pending.snapshot.applied : null;
            backup = pending ? pending.file : Snapshots.save(t.snapshot);
            fresh = !pending;
            // só apaga keyframes de propriedade desligada quando fomos nós que os criamos
            p.fix = PROPS.filter(function (k) { return !o.use[k] && applied && applied[k] && Snapshots.foreignKeys(t.snapshot, applied).indexOf(k) < 0 && t.snapshot.props[k].varying; });
            var foreign = Snapshots.foreignKeys(t.snapshot, applied).filter(function (k) { return o.use[k]; });
            if (!foreign.length) return true;
            return UI.askConfirm("\"" + t.name + "\" já tem keyframes em " + foreign.map(function (k) { return NAMES[k]; }).join(", ") +
                ". Aplicar vai APAGAR esses keyframes. O Restaurar devolve " + (fresh ? "tempos e valores" : "o estado de antes do primeiro Aplicar, não estas mudanças") +
                ", e o easing vira linear.", "Sobrescrever");
        }).then(function (yes) {
            if (!yes) {
                if (fresh) Snapshots.markRestored(backup); // nada mudou: o backup não fica pendente
                throw UI.cancelled("Nada foi alterado");
            }
            $("applyBar").style.width = "0%";
            $("applyPercent").textContent = "";
            $("applyProgress").hidden = false;
            started = true;
            return Bridge.call("applyStart", {
                sequenceID: t.snapshot.sequenceID, clip: t.snapshot.clip, values: t.values, animate: Object.keys(p.keys), fix: p.fix
            });
        }).then(function () {
            return writeKeys(p);
        }).then(function () {
            p.samples = samplesOf(p);
            return Bridge.call("applyFinish", { samples: p.samples.map(function (q) { return { prop: q.prop, ticks: q.ticks }; }) });
        }).then(function (r) {
            Snapshots.noteApplied(backup, r.shape);
            finish(t, p, r, st, backup);
        }).catch(function (e) {
            $("applyProgress").hidden = true;
            if (!started) throw e;
            // falhou no meio: devolve o clipe ao estado em que estava ao clicar em Aplicar
            return Bridge.call("restore", { snapshot: t.snapshot }).then(function () {
                if (fresh) Snapshots.markRestored(backup);
                throw new Error("Não consegui aplicar, e o clipe voltou a como estava.\n" + e.message);
            }, function (e2) {
                throw new Error("Não consegui aplicar: " + e.message + "\nTambém não consegui devolver o clipe: " + e2.message + "\nO backup está guardado; tente o Restaurar.");
            });
        });
    }

    function finish(t, p, r, st, backup) {
        $("applyProgress").hidden = true;
        var problems = [], notes = [];
        Object.keys(r.expected).forEach(function (k) {
            if (r.shape[k].count !== r.expected[k]) problems.push(NAMES[k] + ": " + r.shape[k].count + " keyframes, e o esperado é " + r.expected[k] + ".");
        });
        r.samples.forEach(function (got, i) {
            var bad = checkSample(p.samples[i], got, st.clip.range);
            if (bad) problems.push(bad);
        });
        p.gaps.forEach(function (g) { notes.push("Frames " + g[0] + " a " + g[1] + " sem tracking: o gráfico vai em linha reta."); });
        if (p.before) notes.push("O gráfico fica parado nos " + p.before + " frames antes do tracking começar.");
        if (p.after) notes.push("O gráfico fica parado nos " + p.after + " frames depois do tracking acabar.");
        if (t.disabled) notes.push("O gráfico está oculto: ative-o para ver o resultado (Enable, no menu do botão direito).");

        var total = Object.keys(r.expected).reduce(function (n, k) { return n + r.expected[k]; }, 0);
        var report = ["APLICADO em \"" + t.name + "\", frames " + p.from + " a " + p.to + " (referência: " + p.ref + ")"]
            .concat(Object.keys(r.expected).map(function (k) { return "  " + NAMES[k] + ": " + r.expected[k] + " keyframes"; }))
            .concat(notes.map(function (n) { return "  " + n; }))
            .concat([problems.length ? "  CONFERÊNCIA: PROBLEMAS" : "  Conferência: " + r.samples.length + " valores lidos de volta batem com os esperados."])
            .concat(problems.map(function (x) { return "   - " + x; }))
            .concat(["  Backup para Restaurar: " + backup]);
        UI.show(report.join("\n"), { ref: p.ref, base: p.base, result: r, samples: p.samples });
        if (problems.length) {
            Log.warn("Aplicar, conferência: " + problems.join(" | "));
            UI.notify("Aplicado, mas a conferência achou diferenças: " + problems.slice(0, 3).join(" ") + (problems.length > 3 ? " (mais " + (problems.length - 3) + ")" : ""), "warning");
        } else if (notes.length) {
            UI.notify(notes.join("\n"), "warning");
        }
        UI.setStatus("Aplicado: " + total + " keyframes. Referência: frame " + p.ref);
    }

    // ---------- restaurar ----------

    // Restaura o clipe selecionado; se ele não tem backup, oferece o mais recente, pelo nome.
    function restore() {
        return Bridge.call("snapshot").then(function (snap) {
            return Snapshots.pendingFor(snap);
        }, function () {
            return null; // nada selecionado (o motivo já está no log)
        }).then(function (found) {
            if (found) return found;
            var files = Snapshots.pending();
            if (!files.length) throw new Error("Não há nada para restaurar: nenhum backup pendente.");
            var s = Snapshots.load(files[0]);
            return UI.askConfirm("O clipe selecionado não tem backup. Restaurar o último aplicado: \"" + s.clip.name + "\", na sequência \"" + s.sequenceName + "\"?", "Restaurar").then(function (yes) {
                if (!yes) throw UI.cancelled("Nada foi alterado");
                return { file: files[0], snapshot: s };
            });
        }).then(function (found) {
            return Bridge.call("restore", { snapshot: found.snapshot }).then(function (r) {
                Snapshots.markRestored(found.file);
                UI.show(Report.restore(r), r);
                if (r.problems.length) UI.notify("Restaurado, com diferenças: " + r.problems.join(" "), "warning");
                UI.setStatus("Restaurado: " + r.clip);
            });
        });
    }

    // ---------- inicialização ----------

    PROPS.forEach(function (p) { $(CHECKS[p]).onchange = refresh; });
    // a prévia muda o desenho: o tracking.js redesenha e chama o refresh() daqui
    $("smoothing").oninput = function () { Tracking.redraw(); };
    $("tolerance").oninput = refresh;
    $("btnApplyMotion").onclick = function () { UI.run("Aplicando", apply); };
    $("btnRestoreMotion").onclick = function () { UI.run("Restaurando", restore); };
    refresh();

    return { refresh: refresh, preview: preview, restore: restore };
})();
