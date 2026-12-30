// tests/run-tests.js — testes automáticos do Helmet Tracker (fora do Premiere)
// Uso:  node tests/run-tests.js
//
// Fase 0 cobre: sintaxe ES3 do host, o JSON próprio do host, a ponte painel -> host
// (ida e volta com textos difíceis), as funções puras e o fluxo
// snapshot -> applyTest -> restore num Premiere SIMULADO.

"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");
const mock = require("./premiere-mock");

const EXT = path.join(__dirname, "..", "extension");
const HOST_SRC = fs.readFileSync(path.join(EXT, "jsx", "host.jsx"), "utf8");

// compara por valor (objetos de outro contexto do vm têm outro protótipo)
const plain = (v) => JSON.parse(JSON.stringify(v));
const eq = (a, b, msg) => assert.deepStrictEqual(plain(a), plain(b), msg);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, (msg || "") + ` (${a} vs ${b})`);

let passed = 0, failed = 0;
const queue = [];
function section(title) { queue.push(async () => console.log("\n" + title)); }
function test(name, fn) { queue.push(() => runOne(name, fn)); }
async function runOne(name, fn) {
    try { await fn(); passed++; console.log("  ok   " + name); }
    catch (e) { failed++; console.log("  FALHOU " + name + "\n         " + (e.stack || e).split("\n").slice(0, 3).join("\n         ")); }
}

// Carrega o host num contexto com um Premiere simulado.
function loadHost(opts) {
    const env = mock.makeApp(opts);
    const ctx = vm.createContext({ app: env.app, Time: env.Time });
    vm.runInContext(HOST_SRC, ctx, { filename: "host.jsx" });
    const H = ctx.HelmetTracker;
    const call = (name, args) => {
        const out = JSON.parse(H.call(name, JSON.stringify(args || {})));
        return out;
    };
    return { H, call, env };
}

const TB = mock.TIMEBASE_23976;

section("Host (ExtendScript)");

test("host.jsx só usa recursos de ES3", () => {
    // tira comentários e textos antes de procurar
    const code = HOST_SRC
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "")
        .replace(/"(?:[^"\\\n]|\\.)*"/g, "\"\"")
        .replace(/'(?:[^'\\\n]|\\.)*'/g, "''");
    const banned = [
        [/\blet\s/, "let"], [/\bconst\s/, "const"], [/=>/, "arrow function"], [/`/, "template string"],
        [/\.forEach\(/, "forEach"], [/\.indexOf\(/, "indexOf"], [/\.trim\(/, "trim"], [/\.map\(/, "map"],
        [/\.filter\(/, "filter"], [/Object\.keys/, "Object.keys"], [/\bJSON\./, "JSON nativo"],
        [/\bclass\s/, "class"], [/\.\.\./, "spread"], [/Array\.isArray/, "Array.isArray"]
    ];
    for (const [re, label] of banned) assert.ok(!re.test(code), "host.jsx usa " + label);
});

test("JSONX: ida e volta com acentos, aspas, U+2028 e números", () => {
    const { H } = loadHost({ items: [] });
    const J = H._test.JSONX;
    const v = { a: "Clipe \"ç\" \\ \u2028 \u2029 \n", n: [1, -2.5, 1e-7, 254016000000], b: true, z: null };
    eq(J.parse(J.stringify(v)), v);
    assert.throws(() => J.parse("{\"a\":1} lixo"));
});

test("keyTimeTicks nos três modos", () => {
    const { H } = loadHost({ items: [] });
    const e = { start: 100 * TB, end: 200 * TB, inPoint: 30 * TB, outPoint: 130 * TB };
    assert.strictEqual(H._test.keyTimeTicks(e, 110 * TB, "media"), 40 * TB);
    assert.strictEqual(H._test.keyTimeTicks(e, 110 * TB, "clip"), 10 * TB);
    assert.strictEqual(H._test.keyTimeTicks(e, 110 * TB, "sequence"), 110 * TB);
    assert.throws(() => H._test.keyTimeTicks(e, 0, "outro"));
});

test("movimento de teste: normalizado e em pixels", () => {
    const { H } = loadHost({ items: [] });
    const m = { dxPx: 200, dyPx: 100, scaleGain: 0.5, rotDeg: 90 };
    const a = H._test.testValueAt({ position: [0.5, 0.5], scale: 100, rotation: 10 }, m, 1, true, 1920, 1080);
    near(a.position[0], 0.5 + 200 / 1920, 1e-12); near(a.position[1], 0.5 + 100 / 1080, 1e-12);
    assert.strictEqual(a.scale, 150); assert.strictEqual(a.rotation, 100);
    const b = H._test.testValueAt({ position: [960, 540], scale: 100, rotation: 0 }, m, 0.5, false, 1920, 1080);
    eq(b.position, [1060, 590]);
    assert.ok(H._test.looksNormalized([0.5, 0.5]));
    assert.ok(!H._test.looksNormalized([960, 540]));
});

test("função desconhecida devolve ok:false com mensagem", () => {
    const { call } = loadHost({ items: [] });
    const r = call("apagarTudo");
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /desconhecida/);
});

test("sem seleção: erro claro", () => {
    const { call } = loadHost({ items: [] });
    const r = call("snapshot");
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /Selecione/);
});

test("dois clipes de vídeo selecionados: erro claro", () => {
    const { call } = loadHost({ items: [
        { name: "A", nodeId: "1", start: 0, end: 50 * TB, inPoint: 0 },
        { name: "B", nodeId: "2", start: 60 * TB, end: 90 * TB, inPoint: 0 }
    ] });
    const r = call("applyTest", { frames: 30, timeMode: "media", startAt: "clipStart", motion: {} });
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /2 clipes/);
});

test("inspect: sequência, clipe cortado no início e Movimento reconhecido", () => {
    const { call } = loadHost({ player: 120 * TB, items: [
        { name: "vídeo cortado.mp4", nodeId: "n1", start: 100 * TB, end: 200 * TB, inPoint: 37 * TB },
        { name: "áudio", nodeId: "n2", mediaType: "Audio", start: 100 * TB, end: 200 * TB, inPoint: 37 * TB }
    ] });
    const r = call("inspect");
    assert.ok(r.ok, r.error);
    const s = r.data.sequence;
    near(s.fps, 23.976, 0.001);
    assert.strictEqual(s.width, 1920);
    const c = r.data.selection[0];
    assert.strictEqual(c.durationFrames, 100);
    assert.ok(c.motionCheck.ok, c.motionCheck.error);
    assert.strictEqual(c.motionCheck.names.rotation.displayName, "Rotação");
    assert.strictEqual(c.playheadAsKeyTime.media.ticks, String(57 * TB));
    assert.ok(r.data.selection[1].skipped);
});

test("applyTest: 30 keyframes no tempo da mídia, valores e conferência", () => {
    const { call, env } = loadHost({ items: [{ name: "clipe", nodeId: "n1", start: 100 * TB, end: 200 * TB, inPoint: 37 * TB }] });
    const motion = { dxPx: 200, dyPx: 100, scaleGain: 0.5, rotDeg: 90 };
    const r = call("applyTest", { frames: 30, timeMode: "media", startAt: "clipStart", motion });
    assert.ok(r.ok, r.error);
    const d = r.data;
    assert.strictEqual(d.frames, 30);
    assert.ok(d.normalizedPosition);
    eq(d.problems, []);
    assert.strictEqual(d.first.key.ticks, String(37 * TB));
    assert.strictEqual(d.last.key.ticks, String(66 * TB));
    const p = env.items[0].motion();
    assert.strictEqual(p[0].getKeys().length, 30);
    near(p[1].getValueAtKey(mock.makeTime(66 * TB)), 150, 1e-9);
    near(p[4].getValueAtKey(mock.makeTime(66 * TB)), 90, 1e-9);
    // a Escala Largura (índice 2) não foi tocada
    assert.ok(!p[2].isTimeVarying());
});

test("gráfico (texto/MOGRT): mídia começa em 1 h e não há item no projeto", () => {
    // valores reais do Premiere 26.5 (Fase 0): texto com start 10 frames e inPoint 3600,388 s
    const { call, env } = loadHost({ player: 30 * TB, items: [{ name: "Graphic", nodeId: "g", graphic: true, start: 10 * TB, end: 119 * TB, inPoint: 914556274632000 }] });
    const ins = call("inspect");
    assert.ok(ins.ok, ins.error);
    const c = ins.data.selection[0];
    assert.match(c.projectItemError, /sem item no projeto/);
    assert.strictEqual(c.matchName, "mock");
    assert.strictEqual(ins.data.sequence.inOutSet, false);
    const r = call("applyTest", { frames: 30, timeMode: "media", startAt: "clipStart", motion: {} });
    assert.ok(r.ok, r.error);
    assert.strictEqual(r.data.first.key.ticks, "914556274632000");
    eq(r.data.problems, []);
    assert.strictEqual(env.items[0].motion()[0].getKeys().length, 30);
});

test("applyTest: começa no playhead e respeita o fim do clipe", () => {
    const { call } = loadHost({ player: 190 * TB, items: [{ name: "c", nodeId: "n1", start: 100 * TB, end: 200 * TB, inPoint: 0 }] });
    const r = call("applyTest", { frames: 300, timeMode: "clip", startAt: "playhead", motion: {} });
    assert.ok(r.ok, r.error);
    assert.strictEqual(r.data.frames, 10);
    assert.strictEqual(r.data.first.key.ticks, String(90 * TB));
});

test("applyTest: playhead fora do clipe é recusado", () => {
    const { call } = loadHost({ player: 10 * TB, items: [{ name: "c", nodeId: "n1", start: 100 * TB, end: 200 * TB, inPoint: 0 }] });
    const r = call("applyTest", { frames: 30, timeMode: "media", startAt: "playhead", motion: {} });
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /fora do clipe/);
});

test("applyTest: velocidade diferente de 100% é recusada", () => {
    const { call } = loadHost({ items: [{ name: "c", nodeId: "n1", start: 0, end: 100 * TB, inPoint: 0, speed: 2 }] });
    const r = call("applyTest", { frames: 30, timeMode: "media", startAt: "clipStart", motion: {} });
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /200%/);
});

test("keyframes existentes: pede confirmação e não altera nada", () => {
    const { call, env } = loadHost({ items: [{ name: "c", nodeId: "n1", start: 0, end: 100 * TB, inPoint: 0 }] });
    const sc = env.items[0].motion()[1];
    sc.setTimeVarying(true); sc.addKey(mock.makeTime(5 * TB)); sc.setValueAtKey(mock.makeTime(5 * TB), 80);
    const before = sc.calls;
    const r = call("applyTest", { frames: 30, timeMode: "media", startAt: "clipStart", motion: {}, overwrite: false });
    assert.ok(r.ok, r.error);
    assert.ok(r.data.needsConfirm);
    eq(r.data.keyed, ["scale"]);
    assert.strictEqual(sc.calls, before, "nada pode ser alterado antes da confirmação");
});

test("keyframe criado sozinho ao ligar a animação é removido e informado", () => {
    const { call, env } = loadHost({ items: [{ name: "c", nodeId: "n1", start: 0, end: 100 * TB, inPoint: 0, autoKeyAt: 99 * TB }] });
    const r = call("applyTest", { frames: 30, timeMode: "media", startAt: "clipStart", motion: {} });
    assert.ok(r.ok, r.error);
    assert.strictEqual(r.data.extraKeysRemoved.position, 1);
    eq(r.data.problems, []);
    assert.strictEqual(env.items[0].motion()[0].getKeys().length, 30);
});

test("snapshot -> applyTest -> restore devolve keyframes e valores originais", () => {
    const { call, env } = loadHost({ items: [{ name: "título", nodeId: "n1", start: 0, end: 100 * TB, inPoint: 12 * TB }] });
    const p = env.items[0].motion();
    p[0].setValue([0.3, 0.7]);
    p[4].setTimeVarying(true);
    p[4].addKey(mock.makeTime(20 * TB)); p[4].setValueAtKey(mock.makeTime(20 * TB), 15);
    p[4].addKey(mock.makeTime(40 * TB)); p[4].setValueAtKey(mock.makeTime(40 * TB), -30);

    const snap = call("snapshot");
    assert.ok(snap.ok, snap.error);
    eq(snap.data.keyed, ["rotation"]);
    // o painel grava e devolve o backup como JSON: simula essa viagem
    const saved = JSON.parse(JSON.stringify(snap.data));

    const ap = call("applyTest", { frames: 30, timeMode: "media", startAt: "clipStart", motion: { dxPx: 200, dyPx: 100, scaleGain: 0.5, rotDeg: 90 }, overwrite: true });
    assert.ok(ap.ok, ap.error);
    assert.strictEqual(p[4].getKeys().length, 30);

    const rs = call("restore", { snapshot: saved });
    assert.ok(rs.ok, rs.error);
    eq(rs.data.problems, []);
    assert.ok(!p[0].isTimeVarying()); eq(p[0].getValue(), [0.3, 0.7]);
    assert.ok(!p[1].isTimeVarying()); assert.strictEqual(p[1].getValue(), 100);
    eq(p[4].getKeys().map((t) => t.ticks), [String(20 * TB), String(40 * TB)]);
    assert.strictEqual(p[4].getValueAtKey(mock.makeTime(40 * TB)), -30);
    assert.match(rs.data.note, /interpolação/);
});

test("restore: clipe apagado dá erro claro", () => {
    const { call, env } = loadHost({ items: [{ name: "c", nodeId: "n1", start: 0, end: 100 * TB, inPoint: 0 }] });
    const snap = call("snapshot").data;
    env.seq.videoTracks[0].clips.length = 0;
    const r = call("restore", { snapshot: snap });
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /Não encontrei o clipe/);
});

section("Fase 2 — host");

const RANGE = [48 * TB, 148 * TB];

test("rangeInfo: trecho em ticks exatos, sem arredondar o fps", () => {
    const { call } = loadHost({ items: [], inOut: RANGE });
    const r = call("rangeInfo");
    assert.ok(r.ok, r.error);
    assert.strictEqual(r.data.inTicks, String(48 * TB));
    assert.strictEqual(r.data.timebase, String(TB));
    assert.strictEqual(r.data.frames, 100);
    assert.strictEqual(r.data.lastTimecode, "tc@" + 147 * TB, "o frame do out fica de fora");
    eq(r.data.warnings, []);
});

test("rangeInfo: sem in/out marcado dá erro claro", () => {
    const r = loadHost({ items: [] }).call("rangeInfo");
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /tecla I/);
});

test("rangeInfo: avisa do gráfico visível, mas não do oculto nem do vídeo de base", () => {
    const g = { name: "Título", nodeId: "g", graphic: true, start: 50 * TB, end: 90 * TB, inPoint: 0, track: 1 };
    const seen = (item, extra) => loadHost(Object.assign({ items: [item], inOut: RANGE }, extra)).call("rangeInfo").data.visibleOverlays;
    eq(seen(g), ["Título"]);
    eq(seen(Object.assign({}, g, { disabled: true })), []);
    eq(seen(g, { mutedTracks: [1] }), []);
    eq(seen(Object.assign({}, g, { track: 0 })), []);
    eq(seen(Object.assign({}, g, { start: 200 * TB, end: 300 * TB })), []);
});

test("exportRange: exporta só o in/out e recusa se algo mudou", () => {
    const { call, env } = loadHost({ items: [], inOut: RANGE });
    const i = call("rangeInfo").data;
    const args = { sequenceID: i.sequenceID, inTicks: i.inTicks, outTicks: i.outTicks, outputPath: "C:\\saída ç\\t.mp4", presetPath: "C:\\p.epr" };
    const r = call("exportRange", args);
    assert.ok(r.ok, r.error);
    eq(env.seq.exported, { out: "C:\\saída ç\\t.mp4", preset: "C:\\p.epr", area: 1 });
    assert.match(call("exportRange", Object.assign({}, args, { outTicks: "1" })).error, /in\/out mudou/);
    assert.match(call("exportRange", Object.assign({}, args, { sequenceID: "x" })).error, /sequência ativa mudou/);
});

test("exportRange: retorno de falha do Premiere vira erro", () => {
    for (const bad of [false, "Error: preset"]) {
        const { call } = loadHost({ items: [], inOut: RANGE, exportResult: bad });
        const i = call("rangeInfo").data;
        const r = call("exportRange", { sequenceID: i.sequenceID, inTicks: i.inTicks, outTicks: i.outTicks, outputPath: "a", presetPath: "b" });
        assert.strictEqual(r.ok, false);
    }
});

test("goTo: leva o playhead aos ticks exatos", () => {
    const { call, env } = loadHost({ items: [], inOut: RANGE });
    const r = call("goTo", { sequenceID: "aaaa-bbbb", ticks: String(147 * TB) });
    assert.ok(r.data.exact);
    assert.strictEqual(env.seq.player, 147 * TB);
});

section("Fase 2 — painel");

const os = require("os");
const { execFileSync } = require("child_process");
const ENGINE = path.join(__dirname, "..", "engine");
const PY = path.join(ENGINE, ".venv", "Scripts", "python.exe");

// Carrega módulos do painel com um Platform de mentira.
function loadPanel(files, Platform) {
    const lines = [];
    const log = (t) => lines.push(t);
    const ctx = vm.createContext({ require, console, setTimeout, clearTimeout, Platform, Log: { info: log, warn: log, error: log } });
    for (const f of files) vm.runInContext(fs.readFileSync(path.join(EXT, "js", f), "utf8"), ctx, { filename: f });
    return { ctx, lines };
}
const tmpDir = (name) => fs.mkdtempSync(path.join(os.tmpdir(), name));

test("conferência do arquivo: 23,976 ≠ 24, frame a mais e resolução", () => {
    const C = require(path.join(EXT, "js", "clip-range.js"));
    const range = { ticksPerSecond: String(mock.TPS), timebase: String(TB), inTicks: String(48 * TB), frames: 100, width: 1920, height: 1080 };
    const good = { width: 1920, height: 1080, fps: 24000 / 1001, frameCount: 100 };
    eq(C.compare(range, good), []);
    assert.match(C.compare(range, Object.assign({}, good, { fps: 24 }))[0], /fps/);
    assert.match(C.compare(range, Object.assign({}, good, { frameCount: 101 }))[0], /\+1/);
    assert.match(C.compare(range, Object.assign({}, good, { width: 1280 }))[0], /Resolução/);
    assert.strictEqual(C.ticksOfFrame(range, 99), String(147 * TB));
});

test("preset: só aceita H.264 com vídeo e sem áudio", () => {
    const P = require(path.join(EXT, "js", "preset.js"));
    const xml = (type, v, a) => `<PremiereData Version="3"><ExporterFileType>${type}</ExporterFileType><DoAudio>${a}</DoAudio><DoVideo>${v}</DoVideo></PremiereData>`;
    eq(P.check(xml(1211250228, true, false)), []);
    assert.match(P.check(xml(1211250228, true, true)).join(), /áudio/);
    assert.match(P.check(xml(1463899717, false, false)).join(), /H\.264.*vídeo/);
    assert.strictEqual(P.check("qualquer coisa").length, 1);
});

test("limpeza: apaga só as pastas de trecho", () => {
    const dir = tmpDir("ht limpeza ç ");
    const P = { tempDir: dir, ensureDir: (d) => { fs.mkdirSync(d, { recursive: true }); return d; } };
    const T = vm.runInContext("TempFiles", loadPanel(["temp-files.js"], P).ctx);
    fs.writeFileSync(path.join(T.newFolder(), "trecho.mp4"), "12345");
    fs.mkdirSync(path.join(dir, "outra coisa"));
    fs.writeFileSync(path.join(dir, "trecho-arquivo.txt"), "x");
    eq(T.usage(), { count: 1, bytes: 5 });
    eq(T.clean(), { removed: 1, errors: [] });
    eq(fs.readdirSync(dir).sort(), ["outra coisa", "trecho-arquivo.txt"]);
    fs.rmSync(dir, { recursive: true });
});

test("motor: linhas do stdout chegam inteiras mesmo quebradas em pedaços", () => {
    const E = vm.runInContext("Engine", loadPanel(["engine.js"], {}).ctx);
    const got = [], bad = [];
    const p = E.lineParser((e) => got.push(e), (l) => bad.push(l));
    p.push('{"event":"pro'); p.push('gress","frame":1}\r\nlixo\n{"event":'); p.push('"done"}'); p.end();
    eq(got, [{ event: "progress", frame: 1 }, { event: "done" }]);
    eq(bad, ["lixo"]);
});

const devPlatform = { engineCommand: () => ({ file: PY, args: ["-m", "helmet_tracker_engine"], cwd: ENGINE }) };

test("motor de verdade: H.264 com B-frames em pasta com acento", async () => {
    const dir = tmpDir("ht motor ação ");
    const file = path.join(dir, "trecho ç.mp4");
    execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=24000/1001", "-frames:v", "100",
        "-c:v", "libx264", "-bf", "3", "-pix_fmt", "yuv420p", file]);
    const E = vm.runInContext("Engine", loadPanel(["engine.js"], devPlatform).ctx);
    const done = await E.run(["extract", file, path.join(dir, "quadros é")]).promise;
    assert.strictEqual(done.probe.frameCount, 100);
    near(done.probe.fps, 24000 / 1001, 1e-6);
    assert.strictEqual(fs.readdirSync(path.join(dir, "quadros é")).length, 100);
    fs.rmSync(dir, { recursive: true });
});

test("motor de verdade: erro claro e cancelamento", async () => {
    const E = vm.runInContext("Engine", loadPanel(["engine.js"], devPlatform).ctx);
    await assert.rejects(E.run(["probe", "C:\\não existe.mp4"]).promise, /não encontrado/);
    await assert.rejects(vm.runInContext("Engine", loadPanel(["engine.js"], { engineCommand: () => ({ file: "C:\\nada.exe", args: [], cwd: ENGINE }) }).ctx)
        .run(["probe"]).promise, /iniciar o motor/);
    const big = path.join(__dirname, "..", "videos-de-teste", "numerado 60 fps.mp4");
    if (fs.existsSync(big)) {
        const j = E.run(["probe", big]);
        j.cancel();
        assert.strictEqual((await j.promise).status, "cancelled");
    }
});

// Página de mentira: só o que ui.js, load-clip.js e o Report usam.
function fakePage() {
    const els = {};
    const make = () => ({
        attrs: {}, hidden: false, textContent: "",
        setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; },
        removeAttribute(k) { delete this[k]; }, scrollIntoView() {}, style: {}, className: ""
    });
    return { els, document: { getElementById: (id) => (els[id] = els[id] || make()), querySelectorAll: () => Object.values(els), querySelector: () => ({ value: "affine" }), addEventListener() {} } };
}

const PANEL = ["platform", "script-string", "log", "bridge", "report", "ui", "engine", "preset", "clip-range", "temp-files", "track-model", "view-math", "frame-cache", "snapshots", "motion"];

// Carrega o painel inteiro; só o desenho (viewer.js) e o carregamento das imagens são imitados.
function loadFullPanel(ctx) {
    ctx.shown = []; // [frame, endereço da imagem] na ordem em que apareceram
    ctx.Image = function () {
        const img = this;
        Object.defineProperty(img, "src", { get: () => img.url, set: (u) => { img.url = u; setImmediate(() => (fs.existsSync(new URL(u)) ? img.onload() : img.onerror())); } });
    };
    ctx.requestAnimationFrame = (f) => setTimeout(() => f(Date.now()), 5);
    ctx.Viewer = { create: (stage, bar, scene, on) => { ctx.scene = scene; ctx.on = on; return { open() {}, close() {}, show: (img, k) => ctx.shown.push([k, img.url]), resetZoom() {}, isDragging: () => false, draw() {} }; } };
    for (const f of [...PANEL, "tracking", "load-clip", "apply"]) vm.runInContext(fs.readFileSync(path.join(EXT, "js", f + ".js"), "utf8"), ctx, { filename: f + ".js" });
}

test("ponta a ponta: preset → exportar → imagens → ir na timeline → limpar", async () => {
    const root = tmpDir("ht ponta a ponta ç ");
    const src = path.join(root, "fonte.mp4");
    // frames vizinhos têm cinzas bem diferentes (23 níveis): dá para saber QUAL frame saiu
    execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "color=black:s=1920x1080:r=24000/1001,format=gray,geq=lum='20+20*mod(N,10)'",
        "-frames:v", "90", "-c:v", "libx264", "-qp", "4", "-preset", "ultrafast", "-pix_fmt", "yuv420p", src]);
    const env = mock.makeApp({ items: [{ name: "Título", nodeId: "g", graphic: true, start: 0, end: 90 * TB, inPoint: 0, track: 1 }], inOut: [20 * TB, 60 * TB] });
    let extra = 0;
    env.seq.exportAsMediaDirect = (out) => {
        execFileSync("ffmpeg", ["-loglevel", "error", "-i", src, "-vf", `trim=start_frame=20:end_frame=${60 + extra},setpts=PTS-STARTPTS`,
            "-c:v", "libx264", "-qp", "4", "-preset", "ultrafast", "-pix_fmt", "yuv420p", out]);
        return "No Error";
    };
    const host = vm.createContext({ app: env.app, Time: env.Time });
    vm.runInContext(HOST_SRC, host);
    const presetSrc = path.join(root, "meu preset.epr");
    fs.writeFileSync(presetSrc, '<PremiereData Version="3"><PresetName>Meu preset</PresetName><ExporterFileType>1211250228</ExporterFileType><DoAudio>false</DoAudio><DoVideo>true</DoVideo></PremiereData>');
    function CSInterface() {}
    CSInterface.prototype.getSystemPath = (k) => (k === "extension" ? EXT : root);
    CSInterface.prototype.evalScript = (code, cb) => setImmediate(() => cb(vm.runInContext(code, host)));
    const page = fakePage();
    const ctx = vm.createContext({
        require, console, setTimeout, clearTimeout, document: page.document, CSInterface, SystemPath: { EXTENSION: "extension", MY_DOCUMENTS: "docs" },
        process: { platform: process.platform, env: { APPDATA: path.join(root, "roaming"), LOCALAPPDATA: path.join(root, "local") } }
    });
    ctx.window = { addEventListener() {}, cep: { fs: { showOpenDialogEx: () => ({ err: 0, data: [presetSrc] }) } } };
    loadFullPanel(ctx);
    const el = page.document.getElementById;
    const until = async (what, cond) => { for (let i = 0; i < 1500; i++) { if (cond()) return; await new Promise((r) => setTimeout(r, 10)); } throw new Error("não aconteceu: " + what + "\n" + el("status").textContent + "\n" + el("summary").textContent); };
    const idle = () => until("ficar livre", () => el("btnPreset").disabled !== true);
    const current = () => vm.runInContext("Tracking._state().clip", ctx);

    // sem preset escolhido, vale o que vem com a extensão
    assert.ok(!el("btnLoad").disabled);
    assert.strictEqual(el("presetName").textContent, "helmet tracker");
    el("btnPreset").onclick(); await idle();
    assert.strictEqual(el("presetName").textContent, "Meu preset");
    assert.ok(!el("btnLoad").disabled);

    // o gráfico está visível: pergunta antes; cancelar não exporta nada
    el("confirmBar").hidden = true;
    el("btnLoad").onclick(); await until("confirmação", () => !el("confirmBar").hidden);
    assert.match(el("confirmText").textContent, /Título/);
    el("btnConfirmNo").onclick(); await idle();
    assert.strictEqual(current(), null);

    env.items[0].disabled = true;
    el("btnLoad").onclick(); await idle();
    const clip = current();
    assert.ok(clip, el("summary").textContent);
    eq(clip.problems, []);
    assert.strictEqual(clip.probe.frameCount, 40);
    const luma = (file) => execFileSync("ffmpeg", ["-loglevel", "error", "-i", file, "-vf", "scale=1:1,format=gray", "-f", "rawvideo", "-"])[0];
    const gray = (n) => (4 + 20 * (n % 10)) * 255 / 219; // o frame n da fonte, em cinza de 0 a 255
    // a imagem mostrada em cada número é mesmo a daquele frame
    for (const k of [0, 1, 17, 28, 39]) near(luma(require("url").fileURLToPath(clip.frameUrl(k))), gray(20 + k), 5, "imagem do frame " + k);
    el("btnLast").onclick(); await until("último frame", () => /^Frame 39 de 39 · na sequência: 59$/.test(el("frameInfo").textContent));
    eq(ctx.shown[ctx.shown.length - 1], [39, clip.frameUrl(39)]);
    const saved = JSON.parse(fs.readFileSync(path.join(clip.folder, "trecho.json"), "utf8"));
    assert.strictEqual(saved.range.inTicks, String(20 * TB));
    el("btnGoTo").onclick(); await idle();
    assert.strictEqual(env.seq.player, 59 * TB);

    // um frame a mais no arquivo precisa ser avisado
    extra = 1;
    el("btnLoad").onclick(); await idle();
    assert.match(el("summary").textContent, /41 frames, mas o trecho tem 40/);

    el("btnClean").onclick(); await until("confirmação", () => !el("confirmBar").hidden);
    el("btnConfirmYes").onclick(); await idle();
    assert.strictEqual(current(), null);
    eq(fs.readdirSync(path.join(root, "local", "Helmet Tracker", "temp")), []);
    fs.rmSync(root, { recursive: true });
});

test("o preset que vem com a extensão passa na própria conferência", () => {
    const P = require(path.join(EXT, "js", "preset.js"));
    eq(P.check(fs.readFileSync(path.join(EXT, "presets", "helmet-tracker.epr"), "utf8")), []);
});

section("Fase 3 — painel com o motor de verdade");

test("perder o alvo → reposicionar → continuar → salvar → reabrir → desfazer", async () => {
    const root = tmpDir("ht correção ç ");
    const temp = path.join(root, "local", "Helmet Tracker", "temp"), folder = path.join(temp, "trecho-20260101-000000-000");
    fs.mkdirSync(folder, { recursive: true });
    const video = path.join(folder, "trecho.mp4");
    // quadrado com textura: centro em (160 + 4n, 180). Some entre os frames 25 e 32.
    execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "color=gray:s=640x360:r=25", "-f", "lavfi", "-i", "nullsrc=s=20x20,geq=lum='random(1)*255':cb=128:cr=128,trim=end_frame=1,scale=120:120:flags=neighbor,loop=-1:1",
        "-filter_complex", "[0][1]overlay=x='100+4*n':y=120:eval=frame:enable='not(between(n,25,32))'", "-frames:v", "60", "-c:v", "libx264", "-qp", "10", "-pix_fmt", "yuv420p", video]);
    const file = path.join(root, "meu tracking.json");
    function CSInterface() {}
    CSInterface.prototype.getSystemPath = (k) => (k === "extension" ? EXT : root);
    CSInterface.prototype.registerKeyEventsInterest = () => {};
    const page = fakePage(), el = page.document.getElementById;
    const ctx = vm.createContext({
        require, console, setTimeout, clearTimeout, document: page.document, CSInterface, SystemPath: { EXTENSION: "extension", MY_DOCUMENTS: "docs" },
        process: { platform: process.platform, env: { APPDATA: path.join(root, "roaming"), LOCALAPPDATA: path.join(root, "local") } }
    });
    ctx.window = { addEventListener() {}, cep: { fs: { showSaveDialogEx: () => ({ err: 0, data: file }), showOpenDialogEx: () => ({ err: 0, data: [file] }) } } };
    loadFullPanel(ctx);
    const state = () => vm.runInContext("Tracking._state()", ctx);
    const until = async (what, cond) => { for (let i = 0; i < 2000; i++) { if (cond()) return; await new Promise((r) => setTimeout(r, 10)); } throw new Error("não aconteceu: " + what + " / " + el("status").textContent + " / " + el("noticeText").textContent); };
    const idle = () => until("ficar livre", () => el("btnOpen").disabled !== true);
    const click = async (id) => { assert.ok(!el(id).disabled, id + " desligado"); el(id).onclick(); await idle(); };
    const good = () => M.countGood(state().track);

    const probe = (await vm.runInContext("Engine", ctx).run(["extract", video, path.join(folder, "quadros")]).promise).probe;
    const range = { sequenceID: "s1", sequenceName: 'Cena: "1"', inTicks: String(20 * TB), outTicks: String(80 * TB), timebase: String(TB), ticksPerSecond: "254016000000", frames: 60, inTimecode: "a", outTimecode: "b" };
    fs.writeFileSync(path.join(folder, "trecho.json"), JSON.stringify({ range, probe, problems: [] }));
    const info = { folder: path.basename(folder), sequenceID: range.sequenceID, inTicks: range.inTicks };
    const clip = vm.runInContext("LoadClip", ctx).reopen(info);
    assert.strictEqual(vm.runInContext("LoadClip", ctx).reopen({ ...info, folder: "..\\.." }), null);
    await vm.runInContext("Tracking", ctx).open(clip);
    assert.ok(el("btnForward").disabled, "sem alvo não rastreia");

    ctx.on.seek(10); await until("frame 10", () => state().frame === 10);
    ctx.on.edit(M.targetFromRect({ x: 150, y: 130 }, { x: 250, y: 230 }));
    await click("btnBack");
    assert.strictEqual(good(), 11);
    ctx.on.seek(10); await until("frame 10", () => state().frame === 10);
    await click("btnForward");
    const lostAt = state().frame;
    near(lostAt, 25, 1, "para no frame em que perdeu");
    assert.match(el("hint").textContent, /Alvo perdido/);
    eq(state().lost, [lostAt]);
    assert.strictEqual(ctx.scene(lostAt).kind, "ghost");
    assert.ok(el("btnForward").disabled, "no frame perdido só rastreia depois de reposicionar");
    const before = good();

    // o alvo reaparece no 33: arrasta a caixa até ele e continua
    ctx.on.seek(35); await until("frame 35", () => state().frame === 35);
    const ghost = ctx.scene(35).target;
    ctx.on.edit(V.drag(ghost, "body", { x: ghost.x, y: ghost.y }, { x: 300, y: 180 }, { w: 640, h: 360 }));
    await click("btnForward");
    assert.strictEqual(good(), before + 25);
    const fr = state().track.frames;
    for (const f of [0, 5, 20, 35, 50, 59]) { near(fr[f].x, 160 + 4 * f, 0.6, "x do frame " + f); near(fr[f].y, 180, 0.6); near(fr[f].scale, 1, 0.01); near(fr[f].rotation, 0, 0.3); }
    assert.ok(!fr[30], "o trecho coberto continua vazio");

    await click("btnSave");
    const text = fs.readFileSync(file, "utf8");
    assert.ok(!fs.existsSync(file + ".tmp"));
    el("btnUndo").onclick(); assert.strictEqual(good(), before);
    el("btnNew").onclick(); assert.strictEqual(good(), 0);
    el("btnUndo").onclick(); assert.strictEqual(good(), before);
    // há mudança não salva: abrir pergunta antes
    el("confirmBar").hidden = true;
    el("btnOpen").onclick(); await until("confirmação", () => !el("confirmBar").hidden);
    el("btnConfirmYes").onclick(); await idle();
    assert.strictEqual(good(), before + 25);
    assert.strictEqual(M.serialize(state().track, JSON.parse(text).clip), text);

    // tocar: anda no tempo certo e para sozinho no último frame
    ctx.on.seek(30); await until("frame 30", () => state().frame === 30);
    const t0 = Date.now();
    el("btnPlay").onclick();
    await until("fim", () => state().frame === 59 && el("btnPlay").textContent === "Tocar");
    near(Date.now() - t0, 29 * 1000 * TB / 254016000000, 400, "duração");

    // sem os temporários, explica como recuperar
    fs.rmSync(folder, { recursive: true });
    vm.runInContext("Tracking.close()", ctx);
    el("btnOpen").onclick(); await idle();
    assert.match(el("noticeText").textContent, /Carregar trecho/);
    fs.rmSync(root, { recursive: true });
});

section("Fase 3 — modelo e contas da tela");

const M = require(path.join(EXT, "js", "track-model.js"));
const V = require(path.join(EXT, "js", "view-math.js"));
const nearObj = (a, b, tol) => { for (const k of Object.keys(b)) near(a[k], b[k], tol, k); };

// "motor" de mentira: devolve o movimento verdadeiro do ponto, como o motor de verdade faria
const truth = (f) => ({ x: 400 + 5 * f, y: 300 + 2 * f, scale: 1 + 0.01 * f, rotation: 2 * f });
function fakeRun(b, to) {
    const j = b.job, s = truth(j.startFrame), out = [], step = j.direction === "forward" ? 1 : -1;
    for (let f = j.startFrame; f !== to + step; f += step) {
        const t = truth(f), k = t.scale / s.scale;
        const d = M.rotate((j.anchor.x - s.x) * k, (j.anchor.y - s.y) * k, t.rotation - s.rotation);
        out.push({ frame: f, x: t.x + d.x, y: t.y + d.y, scale: j.initial.scale * k, rotation: j.initial.rotation + t.rotation - s.rotation, confidence: 0.9, status: "tracked" });
    }
    return out;
}
const box0 = M.targetFromRect({ x: 350, y: 260 }, { x: 450, y: 340 });

test("caixa acompanha ponto, escala e rotação", () => {
    let t = M.create(50);
    const b = M.begin(t, box0, 0, "forward", "affine");
    eq(b.job.region, { x: 350, y: 260, width: 100, height: 80, angle: 0 });
    t = M.merge(t, b.segment, fakeRun(b, 30));
    nearObj(M.targetAt(t, 30), { x: 550, y: 360, cx: 550, cy: 360, w: 130, h: 104, angle: 60 }, 1e-9);
    assert.strictEqual(M.targetAt(t, 31), null);
    nearObj(M.ghostAt(t, 40), M.targetAt(t, 30), 0);
    assert.throws(() => M.begin(t, box0, 49, "forward", "affine"), /último/);
    assert.throws(() => M.begin(t, box0, 0, "backward", "affine"), /primeiro/);
});

test("correção em frame bom trocando a ÁREA: nenhum canal salta", () => {
    let t = M.create(50);
    let b = M.begin(t, box0, 0, "forward", "affine");
    t = M.merge(t, b.segment, fakeRun(b, 30));
    // no frame 20, encolhe a caixa por um canto (a cruz fica parada) e rastreia de novo
    const at20 = M.targetAt(t, 20);
    const cs = V.corners(at20);
    const smaller = V.drag(at20, "corner1", cs[1], { x: (cs[1].x + at20.cx) / 2, y: (cs[1].y + at20.cy) / 2 }, { w: 1920, h: 1080 });
    assert.ok(smaller.w < at20.w && smaller.x === at20.x);
    b = M.begin(t, smaller, 20, "forward", "affine");
    const t2 = M.merge(t, b.segment, fakeRun(b, 49));
    for (let f = 0; f < 50; f++) nearObj(t2.frames[f], truth(f), 1e-9);
    // a caixa menor continua presa ao mesmo lugar do alvo
    const c40 = M.targetAt(t2, 40);
    near(c40.w / c40.scale, smaller.w / smaller.scale, 1e-9);
    assert.strictEqual(M.countGood(t), 31, "o track antigo não muda (é o Desfazer)");
});

test("correção depois de perder: herda escala e rotação e preserva o trecho bom", () => {
    let t = M.create(50);
    let b = M.begin(t, box0, 0, "forward", "affine");
    const run = fakeRun(b, 20);
    run.push({ frame: 21, x: null, y: null, scale: null, rotation: null, confidence: 0, status: "lost" });
    t = M.merge(t, b.segment, run);
    assert.strictEqual(M.targetAt(t, 21), null, "frame perdido não ganha posição");
    const ghost = M.ghostAt(t, 25);
    const fixed = V.drag(ghost, "body", { x: 0, y: 0 }, { x: 30, y: 10 }, { w: 1920, h: 1080 });
    b = M.begin(t, fixed, 25, "forward", "affine");
    const t2 = M.merge(t, b.segment, fakeRun(b, 49));
    eq(t2.frames[10], t.frames[10]);
    assert.ok(!t2.frames[22], "o buraco continua vazio");
    near(t2.frames[25].scale, t.frames[20].scale, 1e-9); near(t2.frames[25].rotation, t.frames[20].rotation, 1e-9);
    near(t2.frames[25].x, t.frames[20].x + 30, 1e-9);
});

test("CSRT não mede rotação: a caixa mantém a que tinha", () => {
    let t = M.create(10);
    const b = M.begin(t, Object.assign({}, box0, { rotation: 15, angle: 15 }), 0, "forward", "csrt");
    t = M.merge(t, b.segment, [0, 1].map((f) => ({ frame: f, x: 1, y: 2, scale: 1, rotation: null, confidence: 1, status: "tracked" })));
    assert.strictEqual(M.targetAt(t, 1).rotation, 15); assert.strictEqual(M.targetAt(t, 1).angle, 15);
});

test("salvar e reabrir devolve o mesmo tracking; arquivo estragado é recusado", () => {
    let t = M.create(50);
    const b = M.begin(t, box0, 10, "backward", "affine");
    t = M.merge(t, b.segment, fakeRun(b, 0));
    const clip = { sequenceID: "a", inTicks: "123", timebase: String(TB) };
    const text = M.serialize(t, clip);
    const r = M.parse(text);
    eq(r.clip, clip); assert.strictEqual(M.serialize(r.track, clip), text);
    for (const breakIt of [(d) => { d.kind = "x"; }, (d) => { d.schemaVersion = 9; }, (d) => { d.frames[0].x = "1"; }, (d) => { d.frames[0].seg = 7; }, (d) => { d.frames[0].frame = 99; }, (d) => { d.clip.inTicks = "1;alert(1)"; }]) {
        const d = JSON.parse(text); breakIt(d);
        assert.throws(() => M.parse(JSON.stringify(d)), /não é um tracking válido/);
    }
    assert.throws(() => M.parse("oi"), /não é JSON/);
});

test("zoom: o ponto embaixo do cursor não sai do lugar; ida e volta exata", () => {
    const box = { w: 420, h: 236, vw: 1920, vh: 1080 };
    let v = V.clampView({ zoom: 1, ox: 0, oy: 0 }, box);
    const cur = { x: 300, y: 90 }, before = V.toVideo(v, box, cur);
    v = V.zoomAt(v, box, cur, 4);
    nearObj(V.toVideo(v, box, cur), before, 1e-9);
    nearObj(V.toScreen(v, box, before), cur, 1e-9);
    v = V.zoomAt(v, box, cur, 1e-3);
    assert.strictEqual(v.zoom, 1);
    near(v.ox, (420 - 1920 * V.scaleOf(v, box)) / 2, 1e-9);
});

test("caixa girada: pega canto, cruz e corpo; o canto oposto não anda ao redimensionar", () => {
    const t = Object.assign({}, box0, { angle: 30 });
    const cs = V.corners(t);
    assert.strictEqual(V.hit(t, cs[2], 5), "corner2");
    assert.strictEqual(V.hit(t, { x: t.x + 2, y: t.y }, 5), "point");
    assert.strictEqual(V.hit(t, { x: t.cx + 25, y: t.cy + 15 }, 5), "body");
    assert.strictEqual(V.hit(t, { x: t.cx + 90, y: t.cy }, 5), null);
    for (let i = 0; i < 4; i++) {
        const to = { x: cs[i].x + (cs[i].x - t.cx) * 0.5, y: cs[i].y + (cs[i].y - t.cy) * 0.5 };
        const r = V.drag(t, "corner" + i, cs[i], to, { w: 1920, h: 1080 });
        nearObj(V.corners(r)[i], to, 1e-9);
        nearObj(V.corners(r)[(i + 2) % 4], cs[(i + 2) % 4], 1e-9);
        const tiny = V.drag(t, "corner" + i, cs[i], cs[(i + 2) % 4], { w: 1920, h: 1080 });
        assert.strictEqual(tiny.w, V.MIN_BOX);
    }
});

section("Fase 4 — matemática do Aplicar");

const Mo = require(path.join(EXT, "js", "motion.js"));
const ALL = { position: true, scale: true, rotation: true };
const wave = (f) => ({ x: 400 + 6 * f + 40 * Math.sin(f / 9), y: 300 + 50 * Math.cos(f / 13), scale: 1 + 0.004 * f, rotation: 1.5 * f });
const baseG = { x: 700, y: 180, scale: 80, rotation: -12 };
const mulberry = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

test("no frame de referência o gráfico não se move, com qualquer opção", () => {
    for (const amount of [0, 6]) for (let bits = 1; bits < 8; bits++) {
        const use = { position: !!(bits & 1), scale: !!(bits & 2), rotation: !!(bits & 4) };
        const s = Mo.smooth(Mo.series(120, wave, 1, 1), amount);
        const v = Mo.valueAt(s, 37, baseG, use, 37);
        near(v.position[0], 700, 1e-9); near(v.position[1], 180, 1e-9); near(v.scale, 80, 1e-9); near(v.rotation, -12, 1e-9);
    }
});

test("o gráfico fica grudado: um ponto do alvo continua no mesmo ponto do gráfico", () => {
    const s = Mo.series(120, wave, 1, 1), r = 20;
    // leva um ponto da tela para o sistema do objeto (posição, escala, rotação)
    const local = (p, o) => { const d = M.rotate(p.x - o.x, p.y - o.y, -o.rotation); return { x: d.x / o.scale, y: d.y / o.scale }; };
    const inTarget = local({ x: baseG.x, y: baseG.y }, wave(r));
    for (let f = 0; f < 120; f++) {
        const v = Mo.valueAt(s, r, baseG, ALL, f), t = wave(f);
        nearObj(local({ x: v.position[0], y: v.position[1] }, t), inTarget, 1e-9);
        near(v.scale / t.scale, 80 / wave(r).scale, 1e-9); near(v.rotation - t.rotation, -12 - wave(r).rotation, 1e-9);
    }
});

test("escala e rotação desligadas valem 1 e 0 também na posição", () => {
    const s = Mo.series(120, wave, 1, 1);
    const v = Mo.valueAt(s, 20, baseG, { position: true, scale: false, rotation: false }, 90);
    near(v.position[0] - 700, wave(90).x - wave(20).x, 1e-9); near(v.position[1] - 180, wave(90).y - wave(20).y, 1e-9);
    assert.strictEqual(v.scale, 80); assert.strictEqual(v.rotation, -12);
});

test("vídeo exportado menor que a sequência: converte para pixels da sequência", () => {
    const s = Mo.series(10, wave, 2, 2);
    near(s.x[3], wave(3).x * 2, 1e-9);
});

test("trecho sem tracking: sem keyframes nele, e a reta liga os frames bons", () => {
    const s = Mo.series(60, (f) => (f < 5 || (f >= 20 && f <= 29) ? null : wave(f)), 1, 1);
    eq(s.gaps, [[20, 29]]);
    assert.strictEqual(s.first, 5);
    assert.ok(Mo.isGood(s, 19) && !Mo.isGood(s, 25) && !Mo.isGood(s, 2) && Mo.isGood(s, 30));
    near(s.x[25 - 5], wave(19).x + (wave(30).x - wave(19).x) * 6 / 11, 1e-9);
    const k = Mo.keyframes(s, 10, baseG, ALL, 0, 59, 0);
    eq(k.position.map((p) => p.f), [...Array(60).keys()].filter((f) => f >= 5 && (f < 20 || f > 29)));
});

test("só cria keyframes onde o clipe existe", () => {
    const k = Mo.keyframes(Mo.series(60, wave, 1, 1), 30, baseG, { position: true }, 25, 40, 0);
    eq([k.position[0].f, k.position[15].f, k.position.length, k.scale === undefined], [25, 40, 16, true]);
});

test("suavização: reta não muda, tremor diminui, dados brutos intactos", () => {
    const line = Mo.series(80, (f) => ({ x: 10 + 3 * f, y: 5 - f, scale: Math.exp(0.01 * f), rotation: 2 * f }), 1, 1);
    const sl = Mo.smooth(line, 8);
    for (let i = 0; i < 80; i++) { near(sl.x[i], line.x[i], 1e-8); near(sl.rotation[i], line.rotation[i], 1e-8); near(sl.logScale[i], line.logScale[i], 1e-9); }
    const rnd = mulberry(7);
    const noisy = Mo.series(200, (f) => ({ x: 3 * f + (rnd() - 0.5) * 4, y: 0, scale: 1, rotation: 0 }), 1, 1);
    const before = JSON.stringify(noisy);
    const sm = Mo.smooth(noisy, 4);
    const jitter = (v) => { let q = 0; for (let i = 1; i < v.length - 1; i++) q += (v[i - 1] - 2 * v[i] + v[i + 1]) ** 2; return Math.sqrt(q); };
    assert.ok(jitter(sm.x) < jitter(noisy.x) / 8);
    assert.strictEqual(JSON.stringify(noisy), before);
    assert.ok(Mo.maxDistance(noisy, sm) > 0 && Mo.maxDistance(noisy, sm) < 4);
    assert.strictEqual(Mo.smooth(noisy, 0), noisy);
    Mo.smooth(Mo.series(1, wave, 1, 1), 5).x.forEach((x) => near(x, wave(0).x, 1e-9));
});

test("redução: menos keyframes, erro dentro da tolerância, referência preservada", () => {
    const s = Mo.series(200, (f) => (f >= 90 && f < 100 ? null : wave(f)), 1, 1);
    const full = Mo.keyframes(s, 57, baseG, ALL, 0, 199, 0), few = Mo.keyframes(s, 57, baseG, ALL, 0, 199, 0.5);
    assert.ok(few.position.length < full.position.length / 2, few.position.length + " keyframes");
    for (const c of ["position", "scale", "rotation"]) assert.ok(few[c].some((k) => k.f === 57), c + " perdeu a referência");
    for (const k of full.position) { const v = Mo.between(few.position, k.f); assert.ok(Math.hypot(v[0] - k.v[0], v[1] - k.v[1]) <= 0.5 + 1e-9); }
    for (const k of full.rotation) assert.ok(Math.abs(Mo.between(few.rotation, k.f) - k.v) * Math.PI / 180 * 200 <= 0.5 + 1e-9);
    for (const k of full.scale) assert.ok(Math.abs(Mo.between(few.scale, k.f) - k.v) / 80 * 200 <= 0.5 + 1e-9);
});

section("Fase 4 — aplicar e restaurar (Premiere simulado)");

const HOUR = 3600 * 254016000000;

// Painel completo + host + um gráfico cortado no início, com a mídia começando em 1 hora.
// Tracking: frames 0 a 59 do trecho, que começa no frame 100 da sequência; sem tracking de 20 a 25.
async function applyBench(opts = {}) {
    const vid = opts.video; // no lugar do gráfico, o próprio vídeo, para centralizar
    const root = tmpDir("ht aplicar ç ");
    const env = mock.makeApp({ player: (100 + 30) * TB, inOut: [100 * TB, 160 * TB], items: [{ name: vid ? "Rosto.mp4" : "Título", nodeId: "g1", graphic: !vid, videoInfo: vid && vid.info, track: vid ? 0 : 1, start: (100 + (opts.from || 10)) * TB, end: (100 + (opts.to || 50)) * TB, inPoint: HOUR + 7 * TB, autoKeyAt: opts.autoKeyAt, speed: opts.speed }] });
    const host = vm.createContext({ app: env.app, Time: env.Time });
    vm.runInContext(HOST_SRC, host);
    function CSInterface() {}
    CSInterface.prototype.getSystemPath = (k) => (k === "extension" ? EXT : root);
    CSInterface.prototype.evalScript = (code, cb) => setImmediate(() => cb(vm.runInContext(code, host)));
    CSInterface.prototype.registerKeyEventsInterest = () => {};
    const page = fakePage(), el = page.document.getElementById;
    const ctx = vm.createContext({
        require, console, setTimeout, clearTimeout, document: page.document, CSInterface, SystemPath: { EXTENSION: "extension", MY_DOCUMENTS: "docs" },
        process: { platform: process.platform, env: { APPDATA: path.join(root, "roaming"), LOCALAPPDATA: path.join(root, "local") } }
    });
    ctx.window = { addEventListener() {} };
    for (const k of ["usePosition", "useScale", "useRotation"]) el(k).checked = true;
    el("smoothing").value = "0"; el("tolerance").value = "0"; el("centerX").value = "50"; el("centerY").value = "50"; el("zoom").value = "120"; el("zoomAuto").checked = true; el("confirmBar").hidden = true;
    loadFullPanel(ctx);
    let track = M.create(60);
    track.segments = [{ start: 0, scale: 1, rotation: 0, box: { dx: 0, dy: 0, w: 50, h: 50, angle: 0 } }];
    for (let f = 0; f < 60; f++) if (f < 20 || f > 25) track.frames[f] = { ...halfWave(f), confidence: 1, seg: 0 };
    const clip = {
        range: { sequenceID: env.seq.sequenceID, sequenceName: env.seq.name, width: 1920, height: 1080, timebase: String(TB), ticksPerSecond: "254016000000", inTicks: String(100 * TB), outTicks: String(160 * TB), frames: 60 },
        probe: { width: 960, height: 540, frameCount: 60, fps: 23.976 }, folder: root, video: "x", problems: [],
        frameUrl: () => require("url").pathToFileURL(__filename).href
    };
    const motion = env.items[0].motion();
    const P = { position: motion[0], scale: motion[1], rotation: motion[4], uniform: motion[3] };
    P.position.v = vid ? vid.position : [0.6, 0.25]; P.scale.v = vid ? vid.scale : 70; P.rotation.v = vid ? vid.rotation : 5;
    if (vid && vid.before) vid.before(P, env);
    const exported = JSON.parse(vm.runInContext("HelmetTracker", host).call("exportRange", JSON.stringify({ sequenceID: "aaaa-bbbb", inTicks: String(100 * TB), outTicks: String(160 * TB), outputPath: "a", presetPath: "b" })));
    assert.ok(exported.ok, exported.error);
    clip.range.videos = exported.data.videos;
    if (vid) el("modeCenter").checked = true;
    await vm.runInContext("Tracking", ctx).open(clip, track);
    const until = async (what, cond) => { for (let i = 0; i < 500; i++) { if (cond()) return; await new Promise((r) => setTimeout(r, 5)); } throw new Error("não aconteceu: " + what + " / " + el("status").textContent); };
    const idle = () => until("ficar livre", () => el("btnRestoreMotion").disabled !== true);
    if (vid) { ctx.on.seek(30); await until("frame 30", () => vm.runInContext("Tracking._state().frame", ctx) === 30); }
    const keyTime = (f) => HOUR + 7 * TB + (f - (opts.from || 10)) * TB;
    return {
        root, env, el, P, idle, until, keyTime, clip, ctx,
        click: async (id) => { assert.ok(!el(id).disabled, id + " desligado"); el(id).onclick(); await idle(); },
        at: (prop, f) => P[prop].getValueAtTime(mock.makeTime(keyTime(f))),
        pending: () => { const d = path.join(root, "roaming", "Helmet Tracker", "snapshots"); return fs.existsSync(d) ? fs.readdirSync(d).filter((n) => /\.json$/.test(n)) : []; },
        done: () => fs.rmSync(root, { recursive: true })
    };
}
// o vídeo exportado tem metade do tamanho da sequência
const halfWave = (f) => { const w = wave(f); return { ...w, x: w.x / 2, y: w.y / 2 }; };
// a fórmula da especificação, escrita de novo aqui de forma independente
function spec(f, r, P, S, A) {
    const a = wave(f), b = wave(r), k = a.scale / b.scale, th = (a.rotation - b.rotation) * Math.PI / 180, dx = P[0] - b.x, dy = P[1] - b.y;
    return { p: [a.x + k * (Math.cos(th) * dx - Math.sin(th) * dy), a.y + k * (Math.sin(th) * dx + Math.cos(th) * dy)], s: S * k, a: A + a.rotation - b.rotation };
}

test("aplicar em clipe cortado: segue a fórmula, não se move na referência; reaplicar e restaurar", async () => {
    const b = await applyBench({ autoKeyAt: HOUR + 7.4 * TB });
    await b.click("btnApplyMotion");
    assert.match(b.el("status").textContent, /^Aplicado: 102 keyframes. Referência: frame 30$/);
    const base = [0.6 * 1920, 0.25 * 1080];
    for (let f = 10; f < 50; f++) {
        const p = b.at("position", f);
        if (f >= 20 && f <= 25) {
            const u = (f - 19) / 7, x = spec(19, 30, base, 70, 5).p, y = spec(26, 30, base, 70, 5).p;
            near(p[0] * 1920, x[0] + (y[0] - x[0]) * u, 1e-6); continue;
        }
        const w = spec(f, 30, base, 70, 5);
        near(p[0] * 1920, w.p[0], 1e-6); near(p[1] * 1080, w.p[1], 1e-6); near(b.at("scale", f), w.s, 1e-9); near(b.at("rotation", f), w.a, 1e-9);
    }
    near(b.at("position", 30)[0], 0.6, 1e-12); near(b.at("position", 30)[1], 0.25, 1e-12); near(b.at("scale", 30), 70, 1e-12); near(b.at("rotation", 30), 5, 1e-12);
    for (const k of ["position", "scale", "rotation"]) {
        assert.strictEqual(b.P[k].keys.size, 34, "10 a 49, menos o buraco, sem o keyframe extra do Premiere");
        assert.ok([...b.P[k].keys.keys()].every((t) => b.P[k].interp.get(t) === 0), "todos lineares");
    }
    assert.match(b.el("noticeText").textContent, /Frames 20 a 25 sem tracking/);
    assert.strictEqual(b.pending().length, 1);

    // de novo, sem escala: não pergunta (os keyframes são nossos), e a escala para no valor atual
    b.el("useScale").checked = false; b.el("useScale").onchange();
    await b.click("btnApplyMotion");
    assert.ok(!b.P.scale.keys); near(b.P.scale.v, 70, 1e-12);
    const now = b.at("position", 45), a = wave(45), r = wave(30), th = (a.rotation - r.rotation) * Math.PI / 180;
    near(now[0] * 1920, a.x + Math.cos(th) * (base[0] - r.x) - Math.sin(th) * (base[1] - r.y), 1e-6, "k = 1 na posição");
    assert.strictEqual(b.pending().length, 1, "o backup continua sendo o original");

    await b.click("btnRestoreMotion");
    eq([b.P.position.v, b.P.scale.v, b.P.rotation.v, b.P.position.keys, b.P.scale.keys, b.P.rotation.keys], [[0.6, 0.25], 70, 5, null, null, null]);
    assert.strictEqual(b.pending().length, 0);
    b.done();
});

test("keyframes do usuário: avisa antes; cancelar não altera nada; restaurar devolve", async () => {
    const b = await applyBench();
    const mine = () => { b.P.rotation.keys = new Map([[String(b.keyTime(12)), 1], [String(b.keyTime(40)), 9]]); };
    mine();
    b.el("btnApplyMotion").onclick(); await b.until("confirmação", () => !b.el("confirmBar").hidden);
    assert.match(b.el("confirmText").textContent, /Título.*Rotação/);
    b.el("btnConfirmNo").onclick(); await b.idle();
    eq([b.P.rotation.keys.size, b.P.position.keys, b.pending().length], [2, null, 0]);
    // com a rotação desligada, os keyframes dele não são tocados nem é preciso perguntar
    b.el("useRotation").checked = false; b.el("useRotation").onchange();
    await b.click("btnApplyMotion");
    assert.strictEqual(b.P.rotation.keys.size, 2);
    // ligada: pergunta, mesmo já havendo backup deste clipe
    b.el("useRotation").checked = true; b.el("useRotation").onchange();
    b.el("btnApplyMotion").onclick(); await b.until("confirmação", () => !b.el("confirmBar").hidden);
    b.el("btnConfirmYes").onclick(); await b.idle();
    assert.strictEqual(b.P.rotation.keys.size, 34);
    await b.click("btnRestoreMotion");
    eq([...b.P.rotation.keys.values()], [1, 9]); assert.strictEqual(b.P.position.keys, null);
    b.done();
});

test("situações recusadas: nada é alterado e o motivo é claro", async () => {
    const b = await applyBench();
    const refused = async (re) => { const c = b.P.position.calls; await b.click("btnApplyMotion"); assert.match(b.el("noticeText").textContent, re); assert.strictEqual(b.P.position.calls, c); assert.strictEqual(b.pending().length, 0); };
    b.env.seq.player = 122 * TB; await refused(/sem tracking/);
    b.env.seq.player = 105 * TB; await refused(/fora do gráfico/);
    b.env.seq.player = 130 * TB;
    b.P.uniform.v = false; await refused(/Uniform Scale/); b.P.uniform.v = true;
    b.env.seq.sequenceID = "outra"; await refused(/Abra essa sequência/); b.env.seq.sequenceID = "aaaa-bbbb";
    b.env.seq.timebase = "4233600000"; await refused(/fps da sequência mudou/);
    b.done();
    const fast = await applyBench({ speed: 2 });
    await fast.click("btnApplyMotion"); assert.match(fast.el("noticeText").textContent, /velocidade alterada/);
    fast.done();
});

test("falha no meio devolve o clipe; caminho curvo é denunciado na conferência", async () => {
    const b = await applyBench();
    const set = b.P.scale.setValueAtKey; let n = 0;
    b.P.scale.setValueAtKey = function (t, v) { if (++n === 5) throw new Error("pane"); return set.call(this, t, v); };
    await b.click("btnApplyMotion");
    assert.match(b.el("noticeText").textContent, /voltou a como estava[\s\S]*pane/);
    eq([b.P.position.v, b.P.position.keys, b.P.scale.v, b.P.scale.keys, b.pending().length], [[0.6, 0.25], null, 70, null, 0]);
    b.P.scale.setValueAtKey = set;
    b.P.position.curved = 0.05;
    await b.click("btnApplyMotion");
    assert.match(b.el("noticeText").textContent, /Posição no frame 22:/);
    b.done();
});

test("menos keyframes: a curva leve do Premiere não gera aviso; um desvio de verdade gera", async () => {
    const b = await applyBench({ from: 26, to: 60 });
    b.el("tolerance").value = "1"; b.el("tolerance").oninput();
    b.P.position.curved = 0.00025; // 0,55 px fora da reta
    await b.click("btnApplyMotion");
    assert.ok(b.P.position.keys.size < 34);
    assert.doesNotMatch(b.el("noticeText").textContent || "", /diferenças/);
    b.P.position.curved = 0.003; // 6,6 px
    await b.click("btnApplyMotion");
    assert.match(b.el("noticeText").textContent, /conferência achou diferenças: Posição/);
    b.done();
});

test("clipe maior que o tracking, com suavização e redução", async () => {
    const b = await applyBench({ from: -40, to: 200 });
    b.el("smoothing").value = "5"; b.el("tolerance").value = "1"; b.el("tolerance").oninput();
    assert.match(b.el("applyInfo").textContent, /se afasta até [\d,]+ px/);
    await b.click("btnApplyMotion");
    assert.match(b.el("noticeText").textContent, /parado nos 40 frames antes[\s\S]*parado nos 140 frames depois/);
    assert.ok(b.P.position.keys.size < 40, b.P.position.keys.size + " keyframes");
    near(b.at("position", 30)[0], 0.6, 1e-12); near(b.at("rotation", 30), 5, 1e-12);
    b.done();
});

section("Centralizar alvo — matemática");

const FRAME = { w: 1920, h: 1080 };
// alvo que passeia perto do centro, cresce e gira
const face = (f) => ({ x: 900 + 150 * Math.sin(f / 17), y: 500 + 70 * Math.cos(f / 11), scale: 1 + 0.2 * Math.sin(f / 25), rotation: 10 * Math.sin(f / 19) });
const setup = (o = {}) => ({ base: { x: 1000, y: 520, scale: 60, rotation: 4, ...o.base }, at: o.at || { x: 960, y: 540 }, frame: FRAME, lock: { scale: !!o.scale, rotation: !!o.rotation }, ref: 30 });
// Imagem de verdade: leva um ponto da tela, com o Movimento a, para onde ele aparece com o Movimento b.
const seen = (p, a, b) => {
    const q = M.rotate(p.x - a.x, p.y - a.y, -a.rotation), d = M.rotate(q.x / a.scale * b.scale, q.y / a.scale * b.scale, b.rotation);
    return { x: b.x + d.x, y: b.y + d.y };
};
const asMotion = (v) => ({ x: v.position[0], y: v.position[1], scale: v.scale, rotation: v.rotation });

test("o alvo fica parado no ponto escolhido, com qualquer trava", () => {
    const s = Mo.series(120, face, 1, 1);
    for (const at of [{ x: 960, y: 540 }, { x: 600, y: 300 }]) for (let bits = 0; bits < 4; bits++) {
        const c = setup({ at, scale: bits & 1, rotation: bits & 2 });
        for (let f = 0; f < 120; f++) {
            const now = asMotion(Mo.centerAt(s, c, 1.3, f));
            nearObj(seen(face(f), c.base, now), at, 1e-9);
            // travado: um segundo ponto preso ao alvo também não se mexe
            if (bits === 3) {
                const on = (k) => { const t = face(k), d = M.rotate(80 * t.scale, 20 * t.scale, t.rotation); return { x: t.x + d.x, y: t.y + d.y }; };
                nearObj(seen(on(f), c.base, now), seen(on(30), c.base, asMotion(Mo.centerAt(s, c, 1.3, 30))), 1e-9);
            }
        }
    }
});

test("zoom automático: é o menor que não mostra borda, conferido canto por canto", () => {
    const s = Mo.series(120, face, 1, 1);
    for (let bits = 0; bits < 4; bits++) for (const size of [null, { w: 3840, h: 2160 }]) {
        const c = setup({ base: size ? {} : { x: 960, y: 540, scale: 100, rotation: 0 }, scale: bits & 1, rotation: bits & 2 });
        const box = Mo.imageBox(c.base, { x: 0.5, y: 0.5 }, size, FRAME);
        assert.strictEqual(box.known, !!size);
        const needs = Mo.zoomNeeds(s, c, box, 0, 119, 0), zoom = Math.max(...needs.map((n) => n.zoom));
        assert.strictEqual(needs.length, 120);
        // há borda se um canto da tela, levado de volta à imagem original, cai fora dela
        const w = size ? size.w * 0.6 / 2 : 960, h = size ? size.h * 0.6 / 2 : 540;
        const covered = (z) => { for (let f = 0; f < 120; f++) for (const p of [[0, 0], [1920, 0], [1920, 1080], [0, 1080]]) {
            const q = seen({ x: p[0], y: p[1] }, asMotion(Mo.centerAt(s, c, z, f)), { x: 0, y: 0, scale: c.base.scale, rotation: 0 });
            if (Math.abs(q.x) > w + 1e-6 || Math.abs(q.y) > h + 1e-6) return false;
        } return true; };
        assert.ok(covered(zoom), "borda com o zoom calculado: " + zoom);
        if (zoom > 1) assert.ok(!covered(zoom * 0.999), "dava para usar menos zoom");
    }
    // a tabela mostrada ao usuário: 10% da largura fora do centro pede 125%
    const side = Mo.series(1, () => ({ x: 960 - 192, y: 540, scale: 1, rotation: 0 }), 1, 1);
    const c = { ...setup({ base: { x: 960, y: 540, scale: 100, rotation: 0 } }), ref: 0 }, whole = Mo.imageBox(c.base, { x: 0.5, y: 0.5 }, null, FRAME);
    near(Mo.zoomNeeds(side, c, whole, 0, 0, 0)[0].zoom, 1.25, 1e-9);
    const edge = Mo.series(1, () => ({ x: 0, y: 540, scale: 1, rotation: 0 }), 1, 1);
    assert.strictEqual(Mo.zoomNeeds(edge, c, whole, 0, 0, 0)[0].zoom, Infinity);
});

test("evitar borda: nunca mostra borda, e o alvo só sai do lugar o mínimo necessário", () => {
    // passeio que chega a 30 px da beirada
    const far = (f) => ({ x: 960 + 930 * Math.sin(f / 19), y: 540 + 300 * Math.cos(f / 13), scale: 1 + 0.2 * Math.sin(f / 25), rotation: 10 * Math.sin(f / 19) });
    const s = Mo.series(120, far, 1, 1);
    for (let bits = 0; bits < 4; bits++) for (const tilt of [0, 4]) {
        const c = setup({ base: { x: 960, y: 540, scale: 60, rotation: tilt }, scale: bits & 1, rotation: bits & 2 });
        const box = Mo.imageBox(c.base, { x: 0.5, y: 0.5 }, { w: 3840, h: 2160 }, FRAME), w = 3840 * 0.3, h = 2160 * 0.3;
        const zoom = Math.max(1.5, Mo.keepCovered(s, c, box, 1, 0, 119, 0).fit), kept = Mo.keepCovered(s, c, box, zoom, 0, 119, 0);
        let moved = 0;
        for (let f = 0; f < 120; f++) {
            const now = asMotion(Mo.centerAt(kept.series, c, zoom, f));
            const reach = [[0, 0], [1920, 0], [1920, 1080], [0, 1080]].map((p) => seen({ x: p[0], y: p[1] }, now, { x: 0, y: 0, scale: 60, rotation: 0 }));
            const mx = Math.max(...reach.map((q) => Math.abs(q.x))), my = Math.max(...reach.map((q) => Math.abs(q.y)));
            assert.ok(mx <= w + 1e-6 && my <= h + 1e-6, "borda no frame " + f);
            const p = seen(far(f), c.base, now), d = Math.hypot(p.x - 960, p.y - 540);
            near(d, kept.off[f].distance, 1e-6);
            // se saiu do lugar, a imagem está encostada na beirada: não dava para sair menos
            if (d > 1e-6) { moved++; assert.ok(Math.abs(mx - w) < 1e-6 || Math.abs(my - h) < 1e-6, "saiu à toa no frame " + f); }
        }
        assert.ok(moved > 5 && moved < 115, moved + " frames");
    }
    // imagem do tamanho exato da tela e zoom 100%: o vídeo não tem para onde ir
    const c = setup({ base: { x: 960, y: 540, scale: 100, rotation: 0 } }), k = Mo.keepCovered(s, c, Mo.imageBox(c.base, { x: 0.5, y: 0.5 }, null, FRAME), 1, 0, 119, 1);
    for (let f = 0; f < 120; f++) nearObj(asMotion(Mo.centerAt(k.series, c, 1, f)), { x: 960, y: 540 }, 1e-9);
});

test("o que o painel mostra claro é o que aparece na tela", () => {
    const s = Mo.series(120, face, 1, 1), c = setup({ scale: true, rotation: true });
    for (const f of [0, 30, 77]) {
        const now = asMotion(Mo.centerAt(s, c, 1.4, f));
        Mo.visibleAt(s, c, 1.4, f).forEach((p, i) => nearObj(seen(p, c.base, now), { x: [0, 1920, 1920, 0][i], y: [0, 0, 1080, 1080][i] }, 1e-9));
    }
});

test("tamanho da imagem: usa a sobra do 4K, e na dúvida fica com o menor", () => {
    const mid = { x: 0.5, y: 0.5 }, base = (scale, frame = FRAME) => ({ x: frame.w / 2, y: frame.h / 2, scale, rotation: 0 });
    const width = (b) => b.x1 - b.x0, K4 = { w: 3840, h: 2160 }, tall = { w: 1080, h: 1920 };
    near(width(Mo.imageBox(base(50), mid, K4, FRAME)), 1920, 1e-9);
    near(width(Mo.imageBox(base(80), mid, K4, FRAME)), 3072, 1e-9);
    near(width(Mo.imageBox(base(100), mid, K4, FRAME)), 1920, 1e-9, "pode estar em Scale to Frame Size");
    near(width(Mo.imageBox(base(178, tall), mid, FRAME, tall)), 3417.6, 1e-6, "horizontal dentro de um vertical");
    assert.strictEqual(Mo.imageBox(base(40), mid, FRAME, FRAME).known, false, "não cobre a tela: vale o quadro");
});

section("Centralizar alvo — no Premiere simulado");

const VIDEO = { info: "3840 x 2160 (1.0)", position: [0.5, 0.5], scale: 60, rotation: 0 };
// onde o alvo do frame f aparece agora, em pixels da sequência
const targetOnScreen = (b, f, base) => {
    const p = b.at("position", f);
    return seen(wave(f), base, { x: p[0] * 1920, y: p[1] * 1080, scale: b.at("scale", f), rotation: b.at("rotation", f) });
};

test("exportRange anota como cada vídeo estava, e o tamanho da mídia", () => {
    const { call } = loadHost({ items: [
        { name: "a.mp4", nodeId: "a", start: 40 * TB, end: 90 * TB, inPoint: 5 * TB, videoInfo: " 3840 x 2160 (1,0)" },
        { name: "b.mp4", nodeId: "b", start: 90 * TB, end: 200 * TB, inPoint: 0, disabled: true },
        { name: "Título", nodeId: "g", graphic: true, track: 1, start: 50 * TB, end: 60 * TB, inPoint: HOUR },
        { name: "fora.mp4", nodeId: "c", start: 200 * TB, end: 300 * TB, inPoint: 0 }], inOut: RANGE });
    const v = call("exportRange", { sequenceID: "aaaa-bbbb", inTicks: String(RANGE[0]), outTicks: String(RANGE[1]), outputPath: "a", presetPath: "b" }).data.videos;
    eq(v.map((x) => [x.name, x.track, x.hidden, x.graphic]), [["a.mp4", 0, false, false], ["b.mp4", 0, true, false], ["Título", 1, false, true]]);
    eq([v[0].size, v[0].position, v[0].scale, v[0].anchor, v[0].keyed, v[0].inPoint], [{ w: 3840, h: 2160 }, [0.5, 0.5], 100, [0.5, 0.5], false, String(5 * TB)]);
    assert.match(v[1].size.error, /tamanho/);
});

test("centralizar: alvo no meio em todos os frames; reaplicar usa o vídeo original; restaurar devolve", async () => {
    const b = await applyBench({ video: VIDEO });
    b.env.seq.player = 0; // sem travas, o playhead pode estar em qualquer lugar
    const base = { x: 960, y: 540, scale: 60, rotation: 0 };
    const centered = (x, y) => { for (let f = 10; f < 50; f++) if (f < 20 || f > 25) nearObj(targetOnScreen(b, f, base), { x, y }, 1e-6); };
    assert.match(b.el("zoomValue").textContent, /^automático · [\d,]+%$/);
    await b.click("btnApplyMotion");
    assert.match(b.el("status").textContent, /^Aplicado: 34 keyframes. Zoom: [\d,]+%$/);
    assert.doesNotMatch(b.el("noticeText").textContent, /borda|diferenças/);
    centered(960, 540);
    assert.ok(!b.P.scale.keys && !b.P.rotation.keys && b.P.scale.v > 60);
    // o zoom do painel é o mesmo que foi gravado
    assert.strictEqual(b.el("zoomValue").textContent, "automático · " + b.el("status").textContent.split("Zoom: ")[1]);

    // aplicar por cima do que já foi aplicado, em outro ponto e com as travas: não soma
    b.env.seq.player = 130 * TB;
    b.el("centerX").value = "40"; b.el("lockSize").checked = b.el("lockTilt").checked = true; b.el("lockTilt").onchange();
    await b.click("btnApplyMotion");
    centered(768, 540);
    const size = (f) => b.at("scale", f) * wave(f).scale;
    for (const f of [10, 19, 40, 49]) { near(size(f), size(30), 1e-9); near(b.at("rotation", f) + wave(f).rotation, wave(30).rotation, 1e-9); }
    assert.strictEqual(b.pending().length, 1);
    await b.click("btnRestoreMotion");
    eq([b.P.position.v, b.P.scale.v, b.P.rotation.v, b.P.position.keys, b.P.scale.keys, b.P.rotation.keys], [[0.5, 0.5], 60, 0, null, null, null]);
    b.done();
});

test("centralizar: zoom manual pequeno avisa da borda; pedaço cortado depois funciona", async () => {
    const b = await applyBench({ video: { ...VIDEO, info: "1920 x 1080 (1.0)", scale: 100 } });
    b.el("zoomAuto").checked = false; b.el("zoom").value = "100"; b.el("zoom").oninput();
    assert.match(b.el("applyInfo").textContent, /borda preta em \d+ frames/);
    // cortar: o clipe passa a começar 5 frames depois, com o mesmo encaixe na mídia e outra identidade
    const it = b.env.items[0];
    it.start = mock.makeTime(115 * TB); it.inPoint = mock.makeTime(HOUR + 12 * TB); it.nodeId = "novo";
    await b.click("btnApplyMotion");
    assert.match(b.el("noticeText").textContent, /borda preta/);
    assert.strictEqual(b.P.position.keys.size, 29);
    near(b.P.scale.v, 100, 1e-9);
    for (const f of [15, 30, 49]) nearObj(targetOnScreen(b, f, { x: 960, y: 540, scale: 100, rotation: 0 }), { x: 960, y: 540 }, 1e-6);
    b.done();
});

test("evitar borda no painel: automático até 200%, sem borda, e diz quando o alvo sai do centro", async () => {
    const b = await applyBench({ video: { ...VIDEO, info: "1920 x 1080 (1.0)", scale: 100 } });
    // sem evitar: o alvo a 460 px da esquerda pede 209%
    b.el("avoidEdge").checked = true; b.el("avoidEdge").onchange();
    const inside = () => { const z = b.P.scale.v / 100; for (let f = 10; f < 50; f++) {
        const p = b.at("position", f), x = p[0] * 1920, y = p[1] * 1080;
        assert.ok(x - 960 * z <= 1e-6 && x + 960 * z >= 1920 - 1e-6 && y - 540 * z <= 1e-6 && y + 540 * z >= 1080 - 1e-6, "borda no frame " + f);
    } };
    assert.strictEqual(b.el("zoomValue").textContent, "automático · 200%");
    await b.click("btnApplyMotion");
    near(b.P.scale.v, 200, 1e-9); inside();
    assert.match(b.el("noticeText").textContent, /sai do ponto escolhido em \d+ de 34 frames/);
    assert.doesNotMatch(b.el("noticeText").textContent, /Vai aparecer|diferenças/);
    for (const [zoom, tolerance] of [["100", "0"], ["130", "2"]]) {
        b.el("zoomAuto").checked = false; b.el("zoom").value = zoom; b.el("tolerance").value = tolerance; b.el("zoom").oninput();
        assert.doesNotMatch(b.el("applyInfo").textContent, /Vai aparecer/);
        await b.click("btnApplyMotion");
        near(b.P.scale.v, Number(zoom), 1e-9); inside();
        assert.doesNotMatch(b.el("noticeText").textContent, /Vai aparecer|diferenças/);
    }
    b.done();
});

test("centralizar: situações recusadas não alteram nada", async () => {
    const refused = async (b, re) => { const c = b.P.position.calls; await b.click("btnApplyMotion"); assert.match(b.el("noticeText").textContent, re); assert.strictEqual(b.P.position.calls, c); assert.strictEqual(b.pending().length, 0); };
    const b = await applyBench({ video: VIDEO }), videos = b.clip.range.videos;
    b.env.items[0].name = "Outro.mp4"; await refused(b, /não estava neste trecho/); b.env.items[0].name = "Rosto.mp4";
    b.P.uniform.v = false; await refused(b, /Uniform Scale/); b.P.uniform.v = true;
    b.el("lockSize").checked = true; b.env.seq.player = 122 * TB; await refused(b, /playhead sobre o vídeo/); b.el("lockSize").checked = false;
    for (const [change, re] of [[{ graphic: true }, /é um gráfico/], [{ hidden: true }, /estava oculto/], [{ keyed: true }, /já tinha keyframes/]]) {
        b.clip.range.videos = [{ ...videos[0], ...change }]; await refused(b, re);
    }
    delete b.clip.range.videos; await refused(b, /versão antiga/);
    b.done();
});

test("centralizar: keyframes que o usuário criou depois pedem confirmação, mesmo sem trava", async () => {
    const b = await applyBench({ video: VIDEO });
    b.P.scale.keys = new Map([[String(b.keyTime(12)), 80], [String(b.keyTime(40)), 90]]);
    b.el("btnApplyMotion").onclick(); await b.until("confirmação", () => !b.el("confirmBar").hidden);
    assert.match(b.el("confirmText").textContent, /Escala/);
    b.el("btnConfirmNo").onclick(); await b.idle();
    assert.strictEqual(b.P.scale.keys.size, 2);
    b.done();
});

test("centralizar com suavização e menos keyframes: sem borda nem aviso falso", async () => {
    const b = await applyBench({ video: VIDEO });
    b.el("smoothing").value = "12"; b.el("tolerance").value = "2"; b.el("tolerance").oninput();
    assert.match(b.el("applyInfo").textContent, /alvo sai até [\d,]+ px/);
    b.P.position.curved = 0.0002;
    await b.click("btnApplyMotion");
    assert.ok(b.P.position.keys.size < 20);
    assert.doesNotMatch(b.el("noticeText").textContent, /borda|diferenças/);
    const half = [3840 * b.P.scale.v / 200, 2160 * b.P.scale.v / 200];
    for (let f = 10; f < 50; f++) {
        const p = b.at("position", f), x = p[0] * 1920, y = p[1] * 1080;
        assert.ok(x - half[0] <= 0 && x + half[0] >= 1920 && y - half[1] <= 0 && y + half[1] >= 1080, "borda no frame " + f);
    }
    b.done();
});

section("Painel");

test("ponte: texto difícil vira literal seguro e volta igual", () => {
    const S = require(path.join(EXT, "js", "script-string.js"));
    const nasty = "C:\\Vídeos\\\"aspas\"\\ \u2028 \u2029 ');alert(1);// \n fim";
    const lit = S.toScriptString(nasty);
    assert.ok(!/[\u2028\u2029]/.test(lit), "U+2028/2029 precisam sair escapados");
    // o literal, avaliado como código, devolve exatamente o texto original
    assert.strictEqual(vm.runInNewContext(lit), nasty);
    // e um JSON escapado assim chega intacto ao host
    const { H } = loadHost({ items: [] });
    const args = { snapshot: { clip: { name: nasty } } };
    const parsed = H._test.JSONX.parse(vm.runInNewContext(S.toScriptString(JSON.stringify(args))));
    eq(parsed, args);
});

test("ponte: só chama funções da lista e monta HelmetTracker.call(...)", () => {
    const ctx = vm.createContext({ console });
    vm.runInContext(fs.readFileSync(path.join(EXT, "js", "script-string.js"), "utf8") + ";this.ScriptString=ScriptString;", ctx);
    vm.runInContext(fs.readFileSync(path.join(EXT, "js", "bridge.js"), "utf8") + ";this.Bridge=Bridge;", ctx);
    const script = ctx.Bridge.buildScript("inspect", { a: "x" });
    assert.ok(script.indexOf("HelmetTracker.call(\"inspect\", ") === 0);
    assert.throws(() => ctx.Bridge.buildScript("eval", {}));
});

test("versão do painel = versão do host = versão do manifest", () => {
    const hostV = /var VERSION = "([^"]+)"/.exec(HOST_SRC)[1];
    const bridgeV = /CLIENT_VERSION = "([^"]+)"/.exec(fs.readFileSync(path.join(EXT, "js", "bridge.js"), "utf8"))[1];
    const manifest = fs.readFileSync(path.join(EXT, "CSXS", "manifest.xml"), "utf8");
    const manV = /ExtensionBundleVersion="([^"]+)"/.exec(manifest)[1];
    assert.strictEqual(hostV, bridgeV); assert.strictEqual(hostV, manV);
});

test("relatórios legíveis a partir das respostas do host", () => {
    const Report = require(path.join(EXT, "js", "report.js"));
    const { call } = loadHost({ player: 120 * TB, items: [{ name: "c", nodeId: "n1", start: 100 * TB, end: 200 * TB, inPoint: 37 * TB }] });
    const ins = Report.inspect(call("inspect").data);
    assert.match(ins, /SEQUÊNCIA/); assert.match(ins, /Movimento OK/);
    const ap = Report.apply(call("applyTest", { frames: 30, timeMode: "media", startAt: "clipStart", motion: {} }).data, "x.json");
    assert.match(ap, /TESTE APLICADO: 30 frames/);
});

test("nenhum innerHTML / eval / internet no painel", () => {
    const dir = path.join(EXT, "js");
    for (const f of fs.readdirSync(dir)) {
        if (f === "CSInterface.js") continue; // biblioteca oficial da Adobe
        const src = fs.readFileSync(path.join(dir, f), "utf8");
        assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(src), f + " usa innerHTML");
        assert.ok(!/\beval\(|new Function\(/.test(src), f + " usa eval");
        assert.ok(!/https?:\/\//.test(src), f + " tem endereço de internet");
        assert.ok(!/shell:\s*true|\bexec\(/.test(src), f + " usa shell");
    }
    const html = fs.readFileSync(path.join(EXT, "index.html"), "utf8");
    assert.ok(!/<script[^>]+src="http/.test(html) && !/href="http/.test(html), "index.html carrega algo da internet");
});

(async () => {
for (const step of queue) await step();
console.log(`\n${passed} ok, ${failed} com falha\n`);
process.exit(failed ? 1 : 0);
})();
