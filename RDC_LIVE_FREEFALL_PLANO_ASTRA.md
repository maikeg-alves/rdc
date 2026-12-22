# RDC Live + Freefall — contexto e plano de implementação para Astra

> Data-base: 21/12/2026. Documento de passagem de contexto, planejamento técnico e procedimento operacional.
> Alvo: Windows DESKTOP-SEJ97DN, repositório local C:\Users\maico\Projects\rdc.
> Estado: DOCUMENTO DE PLANEJAMENTO. Não confundir projeto aprovado com funcionalidade implementada.
> Prioridade inegociável: preservar o RDC existente, os dados locais, a autoridade do usuário sobre o desktop e a capacidade de rollback.

## ATUALIZAÇÃO DE ESTADO — ler antes das etapas abaixo

**Revalidação de 21/12/2026, posterior à criação inicial deste plano:** o Git avançou na mesma branch para **a27b8f7** (feat: integrate Freefall MCP runtime), após o checkpoint **48c9761**. O commit a27b8f7 modifica **src/server.ts** e adiciona **src/child-mcp/freefall.ts** e **scripts/setup-freefall.ps1** (252 inserções e uma remoção, conforme git show). O plano abaixo inclui passos históricos que **já têm implementação inicial**: trate-os como tarefas de auditoria, testes e aperfeiçoamento, não como instrução para criar arquivos duplicados.

- A bridge existente usa **StdioClientTransport**, expõe **freefall_bridge** com operações status e list_tools, roteia chamadas freefall_* e publica **~/.rdc/freefall-status.json**.
- O script de setup usa venv em **~/.rdc/freefall/.venv**, instalação **freefall[voice]** a partir do commit upstream fixado **8fc22dd0255aebf05d1aa777dd2920ebdcdd472a**. **Não executar instalador automaticamente**.
- O executável gerenciado **~/.rdc/freefall/.venv/Scripts/freefall.exe** foi confirmado presente com Test-Path=True. Isso NÃO comprova inicialização MCP, captura de tela, suporte de controle no Windows nem qualidade de voz.
- A bridge atual é ativada automaticamente quando encontra o executável gerenciado, exceto com **RDC_FREEFALL_ENABLED=0**. A variável **RDC_FREEFALL_ENABLED=1** permite tentar o comando freefall no PATH. Isto difere do desenho inicial de default desabilitado; revisar riscos, expectativa e testes antes de mudar.
- Arquivos no working tree após a primeira revalidação: este documento e o backup **src/child-mcp/chrome.ts.bak-20261028**, ambos não rastreados. **Revalidação subsequente mostrou alterações concorrentes em src/child-mcp/windows.ts, src/server.ts e uma nova pasta src/tools/desktop/**. Não foram analisadas neste handoff; revisar git status/diff ao começar, sem sobrescrever. Não incluir o backup em commits.
- **Pendente:** evidência de testes reais do runtime/Windows, validação dos modos Freefall, controles de timeout, orquestração híbrida, microfone/voz ao vivo, interface RDC Live e métricas de latência.
- Antes de codificar, inspecionar o HEAD atual. Outra sessão pode ter avançado o projeto enquanto este documento era escrito.

## 1. Missão solicitada pelo usuário

Evoluir o RDC (Desktop Commander personalizado) para um assistente de desktop mais rápido, contínuo e natural, aproveitando o projeto Freefall (https://github.com/walidboulanouar/freefall) **sem substituir** as ferramentas e integrações já existentes. O usuário deseja comandar o Windows por voz enquanto utiliza o próprio computador, alternando entre controle humano e automação sem travamentos ou confirmações redundantes de uma mesma operação, mas respeitando consentimento real, interrupção manual e mecanismos de segurança. Trabalhar diretamente no projeto local por meio do conector exato mcp__RDC__, criar commits verificáveis por etapa e permitir retorno ao funcionamento anterior.

O usuário já autorizou a IMPLEMENTAÇÃO e o versionamento local deste escopo. Não pedir novamente a mesma autorização. Ainda assim, operações destrutivas, mudanças críticas de sistema, publicação remota, instalações ou execuções potencialmente disruptivas, acesso a dados sensíveis e atos externos com consequências exigem avaliação e confirmação próprias. Não contornar proteções ou avisos de consentimento do Windows/Chrome/Freefall.

### Resultado esperado

- RDC original segue funcional em modo de compatibilidade, mesmo sem Freefall instalado, ativo ou conectado.
- Freefall acrescenta observação de tela, tarefas de desktop, ações nativas e acompanhamento de sessões, quando suportado pelo Windows.
- Voz pt-BR permite enviar instruções enquanto usuário continua trabalhando; acionamento inicial seguro por push-to-talk ou tecla configurável, sem depender de escuta permanente.
- Um coordenador mantém estado, fila, prioridade, cancelamento, timeout, progresso e transferência de controle.
- Reduzir latência e repetição de chamadas, com métricas antes/depois. Não afirmar ganhos sem medir.
- Interface opcional de estado visível e discreta (RDC Live), apenas depois da camada funcional; não introduzir React/Tailwind como requisito sem verificar arquitetura existente.
- Cada etapa tem testes, documentação, commit próprio e reversão identificável.

## 2. Identidade do ambiente e estado verificado

Inspeções prévias desta conversa via mcp__RDC__ confirmaram:

- Host: DESKTOP-SEJ97DN, Windows x64, sem container.
- Diretório: C:\Users\maico\Projects\rdc.
- Projeto: pacote npm @wonderwhy-er/desktop-commander versão 0.3.1, ESM/TypeScript, Node >=22.12.0.
- Node local reportado: 22.14.0. Python disponível, 3.13.2 na configuração RDC; confirmar o interpretador efetivo antes de instalar dependências.
- package.json contém scripts build, start, test, test:integration, validate:tools; **não contém** start:context. Não criar esse script sem necessidade.
- package-lock.json presente, dependências node_modules presentes, tsconfig.json usa module/moduleResolution Node16, strict true, outDir dist, rootDir src.
- Branch **observada após o checkpoint**: feat/rdc-live-freefall.
- HEAD **observado após o checkpoint**: 48c9761; HEAD **mais recente confirmado**: a27b8f7 — feat: integrate Freefall MCP runtime.
- Commit anterior observado: bc17ba4 — fix: detect stopped RDC tunnel in offline diagnostic.
- O checkpoint 48c9761 registrou 19 arquivos, 873 inserções e 17 remoções; conferir com git show antes de atuar.
- Após o checkpoint havia um arquivo não rastreado: src/child-mcp/chrome.ts.bak-20261028, que deve ser preservado fora dos commits salvo revisão expressa.
- Em consultas iniciais, freefall e cargo NÃO foram encontrados no PATH; **posteriormente o executável gerenciado Freefall foi localizado na venv do RDC**. Ainda falta testar runtime e compatibilidade Windows. Não instalar silenciosamente.
- A conexão RDC apresentou timeout intermitente durante a redação deste plano; testar novamente ao iniciar a execução.
- Scripts start:context não existem, logo o fluxo correto usa diagnóstico convencional. Não adotar Yarn sem verificar.

### Comandos seguros de revalidação (PowerShell pelo RDC)

    Set-Location 'C:\Users\maico\Projects\rdc'
    git status --short --branch
    git log -6 --oneline
    git show --stat --oneline 48c9761
    git diff --check
    Get-Command node,npm,python,cargo,freefall -ErrorAction SilentlyContinue
    node -p "require('./package.json').scripts['start:context'] || 'SEM_SCRIPT'"
    Get-ChildItem -Force -Name

Não executar checkout, reset, clean, stash, pull, push, migrations ou remoções como suposta etapa inocente. Primeiro verificar alterações que outro agente ou usuário pode ter feito desde este documento.

## 3. Infraestrutura RDC já existente e pontos de entrada

Arquivos **observados** durante análise anterior:

- src/server.ts: registro/listagem de ferramentas MCP e dispatcher principal. Importa child MCPs Windows, Chrome, Freefall e PowerShell, e ferramentas de áudio. A partir de a27b8f7, list_tools também inclui Freefall e o dispatch aceita freefall_bridge e freefall_*.
- src/child-mcp/windows.ts: cliente MCP via @modelcontextprotocol/sdk/client/index.js + StdioClientTransport; inicialização preguiçosa, controle de conexão, estado persistido em ~/.rdc/windows-mcp-status.json, listagem e chamada de ferramentas com prefixo windows_. Lê RDC_WINDOWS_MCP_ENABLED, RDC_WINDOWS_MCP_COMMAND, RDC_WINDOWS_MCP_ARGS. Emite orientação de USER_CONTROL.
- src/child-mcp/freefall.ts: bridge Freefall MCP já implementada preliminarmente em a27b8f7; conexão lazy, resolutor de executável gerenciado, status JSON, listTools e callTool. Verificar compatibilidade Windows, timeout, tratamento de falhas e política de habilitação.
- scripts/setup-freefall.ps1: instalador de venv e dependências do Freefall em commit upstream fixado. Não executar automaticamente.
- src/child-mcp/chrome.ts: integração Chrome DevTools MCP; mudanças locais já incorporadas ao checkpoint. Não substituir por automação de tela quando DOM/CDP for superior.
- src/child-mcp/powershell.ts: bridge PowerShell existente.
- src/child-mcp/rea.ts: bridge REA existente.
- src/tools/audio/transcribe.ts: spawn Python para transcrição de arquivo local; uso atual com áudio WhatsApp, idioma pt, modelos faster-whisper, limite 25 MiB. **Não é, por si só, um pipeline de áudio ao vivo do microfone.**
- src/tools/audio/transcribe_local.py e status_local.py: transcrição/status local, verificar requisitos exatos.
- src/remote-device/desktop-commander-integration.ts: integração remota existente, alterações incluídas no checkpoint.
- scripts/rdc-terminal.mjs: integração terminal existente.
- skills/whatsapp-audio, skills/whatsapp-call, skills/powershell-shared-session, skills/reverse-engineering: conteúdos existentes, não alterar fora do escopo.
- src/server.ts já possui proxy estável windows_mcp e política para estado USER_CONTROL.

Pontos de atenção existentes:

1. USER_CONTROL indica prioridade temporária do usuário, **não** indisponibilidade do Windows MCP. Respeitar status.wait_seconds, pausas, término e movimentos manuais; não simular tomada de controle forçada.
2. Ferramentas Windows/Chrome são opcionais, podem estar desabilitadas e podem falhar independentemente. Essa propriedade deve continuar verdadeira para Freefall.
3. O conector é mcp__RDC__. Não trocar pelo mcp__Remote_Desktop_Commander__ só por nome parecido.
4. Não duplicar funções ou nomes MCP existentes. Inspecionar os esquemas vigentes antes de criar proxies.
5. Observar comportamento dos filtros shouldIncludeTool, registro de ferramentas, tipagem ServerResult e contratos de transporte antes de alterar server.ts.
6. O servidor MCP usa stdio. Jamais escrever logs no stdout da sessão MCP; usar stderr/logging existente.

## 4. Freefall: fatos conhecidos e limitações

Repositório: https://github.com/walidboulanouar/freefall. Na análise anterior, foram consultados README, árvore de arquivos, documentação de Windows e o arquivo src/freefall/mcp/__init__.py. **Não houve auditoria completa, execução ou teste do Freefall no computador.** Verificar revisão/commit remoto antes de integrar, e registrar o commit ou tag adotado.

O Freefall combina observação de tela, agentes, ações nativas, checagens de segurança, modos de operação, sessões e MCP. Segundo documentação consultada, Windows e Linux têm suporte preview; recursos de macOS não devem ser presumidos no Windows.

### API MCP que aparece no código lido

- freefall_observe: último quadro JPEG e metadados da sessão.
- freefall_run_task: cria tarefa e devolve identificador.
- freefall_task_status: estado e resultado de uma tarefa.
- freefall_tasks: lista tarefas ativas, enfileiradas, concluídas ou paradas.
- freefall_act: ações validadas no modo atual.
- freefall_point: passo visual orientado por instrução (exige configuração de ponteiro/cliente apropriado).
- freefall_decide: verificações do tipo predicado/escolha/escala.
- freefall_stop: cancela tarefa/comandos pendentes.
- freefall_set_mode: define modo suportado enquanto inativo.

Modos documentados: dry-run, background, drive, guide. **Drive exige consentimento explícito no aplicativo**. A documentação Windows consultada indicava que o binário Windows de linha de comando ainda podia recusar drive pela ausência de UI de consentimento: verificar o estado atual e nunca contornar. Background requer aplicação-alvo e limites de janela/processo; ações sem foco têm restrições. O sistema pode exibir indicadores nativos de captura. Não prometer retirar barras/avisos do sistema operacional.

No código Freefall MCP, a função build cria FastMCP e a função run pode usar stdio ou HTTP local. No Windows existe ponte com brain via loopback e token, com fallback local em certas condições. Uma conexão MCP estabelecida NÃO garante que haja captura/controlador Windows operacional: criar teste end-to-end.

Arquivos prioritários para auditoria do upstream:

    src/freefall/mcp/__init__.py
    src/freefall/server/session.py
    src/freefall/server/dispatch.py
    src/freefall/brain/loop.py
    src/freefall/act/windows.py
    src/freefall/safety/gate.py
    clients/windows/README.md
    clients/windows/src/uia.rs
    clients/windows/src/background.rs
    clients/windows/src/win/capture.rs
    clients/core/src/consent.rs
    clients/core/src/runner.rs
    protocol/freefall-protocol.v1.json
    pyproject.toml
    LICENSE
    SECURITY.md

Ajustar a relação de arquivos segundo o upstream real; não presumir assinaturas nem compatibilidade.

## 5. Arquitetura proposta: composição, não substituição

Fluxo conceitual:

    Usuário (texto / voz / controle manual)
       -> RDC MCP + coordenador de sessões
          -> comandos de código: terminal, arquivos, PowerShell, REA (já existentes)
          -> navegador: Chrome/CDP (já existente)
          -> desktop legado: Windows MCP (já existente e fallback)
          -> desktop nativo opcional: Freefall MCP (novo)
       -> resultados, progresso, confirmação de risco, log estruturado e cancelamento

**Estratégia já iniciada no commit a27b8f7:** src/child-mcp/freefall.ts existe e a proxy atual se chama **freefall_bridge** (não freefall_mcp), com status/list_tools/call e exposição das ferramentas freefall_* via listagem. Auditar e testar a implementação existente antes de expandir. As variáveis abaixo distinguem comportamento atual e proposta:

- RDC_FREEFALL_ENABLED=0 desabilita explicitamente a bridge. Com executável gerenciado presente, a ausência dessa variável NÃO impede carregamento (comportamento atual; decidir se deve ser opt-in).
- RDC_FREEFALL_ENABLED=1 permite tentar executar freefall via PATH caso a instalação gerenciada não exista.
- RDC_FREEFALL_COMMAND: caminho explícito do executável MCP Freefall (atual).
- RDC_FREEFALL_ARGS: argumentos JSON do executável; default atual ['mcp'].
- RDC_FREEFALL_CONNECT_TIMEOUT_MS / RDC_FREEFALL_CALL_TIMEOUT_MS: propostas ainda NÃO implementadas.

Não adicionar flags fantasmas ao README. Não inserir comandos de instalação no startup do servidor MCP. Não repassar credenciais da máquina desnecessariamente ao subprocesso; sanitizar env quando possível. Se usar HTTP/WS, limitar a loopback, autenticar e verificar proteção de origem. Evitar rodar dois backends controlando mouse/teclado ao mesmo tempo.

### Seleção do backend

- Para tarefas de arquivos, código, terminal e APIs: ferramentas RDC originais.
- Para DOM e navegação web: Chrome MCP preferencial, observando regras de autorização.
- Para interação visual/nativa Windows: Freefall quando modo, sessão, aplicação-alvo e disponibilidade forem compatíveis.
- Se Freefall inoperante/não instalado: Windows MCP existente ou erro explícito. Fallback automático apenas quando a ação for idempotente/segura, evitando repetir cliques ou envios com efeito externo.
- Logs devem indicar o backend efetivamente usado, sem expor dados sensíveis.

### Contrato interno recomendado (projeto, não código implementado)

- RuntimeStatus: disabled, starting, ready, unavailable, degraded, error; timestamp, versão, último erro redigido.
- Task: id interno, id externo Freefall (se existir), origem text/voice/tool, targetApp, mode, estado queued/running/needs_input/completed/stopped/failed, timestamps, provider, event log.
- Ownership: user, rdc, freefall; precedência de entrada física e comando de parar.
- Comandos principais: observe, submitTask, getTaskStatus, listTasks, cancelTask, setMode, handoff.
- Event stream: queued, started, progress, ownershipChanged, needsInput, stopped, completed, failed.
- Timeout/cancelamento: vínculo entre cancelamento local e freefall_stop; proteção contra tarefas órfãs.
- Idempotência: chave de pedido e rastreamento do último resultado antes de retries.
- Telemetria: tempo de conexão, round-trip da ferramenta, latência voz->texto->ação, taxa de falha, número de handoffs, operações abortadas.

## 6. Voz no Windows: desenho de produto, sem presunção de prontidão

Objetivo: enquanto usuário usa VS Code/Chrome/outro aplicativo, pode acionar voz e solicitar tarefas em português brasileiro; o RDC executa somente ações autorizadas e mostra feedback de forma não intrusiva.

Fases funcionais:

1. Push-to-talk por atalho configurável ou botão visível. Capturar microfone localmente com indicadores de atividade; o usuário escolhe dispositivo.
2. Transcrição pt-BR em fluxo curto ou por turno, preferindo reutilizar dependências de STT já disponíveis, mas o transcritor atual é de arquivo. Investigar WASAPI/Media Foundation/gravador local e formato de áudio, latência, ruído, VAD e empacotamento. Sem gravação permanente por padrão.
3. Normalização da intenção: separar diálogo de comando, distinguir "parar"/"cancelar"/"não faça" e identificar ações com consequência.
4. Roteamento para Chrome/Windows/Freefall/terminal, sem mandar toda frase indiscriminadamente a um agente controlador de tela.
5. Feedback em texto/áudio opcional, com estado ouvindo/processando/atuando/aguardando permissão.
6. Só depois avaliar wake word e escuta contínua, opt-in e com indicador inequívoco, proteção contra sons do próprio sistema e comandos acidentais.

Exemplos de intenções desejadas:

- "Abra o VS Code no projeto RDC."
- "Leia o erro atual e explique."
- "Clique naquele botão azul", exigindo desambiguação quando houver múltiplos alvos.
- "Continue a tarefa, mas não mexa na janela onde estou trabalhando."
- "Pare, vou assumir o controle."
- "Qual é o estado da última tarefa?"

Não prometer controlar livremente o Windows em background: o Freefall Windows pode restringir ações a uma janela-alvo e modos específicos. Comandos arriscados ou ambíguos exigem confirmação pontual; o objetivo de menos prompts não autoriza supressão de consentimentos de segurança.

## 7. Segurança, privacidade e UX de controle

- Qualquer movimento/tecla humana, pausa, Esc de emergência e comando de parada devem ter precedência. Nunca burlar restrições de consentimento do Freefall.
- Não capturar campos de senha, credenciais, informações bancárias ou conteúdo privado sem necessidade. Preferir modo privado/targetApp quando disponível; avaliar isolamento e blackouts.
- Ações externas irreversíveis (enviar mensagens, publicar, excluir, pagar, alterar infra) exigem autorização contextual apropriada.
- Não gravar áudio/tela por padrão; se habilitar gravação/diagnóstico, definir retenção, consentimento e mascaramento de logs.
- Indicador claro do backend ativo, aplicativo-alvo, permissões e tarefa corrente.
- Uma única sessão de controle do desktop por vez; concorrência para tarefas não visuais é possível se não conflitar.
- Não insistir em chamadas após USER_CONTROL; esperar conforme protocolo, aceitar término, evitar corrida por foco.
- Mantenha o Chrome com automação CDP original. O usuário gostaria de reduzir prompts de automação do Chrome, mas não se deve propor ocultar ou contornar avisos impostos pelo navegador. Investigar apenas estratégias legítimas com consentimento persistente onde suportado.

## 8. Implementação incremental em commits

**Etapa 0 — Auditoria e baseline.**
- Confirmar branch/HEAD/working tree atuais, checkpoint, arquivos locais, instruções de projeto, build e testes existentes; registrar latência de 3-5 operações representativas.
- Identificar se Freefall já está instalado e como sua CLI/MCP é iniciada no Windows, sem instalar nem alterar sistema.
- Rever LICENSE/SECURITY upstream e opções legítimas de distribuição.
- Entrega: registro de estado, matriz de compatibilidade Windows, baseline e plano revisado.
- Marco: checkpoint existente 48c9761, revalidar.

**Etapa 1 — Auditar e consolidar a bridge MCP Freefall existente (a27b8f7).**
- Revisar src/child-mcp/freefall.ts: conexão lazy, fechamento/reconexão, status, timeouts e mensagens de erro redigidas.
- Confirmar listTools/callTool integrados ao src/server.ts sem regressão no dispatch ou filtros.
- Validar indisponibilidade e ausência de runtime sem travar a listagem de ferramentas principais.
- Testes com fake MCP: habilitado/desabilitado, tool discovery, erro de processo, call, reconnect, timeout, fechamento.
- Commit sugerido: feat: add optional Freefall MCP bridge.

**Etapa 2 — Runtime Windows real.**
- Confirmar instalação e execução Windows dos binários e brain necessários. Instalações só com análise e consentimento quando houver impacto.
- Validar screen observe, tarefa dry-run, task_status, cancel e modo background restrito em aplicativo de teste.
- Não avançar se API só funcionar no macOS. Documentar bloqueios e alternativa de reaproveitamento de UIA/Windows MCP.
- Commit sugerido: feat: validate Freefall Windows runtime and diagnostics.

**Etapa 3 — Orquestração híbrida e sessões.**
- Introduzir camada pequena de seleção de backend, fila, ownership, progresso e cancelamento.
- Proibir execução duplicada no fallback e impor limites por aplicação.
- Definir política explícita para timeout e retomada de sessão.
- Commit sugerido: feat: coordinate hybrid desktop sessions.

**Etapa 4 — Voz pt-BR MVP.**
- Implementar microfone push-to-talk local, STT, estados, roteamento seguro e interrupt.
- Reusar transcrição existente quando útil, sem acoplar a voz ao WhatsApp.
- Testes com áudios simulados e, após consentimento, teste manual de microfone.
- Commit sugerido: feat: add opt-in pt-BR voice control.

**Etapa 5 — Feedback e interface.**
- Definir a UI conforme implementação atual: controle discreto de sessão, estado, fila, foco, autorização e parada.
- Não introduzir framework novo desnecessariamente.
- Commit sugerido: feat: add RDC Live session feedback.

**Etapa 6 — Performance e estabilização.**
- Medir e otimizar recapturas, reconexões, polling, imagens e repetição de list_tools.
- Testar conflito Chrome/Windows, user takeover, finalização inesperada e recuperação.
- Comparar antes/depois e registrar limites; versão/commit upstream fixado.
- Commit sugerido: perf: improve hybrid desktop responsiveness.
- Finalizar teste de regressão e documentação de uso.

## 9. Plano de testes e aceitação

Testes estáticos e de integração, escolhidos após verificar scripts reais:

    npx tsc --noEmit
    npm run build
    npm run test
    npm run validate:tools

Atenção: build e test geram arquivos em dist ou diretórios de testes; avaliar impacto antes. Não executar comandos desconhecidos nem atualizar dependências por reflexo. Em máquinas em uso, testes GUI apenas em aplicativo neutro e com respeito ao usuário.

Cenários mínimos:

- Freefall desligado: todas as ferramentas RDC anteriores continuam disponíveis.
- Freefall falha ao iniciar: nenhuma falha global do servidor; erro legível e status correto.
- Descoberta MCP correta e sem colisões de nomes.
- Modo dry-run realmente não realiza ações no desktop.
- Background fica limitado à aplicação-alvo e às ações permitidas.
- Usuário move mouse ou solicita parada: controlador cede controle imediatamente.
- Queda de subprocesso não deixa estado running eterno.
- Tarefa interrompida não é repetida por fallback sem confirmação.
- Voz pt-BR reconhece comando, recusa áudio incerto/consequencial sem confirmação e interrompe quando solicitada.
- Interação Chrome ainda funciona independentemente do Freefall.
- Dados sensíveis não aparecem em logs nem em capturas de teste.
- Teste comparativo de latência real com baseline, reportando números e variabilidade.

Definição de pronto para MVP: uma tarefa não destrutiva iniciada por texto e uma iniciada por voz via push-to-talk, rastreadas até conclusão ou cancelamento, com fallback funcional, testes passando e demonstração de user takeover. Não chamar de "completo" só porque Freefall aparece em list_tools.

## 10. Versionamento, rollback e cuidados Git

Estado confirmado em consulta anterior:

    branch: feat/rdc-live-freefall
    checkpoint: 48c9761 (chore: checkpoint RDC before Freefall integration)
    bridge Freefall commitada: a27b8f7 (feat: integrate Freefall MCP runtime)

ANTES de novo commit:

    git status --short --branch
    git log -5 --oneline
    git diff --check

Para criar commits:

- Um commit por funcionalidade validada.
- Fazer git add por arquivo específico, evitando git add . ou -A indiscriminado.
- Revisar git diff --cached, segredos, binários, backup, caminhos absolutos pessoais.
- Registrar hash de cada etapa e alterações na documentação.
- Não incluir src/child-mcp/chrome.ts.bak-20261028 nem artefatos gerados.
- Não executar git push sem autorização específica.

Rollback não destrutivo recomendado:
- Para desfazer um commit já aplicado e compartilhado, preferir git revert <hash>, após avaliar alterações posteriores.
- Para experimentar alternativa sem tocar na branch, criar outra branch a partir do checkpoint em worktree separado, conforme recursos locais e riscos.
- Para comparar estado original, usar git show 48c9761:<caminho> ou git diff 48c9761..HEAD.
- NÃO usar git reset --hard, git clean -fd ou sobrescrever alterações locais sem autorização.

Importante: o checkpoint é o ponto de retorno **do código versionado**, não backup automático de venv, segredos, ambiente, programas instalados ou dados fora do repo. Registrar dependências/configurações externas separadamente e não fazer mudanças de sistema sem necessidade.

## 11. Operação do RDC pelo Astra: procedimento obrigatório

1. Descobrir ferramentas reais mcp__RDC__ e assinaturas. Não confundir com mcp__Remote_Desktop_Commander__.
2. Chamar get_config para confirmar host, sistema, diretórios autorizados, shell e versão.
3. Localizar e validar raiz do projeto (caminho informado acima); ler regras AGENTS/README/documentação específica.
4. Inspecionar package.json, scripts, dependências e package-lock. Se start:context existir futuramente, inspecionar efeitos; rodar yarn start:context SOMENTE se Yarn apropriado e script comprovadamente seguro. Na inspeção atual, script ausente.
5. Git status, commit baseline e proteção de arquivos pendentes antes de editar.
6. Ler seletivamente src/server.ts, child MCPs, áudio e testes; identificar contratos exatos de entrada e saída.
7. Auditar Freefall upstream de forma suficiente para confirmar Windows, consentimento, distribuição, APIs e requisitos. Não copiar módulos blindly.
8. Planejar a menor mudança por etapa, implementar com edit_block para alterações pequenas e write_file para novos arquivos.
9. Rodar validações de sintaxe, testes relevantes, integração fake, teste real só em ambiente permitido.
10. Commit por etapa; coletar hash, descrever o que passou, o que não passou, a próxima operação.
11. Se RDC der timeout, diagnosticar conectividade; não substituir silenciosamente por outro conector de desktop nem alegar execução não realizada.
12. Evitar imprimir arquivos de credenciais, base64, SVG gigantes, dumps de ambiente, logs excessivos ou comandos destrutivos.

### Ferramentas RDC disponíveis anteriormente

get_config, start_process, read_process_output, interact_with_process, list_sessions, list_directory, read_file, read_multiple_files, edit_block, write_file, ferramentas Windows, Chrome e áudio. Confirmar disponibilidades novamente a cada sessão; descobertas anteriores não garantem conexão atual.

## 12. Decisões ainda abertas que Astra deve resolver tecnicamente

- É viável iniciar freefall mcp no Windows atual usando um ambiente Python isolado, mantendo executável e brain corretos?
- O Freefall para Windows oferece controle real do app desejado em background sem roubar foco? Quais ações são suportadas hoje?
- A conexão deve ser stdio MCP local (preferencial pela compatibilidade com o RDC) ou loopback autenticado para sessões persistentes?
- Como lidar com suporte a frames JPEG, tamanho de mensagens MCP, streaming e custo de contexto?
- A voz precisa de um host desktop separado ou o processo atual oferece captura local de microfone? Qual interface usa menos alterações?
- Como garantir ownership entre Freefall, Windows MCP e controle físico, inclusive pausa e cancelamento?
- Quais métricas provam que a experiência ficou mais rápida? Registrar baseline e metas realistas, não declarar números inventados.
- Que parte do upstream pode ser dependência isolada em vez de fork, mantendo MIT, créditos, LICENSE e changelog?

Decidir usando o código e testes reais; documentar divergências deste plano.

## 13. Critérios para relatório ao usuário

Ao concluir cada etapa, informar objetivamente:
- arquivos criados ou alterados (caminhos),
- diferenças funcionais versus situação anterior,
- comandos/testes executados e resultados observados,
- branch/HEAD/novo commit,
- como ativar/desativar a função, permissões e dependências,
- passo seguro de rollback e quaisquer bloqueios.

Nunca escrever "instalado", "funcionando", "integrado" ou "testado" sem evidência. Distinguir planejamento de código implementado e um proxy MCP de um runtime Windows efetivamente operacional.

## 14. Referências

- RDC local: C:\Users\maico\Projects\rdc.
- Freefall upstream: https://github.com/walidboulanouar/freefall
- Freefall MCP: https://github.com/walidboulanouar/freefall/blob/main/src/freefall/mcp/__init__.py
- Freefall Windows: https://github.com/walidboulanouar/freefall/tree/main/clients/windows
- Freefall protocol: https://github.com/walidboulanouar/freefall/blob/main/protocol/freefall-protocol.v1.json

## 15. Instrução executiva para Astra

"Utilize este documento como handoff, não como prova de implementação. Acesse o Windows com o conector mcp__RDC__, revalide Git/ambiente e arquitetura atual, preserve o checkpoint 48c9761 e demais alterações do usuário, audite o Freefall para Windows e audite a bridge Freefall já existente no commit a27b8f7 sem quebrar nenhuma ferramenta RDC. Evolua em commits pequenos com testes e rollback. Depois valide runtime real, orquestração e voz pt-BR. Continue executando enquanto houver acesso e tarefas seguras, sem retornar apenas uma promessa ou um plano. Não publique remotamente, não contorne consentimentos e não invente resultados."
