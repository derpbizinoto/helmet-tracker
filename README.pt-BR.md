# Helmet Tracker — extensão para Premiere Pro

[English](README.md) · **Português**

versão **1.1.1** · referência: **Premiere Pro 26.5 no Windows**

Rastreia algo no seu vídeo e faz um texto, imagem ou MOGRT acompanhar: posição, escala e rotação
viram keyframes no efeito Movimento do próprio clipe. Também faz o contrário: move o vídeo para um rosto
ou objeto ficar parado no centro da tela.

Gratuito e de código aberto ([licença MIT](LICENSE)).

<img src="docs/screenshots/pt/painel.png" alt="Painel com um gráfico seguindo o alvo" width="360"> <img src="docs/screenshots/pt/centralizar.png" alt="Painel no modo Centralizar alvo, com a parte visível da imagem em destaque" width="360">

**[⬇ Baixar a versão mais recente](https://github.com/derpbizinoto/helmet-tracker/releases/latest)**: Premiere Pro no Windows.

---

## Instalação

1. Baixe o `HelmetTracker-<versão>.zip` na [página de versões](https://github.com/derpbizinoto/helmet-tracker/releases/latest) e **extraia tudo**.
2. Feche o Premiere.
3. Clique duas vezes em **`instalar.bat`**. Não precisa de administrador. Ele:
   - copia a extensão para `%APPDATA%\Adobe\CEP\extensions\helmet-tracker`;
   - liga o `PlayerDebugMode` (CSXS 9 a 16), que faz o Premiere aceitar extensões não assinadas,
     **qualquer** uma e não só esta. O pacote tem assinatura própria, mas ainda não testei sem essa
     configuração.
4. Abra o Premiere: **Janela › Extensões › Helmet Tracker**.

Para atualizar, rode o `instalar.bat` novo. Para remover, rode o `desinstalar.bat`.

Não precisa instalar Python, FFmpeg nem mais nada: o motor de tracking vai junto.
Ainda não foi testado em um computador que nunca teve Python.

## Como usar

1. Marque In e Out no trecho e **oculte o gráfico** que vai receber o movimento.
2. **Carregar trecho**: exporta o trecho e abre no painel.
3. Desenhe uma caixa em volta de algo com detalhes e rastreie para frente ou para trás. Se o alvo se
   perder, mova a caixa e rastreie de novo dali: as partes são emendadas sem salto.
4. Mostre o gráfico, ponha o playhead em um frame rastreado, posicione o gráfico e deixe-o selecionado.
5. **Aplicar**. O gráfico não se move nesse frame e acompanha o alvo nos outros.

Posição, escala e rotação ligam e desligam separadamente. Há suavização opcional, com prévia, e
redução opcional de keyframes, com erro máximo em pixels.

### Centralizar alvo

Para manter um rosto ou objeto parado na tela, rastreie-o e escolha **Centralizar alvo** no cartão
Aplicar. Selecione na timeline o **vídeo rastreado** e clique em **Aplicar**.

- **Horizontal** e **Vertical**: onde o alvo fica na tela.
- **Zoom**: o automático usa o menor que mantém o alvo parado, até 200%. Quanto mais longe do centro o alvo
  vai, maior o zoom: 10% da largura pedem 125%, e 20% pedem 167%. Vídeo em 4K numa sequência 1080p tem sobra.
- **Evitar borda preta**: se o alvo chega perto da beirada, o vídeo para no limite e o alvo sai do centro só o
  necessário. Desligada, o alvo fica sempre no centro, e o painel avisa onde vai aparecer borda.
- **Suavização**: no zero, o alvo fica travado; com mais, parece uma câmera acompanhando.
- **Travar tamanho** e **Travar inclinação**: o alvo fica como está no frame do playhead.

A parte clara da imagem no painel é o que vai aparecer na tela.

**Para desfazer, use o botão Restaurar, não Ctrl+Z:** o Premiere não põe esses keyframes no
histórico. Keyframes feitos por você só são sobrescritos depois que você confirma. O Restaurar devolve
os tempos e valores deles, mas o easing volta como linear.

### Limites

- Só Windows. Um alvo por vez. Sem tracking de perspectiva (corner pin).
- Clipes com velocidade diferente de 100% são recusados.
- O tracking fica preso ao tempo da sequência: se mover o vídeo na timeline, carregue de novo.
- Centralizar pede um vídeo sem keyframes de Movimento ao carregar o trecho. Para pôr um gráfico sobre um vídeo
  já centralizado, carregue o trecho e rastreie de novo.
- Se o alvo girar ou crescer **enquanto está coberto**, essa parte não é medida.

## Privacidade e arquivos

Sem telemetria e sem acesso à internet. A mídia original nunca é alterada.

| Onde | O quê |
|---|---|
| `%LOCALAPPDATA%\Helmet Tracker\temp\` | trechos exportados; o botão **Limpar** apaga |
| `%APPDATA%\Helmet Tracker\snapshots\` | backups do Restaurar |
| `%APPDATA%\Helmet Tracker\logs\` | log do painel |
| `%APPDATA%\Helmet Tracker\presets\` | seu preset de exportação, se escolher um |

## Desenvolvimento

```text
extension/   painel CEP (HTML/CSS/JS puros) e jsx/host.jsx (ExtendScript)
engine/      motor de tracking: Python + OpenCV, não sabe nada de Premiere
scripts/     empacotamento
tests/       testes do painel; tests/browser é uma bancada que roda o painel sem o Premiere
```

- O painel roda o motor com `spawn` (sem shell) e os dois conversam por JSON:
  [docs/CONTRATO-MOTOR.md](docs/CONTRATO-MOTOR.md).
- Testes do motor: `engine\testar-motor.bat` (Python 3.13; cria o próprio ambiente).
- Testes do painel: `node tests/run-tests.js` (precisa do FFmpeg no PATH e do ambiente acima).
- Rodar do repositório: `instalar-dev.bat` liga a pasta `extension` ao Premiere.
- Gerar o pacote: [docs/EMPACOTAMENTO.md](docs/EMPACOTAMENTO.md).

## Licenças

O Helmet Tracker é [MIT](LICENSE). O pacote inclui Python, OpenCV, FFmpeg (LGPL), NumPy e outros; as
licenças deles estão na pasta `helmet-tracker\licencas` do pacote. Fontes: Geo e Roboto (OFL).
