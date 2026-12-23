// extension/js/snapshots.js — Helmet Tracker
// Backups do "Restaurar" da Fase 0: um arquivo JSON por aplicação, gravado ANTES de
// qualquer alteração no clipe. Gravação atômica: arquivo temporário + renomear.
//   %APPDATA%\Helmet Tracker\snapshots\AAAAMMDD-HHMMSS-<clipe>.json

var Snapshots = (function () {
    if (!Platform.hasNode) {
        var off = function () { throw new Error("O Node.js do painel está desligado: não consigo gravar o backup, então nada foi alterado."); };
        return { save: off, pending: function () { return []; }, load: off, pendingFor: off, markRestored: off, noteApplied: off, foreignKeys: off, shapeOf: off };
    }
    var fs = require("fs");
    var path = require("path");

    function safeName(text) {
        return String(text).replace(/[^A-Za-z0-9À-ÿ _.-]/g, "_").slice(0, 40);
    }

    function stamp() {
        var d = new Date();
        function two(n) { return (n < 10 ? "0" : "") + n; }
        return d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate()) + "-" +
            two(d.getHours()) + two(d.getMinutes()) + two(d.getSeconds());
    }

    function save(snapshot) {
        Platform.ensureDir(Platform.snapshotsDir);
        var file = path.join(Platform.snapshotsDir, stamp() + "-" + safeName(snapshot.clip.name) + ".json");
        var tmp = file + ".tmp";
        fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2), "utf8");
        fs.renameSync(tmp, file);
        return file;
    }

    // Backups ainda não restaurados, do mais novo para o mais velho.
    function pending() {
        if (!fs.existsSync(Platform.snapshotsDir)) return [];
        return fs.readdirSync(Platform.snapshotsDir)
            .filter(function (n) { return /\.json$/.test(n); })
            .sort().reverse()
            .map(function (n) { return path.join(Platform.snapshotsDir, n); });
    }

    function load(file) {
        return JSON.parse(fs.readFileSync(file, "utf8"));
    }

    // O mesmo clipe da mesma sequência? (para não fazer backup do próprio teste)
    function sameClip(a, b) {
        if (a.sequenceID !== b.sequenceID) return false;
        if (a.clip.nodeId && b.clip.nodeId) return a.clip.nodeId === b.clip.nodeId;
        return a.clip.track === b.clip.track && a.clip.start === b.clip.start && a.clip.name === b.clip.name;
    }

    // Backup pendente do mesmo clipe, se houver: { file, snapshot } ou null.
    function pendingFor(snapshot) {
        var files = pending();
        for (var i = 0; i < files.length; i++) {
            var s = load(files[i]);
            if (sameClip(s, snapshot)) return { file: files[i], snapshot: s };
        }
        return null;
    }

    // Anota no backup o que foi aplicado: serve para reconhecer depois os NOSSOS keyframes.
    function noteApplied(file, applied) {
        var s = load(file);
        s.applied = applied;
        fs.writeFileSync(file + ".tmp", JSON.stringify(s, null, 2), "utf8");
        fs.renameSync(file + ".tmp", file);
    }

    // { count, first, last } dos keyframes de uma propriedade do snapshot (null = sem keyframes).
    // Ajustar um valor à mão não muda isto; criar, apagar ou mover keyframes muda.
    function shapeOf(prop) {
        if (!prop.varying) return null;
        var k = prop.keys;
        return { count: k.length, first: k.length ? k[0].ticks : "", last: k.length ? k[k.length - 1].ticks : "" };
    }

    // Propriedades com keyframes que o usuário criou (ou mexeu): só elas pedem confirmação.
    function foreignKeys(snapshot, applied) {
        return snapshot.keyed.filter(function (key) {
            return !applied || JSON.stringify(applied[key]) !== JSON.stringify(shapeOf(snapshot.props[key]));
        });
    }

    function markRestored(file) {
        fs.renameSync(file, file.replace(/\.json$/, ".restaurado"));
    }

    return { save: save, pending: pending, load: load, pendingFor: pendingFor, markRestored: markRestored, noteApplied: noteApplied, foreignKeys: foreignKeys, shapeOf: shapeOf };
})();
