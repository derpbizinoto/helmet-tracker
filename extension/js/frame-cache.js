// extension/js/frame-cache.js — Helmet Tracker
// Carrega as imagens dos frames (f000000.jpg…) e guarda as últimas usadas.

var FrameCache = (function () {
    var LIMIT = 60;

    // urlOf(k) devolve o endereço da imagem do frame k
    function create(count, urlOf) {
        var map = new Map(); // k -> { img, promise }, do mais antigo para o mais recente

        function load(k) {
            var hit = map.get(k);
            if (hit) { map.delete(k); map.set(k, hit); return hit; }
            var entry = { img: new Image(), ready: false };
            entry.promise = new Promise(function (resolve, reject) {
                entry.img.onload = function () { entry.ready = true; resolve(entry.img); };
                entry.img.onerror = function () {
                    map.delete(k);
                    reject(new Error("Não consegui abrir a imagem do frame " + k + ". O trecho temporário foi apagado?"));
                };
            });
            entry.promise.catch(function () { /* quem pediu o frame trata; aqui é só para a pré-carga */ });
            entry.img.src = urlOf(k);
            map.set(k, entry);
            while (map.size > LIMIT) map.delete(map.keys().next().value);
            return entry;
        }

        return {
            get: function (k) { return load(k).promise; },
            isReady: function (k) { return map.has(k) && map.get(k).ready; },
            // adianta os próximos frames no sentido em que se está andando
            preload: function (k, step, n) {
                for (var i = 1; i <= n; i++) {
                    var j = k + i * step;
                    if (j >= 0 && j < count) load(j);
                }
            }
        };
    }

    return { create: create };
})();
