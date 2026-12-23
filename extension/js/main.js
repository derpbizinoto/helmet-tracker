// extension/js/main.js — Helmet Tracker
// Inicialização: log na tela, botões comuns e conferência da versão do host.

(function () {
    var $ = UI.$;

    Log.onLine(function (level, text, line) {
        var el = $("log");
        el.textContent = (el.textContent ? el.textContent + "\n" : "") + line;
        if (el.textContent.length > 20000) el.textContent = el.textContent.slice(-15000);
        el.scrollTop = el.scrollHeight;
    });

    $("btnNoticeClose").onclick = function () { $("notice").hidden = true; };
    $("btnCopy").onclick = function () {
        var ta = document.createElement("textarea");
        ta.value = UI.reportText();
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand("copy");
        document.body.removeChild(ta);
        UI.setStatus(ok ? "Relatório copiado" : "Não consegui copiar");
    };
    $("btnLogs").onclick = function () {
        if (!Platform.hasNode) { UI.setStatus("Node desligado: não consigo abrir pastas"); return; }
        Platform.openFolder(Platform.dataDir);
    };

    Log.info("Painel aberto. Log em: " + (Log.file || "(sem Node)"));
    Bridge.call("ping").then(function (r) {
        UI.setStatus(r.version !== Bridge.CLIENT_VERSION
            ? "Versões diferentes: painel " + Bridge.CLIENT_VERSION + ", host " + r.version + ". Feche e abra o Premiere."
            : "v" + r.version);
    }, function () {
        UI.setStatus("O host não respondeu — veja o Log");
    });
})();
