# Runner local (PC) para o Instagram Reels

O YouTube bloqueia downloads vindos dos servidores do GitHub (bot-check). O runner local faz o
**download no seu PC**, com o seu IP, sem cookies. O GitHub só dispara o trabalho.

## Instalar (uma vez, ~5 min)
1. Abra o PowerShell neste diretório e rode:
   `powershell -ExecutionPolicy Bypass -File .\instalar-runner-windows.ps1`
2. Quando pedir, cole o token de `Settings → Actions → Runners → New self-hosted runner`.
3. No GitHub: `Settings → Secrets and variables → Actions → Variables → New repository variable`
   com nome `LOCAL_RUNNER` e valor `true`.

## Como funciona
- No painel, **✏️ Legenda & Postar** com Instagram marcado e a **URL do MP4 vazia** roda no seu PC.
- PC desligado ou runner fechado: o job fica na fila do GitHub (até 24 h) e roda quando o PC voltar.
- URL do MP4 preenchida, Facebook, site e execuções agendadas continuam no GitHub.
- O runner inicia com o Windows (atalho em `shell:startup`). Para parar, feche a janela "Runner Bit.Raiden".
- Para desligar o recurso: apague a variável `LOCAL_RUNNER` (ou mude para `false`).

## Segurança (repositório público)
- Em `Settings → Actions → General`, deixe "Require approval for all outside collaborators"
  e, em `Runners`, restrinja o runner a este repositório. Assim, PRs de terceiros não rodam código no seu PC.
- Os secrets do repositório ficam disponíveis ao job local; use apenas este runner no seu PC pessoal.
