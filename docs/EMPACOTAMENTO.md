# Como gerar o pacote

1. Clique duas vezes em `scripts\empacotar.bat` e espere cerca de 1 minuto.
2. Os arquivos aparecem em `dist\`:
   - `HelmetTracker-<versão>.zip`: é este que você distribui. Tem o `instalar.bat`.
   - `HelmetTracker-<versão>.zxp`: o mesmo conteúdo, para quem usa um instalador de ZXP.
   - `HelmetTracker-<versão>-SHA256.txt`: a "impressão digital" dos dois arquivos.
3. Para testar o pacote: `build\venv\Scripts\python scripts\testar_pacote.py`.

A versão fica em três lugares, que precisam ser iguais (o empacotador confere):
`extension/CSXS/manifest.xml`, `extension/js/bridge.js` e `extension/jsx/host.jsx`.

## Assinatura

Fica **fora do repositório**, em `C:\Users\<você>\Helmet-assinatura\`:

| Arquivo | O que é |
|---|---|
| `ferramenta\ZXPSignCmd.exe` | ferramenta oficial da Adobe (4.1.103, github.com/Adobe-CEP/CEP-Resources) |
| `helmet-tracker.p12` | o certificado, criado na primeira vez |
| `senha.txt` | a senha dele |

- **Faça uma cópia de segurança dessa pasta** e não a envie a ninguém.
- O certificado é autoassinado: prova que o arquivo não foi alterado, mas não prova quem você é.
- Sem a ferramenta, o `.zip` ainda é gerado, sem assinatura, e o `.zxp` não.

## O que é reproduzível

As versões das bibliotecas são fixas (`engine/requirements-build.txt`). O mesmo código, na mesma máquina, gera o mesmo conteúdo, arquivo por arquivo (conferido gerando duas vezes).
