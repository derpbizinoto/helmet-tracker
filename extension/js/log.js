// extension/js/log.js — Helmet Tracker
// Log na tela (área "Log" do painel) e em arquivo:
//   %APPDATA%\Helmet Tracker\logs\helmet-tracker.log   (o anterior vira helmet-tracker.1.log)
// Uma falha ao gravar o arquivo aparece na tela; nunca é ignorada em silêncio.

var Log = (function () {
    var MAX_BYTES = 2 * 1024 * 1024;
    var listeners = [];
    var file = null;
    var fs = null;
    var path = null;
    var fileBroken = false;

    if (Platform.hasNode) {
        fs = require("fs");
        path = require("path");
        file = path.join(Platform.logsDir, "helmet-tracker.log");
    }

    function writeFile(line) {
        if (!file || fileBroken) return;
        try {
            Platform.ensureDir(Platform.logsDir);
            if (fs.existsSync(file) && fs.statSync(file).size > MAX_BYTES) {
                fs.copyFileSync(file, path.join(Platform.logsDir, "helmet-tracker.1.log"));
                fs.unlinkSync(file);
            }
            fs.appendFileSync(file, line + "\n", "utf8");
        } catch (e) {
            fileBroken = true;
            emit("error", "Não consegui gravar o log em arquivo (" + e.message + "). O log continua só na tela.");
        }
    }

    function emit(level, text) {
        var line = "[" + new Date().toISOString() + "] " + level.toUpperCase() + " " + text;
        writeFile(line);
        for (var i = 0; i < listeners.length; i++) listeners[i](level, text, line);
    }

    return {
        file: file,
        info: function (t) { emit("info", t); },
        warn: function (t) { emit("warn", t); },
        error: function (t) { emit("error", t); },
        onLine: function (fn) { listeners.push(fn); }
    };
})();
