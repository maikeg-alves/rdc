import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import os from 'node:os';import path from 'node:path';
const p=path.join(os.homedir(),'Documents','PowerShell','Modules','PowerShell.MCP','1.16.0','bin','win-x64','PowerShell.MCP.Proxy.exe');
const c=new Client({name:'rdc-pairing-inspect',version:'0.1.0'},{capabilities:{}});
try{await c.connect(new StdioClientTransport({command:p,args:[],stderr:'pipe'}));const r=await c.listTools();console.log(JSON.stringify(r.tools.filter(x=>['connect_remote_console','execute_remote_command','disconnect_remote_console'].includes(x.name)),null,2));}finally{await c.close();}
