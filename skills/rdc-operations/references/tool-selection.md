# SeleÃ§Ã£o de ferramentas
Descubra as capacidades reais do namespace `mcp__RDC__` e consulte descriÃ§Ãµes e schemas. NÃ£o suponha que nomes exemplificados existam. Confirme mÃ¡quina, SO, diretÃ³rio e destino. Reaproveite a descoberta durante a tarefa.

| OperaÃ§Ã£o | PreferÃªncia |
|---|---|
| Ambiente | get_config, se disponÃ­vel |
| Arquivos | list_directory, read_file, search_files |
| EdiÃ§Ã£o | edit_block; write_file para novos arquivos |
| Recursos Windows/Linux | MCP especializado dentro do RDC |
| Scripts, builds, testes | start_process ou executor remoto adequado |
| Processos longos | read_process_output, interact_with_process, list_sessions |

Escolha a ferramenta especÃ­fica que satisfaÃ§a a operaÃ§Ã£o com menor risco e custo. NÃ£o use terminal para contornar ferramenta nativa adequada. Se a ferramenta especÃ­fica nÃ£o funcionar, diagnostique e avalie outra ferramenta RDC ou terminal remoto. NÃ£o substitua automaticamente por outro conector. Agrupe leituras independentes quando suportado; mantenha operaÃ§Ãµes dependentes em ordem. NÃ£o repita chamadas idÃªnticas sem justificativa.
