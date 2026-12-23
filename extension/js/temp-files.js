// extension/js/temp-files.js — Helmet Tracker
// Cada trecho exportado fica na sua pasta:  %LOCALAPPDATA%\Helmet Tracker\temp\trecho-…
// A limpeza só apaga pastas "trecho-*" que estejam diretamente dentro dessa pasta.

var TempFiles = (function () {
    var PATTERN = /^trecho-\d{8}-\d{6}-\d{3}$/;

    function pad(n, size) { return ("000" + n).slice(-size); }

    function newFolder(now) {
        var d = now || new Date();
        var name = "trecho-" + d.getFullYear() + pad(d.getMonth() + 1, 2) + pad(d.getDate(), 2) + "-" +
            pad(d.getHours(), 2) + pad(d.getMinutes(), 2) + pad(d.getSeconds(), 2) + "-" + pad(d.getMilliseconds(), 3);
        return Platform.ensureDir(require("path").join(Platform.tempDir, name));
    }

    function folders() {
        var fs = require("fs"), path = require("path");
        if (!fs.existsSync(Platform.tempDir)) return [];
        return fs.readdirSync(Platform.tempDir).filter(function (n) { return PATTERN.test(n); })
            .map(function (n) { return path.join(Platform.tempDir, n); })
            .filter(function (p) { return fs.lstatSync(p).isDirectory(); }); // lstat: ignora atalhos/junções
    }

    function sizeOf(dir) {
        var fs = require("fs"), path = require("path");
        return fs.readdirSync(dir).reduce(function (sum, n) {
            var st = fs.lstatSync(path.join(dir, n));
            return sum + (st.isDirectory() ? sizeOf(path.join(dir, n)) : st.size);
        }, 0);
    }

    function usage() {
        var list = folders();
        return { count: list.length, bytes: list.reduce(function (sum, dir) { return sum + sizeOf(dir); }, 0) };
    }

    // Pasta de um trecho pelo nome, só se ela existir aqui dentro. null = não há.
    function find(name) {
        if (typeof name !== "string" || !PATTERN.test(name)) return null;
        var dir = require("path").join(Platform.tempDir, name);
        return folders().indexOf(dir) >= 0 ? dir : null;
    }

    // Devolve { removed, errors }: um arquivo em uso não impede apagar os outros.
    function clean() {
        var out = { removed: 0, errors: [] };
        folders().forEach(function (dir) {
            try { require("fs").rmSync(dir, { recursive: true }); out.removed++; }
            catch (e) { out.errors.push(dir + ": " + e.message); }
        });
        return out;
    }

    return { newFolder: newFolder, usage: usage, find: find, clean: clean };
})();
