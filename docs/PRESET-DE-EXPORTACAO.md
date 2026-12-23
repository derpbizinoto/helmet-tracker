# Como criar o preset de exportação do Helmet Tracker

O painel exporta o trecho marcado para o motor analisar. Para isso precisa de um preset `.epr` em
**H.264, sem áudio, com a resolução e o fps da sequência**. Você só faz isso uma vez.

Os nomes abaixo são os do Premiere em inglês. Não conferi cada botão na versão 26.5.2: se algum
nome estiver um pouco diferente, siga a ideia e anote no roteiro.

1. Abra uma sequência qualquer com vídeo e aperte **Ctrl+M** (File > Export > Media).
2. Em **Format**, escolha **H.264**.
3. Em **Preset**, escolha **Match Source - High bitrate** (ou *Match Source - Adaptive High Bitrate*).
   "Match Source" faz o arquivo sair com a resolução e o fps da sequência.
4. Abra a parte **Video** e confira que **Frame Size**, **Frame Rate**, **Field Order** e **Aspect**
   estão com a caixinha de "igual à fonte" marcada (o botão **Match Source** marca todas).
5. **Desligue o áudio**: a chave ao lado de **Audio** (ou a caixa *Export Audio*).
6. Em **Effects**, não ligue nada.
7. Clique nos **três pontinhos (…)** ao lado do preset e escolha **Save Preset…**.
8. Dê o nome **Helmet Tracker** e confirme. Se perguntar o que salvar junto, deixe tudo desmarcado.
9. Saia da tela de exportação **sem exportar**.

O arquivo fica em `D:\Documentos\Adobe\Adobe Media Encoder\26.0\Presets\Helmet Tracker.epr`.
No painel, clique em **Escolher…** e aponte para ele. O painel confere se é H.264, com vídeo e sem
áudio, e guarda uma cópia. Se algo estiver errado, ele diz o quê.
