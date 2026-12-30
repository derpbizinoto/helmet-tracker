// tests/browser/harness.js — imita, no navegador, só o que tracking.js usa do CEP e do Node.
"use strict";

var Harness = (function () {
    function post(url, data) {
        var x = new XMLHttpRequest();
        x.open("POST", url, false); // síncrono, como o fs do Node
        x.send(data);
        if (x.status !== 200) throw new Error(x.responseText);
        return x.responseText;
    }
    window.cep = { fs: { showSaveDialogEx: function () { return { err: 0, data: Harness.saved }; }, showOpenDialogEx: function () { return { err: 0, data: [Harness.saved] }; } } };

    function start() {
        var info = JSON.parse(post("/info", ""));
        CSInterface.prototype.getSystemPath = function () { return info.folder; };
        Harness.saved = info.folder + "\\salvo.json";
        window.require = function (name) {
            if (name === "path") return { join: function () { return [].join.call(arguments, "\\"); }, basename: function (p) { return p.split("\\").pop(); } };
            return {
                readFileSync: function (f) { return post("/read", f); },
                writeFileSync: function (f, data) { post("/write", JSON.stringify({ file: f.replace(/\.tmp$/, ""), data: data })); },
                renameSync: function () {}
            };
        };
        Engine.run = function (args, onEvent) {
            var done = null, failure = null;
            var parser = Engine.lineParser(function (ev) {
                if (ev.event === "done") done = ev;
                if (ev.event === "error") failure = ev;
                onEvent(ev);
            }, console.error);
            var promise = fetch("/engine", { method: "POST", body: JSON.stringify(args) }).then(function (r) {
                var reader = r.body.getReader(), dec = new TextDecoder();
                return reader.read().then(function next(c) {
                    if (c.done) { parser.end(); if (failure || !done) throw new Error(failure ? failure.message : "sem resposta"); return done; }
                    parser.push(dec.decode(c.value, { stream: true }));
                    return reader.read().then(next);
                });
            });
            return { promise: promise, cancel: function () { fetch("/cancel", { method: "POST" }); } };
        };
        var TPS = 254016000000, timebase = Math.round(TPS / info.probe.fps);
        Harness.clip = {
            range: { sequenceID: "bancada", sequenceName: "Bancada", width: info.probe.width, height: info.probe.height, ticksPerSecond: String(TPS), timebase: String(timebase), inTicks: String(20 * timebase), outTicks: "0", frames: info.probe.frameCount, inTimecode: "?", outTimecode: "?", warnings: [],
                videos: [{ name: "trecho.mp4", track: 0, start: "0", end: String(1e6 * timebase), inPoint: "0", hidden: false, graphic: false, keyed: false, position: [0.5, 0.5], scale: 100, rotation: 0, anchor: [0.5, 0.5], size: { w: info.probe.width, h: info.probe.height } }] },
            probe: info.probe, folder: info.folder, video: info.folder + "\\trecho.mp4", problems: [],
            frameUrl: function (k) { return "/quadros/f" + ("00000" + k).slice(-6) + ".jpg"; }
        };
        return Tracking.open(Harness.clip);
    }
    return { start: start };
})();
