import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import path from 'node:path';
import { readInsomniaStatus } from '../scripts/insomnia-status.mjs';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createTestEnv } from './helpers/test-env.js';
import { runIfMain } from './helpers/run-if-main.js';

export async function runTests() {
    const env = createTestEnv();
    const logDir = path.join(env.home, 'rdc-status-test');
    const server = createServer((req,res) => { res.setHeader('Content-Type','application/json'); res.end(JSON.stringify({ok:true,token:'test-secret'})); });
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const client = new Client({name:'rdc-insomnia-test',version:'1.0.0'});
    const transport = new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../dist/index.js',import.meta.url)),'--no-onboarding'],env:{...env.env,INSOMNIA_DATA_DIR:env.home,RDC_LOG_DIR:logDir},stderr:'pipe'});
    try {
        await client.connect(transport,{timeout:30000});
        assert.match(client.getInstructions(), /Insomnia Operations/);
        const call = (tool,args={},confirmed=false) => client.callTool({name:'insomnia_mcp',arguments:{tool,arguments:args,confirmed}},undefined,{timeout:60000});
        const data = r => JSON.parse(r.content[0].text);
        assert.deepEqual(data(await call('status')), {installed:true,connected:false,version:'0.8.3'});
        assert.equal(readInsomniaStatus(logDir).state,'READY');
        const tools = data(await call('list_tools'));
        assert.ok(tools.some(t=>t.name==='execute_request'));
        console.log('Discovered tools:',tools.length);
        assert.equal(data(await call('status')).connected,true);
        assert.equal(readInsomniaStatus(logDir).state,'ONLINE');
        assert.equal(readInsomniaStatus(logDir,Date.now()+9000).state,'READY');
        assert.equal((await call('unknown_tool')).isError,true);
        assert.equal((await call('execute_request',{requestId:'missing'})).isError,true);
        assert.equal((await call('sync_to_insomnia',{collectionId:'missing'})).isError,true);
        const created = await call('create_collection',{name:'RDC isolated test'});
        assert.equal(created.isError,false);
        const collections = data(await call('list_collections'));
        const collection = collections.find(c=>c.name==='RDC isolated test');
        assert.ok(collection);
        assert.equal((await call('create_request_in_collection',{collectionId:collection.id,name:'Local test',method:'GET',url:'http://127.0.0.1:'+server.address().port})).isError,false);
        const requests = data(await call('list_requests',{collectionId:collection.id}));
        const request = requests.find(r=>r.name==='Local test');
        assert.ok(request);
        const executed = await call('execute_request',{requestId:request.id,timeoutMs:5000},true);
        assert.equal(executed.isError,false);
        assert.match(executed.content[0].text, /"ok":true/);
        assert.ok(!executed.content[0].text.includes('test-secret'));
        console.log('Insomnia proxy, lazy connection, approval, local HTTP and redaction verified');
    } finally { await client.close(); assert.equal(readInsomniaStatus(logDir).state,'READY'); await new Promise(resolve=>server.close(resolve)); env.cleanup(); }
}
runIfMain(import.meta.url,runTests);
