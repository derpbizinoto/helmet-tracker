// extension/js/viewer.js — Helmet Tracker
// A imagem do vídeo com a caixa, a cruz e a trajetória, e a barra de confiança embaixo.
// Só desenha e avisa o que o mouse fez; quem decide é o tracking.js.
//
// O número do frame só muda junto com a imagem: nunca aparece um frame com o número de outro.

var Viewer = (function () {
    var GRAB = 9; // folga para pegar cantos e cruz, em pixels da tela

    var colors = {};
    // cor do tema (style.css), lida uma vez só
    function css(name) {
        return colors[name] || (colors[name] = getComputedStyle(document.documentElement).getPropertyValue(name).trim());
    }

    // Confiança → cor. Os limites valem também para a legenda.
    function confidenceColor(c) {
        return c >= 0.7 ? css("--success") : c >= 0.5 ? css("--warning") : css("--danger");
    }

    function fitCanvas(canvas) {
        var dpr = window.devicePixelRatio || 1;
        var w = canvas.clientWidth, h = canvas.clientHeight;
        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
            canvas.width = Math.round(w * dpr);
            canvas.height = Math.round(h * dpr);
        }
        var g = canvas.getContext("2d");
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        return { g: g, w: w, h: h };
    }

    // getScene(frame): { target, kind, track, lost, livePath, liveRange, locked }
    // on: { edit(target), tooSmall(), seek(frame), zoom(fator) }
    function create(stage, bar, getScene, on) {
        var video = null; // { w, h, frames }
        var view = { zoom: 1, ox: 0, oy: 0 };
        var image = null, frame = 0;
        var action = null; // arraste em andamento
        var queued = false;

        function box() { return { w: stage.clientWidth, h: stage.clientHeight, vw: video.w, vh: video.h }; }

        function draw() {
            if (queued) return;
            queued = true;
            requestAnimationFrame(function () { queued = false; if (video) { drawStage(); drawBar(); } });
        }

        function drawStage() {
            var c = fitCanvas(stage), g = c.g, b = box();
            view = ViewMath.clampView(view, b);
            var s = ViewMath.scaleOf(view, b);
            var at = function (p) { return ViewMath.toScreen(view, b, p); };
            g.clearRect(0, 0, c.w, c.h);
            if (image) g.drawImage(image, view.ox, view.oy, video.w * s, video.h * s);
            var scene = getScene(frame);
            if (scene.preview && scene.preview.view) drawView(g, at, scene.preview.view, c);
            drawPath(g, at, scene);
            var t = action && action.target ? action.target : scene.target;
            if (action && action.part === "new" && action.moved) t = TrackModel.targetFromRect(action.from, action.to);
            if (t) drawTarget(g, at, t, action ? "draft" : scene.kind);
        }

        function drawPath(g, at, scene) {
            g.lineWidth = 1.5;
            g.lineJoin = "round";
            g.strokeStyle = css("--accent");
            g.globalAlpha = 0.85;
            var open = false;
            g.beginPath();
            for (var f = 0; f < video.frames; f++) {
                var e = scene.track.frames[f];
                if (!e) { open = false; continue; } // buraco: a linha não atravessa
                var p = at(e);
                if (open) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y);
                open = true;
            }
            g.stroke();
            if (scene.preview && scene.preview.at) drawPreview(g, at, scene.preview);
            if (scene.livePath && scene.livePath.length) {
                g.strokeStyle = css("--info");
                g.beginPath();
                scene.livePath.forEach(function (e, i) { var p = at(e); if (i) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); });
                g.stroke();
            }
            g.globalAlpha = 1;
        }

        // Centralizar alvo: escurece o que vai ficar fora da tela.
        function drawView(g, at, corners, c) {
            function outline() {
                corners.forEach(function (p, i) { p = at(p); if (i) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); });
                g.closePath();
            }
            g.fillStyle = "rgba(0,0,0,0.6)";
            g.beginPath();
            g.rect(0, 0, c.w, c.h);
            outline();
            g.fill("evenodd");
            g.strokeStyle = css("--text");
            g.lineWidth = 1.5;
            g.beginPath();
            outline();
            g.stroke();
        }

        // Caminho suavizado e onde ele está neste frame.
        function drawPreview(g, at, preview) {
            g.strokeStyle = css("--text");
            g.beginPath();
            for (var i = 0; i < preview.length; i++) {
                var p = at(preview.at(preview.first + i));
                if (i) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y);
            }
            g.stroke();
            var here = preview.at(frame);
            if (!here) return;
            here = at(here);
            g.beginPath();
            g.arc(here.x, here.y, 5, 0, 2 * Math.PI);
            g.stroke();
        }

        function drawTarget(g, at, t, kind) {
            var cs = ViewMath.corners(t).map(at), p = at(t);
            var color = kind === "ghost" ? css("--text2") : kind === "draft" ? css("--info") : confidenceColor(t.confidence === undefined ? 1 : t.confidence);
            function outline(width, style) {
                g.lineWidth = width;
                g.strokeStyle = style;
                g.setLineDash(kind === "ghost" ? [6, 4] : []);
                g.beginPath();
                cs.forEach(function (c, i) { if (i) g.lineTo(c.x, c.y); else g.moveTo(c.x, c.y); });
                g.closePath();
                g.stroke();
                g.setLineDash([]);
                g.beginPath();
                g.moveTo(p.x - 8, p.y); g.lineTo(p.x + 8, p.y);
                g.moveTo(p.x, p.y - 8); g.lineTo(p.x, p.y + 8);
                g.stroke();
            }
            outline(4, "rgba(0,0,0,0.55)"); // contorno escuro: visível em qualquer fundo
            outline(2, color);
            if (getScene(frame).locked) return;
            cs.forEach(function (c) {
                g.fillStyle = color;
                g.strokeStyle = "rgba(0,0,0,0.7)";
                g.lineWidth = 1;
                g.beginPath();
                g.rect(c.x - 4, c.y - 4, 8, 8);
                g.fill();
                g.stroke();
            });
        }

        function drawBar() {
            var c = fitCanvas(bar), g = c.g, n = video.frames, scene = getScene(frame);
            g.clearRect(0, 0, c.w, c.h);
            var top = 4, h = c.h - 8;
            g.fillStyle = css("--elevated");
            g.fillRect(0, top, c.w, h);
            // cada coluna mostra o PIOR frame que cabe nela: um buraco de 1 frame não some
            var cols = Math.max(1, Math.round(c.w));
            for (var x = 0; x < cols; x++) {
                var a = Math.floor(x * n / cols), z = Math.max(a + 1, Math.floor((x + 1) * n / cols));
                var worst = 2, holes = 0, good = 0;
                for (var f = a; f < z; f++) {
                    var e = scene.track.frames[f];
                    if (e) { good++; worst = Math.min(worst, e.confidence); } else holes++;
                }
                if (!good || holes) continue;
                g.fillStyle = confidenceColor(worst);
                g.fillRect(x, top, 1, h);
            }
            if (scene.liveRange) {
                g.fillStyle = css("--info");
                g.fillRect(scene.liveRange[0] * c.w / n, top, Math.max(1, (scene.liveRange[1] + 1 - scene.liveRange[0]) * c.w / n), h);
            }
            (scene.lost || []).forEach(function (f) {
                g.fillStyle = css("--danger");
                g.fillRect((f + 0.5) * c.w / n - 1, 0, 2, c.h);
            });
            g.fillStyle = css("--text");
            g.fillRect((frame + 0.5) * c.w / n - 1, 0, 2, c.h);
        }

        // ---------- mouse ----------

        function pos(ev) { var r = stage.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; }
        function inVideo(p) { return { x: Math.min(video.w, Math.max(0, p.x)), y: Math.min(video.h, Math.max(0, p.y)) }; }

        function partAt(p) {
            var scene = getScene(frame);
            if (scene.locked) return "pan";
            if (!scene.target) return "new";
            return ViewMath.hit(scene.target, ViewMath.toVideo(view, box(), p), GRAB / ViewMath.scaleOf(view, box())) || "pan";
        }

        stage.addEventListener("pointerdown", function (ev) {
            if (!video || action || (ev.button !== 0 && ev.button !== 1)) return;
            ev.preventDefault();
            stage.setPointerCapture(ev.pointerId);
            var p = pos(ev), v = ViewMath.toVideo(view, box(), p);
            var part = ev.button === 1 ? "pan" : partAt(p);
            action = { part: part, screen: p, from: part === "new" ? inVideo(v) : v, to: v, start: getScene(frame).target, target: null, moved: false, view: view };
        });

        stage.addEventListener("pointermove", function (ev) {
            if (!video) return;
            var p = pos(ev);
            if (!action) {
                var part = partAt(p);
                stage.style.cursor = part === "new" ? "crosshair" : part === "body" ? "move" : part === "pan" ? (view.zoom > 1 ? "grab" : "default") : "pointer";
                return;
            }
            if (Math.hypot(p.x - action.screen.x, p.y - action.screen.y) > 2) action.moved = true;
            if (action.part === "pan") {
                view = ViewMath.clampView({ zoom: action.view.zoom, ox: action.view.ox + p.x - action.screen.x, oy: action.view.oy + p.y - action.screen.y }, box());
            } else {
                action.to = ViewMath.toVideo(view, box(), p);
                if (action.part === "new") action.to = inVideo(action.to);
                else if (action.moved) action.target = ViewMath.drag(action.start, action.part, action.from, action.to, video);
            }
            draw();
        });

        function finish(cancelled) {
            var a = action;
            action = null;
            if (a && !cancelled && a.part !== "pan") {
                if (a.part === "new") {
                    var t = TrackModel.targetFromRect(a.from, a.to);
                    if (t.w >= ViewMath.MIN_BOX && t.h >= ViewMath.MIN_BOX) on.edit(t);
                    else if (a.moved) on.tooSmall();
                } else {
                    on.edit(a.target || a.start); // clique sem arrastar confirma a caixa onde está
                }
            }
            draw();
        }
        stage.addEventListener("pointerup", function () { finish(false); });
        stage.addEventListener("pointercancel", function () { finish(true); });
        stage.addEventListener("wheel", function (ev) {
            if (!video || action) return;
            ev.preventDefault();
            view = ViewMath.zoomAt(view, box(), pos(ev), Math.pow(1.0015, -ev.deltaY));
            on.zoom(view.zoom);
            draw();
        }, { passive: false });

        var scrubbing = false;
        function scrub(ev) {
            var r = bar.getBoundingClientRect();
            on.seek(Math.min(video.frames - 1, Math.max(0, Math.floor((ev.clientX - r.left) / r.width * video.frames))));
        }
        bar.addEventListener("pointerdown", function (ev) { if (!video) return; scrubbing = true; bar.setPointerCapture(ev.pointerId); scrub(ev); });
        bar.addEventListener("pointermove", function (ev) { if (scrubbing) scrub(ev); });
        bar.addEventListener("pointerup", function () { scrubbing = false; });
        bar.addEventListener("pointercancel", function () { scrubbing = false; });
        window.addEventListener("resize", draw);

        return {
            open: function (v) {
                video = v; image = null; frame = 0; action = null;
                view = { zoom: 1, ox: 0, oy: 0 };
                stage.style.aspectRatio = v.w + " / " + v.h;
                on.zoom(1);
                draw();
            },
            close: function () { video = null; image = null; },
            show: function (img, k) { image = img; frame = k; draw(); },
            resetZoom: function () { view = { zoom: 1, ox: 0, oy: 0 }; on.zoom(1); draw(); },
            isDragging: function () { return !!action; },
            draw: draw
        };
    }

    return { create: create };
})();
