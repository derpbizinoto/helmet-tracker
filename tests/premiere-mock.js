// tests/premiere-mock.js — Helmet Tracker
// Imitação MÍNIMA da API do Premiere para rodar o jsx/host.jsx no Node.
// Ela segue as HIPÓTESES da Fase 0 (tempo de keyframe = tempo da mídia, Posição
// normalizada). Passar aqui NÃO prova nada sobre o Premiere de verdade: só pega erros
// de lógica e de sintaxe antes do teste manual.

"use strict";

const TPS = 254016000000;

class Time {
    constructor() { this.ticks = "0"; }
    get seconds() { return Number(this.ticks) / TPS; }
    getFormatted() { return "tc@" + this.ticks; }
}
const makeTime = (ticks) => { const t = new Time(); t.ticks = String(ticks); return t; };

function collection(arr) {
    Object.defineProperty(arr, "numItems", { get() { return arr.length; } });
    Object.defineProperty(arr, "numTracks", { get() { return arr.length; } });
    Object.defineProperty(arr, "numSequences", { get() { return arr.length; } });
    return arr;
}

const clone = (v) => (Array.isArray(v) ? v.slice() : v);

// Propriedade com keyframes. autoKeyAt: imita o Premiere criando um keyframe sozinho
// ao ligar a animação (para testar a limpeza de keyframes extras).
class Param {
    constructor(name, value, autoKeyAt) {
        this.displayName = name;
        this.v = clone(value);
        this.keys = null; // Map ticks(string) -> valor
        this.autoKeyAt = autoKeyAt;
        this.calls = 0;
    }
    areKeyframesSupported() { return true; }
    isTimeVarying() { return !!this.keys; }
    setTimeVarying(on) {
        this.calls++;
        if (on && !this.keys) {
            this.keys = new Map();
            if (this.autoKeyAt !== undefined) this.keys.set(String(this.autoKeyAt), clone(this.v));
        }
        if (!on) this.keys = null;
        return 0;
    }
    getValue() { if (this.keys) throw new Error("getValue com keyframes"); return clone(this.v); }
    setValue(v) { this.calls++; if (this.keys) throw new Error("setValue com keyframes"); this.v = clone(v); return 0; }
    sorted() { return [...this.keys.keys()].map(Number).sort((a, b) => a - b); }
    getKeys() { if (!this.keys || !this.keys.size) return 0; return this.sorted().map(makeTime); }
    addKey(t) { this.calls++; if (!(t instanceof Time)) throw new Error("addKey sem Time"); if (!this.keys.has(t.ticks)) this.keys.set(t.ticks, clone(this.v)); return 0; }
    removeKey(t) { this.calls++; this.keys.delete(t.ticks); return 0; }
    setValueAtKey(t, v) { this.calls++; if (!this.keys.has(t.ticks)) throw new Error("sem keyframe em " + t.ticks); this.keys.set(t.ticks, clone(v)); return 0; }
    setInterpolationTypeAtKey(t, type) { if (!this.keys.has(t.ticks)) throw new Error("sem keyframe em " + t.ticks); (this.interp = this.interp || new Map()).set(t.ticks, type); return 0; }
    getValueAtKey(t) { return clone(this.keys.get(t.ticks)); }
    getValueAtTime(t) {
        if (!this.keys) return clone(this.v);
        const ks = this.sorted(), x = Number(t.ticks);
        if (!ks.length) return clone(this.v);
        if (x <= ks[0]) return clone(this.keys.get(String(ks[0])));
        if (x >= ks[ks.length - 1]) return clone(this.keys.get(String(ks[ks.length - 1])));
        for (let i = 0; i < ks.length - 1; i++) {
            if (x >= ks[i] && x <= ks[i + 1]) {
                const u = (x - ks[i]) / (ks[i + 1] - ks[i]);
                const a = this.keys.get(String(ks[i])), b = this.keys.get(String(ks[i + 1]));
                if (this.curved) return a.map((av, j) => av + (b[j] - av) * u + this.curved * Math.sin(Math.PI * u));
                return Array.isArray(a) ? a.map((av, j) => av + (b[j] - av) * u) : a + (b - a) * u;
            }
        }
        return clone(this.v);
    }
}

function motionComponent(opts = {}) {
    const props = collection([
        new Param("Posição", [0.5, 0.5], opts.autoKeyAt),
        new Param("Escala", 100, opts.autoKeyAt),
        new Param("Largura da escala", 100),
        new Param("Escala uniforme", true),
        new Param("Rotação", 0, opts.autoKeyAt),
        new Param("Ponto de ancoragem", [0.5, 0.5]),
        new Param("Filtro de anticintilação", 0)
    ]);
    return { displayName: "Movimento", matchName: "AE.ADBE Motion", properties: props };
}

class TrackItem {
    constructor(o) {
        this.name = o.name;
        this.nodeId = o.nodeId;
        this.mediaType = o.mediaType || "Video";
        this.type = this.mediaType === "Video" ? 1 : 2;
        this.start = makeTime(o.start);
        this.end = makeTime(o.end);
        this.inPoint = makeTime(o.inPoint);
        this.outPoint = makeTime(o.inPoint + (o.end - o.start));
        this.speed = o.speed || 1;
        this.disabled = !!o.disabled;
        this.components = collection(this.mediaType === "Video"
            ? [{ displayName: "Opacidade", matchName: "AE.ADBE Opacity", properties: collection([new Param("Opacidade", 100)]) },
                motionComponent(o)]
            : []);
        this.matchName = "mock";
        // como no Premiere 26.5: textos/MOGRTs não têm item no projeto
        this.projectItem = o.graphic ? null : { name: o.name, type: 1, getMediaPath: () => "C:\\mídia\\" + o.name,
            getProjectMetadata: () => o.videoInfo ? "<x><premierePrivateProjectMetaData:Column.Intrinsic.VideoInfo>" + o.videoInfo + "</premierePrivateProjectMetaData:Column.Intrinsic.VideoInfo></x>" : "<x/>" };
    }
    getSpeed() { return this.speed; }
    isSpeedReversed() { return 0; }
    isAdjustmentLayer() { return false; }
    motion() { return this.components[1].properties; }
}

// 23,976 fps: timebase exato do Premiere
const TIMEBASE_23976 = 10594584000;

function makeApp(opts = {}) {
    const timebase = opts.timebase || TIMEBASE_23976;
    const items = opts.items.map((o) => new TrackItem(o));
    const seq = {
        name: "Seq teste",
        sequenceID: "aaaa-bbbb",
        frameSizeHorizontal: 1920,
        frameSizeVertical: 1080,
        timebase: String(timebase),
        zeroPoint: "0",
        end: String(timebase * 10000),
        videoDisplayFormat: 110,
        // track 0 por padrão; o.track põe o clipe em outra
        videoTracks: collection([0, 1].map((t) => ({
            isMuted: () => (opts.mutedTracks || []).includes(t),
            clips: collection(items.filter((it, i) => it.mediaType === "Video" && (opts.items[i].track || 0) === t))
        }))),
        audioTracks: collection([]),
        player: opts.player || 0,
        selection: items,
        getSettings: () => ({ videoPixelAspectRatio: "1:1" }),
        getPlayerPosition() { return makeTime(this.player); },
        // sem in/out marcado o Premiere devolve -400000 s
        getInPointAsTime: () => makeTime(opts.inOut ? opts.inOut[0] : -400000 * TPS),
        getOutPointAsTime: () => makeTime(opts.inOut ? opts.inOut[1] : -400000 * TPS),
        setPlayerPosition(ticks) {
            if (typeof ticks !== "string") throw new Error("setPlayerPosition pede ticks em texto");
            this.player = Number(ticks);
        },
        exportAsMediaDirect(out, preset, area) {
            this.exported = { out, preset, area };
            return opts.exportResult === undefined ? "No Error" : opts.exportResult;
        },
        getSelection() { return collection(this.selection.slice()); }
    };
    return { app: { project: { activeSequence: seq, sequences: collection([seq]) } }, seq, items, Time, TPS };
}

module.exports = { makeApp, Time, makeTime, TPS, TIMEBASE_23976 };
