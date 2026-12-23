// extension/js/platform.js — Helmet Tracker
// ÚNICO lugar do painel com caminhos e comandos que dependem do sistema operacional.
// A V1 é só Windows; o ramo do Mac fica aqui para não espalhar "if Windows" pelo código.

var Platform = (function () {
    var hasNode = typeof require === "function";
    if (!hasNode) return { hasNode: false };

    var path = require("path");
    var os = require("os");
    var fs = require("fs");
    var childProcess = require("child_process");

    var isWindows = process.platform === "win32";
    var APP_FOLDER = "Helmet Tracker";

    // Pasta de dados do usuário (logs, backups do Restaurar, temporários).
    function baseDataDir() {
        if (isWindows) return process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
        return path.join(os.homedir(), "Library", "Application Support");
    }

    var dataDir = path.join(baseDataDir(), APP_FOLDER);

    // Trechos exportados são grandes: ficam na pasta local (não sincronizada) do usuário.
    function localDataDir() {
        if (isWindows) return process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
        return path.join(os.homedir(), "Library", "Caches");
    }

    // Pasta real da extensão (na instalação de desenvolvimento ela é uma junção).
    function extensionDir() {
        return fs.realpathSync(new CSInterface().getSystemPath(SystemPath.EXTENSION));
    }

    // Como rodar o motor: o programa empacotado (Fase 5) ou, no desenvolvimento, o Python do projeto.
    function engineCommand() {
        var ext = extensionDir();
        var exe = path.join(ext, "bin", "helmet-tracker-engine", "helmet-tracker-engine" + (isWindows ? ".exe" : ""));
        if (fs.existsSync(exe)) return { file: exe, args: [], cwd: path.dirname(exe) };
        var dev = path.join(ext, "..", "engine");
        var python = isWindows ? path.join(dev, ".venv", "Scripts", "python.exe") : path.join(dev, ".venv", "bin", "python");
        if (fs.existsSync(python)) return { file: python, args: ["-m", "helmet_tracker_engine"], cwd: dev };
        throw new Error("Não encontrei o motor de tracking. Procurei em:\n" + exe + "\n" + python);
    }

    // Rodando do repositório (instalar-dev.bat), e não do pacote instalado.
    function isDev() { return fs.existsSync(path.join(extensionDir(), "..", "engine", "helmet_tracker_engine")); }

    function ensureDir(dir) {
        fs.mkdirSync(dir, { recursive: true });
        return dir;
    }

    // Abre uma pasta no Explorer/Finder. spawn com lista de argumentos, sem shell.
    function openFolder(dir) {
        ensureDir(dir);
        var cmd = isWindows ? "explorer.exe" : "open";
        var child = childProcess.spawn(cmd, [dir], { detached: true, stdio: "ignore", shell: false });
        child.on("error", function (e) { if (typeof Log !== "undefined") Log.error("Abrir pasta: " + e.message); });
        child.unref();
    }

    return {
        hasNode: true,
        isWindows: isWindows,
        dataDir: dataDir,
        logsDir: path.join(dataDir, "logs"),
        snapshotsDir: path.join(dataDir, "snapshots"),
        presetsDir: path.join(dataDir, "presets"),
        tempDir: path.join(localDataDir(), APP_FOLDER, "temp"),
        extensionDir: extensionDir,
        engineCommand: engineCommand,
        isDev: isDev,
        ensureDir: ensureDir,
        openFolder: openFolder
    };
})();
