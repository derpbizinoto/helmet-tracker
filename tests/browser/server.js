// tests/browser/server.js — bancada: o painel de verdade num navegador comum, com o motor de verdade.
// Só o Premiere e o Node do CEP são imitados (harness.js). Serve para ver e clicar sem o Premiere.
//
// Uso:  node tests/browser/server.js <vídeo> [porta]     e abra http://localhost:8792/
// Só aceita conexões desta máquina e só lê/grava na pasta temporária criada aqui.

"use strict";

const fs = require("fs"), http = require("http"), os = require("os"), path = require("path");
const { spawn, execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..", "..");
const EXT = path.join(ROOT, "extension"), ENGINE = path.join(ROOT, "engine");
const PY = path.join(ENGINE, ".venv", "Scripts", "python.exe");
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), "ht bancada ç "));
const FOLDER = path.join(WORK, "trecho-20260101-000000-000");
const PORT = Number(process.argv[3]) || 8792;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".jpg": "image/jpeg", ".png": "image/png", ".ttf": "font/ttf" };

fs.mkdirSync(FOLDER);
fs.copyFileSync(process.argv[2], path.join(FOLDER, "trecho.mp4"));
const engine = (args, opts) => spawn(PY, ["-m", "helmet_tracker_engine", ...args], { cwd: ENGINE, ...opts });
const out = execFileSync(PY, ["-m", "helmet_tracker_engine", "extract", path.join(FOLDER, "trecho.mp4"), path.join(FOLDER, "quadros")], { cwd: ENGINE, maxBuffer: 1e8 });
const probe = JSON.parse(out.toString().trim().split("\n").pop()).probe;

const inside = (p) => { const f = path.resolve(p); if (!f.startsWith(WORK + path.sep)) throw new Error("fora da pasta: " + p); return f; };
const body = (req) => new Promise((r) => { let s = ""; req.setEncoding("utf8"); req.on("data", (c) => (s += c)); req.on("end", () => r(s)); });
let child = null;

http.createServer(async (req, res) => {
    const send = (code, data, type) => { res.writeHead(code, { "Content-Type": type || "text/plain; charset=utf-8", "Cache-Control": "no-store" }); res.end(data); };
    try {
        const url = decodeURIComponent(req.url.split("?")[0]);
        if (url === "/info") return send(200, JSON.stringify({ folder: FOLDER, probe }));
        if (url === "/read") return send(200, fs.readFileSync(inside(await body(req)), "utf8"));
        if (url === "/write") { const d = JSON.parse(await body(req)); fs.writeFileSync(inside(d.file), d.data, "utf8"); return send(200, "ok"); }
        if (url === "/cancel") { if (child) child.stdin.write("cancel\n"); return send(200, "ok"); }
        if (url === "/engine") {
            const args = JSON.parse(await body(req));
            inside(args[1]);
            res.writeHead(200, { "Content-Type": "text/plain" });
            child = engine([args[0], args[1], "--watch-stdin"], { stdio: ["pipe", "pipe", "inherit"] });
            child.stdout.pipe(res);
            return;
        }
        if (url.startsWith("/quadros/")) return send(200, fs.readFileSync(inside(path.join(FOLDER, url))), "image/jpeg");
        if (url === "/harness.js") return send(200, fs.readFileSync(path.join(__dirname, "harness.js")), TYPES[".js"]);
        const file = path.resolve(path.join(EXT, url === "/" ? "index.html" : url));
        if (!file.startsWith(EXT + path.sep)) return send(403, "não");
        let data = fs.readFileSync(file);
        if (url === "/") data = String(data).replace("<script src=\"js/CSInterface.js\">", "<script src=\"harness.js\"></script>\n    <script src=\"js/CSInterface.js\">").replace("</body>", "<script>Harness.start();</script></body>");
        send(200, data, TYPES[path.extname(file)]);
    } catch (e) { send(500, String(e.message)); }
}).listen(PORT, "127.0.0.1", () => console.log("http://localhost:" + PORT + "/  " + JSON.stringify(probe)));

process.on("exit", () => fs.rmSync(WORK, { recursive: true, force: true }));
["SIGINT", "SIGTERM"].forEach((s) => process.on(s, () => process.exit(0)));
