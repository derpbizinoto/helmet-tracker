// extension/js/script-string.js — Helmet Tracker
// Transforma qualquer texto num literal de string seguro para o ExtendScript (evalScript).
// O JSON.stringify não escapa U+2028/U+2029, que o ExtendScript (ES3) entende como
// quebra de linha dentro da string — o resultado seria "EvalScript error.".
// Função pura: também é usada pelos testes no Node.

var ScriptString = (function () {
    var LINE_SEP = new RegExp(String.fromCharCode(0x2028), "g");
    var PARA_SEP = new RegExp(String.fromCharCode(0x2029), "g");

    function toScriptString(text) {
        return JSON.stringify(String(text))
            .replace(LINE_SEP, "\\u2028")
            .replace(PARA_SEP, "\\u2029");
    }

    return { toScriptString: toScriptString };
})();

if (typeof module !== "undefined" && module.exports) module.exports = ScriptString;
