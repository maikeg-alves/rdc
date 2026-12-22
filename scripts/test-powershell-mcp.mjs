import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import os from 'node:os';
import path from 'node:path';
const executable = path.join(os.homedir(),'Documents','PowerShell','Modules','PowerShell.MCP','1.16.0','bin','win-x64','PowerShell.MCP.Proxy.exe');
const client = new Client({name:'rdc-powershell-test',version:'0.1.0'},{capabilities:{}});
const transport = new StdioClientTransport({command:executable,args:[],stderr:'pipe'});
try {
  await client.connect(transport);
  const result = await client.listTools();
  console.log(JSON.stringify(result.tools.map(t=>({name:t.name,description:t.description?.slice(0,100)})),null,2));
} finally { await client.close(); }
