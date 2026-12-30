// extension/js/apply.js — Helmet Tracker
// Aplicar o movimento, com prévia, e Restaurar. Dois modos:
//   seguir       o gráfico selecionado acompanha o alvo
//   centralizar  o próprio vídeo se move para o alvo ficar parado na tela
// As contas estão em motion.js; quem grava no Premiere é o host.jsx.

var Apply = (function () {
    var $ = UI.$;
    var CHUNK = 60;        // frames gravados por chamada (o Premiere respira entre uma e outra)
    var MAX_SAMPLES = 24;  // valores lidos de volta para conferir
    var PROPS = ["position", "scale", "rotation"];
    var NAMES = { position: "Posição", scale: "Escala", rotation: "Rotação" };
    var CHECKS = { position: "usePosition", scale: "useScale", rotation: "useRotation" };

    var MAX_AUTO_ZOOM = 3;  // o automático para em 300%: acima disso a imagem já não presta
    var CALM_AUTO_ZOOM = 2; // evitando a borda, não precisa ir além de 200%: o alvo sai do centro um pouco

    var cache = null; // última série calculada: { track, amount, raw, smooth }
    var centered = null; // última centralização calculada: { key, series, result }

    // ---------- opções e prévia ----------

    function options() {
        var use = {};
        PROPS.forEach(function (p) { use[p] = $(CHECKS[p]).checked === true; });
        var center = $("modeCenter").checked === true;
        // ao centralizar, as três propriedades são gravadas: posição com keyframes, as outras com ou sem
        if (center) use = { position: true, scale: $("lockSize").checked === true, rotation: $("lockTilt").checked === true };
        return { center: center, at: { x: Number($("centerX").value) / 100, y: Number($("centerY").value) / 100 },
            avoid: $("avoidEdge").checked === true,
            zoom: $("zoomAuto").checked === true ? 0 : Number($("zoom").value) / 100, // 0 = automático
            use: use, smoothing: Number($("smoothing").value) || 0, tolerance: Number($("tolerance").value) || 0 };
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

    // ---------- centralizar ----------

    // O vídeo que está na tela no frame f do trecho (o mais embaixo), como estava na exportação. null = não achei.
    function videoAt(clip, f) {
        var t = Number(clip.range.inTicks) + (f + 0.5) * Number(clip.range.timebase);
        return (clip.range.videos || []).filter(function (v) {
            return !v.graphic && !v.hidden && !v.error && !v.keyed && Number(v.start) <= t && Number(v.end) > t;
        })[0] || null;
    }

    // Primeiro e último frame do trecho (podem passar das pontas) em que um clipe da timeline existe.
    function framesOf(edges, range) {
        var tb = Number(range.timebase), inT = Number(range.inTicks), slack = tb / 1000;
        return { from: Math.ceil((Number(edges.start) - slack - inT) / tb), to: Math.ceil((Number(edges.end) - slack - inT) / tb) - 1 };
    }

    // Tudo que motion.js precisa para centralizar: o vídeo exportado, o destino do alvo e o zoom.
    // span: { from, to } frames em que o clipe existe
    function centering(s, video, range, o, ref, span) {
        var frame = { w: range.width, h: range.height };
        var c = {
            base: { x: video.position[0] * frame.w, y: video.position[1] * frame.h, scale: video.scale, rotation: video.rotation },
            at: { x: o.at.x * frame.w, y: o.at.y * frame.h }, frame: frame, lock: { scale: o.use.scale, rotation: o.use.rotation }, ref: ref
        };
        var size = video.size && video.size.w ? video.size : null;
        var box = Motion.imageBox(c.base, { x: video.anchor[0], y: video.anchor[1] }, size, frame);
        // folga: o que a redução de keyframes pode errar (em posição, escala e rotação) e 1 px de curva do Premiere
        var margin = 1 + o.tolerance * (o.use.scale || o.use.rotation ? 3 : 1);
        var key = JSON.stringify([c, box, span, margin, o.zoom, o.avoid]);
        if (centered && centered.key === key && centered.series === s) return centered.result;
        function worst(list) { return list.reduce(function (m, n) { return Math.max(m, n.zoom); }, 1); }
        // para cima, em décimos de 1%: arredondar para baixo mostraria a borda
        function roundUp(z) { return Math.ceil(z * 1000 - 1e-6) / 1000; }
        var list = Motion.zoomNeeds(s, c, box, span.from, span.to, margin), most = worst(list), series = s, off = [], zoom = o.zoom;
        if (o.avoid) {
            if (!zoom) {
                // o que centraliza sempre, até 200%; mais que isso só se a imagem nem couber na tela
                var fit = Motion.keepCovered(s, c, box, 1, span.from, span.to, margin).fit;
                zoom = roundUp(Math.min(MAX_AUTO_ZOOM, Math.max(fit, Math.min(CALM_AUTO_ZOOM, most))));
            }
            var kept = Motion.keepCovered(s, c, box, zoom, span.from, span.to, margin);
            series = kept.series;
            off = kept.off.filter(function (n) { return n.distance > 2; });
            // sem a folga: com zoom de 100% ela não cabe, mas também não há borda
            list = Motion.zoomNeeds(series, c, box, span.from, span.to, 0);
            most = kept.fit;
        } else if (!zoom) zoom = Math.min(MAX_AUTO_ZOOM, roundUp(most));
        var result = {
            c: c, series: series, known: box.known, zoom: zoom, most: most, off: off, total: list.length,
            bare: list.filter(function (n) { return n.zoom > zoom + 1e-6; })
        };
        centered = { key: key, series: s, result: result };
        return result;
    }

    // O que evitar a borda custou, ou "".
    function offText(z) {
        if (!z.off.length) return "";
        var far = z.off.reduce(function (a, b) { return b.distance > a.distance ? b : a; });
        return "Para não aparecer borda preta, o alvo sai do ponto escolhido em " + z.off.length + " de " + plural(z.total, "frame", "frames") +
            " (mais longe no frame " + far.f + "). Mais zoom diminui isso.";
    }

    function percent(z) { return px(z * 100) + "%"; }

    // Aviso de borda preta, ou "".
    function bareText(z, o) {
        if (!z.bare.length) return "";
        var worst = z.bare.reduce(function (a, b) { return b.zoom > a.zoom ? b : a; });
        return "Vai aparecer borda preta em " + plural(z.bare.length, "frame", "frames") + " (a pior no frame " + worst.f + "). " +
            (z.most === Infinity ? "O alvo chega à borda da imagem, e nenhum zoom resolve."
                : "Para sumir, o zoom precisa ser " + percent(Math.ceil(z.most * 100) / 100) + (o.zoom ? "." : ", e o automático para em " + percent(MAX_AUTO_ZOOM) + ".")) +
            (o.avoid ? "" : " Ou ligue Evitar borda preta.");
    }

    // Centralização do vídeo que está na tela no frame f, para mostrar antes de aplicar. null = sem prévia.
    function centerPreview(track, clip, o, f) {
        var video = videoAt(clip, f);
        if (!video) return null;
        var s = seriesOf(track, clip, o.smoothing).smooth, span = framesOf(video, clip.range);
        // tamanho e giro travados: ao aplicar, a referência é o playhead; aqui, o frame na tela
        var ref = o.use.scale || o.use.rotation ? f : s.first;
        if (!Motion.isGood(s, ref)) return null;
        return centering(s, video, clip.range, o, ref, span);
    }

    // Para o visualizador, em pixels do VÍDEO: o caminho suavizado (at) e, ao centralizar, o que vai
    // aparecer na tela no frame f (view). null = nada diferente do tracking.
    function preview(track, clip, f) {
        var o = options();
        if (!(o.smoothing || o.center) || !TrackModel.countGood(track)) return null;
        var s = seriesOf(track, clip, o.smoothing).smooth;
        var sx = clip.probe.width / clip.range.width, sy = clip.probe.height / clip.range.height;
        var z = o.center && Motion.isGood(s, f) ? centerPreview(track, clip, o, f) : null;
        return {
            first: s.first, length: s.x.length,
            view: z && Motion.visibleAt(z.series, z.c, z.zoom, f).map(function (p) { return { x: p.x * sx, y: p.y * sy }; }),
            at: !o.smoothing ? null : function (f) { var i = f - s.first; return i >= 0 && i < s.x.length ? { x: s.x[i] * sx, y: s.y[i] * sy } : null; }
        };
    }

    function spot(v) { return v === 0.5 ? "centro" : Math.round(v * 100) + "%"; }

    function px(n) { return (Math.round(n * 10) / 10).toString().replace(".", ","); }

    function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }

    // Chamado pelo tracking.js sempre que a tela muda.
    function refresh() {
        var o = options(), st = Tracking.current();
        $("followOptions").hidden = o.center;
        $("centerOptions").hidden = !o.center;
        $("zoomRow").hidden = !o.zoom;
        $("centerXValue").textContent = spot(o.at.x);
        $("centerYValue").textContent = spot(o.at.y);
        $("zoomValue").textContent = o.zoom ? percent(o.zoom) : "automático";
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
            if (o.smoothing) {
                var away = px(Motion.maxDistance(s.raw, s.smooth));
                lines.push(o.center ? "Com a suavização, o alvo sai até " + away + " px do ponto escolhido (antes do zoom)."
                    : "Linha branca: o caminho suavizado. Ele se afasta até " + away + " px do alvo.");
            }
            if (o.center) {
                var z = centerPreview(st.track, st.clip, o, st.frame);
                if (z) {
                    if (!o.zoom) $("zoomValue").textContent = "automático · " + percent(z.zoom);
                    lines.push("A parte clara da imagem é o que vai aparecer na tela" + (o.use.scale || o.use.rotation ? ", se você aplicar com o playhead neste frame." : "."), offText(z), bareText(z, o));
                } else lines.push("Sem prévia neste frame.");
            }
            if (s.raw.gaps.length) {
                lines.push("Sem tracking em " + s.raw.gaps.map(function (g) { return g[0] === g[1] ? "frame " + g[0] : "frames " + g[0] + " a " + g[1]; }).join(", ") +
                    ": ali o " + (o.center ? "vídeo" : "gráfico") + " vai em linha reta.");
            }
            text = lines.filter(Boolean).join(" ");
        }
        $("applyInfo").textContent = text;
        $("applyInfo").hidden = !text;
    }

    // ---------- aplicar ----------

    // Confere tudo e monta o que será gravado, sem mexer em nada.
    function plan(t, st, o) {
        var r = st.clip.range;
        if (t.sequence.sequenceID !== r.sequenceID) throw new Error("Este tracking é da sequência \"" + r.sequenceName + "\". Abra essa sequência na timeline.");
        if (t.sequence.timebase !== r.timebase || t.sequence.width !== r.width || t.sequence.height !== r.height) {
            throw new Error("O tamanho ou o fps da sequência mudou depois que o trecho foi carregado. Carregue o trecho e rastreie de novo.");
        }
        var sx = r.width / st.clip.probe.width, sy = r.height / st.clip.probe.height;
        if (Math.abs(sx / sy - 1) > 0.005) throw new Error("O vídeo exportado tem proporção diferente da sequência. Confira o preset de exportação.");
        var pixel = t.sequence.pixelAspectRatio;
        if (pixel && pixel !== "1:1" && (o.center || o.use.scale || o.use.rotation)) {
            throw new Error("A sequência usa pixels não quadrados (" + pixel + "). O painel só aplica escala e rotação em pixels quadrados.");
        }
        if (o.center) return planCenter(t, st, o);
        if (!t.playheadInside) throw new Error("O playhead está fora do gráfico \"" + t.name + "\". Coloque o playhead sobre ele, em um frame rastreado.");

        var s = seriesOf(st.track, st.clip, o.smoothing).smooth;
        var ref = Math.round((Number(t.playhead) - Number(r.inTicks)) / Number(r.timebase));
        if (!Motion.isGood(s, ref)) {
            throw new Error("O playhead está em um frame sem tracking. Leve-o a um frame rastreado (use Ir na timeline), posicione o gráfico ali e clique em Aplicar de novo.");
        }
        if (o.use.scale && t.uniformScale === false) {
            throw new Error("O gráfico está com Uniform Scale desligado. Ligue-o em Effect Controls, ou desligue a Escala aqui no painel.");
        }

        // frames em que o clipe existe: do primeiro inteiro dentro dele ao último
        var span = framesOf(t, r);
        var v = t.values;
        var base = { x: v.position[0] * r.width, y: v.position[1] * r.height, scale: v.scale, rotation: v.rotation };
        return planOf(t, st, o, s, span, {
            who: "gráfico", ref: ref, base: base, values: v,
            keys: Motion.keyframes(s, ref, base, o.use, span.from, span.to, o.tolerance),
            ideal: function (f) { return Motion.valueAt(s, ref, base, o.use, f).position; }
        });
    }

    // O vídeo selecionado, como estava quando o trecho foi exportado.
    function exportedVideo(t, range) {
        if (!range.videos) throw new Error("Este tracking foi salvo por uma versão antiga, sem os dados do vídeo. Carregue o trecho e rastreie de novo.");
        var offset = function (v) { return Number(v.start) - Number(v.inPoint); };
        // pelo nome e pelo encaixe na timeline, não pela identidade: assim vale também para pedaços cortados depois
        var found = range.videos.filter(function (v) {
            return v.name === t.name && offset(v) === offset(t) && Number(v.start) < Number(t.end) && Number(v.end) > Number(t.start);
        });
        var video = found.filter(function (v) { return v.track === t.snapshot.clip.track; })[0] || found[0];
        if (!video) throw new Error("\"" + t.name + "\" não estava neste trecho quando ele foi carregado, ou foi movido depois. Selecione o vídeo que você rastreou, ou carregue o trecho e rastreie de novo.");
        if (video.graphic) throw new Error("\"" + t.name + "\" é um gráfico. Para centralizar, selecione na timeline o VÍDEO que você rastreou.");
        if (video.hidden) throw new Error("\"" + t.name + "\" estava oculto quando o trecho foi carregado. Selecione o vídeo que você rastreou.");
        if (video.error) throw new Error("Não consegui ler o Movimento de \"" + t.name + "\" ao carregar o trecho: " + video.error);
        if (video.keyed) {
            throw new Error("\"" + t.name + "\" já tinha keyframes de Movimento quando o trecho foi carregado. Tire esses keyframes (se foram feitos aqui, com Restaurar), carregue o trecho e rastreie de novo. Ou ponha o vídeo dentro de um Nest.");
        }
        return video;
    }

    function planCenter(t, st, o) {
        var r = st.clip.range, video = exportedVideo(t, r), span = framesOf(t, r);
        if (t.uniformScale === false) throw new Error("O vídeo está com Uniform Scale desligado. Ligue-o em Effect Controls.");
        var s = seriesOf(st.track, st.clip, o.smoothing).smooth, ref = Math.max(s.first, span.from);
        while (ref <= span.to && ref < s.first + s.x.length && !Motion.isGood(s, ref)) ref++;
        if (!Motion.isGood(s, ref) || ref > span.to) throw new Error("O vídeo \"" + t.name + "\" não tem nenhum frame rastreado.");
        if (o.use.scale || o.use.rotation) {
            // o tamanho e a inclinação do alvo ficam iguais aos do frame do playhead
            ref = Math.round((Number(t.playhead) - Number(r.inTicks)) / Number(r.timebase));
            if (!t.playheadInside || !Motion.isGood(s, ref)) {
                throw new Error("Para travar tamanho ou inclinação, ponha o playhead sobre o vídeo, em um frame rastreado: o alvo fica como está nesse frame.");
            }
        }
        var z = centering(s, video, r, o, ref, span);
        var notes = [offText(z), bareText(z, o)];
        if (!z.known && !o.zoom) notes.push("Não descobri o tamanho original do vídeo: o zoom automático considera só o que aparecia na tela e pode ser maior que o necessário.");
        return planOf(t, st, o, s, span, {
            who: "vídeo", ref: ref, base: z.c.base, zoom: z.zoom, notes: notes.filter(Boolean),
            values: { position: video.position, scale: video.scale * z.zoom, rotation: video.rotation },
            keys: Motion.centerKeyframes(z.series, z.c, z.zoom, span.from, span.to, o.tolerance),
            ideal: function (f) { return Motion.centerAt(z.series, z.c, z.zoom, f).position; }
        });
    }

    // Completa o plano com o que é igual nos dois modos.
    function planOf(t, st, o, s, span, p) {
        var r = st.clip.range, tb = Number(r.timebase), inT = Number(r.inTicks), start = Number(t.start), inPoint = Number(t.inPoint);
        var from = span.from, to = span.to, ideal = p.ideal;
        var keyTime = function (f) { return inPoint + (inT + f * tb - start); };
        var toHost = { position: function (p) { return [p[0] / r.width, p[1] / r.height]; }, scale: Number, rotation: Number };
        var first = s.first, last = s.first + s.x.length - 1;
        return {
            who: p.who, ref: p.ref, base: p.base, keys: p.keys, values: p.values, zoom: p.zoom, notes: p.notes || [],
            keyTime: keyTime, toHost: toHost, tolerance: o.tolerance,
            // onde o clipe deveria estar no frame f, em pixels; null onde não há tracking
            ideal: function (f) { return Motion.isGood(s, f) ? ideal(f) : null; },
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
            // (ao centralizar, o zoom e a rotação de base são sempre gravados)
            p.fix = PROPS.filter(function (k) { return !o.use[k] && (o.center || applied && applied[k] && Snapshots.foreignKeys(t.snapshot, applied).indexOf(k) < 0 && t.snapshot.props[k].varying); });
            var foreign = Snapshots.foreignKeys(t.snapshot, applied).filter(function (k) { return o.center || o.use[k]; });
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
                sequenceID: t.snapshot.sequenceID, clip: t.snapshot.clip, values: p.values, animate: Object.keys(p.keys), fix: p.fix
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
        if (p.who === "vídeo") Object.keys(r.fixed).forEach(function (k) {
            if (Math.abs(r.fixed[k] - p.values[k]) > 0.05) problems.push(NAMES[k] + ": o Premiere mostra " + r.fixed[k] + ", e o esperado é " + p.values[k] + ".");
        });
        notes = notes.concat(p.notes);
        p.gaps.forEach(function (g) { notes.push("Frames " + g[0] + " a " + g[1] + " sem tracking: o " + p.who + " vai em linha reta."); });
        if (p.before) notes.push("O " + p.who + " fica parado nos " + p.before + " frames antes do tracking começar.");
        if (p.after) notes.push("O " + p.who + " fica parado nos " + p.after + " frames depois do tracking acabar.");
        if (t.disabled) notes.push("O " + p.who + " está oculto: ative-o para ver o resultado (Enable, no menu do botão direito).");

        var total = Object.keys(r.expected).reduce(function (n, k) { return n + r.expected[k]; }, 0);
        var report = ["APLICADO em \"" + t.name + "\", frames " + p.from + " a " + p.to + " (referência: " + p.ref + ")"]
            .concat(p.zoom ? ["  Centralizar alvo, zoom " + percent(p.zoom)] : [])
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
        UI.setStatus("Aplicado: " + total + " keyframes. " + (p.zoom ? "Zoom: " + percent(p.zoom) : "Referência: frame " + p.ref));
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
    function redraw() { Tracking.redraw(); }
    function changeMode() {
        // centralizar aceita suavização maior: vira uma câmera que acompanha devagar
        var max = $("modeCenter").checked ? 60 : 20;
        $("smoothing").max = max;
        if (Number($("smoothing").value) > max) $("smoothing").value = max;
        redraw();
    }
    ["modeFollow", "modeCenter"].forEach(function (id) { $(id).onchange = changeMode; });
    ["lockSize", "lockTilt", "avoidEdge", "zoomAuto", "zoomManual"].forEach(function (id) { $(id).onchange = redraw; });
    ["centerX", "centerY", "zoom"].forEach(function (id) { $(id).oninput = redraw; });
    // a prévia muda o desenho: o tracking.js redesenha e chama o refresh() daqui
    $("smoothing").oninput = redraw;
    $("tolerance").oninput = redraw;
    $("btnApplyMotion").onclick = function () { UI.run("Aplicando", apply); };
    $("btnRestoreMotion").onclick = function () { UI.run("Restaurando", restore); };
    refresh();

    return { refresh: refresh, preview: preview, restore: restore };
})();
