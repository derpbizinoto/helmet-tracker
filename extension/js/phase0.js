// extension/js/phase0.js — Helmet Tracker
// Ferramentas de teste da Fase 0: Inspecionar · Aplicar teste · Restaurar (o mesmo do apply.js).

(function () {
    var $ = UI.$;

    // só aparecem na instalação de desenvolvimento
    $("devTools").hidden = !(Platform.hasNode && Platform.isDev());

    // movimento conhecido do teste (ver host.jsx > testValueAt)
    var TEST_MOTION = { dxPx: 200, dyPx: 100, scaleGain: 0.5, rotDeg: 90 };

    function radio(name) {
        var el = document.querySelector("input[name='" + name + "']:checked");
        return el ? el.value : null;
    }

    var PT_NAMES = { position: "Posição", scale: "Escala", rotation: "Rotação" };

    // ---------- ações ----------

    function inspect() {
        return Bridge.call("inspect").then(function (data) {
            UI.show(Report.inspect(data), data);
            UI.setStatus("Inspeção concluída");
        });
    }

    function apply() {
        var args = {
            frames: Number(radio("frames")),
            startAt: radio("startAt"),
            timeMode: radio("timeMode"),
            motion: TEST_MOTION,
            overwrite: false
        };
        var backupFile = null;

        return Bridge.call("snapshot").then(function (snap) {
            // Já existe backup pendente deste clipe? Então os keyframes atuais são de um teste
            // anterior: mantém o backup ORIGINAL e sobrescreve o teste sem perguntar.
            var pending = Snapshots.pendingFor(snap);
            if (pending) {
                backupFile = pending.file;
                Log.info("Backup original já existe para este clipe: " + backupFile);
                args.overwrite = true;
                return null;
            }
            backupFile = Snapshots.save(snap);
            Log.info("Backup gravado: " + backupFile);
            if (snap.keyed.length) {
                var names = snap.keyed.map(function (k) { return PT_NAMES[k]; }).join(", ");
                return UI.askConfirm("O clipe já tem keyframes em " + names + ". O teste vai APAGAR esses keyframes " +
                    "(o backup foi gravado e o botão Restaurar os devolve, mas sem garantir o easing).", "Sobrescrever").then(function (yes) {
                    if (!yes) {
                        Snapshots.markRestored(backupFile); // nada foi alterado: o backup não fica pendente
                        throw new Error("Cancelado. Nenhum keyframe foi alterado.");
                    }
                    args.overwrite = true;
                });
            }
            return null;
        }).then(function () {
            return Bridge.call("applyTest", args);
        }).then(function (r) {
            if (r.needsConfirm) throw new Error("O host pediu confirmação inesperada para: " + r.keyed.join(", "));
            UI.show(Report.apply(r, backupFile), r);
            UI.setStatus(r.problems.length ? "Aplicado, com problemas na conferência" : "Teste aplicado (" + r.frames + " frames, " + r.ms + " ms)");
        });
    }

    // ---------- inicialização ----------

    $("btnInspect").onclick = function () { UI.run("Inspecionando", inspect); };
    $("btnApply").onclick = function () { UI.run("Aplicando teste", apply); };
    $("btnRestore").onclick = function () { UI.run("Restaurando", Apply.restore); };
})();
