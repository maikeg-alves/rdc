# Coordenador de máquinas RDC

O coordenador opcional publica um único servidor MCP por stdio. Ele executa o
RDC local como processo filho e acessa outros computadores por SSH autenticado.
O servidor padrão continua disponível em `dist/index.js`.

## Configuração

1. Compile o projeto com `npm run build` em cada computador que executará o RDC.
2. No computador que hospeda o coordenador, configure um alias SSH para cada
   máquina remota em `~/.ssh/config`. Defina também `expectedHostname` com o nome real do Windows. O servidor SSH remoto deve estar disponível
   e a autenticação por chave deve funcionar sem interação. Verifique a chave
   do host antes de aceitar sua impressão digital.
3. Copie `rdc-nodes.example.json` para um arquivo privado e ajuste o alias,
   o usuário e o caminho remoto. `remoteCommand` é um comando fixo definido
   pelo administrador, executado pelo shell SSH remoto. Nunca inclua senhas.
   O comando precisa iniciar o servidor MCP stdio e não deve imprimir banners
   no stdout. Use um caminho absoluto para Node se ele não estiver no PATH remoto.
4. Defina `RDC_NODES_CONFIG` com o caminho absoluto desse arquivo no ambiente
   do processo MCP e inicie `node dist/node-coordinator.js`.
5. Configure o cliente MCP ou túnel para iniciar esse comando. Atualize a lista
   de ferramentas no cliente. O túnel e as máquinas precisam estar ativos.

Sem `RDC_NODES_CONFIG`, apenas o RDC local é iniciado.

## Uso

- `rdc_nodes_status` verifica cada conexão e retorna estado, última verificação,
  última conexão bem-sucedida e erro quando houver.
- `rdc_node_tools` recebe `nodeId` e retorna as ferramentas e seus schemas.
- Ferramentas publicadas com o prefixo `<nodeId>__` executam no nó indicado.
- `rdc_node_call` recebe `nodeId`, `tool` e `arguments` para encaminhar uma
  chamada pelo nome original, inclusive quando o cliente não atualiza a lista.

O coordenador verifica os nós a cada 30 segundos e tenta reconectar. O estado
online exige handshake MCP, ping e listagem de ferramentas bem-sucedidos.
Chamadas de ferramentas não são repetidas automaticamente após falha ou timeout.
Cada nó mantém suas próprias permissões e configuração do RDC.

## Limitações

O status inclui o hostname informado pelo RDC. Para nós SSH, o coordenador exige
que esse hostname corresponda a `expectedHostname`, além da verificação da chave
SSH. Compile a versão atual do RDC no computador remoto. O coordenador não liga computadores, instala SSH ou altera
firewall. Se o cliente não aceitar notificações de mudança de ferramentas, use
`rdc_node_call` ou atualize a conexão MCP.

O serviço remoto do Desktop Commander e seus dispositivos cadastrados são uma
integração separada. Este coordenador não altera esse serviço nem resolve, por si
só, falhas de inicialização do túnel MCP.
