# Contrato do motor — schemaVersion 1

O motor (`engine/`) é um programa de linha de comando que **não sabe nada de Premiere nem de CEP**.
O painel só fala com ele por este contrato. A V2 (UXP + motor C++) deve seguir o mesmo contrato.

## Comandos

```text
helmet-tracker-engine track <job.json> [--watch-stdin]
helmet-tracker-engine probe <vídeo> [--watch-stdin]
helmet-tracker-engine extract <vídeo> <pasta> [--max-width 1280] [--watch-stdin]
helmet-tracker-engine --version
```

Em desenvolvimento: `engine\.venv\Scripts\python -m helmet_tracker_engine …` (rodando em `engine/`).

- `--watch-stdin`: o motor lê a entrada padrão. Uma linha `cancel` **ou** o fim da entrada
  (o painel fechou ou morreu) cancela o trabalho. O painel sempre passa esta opção, para o motor
  nunca ficar órfão.
- Ctrl+C também cancela.

## Saída

- **stdout:** somente JSON, um objeto por linha, sempre com o campo `event`.
- **stderr:** mensagens de depuração, em texto livre. Nunca usar para lógica.

| event      | campos                                                                     | quando |
|------------|----------------------------------------------------------------------------|--------|
| `progress` | `frame`, `done`, `total`, `confidence`, `x`, `y`, `scale`, `rotation`                                    | durante o trabalho (no máximo ~20 por segundo, e sempre no último frame) |
| `lost`     | `frame`, `confidence`, `reason`                                            | o alvo foi perdido; o tracking para nesse frame |
| `done`     | `status` (`done`, `lost` ou `cancelled`), `result`, `frames`, `lastGoodFrame` | fim normal, perda ou cancelamento (o resultado parcial é gravado) |
| `error`    | `code`, `message`                                                          | erro; não há `done` depois |

No `probe`, o `done` traz `probe: { width, height, fps, frameCount }` (frames contados lendo o
vídeo inteiro, não pelo cabeçalho).

O `extract` grava todos os frames em JPEG reduzido (`f000000.jpg`, `f000001.jpg`…), para o painel
mostrar sempre o frame exato. Emite `progress` com `done` e `total` (estimado) e termina com o mesmo
`done.probe`.

Códigos de saída: 0 terminou (inclusive com perda), 1 erro interno, 2 job ou vídeo inválido,
3 cancelado.

`reason` de `lost`: `no_features` (região sem textura no 1º frame), `few_points`, `model`,
`low_confidence`, `jump` (salto de escala/rotação impossível entre dois frames),
`out_of_frame` (o alvo saiu do quadro), `csrt_failed`.

`code` de `error`: `bad_job`, `video_open`, `frame_range`, `internal`.

## Entrada: `job.json`

```json
{
  "schemaVersion": 1,
  "video": "C:\\pasta com espaço\\trecho.mp4",
  "startFrame": 0,
  "endFrame": 149,
  "direction": "forward",
  "region": { "x": 300, "y": 280, "width": 200, "height": 200, "angle": 0 },
  "anchor": { "x": 400, "y": 380 },
  "initial": { "scale": 1.0, "rotation": 0.0 },
  "mode": "affine",
  "params": {},
  "output": "C:\\...\\resultado.json",
  "tempDir": "C:\\...\\temp"
}
```

- `startFrame`: frame onde a região foi desenhada (0 = primeiro frame do vídeo).
- `endFrame`: último frame a rastrear, incluído. `forward` exige `endFrame >= startFrame`;
  `backward` exige `endFrame <= startFrame`.
- `region`: retângulo em pixels do vídeo, origem no canto superior esquerdo, no `startFrame`.
  `angle` (opcional, graus, horário) gira o retângulo em torno do centro.
- `anchor` (opcional): o ponto cujo caminho sai em `x`, `y`. Padrão: o centro da região. Permite
  trocar a área de procura no meio do tracking sem o ponto pular.
- `initial` (opcional): escala e rotação que o alvo já tem no `startFrame`. Serve para continuar
  um tracking (correção manual) sem salto: as saídas começam nesses valores.
- `mode`: `affine` (principal: posição, escala e rotação) ou `csrt` (alternativo: só posição e
  escala; `rotation` sai `null`). O motor nunca troca de modo sozinho.
- `tempDir` (opcional): pasta para os frames do modo `backward`. Padrão: pasta temporária do sistema.
- `params` (opcionais, padrões entre parênteses): `maxCorners` (300), `qualityLevel` (0.01),
  `minDistance` (6), `fbMaxError` (1.0 px), `ransacThreshold` (1.5 px), `minInliers` (8),
  `minStartPoints` (12), `fullConfidencePoints` (30), `minConfidence` (0.35),
  `replenishBelow` (0.6), `maxScaleStep` (0.2), `maxRotationStep` (20°), `minVisible` (0.5),
  `csrtMinConfidence` (0.3), `debug` (false).

## Resultado: arquivo `output`

```json
{
  "schemaVersion": 1,
  "engine": { "name": "helmet-tracker-engine", "version": "0.1.0" },
  "video": "…", "fps": 23.976, "width": 1280, "height": 720,
  "mode": "affine", "direction": "forward", "startFrame": 0, "endFrame": 149,
  "status": "done",
  "channels": ["position", "scale", "rotation"],
  "frames": [
    { "frame": 0, "x": 400.0, "y": 380.0, "scale": 1.0, "rotation": 0.0, "confidence": 1.0, "status": "start" },
    { "frame": 1, "x": 403.1, "y": 379.6, "scale": 1.004, "rotation": 0.41, "confidence": 0.97, "status": "tracked" }
  ]
}
```

- `frames` sempre em ordem crescente de `frame`, nos dois sentidos.
- `x`, `y`: posição do `anchor` em pixels do vídeo (origem no canto superior esquerdo).
- `scale`: 1.0 = tamanho no `startFrame` (multiplicado por `initial.scale`).
- `rotation`: graus, **positivo = horário** (igual ao Premiere), sem saltos de 360°.
- `status`: `start`, `tracked` ou `lost`. O frame `lost` traz `x`, `y`, `scale` e `rotation`
  como `null`: **o motor nunca inventa posição**. Não há frames depois dele.
- `confidence`: de 0 a 1, a partir da quantidade de pontos e da proporção de inliers.
- O arquivo é gravado de forma atômica (temporário + renomear).
