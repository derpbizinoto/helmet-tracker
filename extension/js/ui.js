// extension/js/ui.js — Helmet Tracker
// Partes da tela usadas por todas as fases: status, Resultado, confirmação e "ocupado".
// Regra: nenhum HTML montado com texto — só textContent.

var UI = (function () {
    var $ = function (id) { return document.getElementById(id); };
    var busy = false;
    var lastRaw = null;

    function setStatus(text) { $("status").textContent = text; }

    function show(summary, raw) {
        $("summary").textContent = summary;
        lastRaw = raw === undefined ? null : raw;
        $("raw").textContent = lastRaw === null ? "" : JSON.stringify(lastRaw, null, 2);
    }

    // Aviso no topo do painel. kind: "error" ou "warning".
    function notify(text, kind) {
        $("notice").className = "notice " + kind;
        $("noticeText").textContent = text;
        $("notice").hidden = false;
    }

    // Erro que é só o usuário desistindo: aparece no status, sem aviso.
    function cancelled(message) {
        var e = new Error(message);
        e.cancelled = true;
        return e;
    }

    function reportText() {
        return $("summary").textContent + (lastRaw === null ? "" : "\n\n" + JSON.stringify(lastRaw, null, 2));
    }

    // Botões com data-action ficam desligados enquanto algo roda.
    function setBusy(on, text) {
        busy = on;
        Array.prototype.forEach.call(document.querySelectorAll("[data-action]"), function (el) {
            el.disabled = on || el.getAttribute("data-off") === "1";
        });
        if (text) setStatus(text);
    }

    // Liga/desliga um botão respeitando o estado "ocupado".
    function enable(id, on) {
        $(id).setAttribute("data-off", on ? "0" : "1");
        $(id).disabled = busy || !on;
    }

    function run(label, fn) {
        if (busy) return Promise.resolve();
        $("notice").hidden = true;
        setBusy(true, label + "…");
        return Promise.resolve().then(fn).catch(function (err) {
            if (err.cancelled) { setStatus(err.message); return; }
            Log.error(label + ": " + err.message);
            show(label + " falhou.\n\n" + err.message, { error: err.message });
            notify(err.message, "error");
            setStatus(label + ": não deu certo");
        }).then(function () { setBusy(false); });
    }

    function askConfirm(text, yesLabel) {
        return new Promise(function (resolve) {
            $("confirmText").textContent = text;
            $("btnConfirmYes").textContent = yesLabel;
            $("confirmBar").hidden = false;
            $("confirmBar").scrollIntoView({ block: "nearest" });
            function done(answer) {
                $("confirmBar").hidden = true;
                $("btnConfirmYes").onclick = null;
                $("btnConfirmNo").onclick = null;
                resolve(answer);
            }
            $("btnConfirmYes").onclick = function () { done(true); };
            $("btnConfirmNo").onclick = function () { done(false); };
        });
    }

    return { $: $, setStatus: setStatus, notify: notify, cancelled: cancelled, show: show, reportText: reportText, enable: enable, run: run, askConfirm: askConfirm };
})();
