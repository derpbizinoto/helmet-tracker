# Helmet Tracker — Premiere Pro extension

**English** · [Português](README.pt-BR.md)

version **1.1.1** · reference: **Premiere Pro 26.5 on Windows**

Tracks something in your footage and makes a text, image or MOGRT follow it: position, scale and
rotation become keyframes on the clip's own Motion effect. It also does the opposite: moves the footage
so that a face or object stays still at the center of the screen.

Free and open source ([MIT license](LICENSE)). The panel is in **Brazilian Portuguese** only, for now.

<img src="docs/screenshots/pt/painel.png" alt="Panel with a graphic following the target" width="360"> <img src="docs/screenshots/pt/centralizar.png" alt="Panel in Centralizar alvo mode, with the visible part of the image highlighted" width="360">

**[⬇ Download the latest version](https://github.com/derpbizinoto/helmet-tracker/releases/latest)**: Premiere Pro on Windows.

---

## Installation

1. Download `HelmetTracker-<version>.zip` from the [releases page](https://github.com/derpbizinoto/helmet-tracker/releases/latest) and **extract it**.
2. Close Premiere.
3. Double-click **`instalar.bat`**. No administrator needed. It:
   - copies the extension to `%APPDATA%\Adobe\CEP\extensions\helmet-tracker`;
   - turns on `PlayerDebugMode` (CSXS 9 to 16), a setting that makes Premiere accept unsigned
     extensions, **any** extension and not just this one. The package is self-signed, but running
     without this setting has not been tested yet.
4. Open Premiere: **Window › Extensions › Helmet Tracker**.

To update, run the new `instalar.bat`. To remove, run `desinstalar.bat`.

You don't need Python, FFmpeg or anything else: the tracking engine is included.
It has not been tested yet on a computer that never had Python installed.

## Usage

1. Mark In and Out around the shot and **hide the graphic** that will receive the motion.
2. **Carregar trecho** (load range): exports the range and opens it in the panel.
3. Draw a box around something with detail and track forward or backward. If the target gets lost,
   move the box and track again from there: the pieces are joined without a jump.
4. Show the graphic, put the playhead on a tracked frame, place the graphic and keep it selected.
5. **Aplicar** (apply). The graphic doesn't move on that frame and follows the target on the others.

Position, scale and rotation can be turned on and off separately. There is optional smoothing, with
a preview, and optional keyframe reduction with a maximum error in pixels.

### Centralizar alvo (center the target)

To keep a face or object still on screen, track it and choose **Centralizar alvo** in the Aplicar card.
Select the **footage you tracked** on the timeline and click **Aplicar**.

- **Horizontal** and **Vertical**: where the target stays on screen.
- **Zoom**: automatic uses the smallest zoom that keeps the target still, up to 200%. The farther the target
  goes from the center, the more zoom it takes: 10% of the width needs 125%, 20% needs 167%. 4K footage in a
  1080p sequence has room to spare.
- **Evitar borda preta** (avoid black borders): when the target gets close to the edge, the footage stops at its
  limit and the target leaves the center only as much as needed. When off, the target always stays centered
  and the panel warns where borders will show.
- **Suavização** (smoothing): at zero the target is locked; higher values feel like a camera following it.
- **Travar tamanho** and **Travar inclinação** (lock size and tilt): the target stays as it is on the
  playhead frame.

The bright part of the image in the panel is what will be on screen.

**To undo, use the Restaurar button, not Ctrl+Z:** Premiere doesn't add these keyframes to its
history. Keyframes you made by hand are only overwritten after you confirm. Restaurar brings back
their times and values, but the easing comes back as linear.

### Limits

- Windows only. One target at a time. No perspective (corner pin) tracking.
- Clips with speed other than 100% are refused.
- Tracking is tied to the sequence time: if you move the footage on the timeline, load it again.
- Centering needs footage without Motion keyframes when the range is loaded. To put a graphic on footage that
  is already centered, load the range and track again.
- If the target rotates or grows **while hidden**, that part can't be measured.

## Privacy and files

No telemetry and no internet access. Your original media is never changed.

| Where | What |
|---|---|
| `%LOCALAPPDATA%\Helmet Tracker\temp\` | exported ranges; the **Limpar** button deletes them |
| `%APPDATA%\Helmet Tracker\snapshots\` | backups used by Restaurar |
| `%APPDATA%\Helmet Tracker\logs\` | panel log |
| `%APPDATA%\Helmet Tracker\presets\` | your export preset, if you choose one |

## Development

```text
extension/   CEP panel (plain HTML/CSS/JS) and jsx/host.jsx (ExtendScript)
engine/      tracking engine: Python + OpenCV, knows nothing about Premiere
scripts/     packaging
tests/       panel tests; tests/browser is a bench that runs the panel without Premiere
```

- The panel runs the engine with `spawn` (no shell) and they talk through JSON:
  [docs/CONTRATO-MOTOR.md](docs/CONTRATO-MOTOR.md) (in Portuguese).
- Engine tests: `engine\testar-motor.bat` (Python 3.13; creates its own environment).
- Panel tests: `node tests/run-tests.js` (needs FFmpeg on the PATH and the environment above).
- Run from the repository: `instalar-dev.bat` links the `extension` folder to Premiere.
- Build the package: [docs/EMPACOTAMENTO.md](docs/EMPACOTAMENTO.md) (in Portuguese).

## Licenses

Helmet Tracker is [MIT](LICENSE). The package includes Python, OpenCV, FFmpeg (LGPL), NumPy and others;
their licenses are in the `helmet-tracker\licencas` folder of the package. Fonts: Geo and Roboto (OFL).
