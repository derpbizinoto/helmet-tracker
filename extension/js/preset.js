// extension/js/preset.js — Helmet Tracker
// O preset de exportação (.epr) é criado no Premiere pelo usuário (docs/PRESET-DE-EXPORTACAO.md).
// Aqui só conferimos o arquivo e guardamos uma cópia em %APPDATA%\Helmet Tracker\presets.

var Preset = (function () {
    var NAME = "helmet-tracker.epr";
    var FILE_TYPE_H264 = "1211250228"; // "H264" em 4 letras, como o Premiere grava

    function tag(xml, name) {
        var m = xml.match(new RegExp("<" + name + ">([^<]*)</" + name + ">"));
        return m ? m[1].trim() : null;
    }

    // Função pura: devolve a lista de problemas (vazia = serve).
    function check(xml) {
        if (!/<PremiereData\b/.test(xml)) return ["não é um preset do Premiere/Media Encoder"];
        var bad = [];
        if (tag(xml, "ExporterFileType") !== FILE_TYPE_H264) bad.push("o formato precisa ser H.264");
        if (tag(xml, "DoVideo") !== "true") bad.push("o vídeo precisa estar ligado");
        if (tag(xml, "DoAudio") !== "false") bad.push("o áudio precisa estar desligado");
        return bad;
    }

    function userFile() { return require("path").join(Platform.presetsDir, NAME); }
    function bundledFile() { return require("path").join(Platform.extensionDir(), "presets", NAME); }

    // O escolhido pelo usuário vale mais que o que vem com a extensão. null = nenhum.
    function current() {
        var fs = require("fs");
        if (fs.existsSync(userFile())) return userFile();
        if (fs.existsSync(bundledFile())) return bundledFile();
        return null;
    }

    function nameOf(file) {
        return tag(require("fs").readFileSync(file, "utf8"), "PresetName") || "sem nome";
    }

    function install(source) {
        var fs = require("fs");
        var xml = fs.readFileSync(source, "utf8");
        var bad = check(xml);
        if (bad.length) throw new Error("Este preset não serve: " + bad.join("; ") + ".\n\nArquivo: " + source);
        Platform.ensureDir(Platform.presetsDir);
        var tmp = userFile() + ".tmp";
        fs.writeFileSync(tmp, xml, "utf8");
        fs.renameSync(tmp, userFile());
        return userFile();
    }

    return { check: check, current: current, nameOf: nameOf, install: install };
})();

if (typeof module !== "undefined" && module.exports) module.exports = Preset;
