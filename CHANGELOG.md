# Histórico de mudanças — Helmet Tracker

## 1.1.0 — 2026-12-30 · Centralizar alvo

- **Centralizar alvo**: o próprio vídeo se move para o alvo (um rosto, por exemplo) ficar parado no
  centro da tela ou em outro ponto escolhido.
- **Zoom automático**: o menor que não deixa aparecer borda preta, ou manual, com aviso de borda.
- **Travar tamanho e inclinação** do alvo, opcionais. Suavização maior, para parecer uma câmera acompanhando.
- A prévia mostra, na imagem, o que vai aparecer na tela antes de aplicar.
- Trackings salvos na 1.0.0 continuam abrindo, mas para centralizar é preciso carregar o trecho de novo.

## 1.0.0 — 2026-12-23 · Primeira versão

- **Tracking** de posição, escala e rotação, para frente e para trás, com correção no meio do caminho
  sem salto e modo alternativo para alvos difíceis.
- **Aplicar** em textos, imagens, vídeos e MOGRTs, com posição, escala e rotação independentes.
- **Suavização** com prévia e **redução de keyframes** com erro máximo em pixels.
- **Restaurar** devolve o clipe ao estado de antes do primeiro Aplicar.
- **Salvar e abrir** o tracking.
- Motor incluído: não precisa instalar Python nem FFmpeg.
