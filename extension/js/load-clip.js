// extension/js/load-clip.js — Helmet Tracker
// Fase 2, "Carregar trecho": confere o in/out, exporta, confere o
// arquivo com o motor (que também prepara as imagens dos frames) e entrega ao tracking.js.

var LoadClip = (function () {
    var $ = UI.$;
    var VIDEO = "trecho.mp4", DATA = "trecho.json", FRAMES = "quadros"; // nomes dentro da pasta do trecho
    var MANY_FRAMES = 3000;
    var job = null;     // motor em execução

    function mb(bytes) { return (bytes / 1048576).toFixed(1).replace(".", ",") + " MB"; }

    function refreshPreset() {
        var file = Platform.hasNode ? Preset.current() : null;
        $("presetName").textContent = file ? Preset.nameOf(file) : "nenhum — escolha o arquivo .epr";
        UI.enable("btnLoad", !!file);
    }

    function refreshTemp() {
        if (!Platform.hasNode) return;
        var u = TempFiles.usage();
        $("tempInfo").textContent = u.count ? u.count + " trecho(s) temporário(s), " + mb(u.bytes) : "Nenhum arquivo temporário";
        UI.enable("btnClean", u.count > 0);
    }

    // Junta o que o tracking.js precisa: o vídeo, a pasta e o endereço de cada frame.
    function makeClip(range, probe, folder, problems) {
        var path = require("path");
        var base = require("url").pathToFileURL(path.join(folder, FRAMES)).href;
        return {
            range: range, probe: probe, folder: folder, problems: problems, video: path.join(folder, VIDEO),
            frameUrl: function (k) { return base + "/f" + ("00000" + k).slice(-6) + ".jpg"; }
        };
    }

    // Trecho de um tracking salvo, se os arquivos dele ainda existirem. null = não existem mais.
    function reopen(info) {
        var fs = require("fs"), path = require("path");
        var folder = TempFiles.find(info.folder);
        if (!folder || !fs.existsSync(path.join(folder, VIDEO)) || !fs.existsSync(path.join(folder, DATA))) return null;
        var saved = JSON.parse(fs.readFileSync(path.join(folder, DATA), "utf8"));
        if (saved.range.inTicks !== info.inTicks || saved.range.sequenceID !== info.sequenceID) return null;
        return makeClip(saved.range, saved.probe, folder, saved.problems);
    }

    function choosePreset() {
        var start = new CSInterface().getSystemPath(SystemPath.MY_DOCUMENTS) + "/Adobe/Adobe Media Encoder";
        var r = window.cep.fs.showOpenDialogEx(false, false, "Escolha o preset do Helmet Tracker", start, ["epr"]);
        if (r.err) throw new Error("Não consegui abrir a janela de arquivos (erro " + r.err + ").");
        if (!r.data || !r.data.length) { UI.setStatus("Nenhum preset escolhido"); return; }
        var file = Preset.install(r.data[0]);
        Log.info("Preset instalado: " + r.data[0] + " → " + file);
        refreshPreset();
        UI.show("Preset pronto: " + Preset.nameOf(file) + "\n\nAgora marque o in/out na timeline e clique em Carregar trecho.");
        UI.setStatus("Preset pronto");
    }

    // dá tempo de a tela mostrar o aviso antes de o Premiere travar exportando
    function paint() { return new Promise(function (r) { setTimeout(r, 80); }); }

    function load() {
        var fs = require("fs"), path = require("path");
        var range, folder, video, preset = Preset.current();
        if (!preset) throw new Error("Escolha o preset de exportação primeiro.");
        return Tracking.confirmDiscard("Carregar outro trecho").then(function () {
            return Bridge.call("rangeInfo");
        }).then(function (info) {
            range = info;
            if (info.frames <= MANY_FRAMES) return true;
            return UI.askConfirm("O trecho tem " + info.frames + " frames. Exportar e preparar as imagens pode demorar e ocupar bastante espaço. " +
                "Para um teste, marque um trecho menor.", "Continuar");
        }).then(function (go) {
            if (!go) throw UI.cancelled("Cancelado. Nada foi exportado.");
            var info = range;
            if (!info.visibleOverlays.length) return true;
            return UI.askConfirm("O clipe selecionado (" + info.visibleOverlays.join(", ") + ") está visível por cima do vídeo e vai sair " +
                "na exportação, o que atrapalha o tracking. Oculte-o e tente de novo, ou exporte assim mesmo.", "Exportar assim mesmo");
        }).then(function (go) {
            if (!go) throw UI.cancelled("Cancelado. Nada foi exportado.");
            Tracking.close();
            folder = TempFiles.newFolder();
            video = path.join(folder, VIDEO);
            UI.setStatus("Exportando " + range.frames + " frames… o Premiere fica parado até terminar");
            return paint();
        }).then(function () {
            return Bridge.call("exportRange", {
                sequenceID: range.sequenceID, inTicks: range.inTicks, outTicks: range.outTicks,
                outputPath: video, presetPath: preset
            });
        }).then(function (r) {
            range.exportMs = r.ms;
            range.exportRaw = r.raw;
            range.videos = r.videos; // como cada vídeo estava montado: o Centralizar alvo usa
            if (!fs.existsSync(video) || !fs.statSync(video).size) {
                throw new Error("O Premiere terminou, mas o arquivo não apareceu. Retorno: " + r.raw + "\nEsperado em: " + video +
                    "\nNa pasta: " + (fs.readdirSync(folder).join(", ") || "(vazia)"));
            }
            UI.setStatus("Preparando as imagens…");
            $("loadProgress").hidden = false;
            $("loadPercent").textContent = "";
            job = Engine.run(["extract", video, path.join(folder, FRAMES)], function (ev) {
                if (ev.event !== "progress") return;
                $("loadBar").style.width = 100 * ev.done / ev.total + "%";
                $("loadPercent").textContent = ev.done + " de " + ev.total;
            });
            return job.promise;
        }).then(function (done) {
            if (done.status !== "done") throw UI.cancelled("Carregamento cancelado");
            var clip = makeClip(range, done.probe, folder, ClipRange.compare(range, done.probe));
            // guarda o tempo inicial e o timebase em ticks junto do vídeo (usado nas próximas fases)
            fs.writeFileSync(path.join(folder, DATA), JSON.stringify(clip, null, 2), "utf8");
            UI.show(Report.clip(clip, fs.statSync(video).size), clip);
            if (clip.problems.length) UI.notify("O arquivo exportado não bate com a timeline: " + clip.problems.join(" "), "warning");
            return Tracking.open(clip).then(function () { UI.setStatus("Trecho carregado (" + clip.probe.frameCount + " frames)"); });
        }).then(finish, function (e) { finish(); throw e; });
    }

    function finish() { job = null; $("loadProgress").hidden = true; refreshTemp(); }

    function clean() {
        var u = TempFiles.usage();
        return Tracking.confirmDiscard("Limpar os temporários").then(function () {
            return UI.askConfirm("Apagar " + u.count + " trecho(s) exportado(s) (" + mb(u.bytes) + ")? Os seus vídeos originais não são tocados, e os trackings salvos continuam.", "Apagar");
        }).then(function (yes) {
            if (!yes) { UI.setStatus("Nada foi apagado"); return; }
            Tracking.close();
            var r = TempFiles.clean();
            refreshTemp();
            if (r.errors.length) throw new Error("Apaguei " + r.removed + ", mas não consegui apagar:\n" + r.errors.join("\n"));
            UI.setStatus(r.removed + " trecho(s) apagado(s)");
        });
    }

    $("btnPreset").onclick = function () { UI.run("Escolhendo preset", choosePreset); };
    $("btnLoad").onclick = function () { UI.run("Carregando trecho", load); };
    $("btnClean").onclick = function () { UI.run("Limpando temporários", clean); };
    $("btnCancelLoad").onclick = function () { if (job) job.cancel(); };
    window.addEventListener("beforeunload", function () { if (job) job.cancel(); });

    refreshPreset();
    refreshTemp();
    return { reopen: reopen };
})();
