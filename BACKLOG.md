# Backlog — fora da V1 (anotar, não implementar)

- V2 em UXP, com motor em C++.
- Versão para Mac.
- Estabilização da câmera sem escolher um alvo (com alvo, é o Centralizar alvo da 1.1.0).
- Tracking de perspectiva / planar (corner pin).
- Câmera 3D.
- Recursos com IA (segmentação, detecção de rostos etc.).
- Múltiplos alvos no mesmo tracking.
- Licenciamento.
- Painel em inglês e português (as outras extensões Helmet têm os dois idiomas).
- Ctrl+Z de verdade para os keyframes: gravar em UXP com `executeTransaction` (como o Helmet Select).
  Na V2 já vem junto. Alternativa estudada e descartada para a V1: um "ajudante" UXP que recebe os
  keyframes do painel CEP por arquivo (duas extensões para instalar).
- Restaurar com easing: o UXP lê o tipo de interpolação (`Keyframe.getTemporalInterpolationMode`).
