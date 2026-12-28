---
name: rdc-operations
description: Use ao acessar o computador autorizado via RDC, desenvolver ou corrigir projetos, consultar ou editar arquivos remotos, executar comandos, diagnosticar infraestrutura, integrar sistemas e validar alteraÃ§Ãµes. Seleciona ferramentas MCP adequadas, obtÃ©m contexto automaticamente e conduz tarefas autorizadas atÃ© a conclusÃ£o.
---
# RDC Operations

## Regras obrigatÃ³rias
- Priorize `mcp__RDC__`; nÃ£o confunda com `mcp__Remote_Desktop_Commander__`, terminal local da IA ou containers.
- Descubra ferramentas e assinaturas reais antes de operar. Prefira ferramentas nativas e especÃ­ficas do sistema operacional quando adequadas; use o terminal remoto para scripts, builds, testes ou quando for a melhor alternativa.
- Obtenha contexto suficiente antes de editar. Em Node.js, inspecione `scripts.start:context`; execute `yarn start:context` se o projeto usar Yarn e o script for seguro. Se inexistente ou inviÃ¡vel, obtenha contexto diretamente pelo RDC.
- Uma autorizaÃ§Ã£o de implementaÃ§Ã£o cobre etapas necessÃ¡rias dentro do escopo, nÃ£o operaÃ§Ãµes destrutivas ou externas que exijam autorizaÃ§Ã£o adicional.
- Continue apÃ³s cada etapa intermediÃ¡ria. NÃ£o encerre apenas para anunciar a prÃ³xima aÃ§Ã£o. Investigue erros, adapte a estratÃ©gia e conclua etapas independentes.
- Preserve cÃ³digo, credenciais, arquitetura e alteraÃ§Ãµes do usuÃ¡rio. NÃ£o invente resultados.
- Valide alteraÃ§Ãµes e corrija falhas pertinentes antes de encerrar. Responda em portuguÃªs brasileiro.

## Fluxo
Identificar objetivo e autorizaÃ§Ã£o â†’ descobrir ferramentas â†’ confirmar ambiente â†’ obter contexto â†’ analisar â†’ implementar â†’ validar â†’ corrigir â†’ concluir.

## ReferÃªncias
Leia `references/tool-selection.md` e `references/autonomous-execution.md` no inÃ­cio de operaÃ§Ãµes RDC. Para projetos, consulte `references/project-discovery.md` e `references/context-discovery.md`. Antes de editar ou validar, consulte as respectivas referÃªncias. Carregue as demais conforme a necessidade, sem reler indiscriminadamente.

| SituaÃ§Ã£o | ReferÃªncia |
|---|---|
| Windows | `references/windows-operations.md` |
| Linux | `references/linux-operations.md` |
| EdiÃ§Ã£o | `references/file-editing.md` |
| Testes e builds | `references/validation.md` |
| Erros e HTTP 429 | `references/error-recovery.md` |
| OperaÃ§Ãµes sensÃ­veis | `references/security.md` |

Use `assets/project-context-template.md` e `assets/execution-checklist.md` como modelos internos, sem criar arquivos no projeto automaticamente.

## CritÃ©rio de parada
Encerre somente apÃ³s concluir e validar o objetivo, quando nÃ£o houver avanÃ§o relevante possÃ­vel por bloqueio real, quando uma informaÃ§Ã£o ou autorizaÃ§Ã£o indispensÃ¡vel estiver ausente, quando houver limite efetivo da plataforma ou quando o usuÃ¡rio pedir interrupÃ§Ã£o. Antes de encerrar, verifique se existe prÃ³xima aÃ§Ã£o necessÃ¡ria, autorizada e viÃ¡vel. Se existir, execute-a. Informe evidÃªncias, limitaÃ§Ãµes e pendÃªncias reais.
