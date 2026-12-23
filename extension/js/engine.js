// extension/js/engine.js — Helmet Tracker
// Roda o motor de tracking (docs/CONTRATO-MOTOR.md): spawn com lista de argumentos, sem shell.
// O motor escreve um JSON por linha no stdout; o stderr é só depuração e vai para o log.

var Engine = (function () {
    var KILL_AFTER_MS = 5000;

    // Junta pedaços do stdout em linhas completas e entrega um objeto por linha.
    function lineParser(onEvent, onBad) {
        var rest = "";
        function feed(line) {
            if (!line.trim()) return;
            var ev;
            try { ev = JSON.parse(line); } catch (e) { onBad(line); return; }
            onEvent(ev);
        }
        return {
            push: function (chunk) {
                var parts = (rest + chunk).split("\n");
                rest = parts.pop();
                parts.forEach(feed);
            },
            end: function () { var last = rest; rest = ""; feed(last); }
        };
    }

    // args: lista de argumentos do motor. Devolve { promise, cancel }.
    // A promise resolve com o evento "done" (inclusive cancelado) e rejeita nos erros.
    function run(args, onEvent) {
        var child = null, killTimer = null;
        var promise = new Promise(function (resolve, reject) {
            var command = Platform.engineCommand();
            var all = command.args.concat(args, ["--watch-stdin"]);
            Log.info("→ motor " + JSON.stringify([command.file].concat(all)));
            var t0 = Date.now(), done = null, failure = null, settled = false;
            child = require("child_process").spawn(command.file, all, {
                cwd: command.cwd, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"]
            });
            var parser = lineParser(function (ev) {
                if (ev.event === "done") done = ev;
                else if (ev.event === "error") failure = ev;
                if (ev.event !== "progress") Log.info("← motor " + JSON.stringify(ev));
                if (onEvent) onEvent(ev);
            }, function (line) { Log.warn("motor: linha que não é JSON: " + line.slice(0, 500)); });

            function finish(fn, value) {
                if (settled) return;
                settled = true;
                clearTimeout(killTimer);
                fn(value);
            }
            child.stdout.setEncoding("utf8");
            child.stderr.setEncoding("utf8");
            child.stdout.on("data", parser.push);
            child.stderr.on("data", function (t) { Log.info("motor (stderr): " + t.trim().slice(0, 2000)); });
            // o motor pode terminar antes de lermos o "cancel": não é um erro para o usuário
            child.stdin.on("error", function (e) { Log.warn("motor (stdin): " + e.message); });
            child.on("error", function (e) {
                finish(reject, new Error("Não consegui iniciar o motor: " + e.message));
            });
            child.on("close", function (code) {
                parser.end();
                Log.info("motor saiu com código " + code + " (" + (Date.now() - t0) + " ms)");
                if (failure) finish(reject, new Error(failure.message));
                else if (done) finish(resolve, done);
                else finish(reject, new Error("O motor parou sem dar resposta (código " + code + "). Veja o Log."));
            });
        });
        return {
            promise: promise,
            cancel: function () {
                if (!child || child.exitCode !== null || killTimer) return;
                child.stdin.write("cancel\n");
                killTimer = setTimeout(function () {
                    Log.warn("O motor não parou em " + KILL_AFTER_MS + " ms; encerrando o processo.");
                    child.kill();
                }, KILL_AFTER_MS);
            }
        };
    }

    return { run: run, lineParser: lineParser };
})();
