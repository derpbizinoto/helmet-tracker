// extension/js/tracking.js — Helmet Tracker
// Selecionar alvo → Rastrear → corrigir → salvar. Liga o modelo (track-model.js), a tela
// (viewer.js) e o motor (engine.js).

var Tracking = (function () {
    var $ = UI.$;
    var UNDO_LIMIT = 30;
    var REASONS = {
        no_features: "a região é lisa demais, sem detalhes para seguir",
        few_points: "sobraram poucos detalhes do alvo (coberto, borrado ou mudou muito)",
        model: "o movimento não fez sentido entre dois frames",
        low_confidence: "a confiança caiu demais",
        jump: "houve um salto brusco de tamanho ou rotação",
        out_of_frame: "o alvo saiu do quadro",
        csrt_failed: "o modo alternativo não achou mais o alvo"
    };

    var clip = null;    // trecho carregado (load-clip.js)
    var track = null;
    var undo = [];      // estados anteriores: { track, lost }
    var lost = [];      // frames onde o alvo foi perdido e ainda não há tracking
    var loss = null;    // última perda: { frame, text }, explicada enquanto aquele frame está na tela
    var draft = null;   // { frame, target } desenhado ou corrigido à mão, ainda não rastreado
    var frame = 0;      // frame na tela
    var wanted = 0;     // último frame pedido (pode estar carregando)
    var cache = null;
    var live = null;    // durante o rastreamento: { path, range, segment }
    var job = null;     // motor em execução
    var playing = null;
    var dirty = false;  // há tracking não salvo

    // O que mostrar no frame f. kind: draft (editado à mão), track, ghost (só referência)
    function scene(f) {
        var s = { track: track, lost: lost, locked: !!job, target: null, kind: null };
        if (!live && typeof Apply !== "undefined") s.preview = Apply.preview(track, clip, f);
        if (live) {
            s.livePath = live.path;
            s.liveRange = live.range;
            if (live.target && live.frame === f) { s.target = live.target; s.kind = "track"; }
            return s;
        }
        if (draft && draft.frame === f) { s.target = draft.target; s.kind = "draft"; return s; }
        s.target = TrackModel.targetAt(track, f);
        if (s.target) { s.target.confidence = track.frames[f].confidence; s.kind = "track"; return s; }
        s.target = TrackModel.ghostAt(track, f) || (draft && draft.target);
        if (s.target) s.kind = "ghost";
        return s;
    }

    var viewer = Viewer.create($("stage"), $("bar"), scene, {
        edit: function (target) {
            delete target.confidence;
            draft = { frame: frame, target: target };
            loss = null;
            refresh();
        },
        tooSmall: function () { UI.setStatus("Caixa pequena demais: desenhe uma maior em volta do alvo"); },
        seek: function (k) { if (!job) { stop(); show(k); } },
        zoom: function (z) { $("zoomInfo").textContent = Math.round(z * 100) + "%"; }
    });

    // ---------- tela ----------

    function show(k) {
        k = Math.min(clip.probe.frameCount - 1, Math.max(0, k));
        var step = k >= frame ? 1 : -1;
        wanted = k;
        cache.preload(k, step, 6);
        return cache.get(k).then(function (img) {
            if (wanted !== k || !clip) return; // já pediram outro frame
            frame = k;
            viewer.show(img, k);
            refresh();
        }, function (e) {
            stop();
            if (clip) { Log.error(e.message); UI.notify(e.message, "error"); }
        });
    }

    function hint(s) {
        if (loss && loss.frame === frame && !job) return loss.text;
        if (job) return "Rastreando… a tela acompanha o motor.";
        if (!s.target) return "Desenhe uma caixa em volta do alvo: clique e arraste sobre a imagem. Escolha algo com detalhes.";
        if (s.kind === "draft") return "Pronto para rastrear a partir daqui. Arraste a caixa ou os cantos para ajustar; a cruz é o ponto exato que vai ser seguido.";
        if (s.kind === "ghost") return "Sem tracking neste frame. A caixa tracejada é só a última posição conhecida: arraste-a até o alvo (ou clique nela, se já estiver certa) e rastreie.";
        return "Frame rastreado. Para corrigir, arraste a caixa neste frame e rastreie de novo a partir dele.";
    }

    function refresh() {
        var on = !!clip;
        $("viewer").hidden = !on;
        steps();
        if (typeof Apply !== "undefined") Apply.refresh(); // ainda não existe na primeira vez
        if (!on) return;
        var s = scene(frame), last = clip.probe.frameCount - 1;
        var seqFrame = Math.round(Number(clip.range.inTicks) / Number(clip.range.timebase)) + frame;
        $("frameInfo").textContent = "Frame " + frame + " de " + last + " · na sequência: " + seqFrame;
        var e = track.frames[frame];
        $("poseInfo").textContent = live ? "" : !e ? "sem tracking" : "confiança " + Math.round(e.confidence * 100) + "% · escala " + Math.round(e.scale * 1000) / 10 + "%" +
            (e.rotation === null ? "" : " · rotação " + Math.round(e.rotation * 10) / 10 + "°");
        $("hint").textContent = hint(s);
        $("hint").className = "hint" + (loss && loss.frame === frame && !job ? " warn" : "");
        var ready = !job && (s.kind === "draft" || s.kind === "track");
        UI.enable("btnBack", ready && frame > 0);
        UI.enable("btnForward", ready && frame < last);
        UI.enable("btnNew", !job && !!s.target);
        UI.enable("btnUndo", !job && undo.length > 0);
        var good = TrackModel.countGood(track);
        UI.enable("btnSave", !job && good > 0);
        $("trackInfo").textContent = good ? good + " de " + (last + 1) + " frames rastreados" + (dirty ? " · não salvo" : "") : "Nenhum frame rastreado";
        $("trackProgress").hidden = !job;
        $("btnPlay").textContent = playing ? "Pausar" : "Tocar";
        viewer.draw();
    }

    function steps() {
        var good = track ? TrackModel.countGood(track) : 0;
        var at = !clip ? 0 : good && !job ? 3 : !good && !draft ? 1 : 2;
        ["stepLoad", "stepSelect", "stepTrack", "stepApply"].forEach(function (id, i) {
            $(id).className = "step" + (i < at ? " done" : i === at ? " now" : "");
        });
    }

    // ---------- tocar ----------

    function stop() {
        if (!playing) return;
        playing = null;
        if (clip) refresh();
    }

    function play() {
        if (playing) { stop(); return; }
        var n = clip.probe.frameCount, fps = ClipRange.fpsOf(clip.range), me = playing = {};
        var from = frame >= n - 1 ? 0 : frame, t0 = Date.now();
        refresh();
        // mostra o frame da vez; se a imagem atrasar, o relógio espera por ela
        (function next() {
            if (playing !== me) return;
            var k = Math.min(n - 1, from + Math.floor((Date.now() - t0) / 1000 * fps));
            var late = !cache.isReady(k);
            cache.preload(k, 1, 12);
            show(k).then(function () {
                if (playing !== me) return;
                if (k >= n - 1) { stop(); return; }
                if (late) { from = k; t0 = Date.now(); }
                setTimeout(next, Math.max(1, t0 + (k + 1 - from) * 1000 / fps - Date.now()));
            });
        })();
    }

    // ---------- rastrear ----------

    function remember() {
        undo.push({ track: track, lost: lost });
        if (undo.length > UNDO_LIMIT) undo.shift();
    }

    function run(direction) {
        var fs = require("fs"), path = require("path");
        stop();
        var s = scene(frame), startedAt = frame;
        if (s.kind !== "draft" && s.kind !== "track") throw new Error("Posicione a caixa no alvo neste frame antes de rastrear.");
        var mode = document.querySelector("input[name='mode']:checked").value;
        var b = TrackModel.begin(track, s.target, frame, direction, mode);
        var id = "rastreio-" + Date.now();
        var jobFile = path.join(clip.folder, id + ".job.json"), outFile = path.join(clip.folder, id + ".json");
        b.job.video = clip.video;
        b.job.output = outFile;
        b.job.tempDir = clip.folder;
        fs.writeFileSync(jobFile, JSON.stringify(b.job, null, 1), "utf8");

        loss = null;
        var total = Math.abs(b.job.endFrame - b.job.startFrame) + 1, lostEvent = null;
        live = { path: [], range: [frame, frame], segment: b.segment, target: null, frame: -1 };
        $("trackBar").style.width = "0%";
        $("trackPercent").textContent = direction === "backward" ? "Lendo o vídeo…" : "0%";
        job = Engine.run(["track", jobFile], function (ev) {
            if (ev.event === "lost") lostEvent = ev;
            if (ev.event !== "progress" || !live) return;
            live.path.push({ x: ev.x, y: ev.y });
            live.range = [Math.min(live.range[0], ev.frame), Math.max(live.range[1], ev.frame)];
            live.frame = ev.frame;
            var one = { frames: {}, segments: [b.segment] };
            one.frames[ev.frame] = { x: ev.x, y: ev.y, scale: ev.scale, rotation: ev.rotation, seg: 0 };
            live.target = TrackModel.targetAt(one, ev.frame);
            live.target.confidence = ev.confidence;
            $("trackBar").style.width = 100 * ev.done / total + "%";
            $("trackPercent").textContent = ev.done + " de " + total;
            show(ev.frame);
        });
        refresh();
        return job.promise.then(function (done) {
            var frames = JSON.parse(fs.readFileSync(outFile, "utf8")).frames;
            var next = TrackModel.merge(track, b.segment, frames);
            job = null;
            live = null;
            // nenhum frame novo além do ponto de partida? então não há o que guardar
            var gained = frames.filter(function (f) { return f.status === "tracked"; }).length;
            if (gained) {
                remember();
                track = next;
                draft = null;
                dirty = true;
            }
            lost = lost.concat(lostEvent && gained ? [lostEvent.frame] : []).filter(function (f, i, all) {
                return !track.frames[f] && all.indexOf(f) === i;
            });
            if (lostEvent) {
                var where = gained ? lostEvent.frame : startedAt;
                loss = { frame: where, text: "Alvo perdido no frame " + lostEvent.frame + ": " + (REASONS[lostEvent.reason] || lostEvent.reason) + ". " + (gained
                    ? "Os " + gained + " frames rastreados até ali estão guardados. Arraste a caixa até o alvo e rastreie de novo; se ele estiver coberto, vá até um frame em que ele aparece."
                    : "Nada foi alterado. Tente uma caixa maior ou uma parte com mais detalhes.") };
                return show(where).then(function () { UI.setStatus("Alvo perdido no frame " + lostEvent.frame); });
            }
            UI.setStatus(done.status === "cancelled" ? "Cancelado: " + gained + " frames guardados" : "Pronto: " + gained + " frames rastreados");
            return show(done.lastGoodFrame === null || done.lastGoodFrame === undefined ? startedAt : done.lastGoodFrame);
        }).catch(function (e) {
            job = null;
            live = null;
            refresh();
            throw e;
        });
    }

    function undoLast() {
        var u = undo.pop();
        track = u.track;
        lost = u.lost;
        draft = null;
        loss = null;
        dirty = TrackModel.countGood(track) > 0;
        refresh();
        UI.setStatus("Desfeito");
    }

    function newTarget() {
        if (TrackModel.countGood(track)) {
            remember();
            track = TrackModel.create(clip.probe.frameCount);
            UI.setStatus("Tracking apagado — Desfazer traz de volta");
        }
        lost = [];
        draft = null;
        loss = null;
        dirty = false;
        refresh();
    }

    // ---------- salvar e abrir ----------

    function docsDir() { return new CSInterface().getSystemPath(SystemPath.MY_DOCUMENTS); }

    // o que o arquivo guarda sobre o trecho: tudo em ticks, e a pasta só pelo nome
    function clipInfo() {
        var r = clip.range, info = {};
        ["sequenceID", "sequenceName", "width", "height", "ticksPerSecond", "timebase", "inTicks", "outTicks", "frames",
            "inTimecode", "outTimecode", "lastTimecode", "warnings", "videos"].forEach(function (k) { info[k] = r[k]; });
        info.folder = require("path").basename(clip.folder);
        return info;
    }

    function save() {
        var fs = require("fs");
        var name = "tracking " + clip.range.sequenceName.replace(/[\\/:*?"<>|]/g, "_") + ".json";
        var r = window.cep.fs.showSaveDialogEx("Salvar tracking", docsDir(), ["json"], name, "Tracking do Helmet Tracker", "Salvar");
        if (r.err) throw new Error("Não consegui abrir a janela de salvar (erro " + r.err + ").");
        if (!r.data) { UI.setStatus("Não foi salvo"); return; }
        var file = /\.json$/i.test(r.data) ? r.data : r.data + ".json";
        fs.writeFileSync(file + ".tmp", TrackModel.serialize(track, clipInfo()), "utf8");
        fs.renameSync(file + ".tmp", file);
        dirty = false;
        refresh();
        Log.info("Tracking salvo em " + file);
        UI.setStatus("Tracking salvo");
    }

    function sameClip(info) {
        var r = clip && clip.range;
        return !!r && r.sequenceID === info.sequenceID && r.inTicks === info.inTicks && r.timebase === info.timebase;
    }

    function openFile() {
        return confirmDiscard("Abrir outro tracking").then(function () {
            var r = window.cep.fs.showOpenDialogEx(false, false, "Abrir tracking", docsDir(), ["json"]);
            if (r.err) throw new Error("Não consegui abrir a janela de arquivos (erro " + r.err + ").");
            if (!r.data || !r.data.length) { UI.setStatus("Nada foi aberto"); return null; }
            var d = TrackModel.parse(require("fs").readFileSync(r.data[0], "utf8"));
            var target = sameClip(d.clip) ? clip : LoadClip.reopen(d.clip);
            if (!target) {
                throw new Error("O trecho exportado deste tracking não está mais no computador. Abra a sequência \"" + d.clip.sequenceName +
                    "\", marque in em " + d.clip.inTimecode + " e out em " + d.clip.outTimecode + ", clique em Carregar trecho e abra o arquivo de novo.");
            }
            if (target.probe.frameCount !== d.track.frameCount) {
                throw new Error("O tracking tem " + d.track.frameCount + " frames, mas o trecho carregado tem " + target.probe.frameCount + ". Marque o mesmo in/out.");
            }
            Log.info("Tracking aberto: " + r.data[0]);
            return open(target, d.track).then(function () { UI.setStatus("Tracking aberto"); });
        });
    }

    // Pergunta antes de perder tracking não salvo.
    function confirmDiscard(what) {
        if (!dirty) return Promise.resolve();
        return UI.askConfirm("Há um tracking não salvo. " + what + " descarta esse tracking.", "Descartar").then(function (yes) {
            if (!yes) throw UI.cancelled("Nada foi alterado");
        });
    }

    // ---------- entrada ----------

    function open(newClip, saved) {
        stop();
        clip = newClip;
        track = saved || TrackModel.create(clip.probe.frameCount);
        undo = []; lost = []; loss = null; draft = null; dirty = false; frame = 0;
        cache = FrameCache.create(clip.probe.frameCount, clip.frameUrl);
        $("viewer").hidden = false; // o tamanho da tela só existe depois de visível
        viewer.open({ w: clip.probe.width, h: clip.probe.height, frames: clip.probe.frameCount });
        $("viewer").scrollIntoView({ block: "start" });
        var first = saved ? Math.max(0, TrackModel.nearestGood(track, 0)) : 0;
        return show(first);
    }

    function close() {
        stop();
        clip = null; track = null; draft = null; undo = []; lost = []; dirty = false; cache = null;
        viewer.close();
        refresh();
    }

    function goTo() {
        return Bridge.call("goTo", { sequenceID: clip.range.sequenceID, ticks: ClipRange.ticksOfFrame(clip.range, frame) }).then(function (r) {
            UI.setStatus("Playhead em " + r.timecode + (r.exact ? "" : " (o Premiere ajustou a posição)"));
        });
    }

    function step(n) { if (clip && !job && !viewer.isDragging()) { stop(); show(wanted + n); } }

    $("btnFirst").onclick = function () { step(-Infinity); };
    $("btnPrev").onclick = function () { step(-1); };
    $("btnPlay").onclick = play;
    $("btnNext").onclick = function () { step(1); };
    $("btnLast").onclick = function () { step(Infinity); };
    $("btnZoom").onclick = function () { viewer.resetZoom(); };
    $("btnGoTo").onclick = function () { UI.run("Levando o playhead", goTo); };
    $("btnBack").onclick = function () { UI.run("Rastreando para trás", function () { return run("backward"); }).then(refresh); };
    $("btnForward").onclick = function () { UI.run("Rastreando para frente", function () { return run("forward"); }).then(refresh); };
    $("btnCancel").onclick = function () { if (job) { job.cancel(); $("trackPercent").textContent = "Cancelando…"; } };
    $("btnNew").onclick = newTarget;
    $("btnUndo").onclick = undoLast;
    $("btnSave").onclick = function () { UI.run("Salvando", save); };
    $("btnOpen").onclick = function () { UI.run("Abrindo tracking", openFile); };

    // Setas andam 1 frame (com Shift, 10); espaço toca. Sem o registro, o Premiere fica com as teclas.
    document.addEventListener("keydown", function (ev) {
        if (!clip || /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName) && ev.target.type !== "radio") return;
        var d = ev.shiftKey ? 10 : 1;
        if (ev.key === "ArrowLeft") step(-d);
        else if (ev.key === "ArrowRight") step(d);
        else if (ev.key === " " && !job) play();
        else return;
        ev.preventDefault();
    });
    if (typeof CSInterface === "function") {
        try {
            new CSInterface().registerKeyEventsInterest(JSON.stringify([
                { keyCode: 37 }, { keyCode: 39 }, { keyCode: 32 }, { keyCode: 37, shiftKey: true }, { keyCode: 39, shiftKey: true }
            ]));
        } catch (e) { Log.warn("Teclas do painel não registradas: " + e.message); }
    }
    window.addEventListener("beforeunload", function () { if (job) job.cancel(); });

    refresh();
    // Para o apply.js. busy: rastreando agora.
    function current() { return clip ? { clip: clip, track: track, busy: !!job, frame: frame } : null; }

    return { open: open, close: close, current: current, redraw: refresh, confirmDiscard: confirmDiscard, _state: function () { return { track: track, draft: draft, frame: frame, lost: lost, clip: clip, job: job }; } };
})();
