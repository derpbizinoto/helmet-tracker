// extension/js/bridge.js — Helmet Tracker
// Ponte ÚNICA entre o painel e o ExtendScript (jsx/host.jsx).
//
// O único canal entre os dois é o evalScript, que recebe um TEXTO de código. Para nenhum
// valor virar código por acidente, toda chamada tem sempre a mesma forma:
//     HelmetTracker.call("nome", "<argumentos em JSON, escapados como texto>")
// com o nome conferido numa lista fixa. O host responde sempre { ok, data, error }.
// Toda chamada e toda resposta vão para o log.

var Bridge = (function () {

    // Deve ser igual a VERSION em jsx/host.jsx (detecta instalação misturada).
    var CLIENT_VERSION = "1.0.0";

    var FUNCTIONS = ["ping", "inspect", "snapshot", "applyTest", "restore", "rangeInfo", "exportRange", "goTo",
        "target", "applyStart", "applyKeys", "applyFinish"];
    var LOG_LIMIT = 4000; // caracteres de cada resposta copiados no log

    var cs = typeof CSInterface === "function" ? new CSInterface() : null;

    function buildScript(name, args) {
        if (FUNCTIONS.indexOf(name) < 0) throw new Error("Função do host não permitida: " + name);
        return "HelmetTracker.call(" + ScriptString.toScriptString(name) + ", " +
            ScriptString.toScriptString(JSON.stringify(args || {})) + ")";
    }

    function clip(text) {
        text = String(text);
        return text.length > LOG_LIMIT ? text.slice(0, LOG_LIMIT) + "… (+" + (text.length - LOG_LIMIT) + " caracteres)" : text;
    }

    // Resolve com `data`; rejeita com um Error que já foi registrado no log.
    function call(name, args) {
        return new Promise(function (resolve, reject) {
            if (!cs) {
                var noHost = new Error("Fora do Premiere: o painel não encontrou o CSInterface.");
                Log.error(noHost.message);
                reject(noHost);
                return;
            }
            var script = buildScript(name, args);
            var t0 = Date.now();
            Log.info("→ host." + name + " " + clip(JSON.stringify(args || {})));
            cs.evalScript(script, function (result) {
                var ms = Date.now() - t0;
                var parsed;
                try {
                    parsed = JSON.parse(result);
                } catch (e) {
                    var bad = new Error(String(result).indexOf("EvalScript error") === 0
                        ? "O Premiere não executou o script da extensão (" + result + "). O host.jsx pode não ter carregado: feche e abra o painel."
                        : "Resposta inválida do ExtendScript: " + clip(result));
                    Log.error("← host." + name + " (" + ms + " ms) " + bad.message);
                    reject(bad);
                    return;
                }
                if (parsed && parsed.ok) {
                    Log.info("← host." + name + " ok (" + ms + " ms) " + clip(JSON.stringify(parsed.data)));
                    resolve(parsed.data);
                } else {
                    var err = new Error((parsed && parsed.error) || "Erro desconhecido no ExtendScript");
                    Log.error("← host." + name + " ERRO (" + ms + " ms) " + err.message);
                    reject(err);
                }
            });
        });
    }

    return { CLIENT_VERSION: CLIENT_VERSION, call: call, buildScript: buildScript };
})();
