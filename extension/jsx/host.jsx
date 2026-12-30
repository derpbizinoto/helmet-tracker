// extension/jsx/host.jsx — Helmet Tracker
// Roda dentro do motor ExtendScript do Premiere Pro.
//
// FASE 0 — prova dos keyframes. Três funções principais, chamadas pelo painel:
//   inspect    mostra sequência, clipe selecionado, componentes, propriedades e keyframes
//   snapshot   lê o estado original de Posição/Escala/Rotação (o painel grava em arquivo)
//   applyTest  grava um movimento conhecido, um keyframe por frame
//   restore    devolve o estado guardado pelo snapshot
//
// FASE 2 — entrada do vídeo:
//   rangeInfo    confere sequência e in/out e devolve o trecho em ticks (sem arredondar o fps)
//   exportRange  exporta esse trecho com o preset do painel (exportAsMediaDirect)
//   goTo         leva o playhead a um ponto do trecho, para comparar com o frame exportado
//
// PONTE COM O PAINEL
// O motor ExtendScript é compartilhado por todas as extensões. Para nenhum nome nosso
// colidir com o de outra, tudo fica dentro de um único global, HelmetTracker. O painel só
// chama   HelmetTracker.call("nome", "<argumentos em texto JSON>")   e recebe sempre o
// texto JSON { ok, data, error }. Nenhum erro é engolido: ou vira "error", ou vai no
// relatório (campo "error" ao lado do valor que não pôde ser lido).
//
// ATENÇÃO: ExtendScript é ES3 — nada de let/const, arrow functions, JSON nativo,
// Array.indexOf, forEach, trim, Object.keys etc. Os testes (tests/run-tests.js) conferem.

var HelmetTracker = (function () {

    // Deve ser igual a Bridge.CLIENT_VERSION em js/bridge.js.
    var VERSION = "1.1.0";

    var TICKS_PER_SECOND = 254016000000; // constante fixa do Premiere [DOC]

    // Movimento (efeito fixo "Motion") — o matchName não muda com o idioma do Premiere.
    var MOTION_MATCH = /ADBE Motion$/;
    // Índices das propriedades dentro do Movimento [HIPÓTESE, validada pelo tipo do valor].
    var MOTION_INDEX = { position: 0, scale: 1, rotation: 4 };
    // Nomes exibidos conhecidos: servem só como conferência extra no relatório.
    var KNOWN_NAMES = {
        position: ["Position", "Posição", "Posicao"],
        scale: ["Scale", "Escala"],
        rotation: ["Rotation", "Rotação", "Rotacao"]
    };
    var ANCHOR_INDEX = 5;
    var UNIFORM_SCALE_INDEX = 3; // [CONFIRMADO]
    var INTERP_LINEAR = 0;       // setInterpolationTypeAtKey [DOC]
    var PROP_ORDER = ["position", "scale", "rotation"];
    var MAX_KEYS_LISTED = 1000;

    // -----------------------------------------------------------------------
    // JSON próprio (o ExtendScript do Premiere não tem o objeto JSON)
    // -----------------------------------------------------------------------
    //
    // O JSON global, quando existe, é injetado por algum painel da Adobe e some se
    // esse painel não estiver carregado. Por isso o plugin tem o seu, privado.
    // O parse é um leitor caractere a caractere (mesma ideia do json_parse.js de
    // Douglas Crockford, domínio público): não usa eval.

    var JSONX = (function () {
        var ESCAPES = { "\"": "\"", "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };

        function parse(source) {
            var text = String(source);
            var at = 0;
            var ch = " ";

            function fail(msg) {
                throw new SyntaxError("JSON inválido (" + msg + ", posição " + at + ")");
            }
            function next(expected) {
                if (expected && expected !== ch) fail("esperado '" + expected + "'");
                ch = text.charAt(at);
                at += 1;
                return ch;
            }
            function white() {
                while (ch && ch <= " ") next();
            }
            function number() {
                var str = "";
                if (ch === "-") { str = "-"; next("-"); }
                while (ch >= "0" && ch <= "9") { str += ch; next(); }
                if (ch === ".") {
                    str += ".";
                    while (next() && ch >= "0" && ch <= "9") str += ch;
                }
                if (ch === "e" || ch === "E") {
                    str += ch;
                    next();
                    if (ch === "-" || ch === "+") { str += ch; next(); }
                    while (ch >= "0" && ch <= "9") { str += ch; next(); }
                }
                var value = Number(str);
                if (str === "" || str === "-" || isNaN(value)) fail("número");
                return value;
            }
            function string() {
                var out = "";
                if (ch !== "\"") fail("string");
                while (next()) {
                    if (ch === "\"") { next(); return out; }
                    if (ch === "\\") {
                        next();
                        if (ch === "u") {
                            var code = 0;
                            for (var i = 0; i < 4; i++) {
                                var hex = parseInt(next(), 16);
                                if (isNaN(hex)) fail("escape \\u");
                                code = code * 16 + hex;
                            }
                            out += String.fromCharCode(code);
                        } else if (ESCAPES.hasOwnProperty(ch)) {
                            out += ESCAPES[ch];
                        } else {
                            fail("escape");
                        }
                    } else {
                        out += ch;
                    }
                }
                fail("string sem fim");
            }
            function word() {
                var words = { t: ["true", true], f: ["false", false], n: ["null", null] };
                var w = words[ch];
                if (!w) fail("caractere inesperado '" + ch + "'");
                for (var i = 0; i < w[0].length; i++) next(w[0].charAt(i));
                return w[1];
            }
            function array() {
                var arr = [];
                next("[");
                white();
                if (ch === "]") { next("]"); return arr; }
                while (ch) {
                    arr.push(value());
                    white();
                    if (ch === "]") { next("]"); return arr; }
                    next(",");
                    white();
                }
                fail("lista sem fim");
            }
            function object() {
                var obj = {};
                next("{");
                white();
                if (ch === "}") { next("}"); return obj; }
                while (ch) {
                    var key = string();
                    white();
                    next(":");
                    obj[key] = value();
                    white();
                    if (ch === "}") { next("}"); return obj; }
                    next(",");
                    white();
                }
                fail("objeto sem fim");
            }
            function value() {
                white();
                if (ch === "{") return object();
                if (ch === "[") return array();
                if (ch === "\"") return string();
                if (ch === "-" || (ch >= "0" && ch <= "9")) return number();
                return word();
            }

            var result = value();
            white();
            if (ch) fail("texto sobrando");
            return result;
        }

        function quote(s) {
            var out = "\"";
            for (var i = 0; i < s.length; i++) {
                var c = s.charAt(i);
                var code = s.charCodeAt(i);
                if (c === "\"") out += "\\\"";
                else if (c === "\\") out += "\\\\";
                else if (c === "\n") out += "\\n";
                else if (c === "\r") out += "\\r";
                else if (c === "\t") out += "\\t";
                else if (code < 32 || code === 0x2028 || code === 0x2029) {
                    out += "\\u" + ("0000" + code.toString(16)).slice(-4);
                } else out += c;
            }
            return out + "\"";
        }

        function stringify(v) {
            if (v === null || v === undefined) return "null";
            var t = typeof v;
            if (t === "string") return quote(v);
            if (t === "number") return isFinite(v) ? String(v) : "null";
            if (t === "boolean") return String(v);
            if (t === "function") return "null";
            var parts = [];
            if (Object.prototype.toString.call(v) === "[object Array]") {
                for (var i = 0; i < v.length; i++) parts.push(stringify(v[i]));
                return "[" + parts.join(",") + "]";
            }
            for (var k in v) {
                if (!Object.prototype.hasOwnProperty.call(v, k)) continue;
                if (v[k] === undefined || typeof v[k] === "function") continue;
                parts.push(quote(k) + ":" + stringify(v[k]));
            }
            return "{" + parts.join(",") + "}";
        }

        return { parse: parse, stringify: stringify };
    })();

    // -----------------------------------------------------------------------
    // Utilitários
    // -----------------------------------------------------------------------

    function fmt(text) {
        var args = arguments;
        return String(text).replace(/\{(\d+)\}/g, function (m, i) {
            var v = args[Number(i) + 1];
            return (v === undefined || v === null) ? m : String(v);
        });
    }

    function errText(e) {
        if (!e) return "erro desconhecido";
        var msg = e.message ? String(e.message) : String(e);
        if (e.line) msg += " (host.jsx, linha " + e.line + ")";
        return msg;
    }

    function isArray(v) {
        return Object.prototype.toString.call(v) === "[object Array]";
    }

    function contains(list, value) {
        for (var i = 0; i < list.length; i++) if (list[i] === value) return true;
        return false;
    }

    function ticksOf(timeObj) {
        return Number(timeObj.ticks);
    }

    function timeOf(ticks) {
        var t = new Time();
        t.ticks = String(Math.round(ticks));
        return t;
    }

    function seconds(ticks) {
        return Math.round(ticks / TICKS_PER_SECOND * 1000000) / 1000000;
    }

    function timeInfo(ticks) {
        return { ticks: String(ticks), seconds: seconds(ticks) };
    }

    // Copia um valor do Premiere (número, booleano, array) para algo serializável.
    function plain(v) {
        if (v === null || v === undefined) return null;
        if (isArray(v) || (typeof v === "object" && typeof v.length === "number")) {
            var out = [];
            for (var i = 0; i < v.length; i++) out.push(plain(v[i]));
            return out;
        }
        if (typeof v === "number" || typeof v === "boolean" || typeof v === "string") return v;
        return String(v);
    }

    function sameValue(a, b, tol) {
        if (isArray(a) || isArray(b)) {
            if (!isArray(a) || !isArray(b) || a.length !== b.length) return false;
            for (var i = 0; i < a.length; i++) if (!sameValue(a[i], b[i], tol)) return false;
            return true;
        }
        if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= tol;
        return a === b;
    }

    // Tempo do keyframe para um instante da sequência. Na Fase 0 o modo é escolhido no
    // painel para testar as hipóteses:
    //   media    = inPoint + (tempo na sequência − start)   [HIPÓTESE principal]
    //   clip     = tempo na sequência − start
    //   sequence = tempo na sequência
    function keyTimeTicks(edges, seqTicks, mode) {
        if (mode === "media") return edges.inPoint + (seqTicks - edges.start);
        if (mode === "clip") return seqTicks - edges.start;
        if (mode === "sequence") return seqTicks;
        throw new Error(fmt("Modo de tempo desconhecido: {0}", mode));
    }

    // Movimento de teste, conhecido e fácil de conferir a olho: do frame 0 ao último,
    // anda dx/dy pixels, cresce scaleGain (0.5 = +50%) e gira rotDeg graus, tudo linear.
    function testValueAt(base, motion, u, normalized, seqW, seqH) {
        var dx = normalized ? motion.dxPx / seqW : motion.dxPx;
        var dy = normalized ? motion.dyPx / seqH : motion.dyPx;
        return {
            position: [base.position[0] + dx * u, base.position[1] + dy * u],
            scale: base.scale * (1 + motion.scaleGain * u),
            rotation: base.rotation + motion.rotDeg * u
        };
    }

    // Hipótese: Posição normalizada (0 a 1) quando os dois números são pequenos.
    function looksNormalized(pos) {
        return Math.abs(pos[0]) <= 4 && Math.abs(pos[1]) <= 4;
    }

    // -----------------------------------------------------------------------
    // Sequência, seleção e Movimento
    // -----------------------------------------------------------------------

    function activeSequence() {
        var seq = app.project.activeSequence;
        if (!seq) throw new Error("Nenhuma sequência ativa. Abra uma timeline no Premiere.");
        return seq;
    }

    function frameTicksOf(seq) {
        var f = Number(seq.timebase);
        if (!(f > 0)) throw new Error(fmt("timebase inválido na sequência: {0}", seq.timebase));
        return f;
    }

    function edgesOf(item) {
        return {
            start: ticksOf(item.start), end: ticksOf(item.end),
            inPoint: ticksOf(item.inPoint), outPoint: ticksOf(item.outPoint)
        };
    }

    function isVideoItem(item) {
        try { if (String(item.mediaType) === "Video") return true; } catch (e) { /* tenta o type */ }
        try { return Number(item.type) === 1; } catch (e2) { return false; }
    }

    function selectedVideoItem(seq) {
        var sel = seq.getSelection();
        var found = [];
        for (var i = 0; i < sel.length; i++) if (isVideoItem(sel[i])) found.push(sel[i]);
        if (found.length === 0) {
            throw new Error("Selecione UM clipe de vídeo, imagem, texto ou MOGRT na timeline.");
        }
        if (found.length > 1) {
            throw new Error(fmt("Há {0} clipes de vídeo selecionados. Selecione só um.", found.length));
        }
        return found[0];
    }

    // Onde o clipe está: track e posição na track. Usado para reencontrar o clipe no Restaurar.
    function locate(seq, item) {
        var id = "";
        try { id = String(item.nodeId); } catch (e) { id = ""; }
        var start = ticksOf(item.start);
        for (var t = 0; t < seq.videoTracks.numTracks; t++) {
            var clips = seq.videoTracks[t].clips;
            for (var c = 0; c < clips.numItems; c++) {
                var other = clips[c];
                var sameId = false;
                try { sameId = id !== "" && String(other.nodeId) === id; } catch (e2) { sameId = false; }
                if (sameId || (ticksOf(other.start) === start && String(other.name) === String(item.name))) {
                    return { track: t, index: c };
                }
            }
        }
        return { track: -1, index: -1 };
    }

    function findMotion(item) {
        var comps = item.components;
        for (var c = 0; c < comps.numItems; c++) {
            if (MOTION_MATCH.test(String(comps[c].matchName))) return { component: comps[c], index: c };
        }
        throw new Error("Este clipe não tem o efeito Movimento (Motion). Ele não pode receber o tracking.");
    }

    // Valor atual de uma propriedade num tempo de keyframe (getValue só vale sem keyframes [DOC]).
    function valueAt(prop, keyTicks) {
        if (prop.isTimeVarying()) return plain(prop.getValueAtTime(timeOf(keyTicks)));
        return plain(prop.getValue());
    }

    // Posição/Escala/Rotação do Movimento, conferidas pelo tipo do valor.
    function motionProps(item, sampleKeyTicks) {
        var motion = findMotion(item);
        var props = motion.component.properties;
        var out = { componentIndex: motion.index, props: {}, names: {} };
        for (var i = 0; i < PROP_ORDER.length; i++) {
            var key = PROP_ORDER[i];
            var idx = MOTION_INDEX[key];
            if (idx >= props.numItems) {
                throw new Error(fmt("O Movimento tem só {0} propriedades; esperava a de índice {1} ({2}).", props.numItems, idx, key));
            }
            var p = props[idx];
            var v = valueAt(p, sampleKeyTicks);
            var okType = key === "position" ? (isArray(v) && v.length >= 2) : (typeof v === "number");
            if (!okType) {
                throw new Error(fmt("A propriedade {0} do Movimento (\"{1}\") não tem o tipo esperado para {2}: {3}",
                    idx, p.displayName, key, JSONX.stringify(v)));
            }
            out.props[key] = p;
            out.names[key] = { index: idx, displayName: String(p.displayName), knownName: contains(KNOWN_NAMES[key], String(p.displayName)) };
        }
        return out;
    }

    function keysOf(prop) {
        var keys = prop.getKeys();
        if (!keys) return [];
        var out = [];
        for (var k = 0; k < keys.length; k++) out.push(ticksOf(keys[k]));
        return out;
    }

    // Ao ligar a animação (cronômetro), o Premiere pode criar sozinho um keyframe no
    // playhead [HIPÓTESE]. Remove todo keyframe que não esteja na lista esperada e
    // devolve quantos removeu (o número vai no relatório: é uma descoberta).
    function removeExtraKeys(prop, expected) {
        var want = {};
        for (var i = 0; i < expected.length; i++) want["t" + String(expected[i])] = true;
        var keys = keysOf(prop);
        var removed = 0;
        for (var k = 0; k < keys.length; k++) {
            if (!want.hasOwnProperty("t" + String(keys[k]))) {
                prop.removeKey(timeOf(keys[k]));
                removed++;
            }
        }
        return removed;
    }

    function displayFormatTimecode(seq, ticks) {
        try {
            var frame = new Time();
            frame.ticks = String(seq.timebase);
            return String(timeOf(ticks).getFormatted(frame, seq.videoDisplayFormat));
        } catch (e) {
            return "(timecode indisponível: " + errText(e) + ")";
        }
    }

    // -----------------------------------------------------------------------
    // API chamada pelo painel
    // -----------------------------------------------------------------------

    var api = {};

    api.ping = function () {
        return { version: VERSION };
    };

    function sequenceInfo(seq) {
        var info = {
            name: String(seq.name),
            sequenceID: String(seq.sequenceID),
            width: Number(seq.frameSizeHorizontal),
            height: Number(seq.frameSizeVertical),
            timebase: String(seq.timebase),
            fps: TICKS_PER_SECOND / Number(seq.timebase),
            zeroPoint: String(seq.zeroPoint),
            end: String(seq.end),
            videoDisplayFormat: seq.videoDisplayFormat
        };
        try { info.pixelAspectRatio = String(seq.getSettings().videoPixelAspectRatio); }
        catch (e) { info.pixelAspectRatioError = errText(e); }
        try {
            var pp = ticksOf(seq.getPlayerPosition());
            info.playhead = timeInfo(pp);
            info.playhead.timecode = displayFormatTimecode(seq, pp);
            info.playhead.frame = Math.round(pp / Number(seq.timebase));
        } catch (e2) { info.playheadError = errText(e2); }
        try {
            // [CONFIRMADO] sem in/out marcado, o Premiere devolve -400000 s nos dois.
            var inT = ticksOf(seq.getInPointAsTime()), outT = ticksOf(seq.getOutPointAsTime());
            info.inPoint = timeInfo(inT);
            info.outPoint = timeInfo(outT);
            info.inOutSet = inT >= 0 && outT > inT;
        } catch (e3) { info.inOutError = errText(e3); }
        return info;
    }

    function describeParam(p, index) {
        var out = { index: index };
        try { out.displayName = String(p.displayName); } catch (e) { out.displayNameError = errText(e); }
        try { out.keyframesSupported = !!p.areKeyframesSupported(); } catch (e1) { out.keyframesSupportedError = errText(e1); }
        try { out.timeVarying = !!p.isTimeVarying(); } catch (e2) { out.timeVaryingError = errText(e2); }
        if (out.timeVarying) {
            try {
                var keys = keysOf(p);
                out.keyCount = keys.length;
                out.keys = [];
                for (var k = 0; k < keys.length && k < MAX_KEYS_LISTED; k++) {
                    var entry = timeInfo(keys[k]);
                    try { entry.value = plain(p.getValueAtKey(timeOf(keys[k]))); } catch (e3) { entry.valueError = errText(e3); }
                    out.keys.push(entry);
                }
                if (keys.length > MAX_KEYS_LISTED) out.keysTruncated = true;
            } catch (e4) { out.keysError = errText(e4); }
        } else {
            try { out.value = plain(p.getValue()); } catch (e5) { out.valueError = errText(e5); }
        }
        return out;
    }

    function describeItem(seq, item) {
        var d = { name: String(item.name) };
        var fields = ["mediaType", "type", "nodeId"];
        for (var f = 0; f < fields.length; f++) {
            try { d[fields[f]] = plain(item[fields[f]]); } catch (e) { d[fields[f] + "Error"] = errText(e); }
        }
        // [CONFIRMADO] getMatchName() está na documentação mas não existe no Premiere 26.5:
        // usa o atributo matchName.
        try { d.matchName = String(item.matchName); } catch (e0) { d.matchNameError = errText(e0); }
        var e = edgesOf(item);
        d.start = timeInfo(e.start); d.start.timecode = displayFormatTimecode(seq, e.start);
        d.end = timeInfo(e.end); d.end.timecode = displayFormatTimecode(seq, e.end);
        d.inPoint = timeInfo(e.inPoint);
        d.outPoint = timeInfo(e.outPoint);
        d.durationFrames = Math.round((e.end - e.start) / Number(seq.timebase));
        try { d.speed = Number(item.getSpeed()); } catch (e1) { d.speedError = errText(e1); }
        try { d.reversed = !!item.isSpeedReversed(); } catch (e2) { d.reversedError = errText(e2); }
        try { d.adjustmentLayer = !!item.isAdjustmentLayer(); } catch (e3) { d.adjustmentLayerError = errText(e3); }
        var where = locate(seq, item);
        d.track = where.track >= 0 ? "V" + (where.track + 1) : "?";
        try {
            var pi = item.projectItem;
            // [CONFIRMADO] textos e MOGRTs da timeline não têm item no projeto (projectItem = null).
            if (!pi) throw new Error("sem item no projeto (gráfico criado na timeline)");
            d.projectItem = { name: String(pi.name), type: plain(pi.type) };
            try { d.projectItem.mediaPath = String(pi.getMediaPath()); } catch (e4) { d.projectItem.mediaPathError = errText(e4); }
        } catch (e5) { d.projectItemError = errText(e5); }

        // Tempo da mídia no playhead, nas três hipóteses (ajuda a ler os keyframes).
        try {
            var pp = ticksOf(seq.getPlayerPosition());
            d.playheadInsideClip = pp >= e.start && pp < e.end;
            d.playheadAsKeyTime = {
                media: timeInfo(keyTimeTicks(e, pp, "media")),
                clip: timeInfo(keyTimeTicks(e, pp, "clip")),
                sequence: timeInfo(pp)
            };
        } catch (e6) { d.playheadAsKeyTimeError = errText(e6); }

        d.components = [];
        var comps = item.components;
        for (var c = 0; c < comps.numItems; c++) {
            var comp = comps[c];
            var cd = { index: c };
            try { cd.displayName = String(comp.displayName); } catch (e7) { cd.displayNameError = errText(e7); }
            try { cd.matchName = String(comp.matchName); } catch (e8) { cd.matchNameError = errText(e8); }
            cd.isMotion = MOTION_MATCH.test(String(cd.matchName));
            cd.properties = [];
            try {
                for (var p = 0; p < comp.properties.numItems; p++) cd.properties.push(describeParam(comp.properties[p], p));
            } catch (e9) { cd.propertiesError = errText(e9); }
            d.components.push(cd);
        }
        try {
            var mp = motionProps(item, e.inPoint);
            d.motionCheck = { ok: true, names: mp.names };
        } catch (e10) { d.motionCheck = { ok: false, error: errText(e10) }; }
        return d;
    }

    api.inspect = function () {
        var seq = activeSequence();
        var out = { host: { version: VERSION }, sequence: sequenceInfo(seq), selection: [] };
        var sel = seq.getSelection();
        for (var i = 0; i < sel.length; i++) {
            if (isVideoItem(sel[i])) out.selection.push(describeItem(seq, sel[i]));
            else out.selection.push({ name: String(sel[i].name), mediaType: "Audio", skipped: true });
        }
        return out;
    };

    function propState(prop) {
        var st = { varying: !!prop.isTimeVarying() };
        if (st.varying) {
            var keys = keysOf(prop);
            st.keys = [];
            for (var k = 0; k < keys.length; k++) {
                st.keys.push({ ticks: String(keys[k]), value: plain(prop.getValueAtKey(timeOf(keys[k]))) });
            }
        } else {
            st.value = plain(prop.getValue());
        }
        return st;
    }

    function clipIdentity(seq, item) {
        var where = locate(seq, item);
        var id = "";
        try { id = String(item.nodeId); } catch (e) { id = ""; }
        return {
            nodeId: id, name: String(item.name), track: where.track, index: where.index,
            start: String(ticksOf(item.start)), inPoint: String(ticksOf(item.inPoint))
        };
    }

    // Estado original de Posição/Escala/Rotação do clipe selecionado.
    api.snapshot = function () {
        var seq = activeSequence();
        var item = selectedVideoItem(seq);
        var mp = motionProps(item, ticksOf(item.inPoint));
        var snap = {
            kind: "helmet-tracker-phase0-snapshot",
            hostVersion: VERSION,
            sequenceID: String(seq.sequenceID),
            sequenceName: String(seq.name),
            clip: clipIdentity(seq, item),
            props: {},
            keyed: []
        };
        for (var i = 0; i < PROP_ORDER.length; i++) {
            var key = PROP_ORDER[i];
            snap.props[key] = propState(mp.props[key]);
            if (snap.props[key].varying) snap.keyed.push(key);
        }
        return snap;
    };

    // args: { frames, timeMode, startAt: "playhead"|"clipStart", overwrite, motion: {dxPx, dyPx, scaleGain, rotDeg} }
    api.applyTest = function (args) {
        var seq = activeSequence();
        var item = selectedVideoItem(seq);
        var speed = 1, reversed = false;
        try { speed = Number(item.getSpeed()); reversed = !!item.isSpeedReversed(); } catch (e) { /* sem info de velocidade: segue */ }
        if (Math.abs(speed - 1) > 0.0001 || reversed) {
            throw new Error(fmt("O clipe está com velocidade {0}%{1}. A Fase 0 só testa clipes a 100%.",
                Math.round(speed * 100), reversed ? " invertida" : ""));
        }
        var mode = String(args.timeMode || "media");
        var frame = frameTicksOf(seq);
        var e = edgesOf(item);

        var startSeq = e.start;
        if (args.startAt === "playhead") {
            var pp = ticksOf(seq.getPlayerPosition());
            if (pp < e.start || pp >= e.end) throw new Error("O playhead está fora do clipe selecionado. Coloque o playhead sobre o clipe ou escolha \"Início do clipe\".");
            startSeq = pp;
        }
        var available = Math.floor((e.end - startSeq) / frame + 0.0001);
        var n = Math.min(Math.max(2, Math.floor(Number(args.frames) || 30)), available);
        if (n < 2) throw new Error("O clipe é curto demais a partir desse ponto (menos de 2 frames).");

        var mp = motionProps(item, keyTimeTicks(e, startSeq, mode));
        var keyed = [];
        for (var i = 0; i < PROP_ORDER.length; i++) if (mp.props[PROP_ORDER[i]].isTimeVarying()) keyed.push(PROP_ORDER[i]);
        if (keyed.length && !args.overwrite) {
            return { needsConfirm: true, keyed: keyed };
        }

        var startKey = keyTimeTicks(e, startSeq, mode);
        var base = {
            position: valueAt(mp.props.position, startKey),
            scale: valueAt(mp.props.scale, startKey),
            rotation: valueAt(mp.props.rotation, startKey)
        };
        var normalized = looksNormalized(base.position);
        var seqW = Number(seq.frameSizeHorizontal), seqH = Number(seq.frameSizeVertical);
        var motion = args.motion || {};
        motion = {
            dxPx: Number(motion.dxPx) || 0, dyPx: Number(motion.dyPx) || 0,
            scaleGain: Number(motion.scaleGain) || 0, rotDeg: Number(motion.rotDeg) || 0
        };

        // limpa os keyframes antigos (o backup já foi gravado pelo painel) e volta ao valor-base
        var t0 = new Date().getTime();
        for (var c = 0; c < PROP_ORDER.length; c++) {
            var prop = mp.props[PROP_ORDER[c]];
            if (prop.isTimeVarying()) prop.setTimeVarying(false);
            prop.setValue(base[PROP_ORDER[c]], 0);
            prop.setTimeVarying(true);
        }

        var first = null, last = null, expectedKeys = [];
        for (var f = 0; f < n; f++) {
            var seqT = startSeq + f * frame;
            var kt = keyTimeTicks(e, seqT, mode);
            var v = testValueAt(base, motion, f / (n - 1), normalized, seqW, seqH);
            var isLast = f === n - 1;
            for (var p = 0; p < PROP_ORDER.length; p++) {
                var pr = mp.props[PROP_ORDER[p]];
                var t = timeOf(kt);
                pr.addKey(t);
                // só o último keyframe pede para o Premiere redesenhar a interface
                pr.setValueAtKey(t, v[PROP_ORDER[p]], (isLast && p === PROP_ORDER.length - 1) ? 1 : 0);
            }
            expectedKeys.push(kt);
            if (f === 0) first = { seq: seqT, key: kt, value: v };
            if (isLast) last = { seq: seqT, key: kt, value: v };
        }
        var ms = new Date().getTime() - t0;
        var extraKeysRemoved = {};
        for (var x = 0; x < PROP_ORDER.length; x++) {
            extraKeysRemoved[PROP_ORDER[x]] = removeExtraKeys(mp.props[PROP_ORDER[x]], expectedKeys);
        }

        // confere lendo de volta
        var readback = {};
        var problems = [];
        for (var r = 0; r < PROP_ORDER.length; r++) {
            var name = PROP_ORDER[r];
            var pr2 = mp.props[name];
            var count = keysOf(pr2).length;
            var vFirst = plain(pr2.getValueAtKey(timeOf(first.key)));
            var vLast = plain(pr2.getValueAtKey(timeOf(last.key)));
            readback[name] = { keyCount: count, first: vFirst, last: vLast };
            if (count !== n) problems.push(fmt("{0}: {1} keyframes (esperado {2})", name, count, n));
            if (!sameValue(vFirst, first.value[name], 1e-6) || !sameValue(vLast, last.value[name], 1e-6)) {
                problems.push(fmt("{0}: valor lido de volta diferente do gravado", name));
            }
        }

        return {
            frames: n,
            requestedFrames: Number(args.frames),
            timeMode: mode,
            normalizedPosition: normalized,
            base: base,
            motion: motion,
            first: { seq: timeInfo(first.seq), timecode: displayFormatTimecode(seq, first.seq), key: timeInfo(first.key), value: first.value },
            last: { seq: timeInfo(last.seq), timecode: displayFormatTimecode(seq, last.seq), key: timeInfo(last.key), value: last.value },
            ms: ms,
            msPerFrame: Math.round(ms / n * 100) / 100,
            extraKeysRemoved: extraKeysRemoved,
            readback: readback,
            problems: problems
        };
    };

    function findSequence(id) {
        var seqs = app.project.sequences;
        for (var i = 0; i < seqs.numSequences; i++) if (String(seqs[i].sequenceID) === id) return seqs[i];
        return null;
    }

    function findClip(seq, ident) {
        var t, c, clips;
        if (ident.nodeId) {
            for (t = 0; t < seq.videoTracks.numTracks; t++) {
                clips = seq.videoTracks[t].clips;
                for (c = 0; c < clips.numItems; c++) {
                    var id = "";
                    try { id = String(clips[c].nodeId); } catch (e) { id = ""; }
                    if (id === ident.nodeId) return clips[c];
                }
            }
        }
        // sem nodeId: mesma track, mesmo começo e mesmo nome
        if (ident.track >= 0 && ident.track < seq.videoTracks.numTracks) {
            clips = seq.videoTracks[ident.track].clips;
            for (c = 0; c < clips.numItems; c++) {
                if (String(ticksOf(clips[c].start)) === ident.start && String(clips[c].name) === ident.name) return clips[c];
            }
        }
        return null;
    }

    // args: { snapshot } — o objeto devolvido por snapshot()
    api.restore = function (args) {
        var snap = args.snapshot;
        if (!snap || snap.kind !== "helmet-tracker-phase0-snapshot") throw new Error("Backup inválido.");
        var seq = findSequence(snap.sequenceID);
        if (!seq) throw new Error(fmt("A sequência \"{0}\" do backup não existe mais neste projeto.", snap.sequenceName));
        var item = findClip(seq, snap.clip);
        if (!item) throw new Error(fmt("Não encontrei o clipe \"{0}\" na sequência \"{1}\". Ele foi apagado ou movido?", snap.clip.name, snap.sequenceName));

        var mp = motionProps(item, ticksOf(item.inPoint));
        var report = {};
        var problems = [];
        for (var i = 0; i < PROP_ORDER.length; i++) {
            var key = PROP_ORDER[i];
            var prop = mp.props[key];
            var st = snap.props[key];
            if (prop.isTimeVarying()) prop.setTimeVarying(false);
            if (!st.varying) {
                prop.setValue(st.value, 1);
            } else {
                // valor estático = o do 1º keyframe, para o caso de a lista vir vazia
                if (st.keys.length) prop.setValue(st.keys[0].value, 0);
                prop.setTimeVarying(true);
                var wanted = [];
                for (var k = 0; k < st.keys.length; k++) {
                    var t = timeOf(Number(st.keys[k].ticks));
                    prop.addKey(t);
                    prop.setValueAtKey(t, st.keys[k].value, k === st.keys.length - 1 ? 1 : 0);
                    wanted.push(Number(st.keys[k].ticks));
                }
                removeExtraKeys(prop, wanted);
            }
            // confere
            var now = propState(prop);
            report[key] = { varying: now.varying, keyCount: now.keys ? now.keys.length : 0 };
            if (now.varying !== st.varying) problems.push(fmt("{0}: animação {1} (esperado {2})", key, now.varying, st.varying));
            else if (!st.varying && !sameValue(now.value, st.value, 1e-6)) problems.push(fmt("{0}: valor {1} (esperado {2})", key, JSONX.stringify(now.value), JSONX.stringify(st.value)));
            else if (st.varying) {
                if (now.keys.length !== st.keys.length) problems.push(fmt("{0}: {1} keyframes (esperado {2})", key, now.keys.length, st.keys.length));
                else {
                    for (var q = 0; q < st.keys.length; q++) {
                        if (now.keys[q].ticks !== st.keys[q].ticks || !sameValue(now.keys[q].value, st.keys[q].value, 1e-6)) {
                            problems.push(fmt("{0}: keyframe {1} diferente do original", key, q + 1));
                            break;
                        }
                    }
                }
            }
        }
        return {
            clip: snap.clip.name,
            sequence: snap.sequenceName,
            restored: report,
            problems: problems,
            note: snap.keyed.length ? "A API não lê o tipo de interpolação: keyframes restaurados podem perder easing/Bezier." : ""
        };
    };

    // -----------------------------------------------------------------------
    // Fase 2 — exportar o trecho in/out
    // -----------------------------------------------------------------------

    var WORK_AREA_IN_TO_OUT = 1; // exportAsMediaDirect [DOC]: 0 tudo, 1 in/out, 2 work area

    function readRange(seq) {
        var tb = frameTicksOf(seq);
        var inT = ticksOf(seq.getInPointAsTime()), outT = ticksOf(seq.getOutPointAsTime());
        if (!(inT >= 0) || !(outT > inT)) {
            throw new Error("Marque o trecho na timeline antes: tecla I no começo e tecla O no fim.");
        }
        return { inTicks: inT, outTicks: outT, timebase: tb };
    }

    // Clipes selecionados que aparecem por cima do vídeo dentro do trecho (o provável gráfico
    // que vai receber o movimento): se forem exportados junto, atrapalham o tracking.
    function visibleOverlays(seq, range) {
        var names = [];
        var sel = seq.getSelection();
        for (var i = 0; i < sel.length; i++) {
            var item = sel[i];
            if (!isVideoItem(item) || item.disabled === true) continue;
            if (ticksOf(item.end) <= range.inTicks || ticksOf(item.start) >= range.outTicks) continue;
            var where = locate(seq, item);
            if (where.track < 1) continue; // V1 é a base: não está por cima de nada
            if (seq.videoTracks[where.track].isMuted()) continue;
            names.push(String(item.name));
        }
        return names;
    }

    api.rangeInfo = function () {
        var seq = activeSequence();
        var range = readRange(seq);
        var info = {
            sequence: sequenceInfo(seq),
            sequenceID: String(seq.sequenceID),
            sequenceName: String(seq.name),
            width: Number(seq.frameSizeHorizontal),
            height: Number(seq.frameSizeVertical),
            ticksPerSecond: String(TICKS_PER_SECOND),
            timebase: String(seq.timebase),
            inTicks: String(range.inTicks),
            outTicks: String(range.outTicks),
            // [CONFIRMADO] o out é exclusivo: apertar O no frame N guarda o começo de N, e o último
            // frame exportado é N − 1
            frames: Math.round((range.outTicks - range.inTicks) / range.timebase),
            inTimecode: displayFormatTimecode(seq, range.inTicks),
            outTimecode: displayFormatTimecode(seq, range.outTicks),
            lastTimecode: displayFormatTimecode(seq, range.outTicks - range.timebase),
            warnings: []
        };
        var off = range.inTicks % range.timebase;
        if (off > range.timebase / 1000 && off < range.timebase * 0.999) {
            info.warnings.push("O in não está alinhado a um frame da sequência.");
        }
        try { info.visibleOverlays = visibleOverlays(seq, range); }
        catch (e) {
            info.visibleOverlays = [];
            info.warnings.push("Não consegui conferir se o gráfico está oculto: " + errText(e));
        }
        return info;
    };

    // Tamanho da mídia, em pixels quadrados: { w, h }. [HIPÓTESE] vem da coluna "Video Info" do projeto,
    // como "3840 x 2160 (1.0)". Sem ela, devolve { error } e o painel usa o quadro da sequência.
    function mediaSize(item) {
        try {
            var xml = String(item.projectItem.getProjectMetadata());
            var m = /Column\.Intrinsic\.VideoInfo>\s*(\d+)\s*x\s*(\d+)\s*(?:\(\s*(\d+(?:[.,]\d+)?))?/.exec(xml);
            if (!m) return { error: "o projeto não informa o tamanho da mídia" };
            var aspect = m[3] ? Number(m[3].replace(",", ".")) : 1;
            return { w: Number(m[1]) * (aspect || 1), h: Number(m[2]) };
        } catch (e) {
            return { error: errText(e) };
        }
    }

    // Todos os clipes de vídeo do trecho, com o Movimento que tinham na exportação: o tracking é medido
    // na imagem exportada, e o Centralizar alvo precisa saber como ela foi montada.
    function videosIn(seq, range) {
        var out = [];
        for (var t = 0; t < seq.videoTracks.numTracks; t++) {
            var clips = seq.videoTracks[t].clips;
            for (var c = 0; c < clips.numItems; c++) {
                var item = clips[c], e = edgesOf(item);
                if (e.end <= range.inTicks || e.start >= range.outTicks) continue;
                var v = {
                    name: String(item.name), track: t, start: String(e.start), end: String(e.end), inPoint: String(e.inPoint),
                    hidden: item.disabled === true || !!seq.videoTracks[t].isMuted(), graphic: !item.projectItem
                };
                out.push(v);
                if (v.graphic) continue;
                try {
                    var mp = motionProps(item, e.inPoint);
                    v.keyed = !!(mp.props.position.isTimeVarying() || mp.props.scale.isTimeVarying() || mp.props.rotation.isTimeVarying());
                    v.position = valueAt(mp.props.position, e.inPoint);
                    v.scale = valueAt(mp.props.scale, e.inPoint);
                    v.rotation = valueAt(mp.props.rotation, e.inPoint);
                    v.anchor = valueAt(findMotion(item).component.properties[ANCHOR_INDEX], e.inPoint);
                    v.size = mediaSize(item);
                } catch (err) {
                    v.error = errText(err);
                }
            }
        }
        return out;
    }

    // args: { sequenceID, inTicks, outTicks, outputPath, presetPath }
    api.exportRange = function (args) {
        var seq = activeSequence();
        if (String(seq.sequenceID) !== args.sequenceID) throw new Error("A sequência ativa mudou. Clique em Carregar trecho de novo.");
        var range = readRange(seq);
        if (String(range.inTicks) !== args.inTicks || String(range.outTicks) !== args.outTicks) {
            throw new Error("O in/out mudou. Clique em Carregar trecho de novo.");
        }
        var videos = videosIn(seq, range);
        var t0 = new Date().getTime();
        var raw = seq.exportAsMediaDirect(args.outputPath, args.presetPath, WORK_AREA_IN_TO_OUT);
        if (raw === false || (typeof raw === "string" && /^\s*error/i.test(raw))) {
            throw new Error(fmt("O Premiere não exportou o trecho. Retorno: {0}", String(raw)));
        }
        // o painel confere o arquivo no disco: o retorno desta função não é garantia
        return { raw: String(raw), rawType: typeof raw, ms: new Date().getTime() - t0, videos: videos };
    };

    // args: { sequenceID, ticks }
    api.goTo = function (args) {
        var seq = activeSequence();
        if (String(seq.sequenceID) !== args.sequenceID) throw new Error("Abra a sequência de onde o trecho foi exportado.");
        seq.setPlayerPosition(String(args.ticks));
        var now = ticksOf(seq.getPlayerPosition());
        var out = timeInfo(now);
        out.timecode = displayFormatTimecode(seq, now);
        out.exact = String(now) === String(args.ticks);
        return out;
    };

    // -----------------------------------------------------------------------
    // Fase 4 — aplicar o movimento
    //
    // O painel faz as contas e grava em partes, para mostrar o progresso e não travar o Premiere:
    //   target() → applyStart() → applyKeys() várias vezes → applyFinish()
    // O backup (snapshot) é gravado em arquivo pelo painel antes do applyStart.
    // -----------------------------------------------------------------------

    var applying = null; // { sequenceID, clip, expected: { position: [ticks], … } }

    // O clipe selecionado, pronto para receber o movimento, e seus valores no playhead
    // (ou no começo do clipe, se o playhead estiver fora dele).
    api.target = function () {
        var seq = activeSequence();
        var item = selectedVideoItem(seq);
        var speed = Number(item.getSpeed());
        if (Math.abs(speed - 1) > 0.0001 || item.isSpeedReversed()) {
            throw new Error(fmt("O clipe \"{0}\" está com a velocidade alterada. Use um clipe a 100% (ou coloque-o dentro de um Nest).", item.name));
        }
        var e = edgesOf(item);
        var pp = ticksOf(seq.getPlayerPosition());
        var inside = pp >= e.start && pp < e.end;
        var out = {
            snapshot: api.snapshot(),
            sequence: sequenceInfo(seq),
            name: String(item.name),
            disabled: item.disabled === true,
            start: String(e.start), end: String(e.end), inPoint: String(e.inPoint),
            playhead: String(pp), playheadInside: inside
        };
        var kt = keyTimeTicks(e, inside ? pp : e.start, "media");
        var mp = motionProps(item, kt);
        out.values = {
            position: valueAt(mp.props.position, kt),
            scale: valueAt(mp.props.scale, kt),
            rotation: valueAt(mp.props.rotation, kt)
        };
        var uniform = findMotion(item).component.properties[UNIFORM_SCALE_INDEX];
        out.uniformScale = valueAt(uniform, kt);
        return out;
    };

    function applyingItem() {
        if (!applying) throw new Error("A aplicação não foi iniciada. Clique em Aplicar de novo.");
        var seq = findSequence(applying.sequenceID);
        var item = seq ? findClip(seq, applying.clip) : null;
        if (!item) throw new Error("O clipe sumiu da timeline durante a aplicação.");
        var e = edgesOf(item);
        if (String(e.start) !== applying.clip.start || String(e.inPoint) !== applying.clip.inPoint) {
            throw new Error("O clipe foi movido ou cortado durante a aplicação.");
        }
        return { seq: seq, item: item, props: motionProps(item, e.inPoint).props };
    }

    // args: { sequenceID, clip (identidade do snapshot), values: { position, scale, rotation },
    //         animate: ["position", …], fix: ["scale", …] }
    // animate: apaga os keyframes e liga a animação · fix: apaga os keyframes e deixa o valor parado
    api.applyStart = function (args) {
        applying = { sequenceID: args.sequenceID, clip: args.clip, expected: {}, fixed: [] };
        var target = applyingItem();
        var i, key, prop;
        for (i = 0; i < PROP_ORDER.length; i++) {
            key = PROP_ORDER[i];
            prop = target.props[key];
            var animate = contains(args.animate, key);
            if (!animate && !contains(args.fix, key)) continue;
            if (prop.isTimeVarying()) prop.setTimeVarying(false);
            prop.setValue(args.values[key], 0);
            if (!animate) { applying.fixed.push(key); continue; }
            prop.setTimeVarying(true);
            applying.expected[key] = [];
        }
        return { clip: String(target.item.name) };
    };

    // args: { keys: { position: [[ticks da mídia, [x, y]], …], scale: [[ticks, número], …], … } }
    api.applyKeys = function (args) {
        var target = applyingItem();
        var t0 = new Date().getTime(), n = 0;
        for (var i = 0; i < PROP_ORDER.length; i++) {
            var key = PROP_ORDER[i], list = args.keys[key];
            if (!list) continue;
            if (!applying.expected[key]) throw new Error(fmt("A animação de {0} não foi ligada.", key));
            var prop = target.props[key];
            for (var k = 0; k < list.length; k++) {
                var t = timeOf(Number(list[k][0]));
                prop.addKey(t);
                prop.setValueAtKey(t, list[k][1], 0);
                // sem isto, o Premiere pode curvar o caminho da Posição entre keyframes distantes
                prop.setInterpolationTypeAtKey(t, INTERP_LINEAR, false);
                applying.expected[key].push(Number(list[k][0]));
                n++;
            }
        }
        return { keys: n, ms: new Date().getTime() - t0 };
    };

    // Remove keyframes a mais, atualiza a tela e lê valores de volta para o painel conferir.
    // args: { samples: [{ prop, ticks }] } — tempos da mídia, em qualquer ponto (até entre keyframes)
    api.applyFinish = function (args) {
        var target = applyingItem();
        var out = { shape: {}, expected: {}, fixed: {}, extraKeysRemoved: 0, samples: [] };
        for (var i = 0; i < PROP_ORDER.length; i++) {
            var key = PROP_ORDER[i], list = applying.expected[key];
            if (!list) continue;
            var prop = target.props[key];
            out.extraKeysRemoved += removeExtraKeys(prop, list);
            var last = timeOf(list[list.length - 1]);
            prop.setValueAtKey(last, plain(prop.getValueAtKey(last)), 1); // redesenha a interface
            var now = keysOf(prop);
            out.shape[key] = { count: now.length, first: String(now[0]), last: String(now[now.length - 1]) };
            out.expected[key] = list.length;
        }
        for (var x = 0; x < applying.fixed.length; x++) {
            out.fixed[applying.fixed[x]] = plain(target.props[applying.fixed[x]].getValue());
        }
        for (var s = 0; s < args.samples.length; s++) {
            var q = args.samples[s];
            out.samples.push(plain(target.props[q.prop].getValueAtTime(timeOf(Number(q.ticks)))));
        }
        applying = null;
        return out;
    };

    // -----------------------------------------------------------------------
    // Entrada única
    // -----------------------------------------------------------------------

    function result(ok, data, error) {
        var out = { ok: ok };
        if (data !== undefined) out.data = data;
        if (error !== undefined) out.error = String(error);
        try {
            return JSONX.stringify(out);
        } catch (e) {
            return JSONX.stringify({ ok: false, error: "Falha ao montar a resposta do host: " + errText(e) });
        }
    }

    function call(name, argsJSON) {
        try {
            if (!api.hasOwnProperty(name)) throw new Error(fmt("Função desconhecida no host: {0}", name));
            var args = argsJSON ? JSONX.parse(argsJSON) : {};
            return result(true, api[name](args));
        } catch (e) {
            return result(false, undefined, errText(e));
        }
    }

    return {
        VERSION: VERSION,
        call: call,
        // só para os testes automáticos (funções puras)
        _test: {
            JSONX: JSONX,
            keyTimeTicks: keyTimeTicks,
            testValueAt: testValueAt,
            looksNormalized: looksNormalized,
            sameValue: sameValue
        }
    };
})();
