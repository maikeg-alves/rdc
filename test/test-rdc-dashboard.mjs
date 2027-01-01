import { Dashboard } from '../scripts/rdc-dashboard.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripVTControlCharacters as plain } from 'node:util';
const info = { tunnel:'online', start:0, stats:['Memória'], machine:'DESKTOP', version:'0.3.1', git:'main' };
const event = (id,status) => ({ id, status, timestamp:new Date(0).toISOString(), tool:'read_file', args:{path:'src/file.ts'},result:{textPreview:'private\n\x1b[2Jsnippet'} });
const render = (d,w=110,h=15) => d.frame(info,w,h,8000).map(plain).join('\n');
test('same tool with overlapping IDs, duplicates and late starts',()=>{
  const d = new Dashboard();
  d.push(event('a','started')); d.push(event('b','started'));
  d.push(event('b','success')); d.push(event('b','success'));
  assert.match(render(d),/1\/2 finalizadas/);
  d.push(event('a','error')); d.push(event('a','started'));
  assert.equal(d.active.size,0); assert.equal(d.ok,1); assert.equal(d.errors,1);
  assert.match(render(d),/Aguardando próxima/);
});
test('output hidden until expanded, selection stays on the same event',()=>{
  const d = new Dashboard(); d.push(event('a','success'));
  assert.doesNotMatch(render(d),/private/);
  d.key('\r'); d.push(event('b','started'));
  assert.match(render(d),/snippet/); assert.equal(d.selected.id,'a');
  assert.ok(!d.frame(info,110,15).join('').includes('\x1b[2J'));
  d.key('\x1b'); d.key('g'); assert.equal(d.selected,null);
});
test('debug isolated and panes fit on resize',()=>{
  const d = new Dashboard(); d.log('tunnel-only'); d.push(event('a','started'));
  assert.doesNotMatch(render(d),/tunnel-only/);
  d.key('d'); assert.match(render(d),/tunnel-only/);
  for (const k of ['s','p','c','d','d']) {
    d.key(k);
    for (const w of [35,45,60,80,100,125]) {
      const frame = d.frame(info,w,10,8000);
      assert.ok(frame.length<=10);
      for (const row of frame) assert.ok(plain(row).length<w,plain(row));
    }
  }
});

test('persistent header follows activity and adapts to terminal size', () => {
  const d = new Dashboard();
  d.push(event('a','started'));
  assert.match(render(d,110,24), /█ ▀   ▀ █/);
  d.push(event('a','success'));
  d.key('k');
  const history = render(d,110,24);
  for (const part of ['██████╗  ██████╗  ██████╗','RDC v0.3.1','DESKTOP','main','Conectado','HISTÓRICO','read_file']) {
    assert.ok(history.includes(part), part);
  }
  for (const [w,h] of [[110,24],[66,18],[65,18],[90,17],[45,12]]) {
    const lines = d.frame({...info, tunnel:'offline', machine:'X'.repeat(120)},w,h,90000).map(plain);
    assert.equal(lines.length,h);
    assert.ok(lines.every(s => s.length <= w-2));
    assert.equal(lines[0].includes('█'), w >= 66 && h >= 18);
    assert.ok(lines.join('\n').includes('Desconectado'));
  }
  d.key('c');
  assert.ok(!render(d,110,24).includes('█'));
});

test('MCP panel distinguishes initialization, configuration and failure', () => {
  const d = new Dashboard();
  const data = {...info, chrome:'online', insomnia:'READY', processState:'ready',
    mcp:{status:'ok',details:{initialize:{ok:true,protocol_version:'2025-11-25'}}}};
  const draw = (w=110,h=24) => d.frame(data,w,h,1000).map(plain);
  assert.match(draw()[1],/MCP Online/);
  assert.match(draw()[2],/Chrome Online/);
  assert.match(draw()[3],/Insomnia Configurado/);
  d.key('M');
  assert.match(draw().join('\n'),/Protocolo MCP 2025-11-25/);
  data.mcp = {status:'degraded',state:'failed',reason_code:'mcp_discovery_error'};
  assert.match(draw().join('\n'),/MCP +Falha +· mcp_discovery_error/);
  data.mcp = null;
  assert.match(draw()[1],/MCP Sem confirmação/);
  for (const w of [45,66,95,96,120]) assert.ok(draw(w).every(s=>s.length<=w-2));
  d.key('m');
  assert.match(draw().join('\n'),/ATIVIDADE/);
});

test('mascot moves at rest and SSH timeout overrides successful process launch', () => {
  const d = new Dashboard();
  const screen = t => d.frame(info,120,28,t).map(plain);
  assert.notDeepEqual(screen(1000).slice(0,6),screen(1500).slice(0,6));
  const ssh = {...event('ssh','started'),category:'ssh', action:'connect', target:'demo@host', ssh:{port:2222}};
  d.push(ssh);
  assert.match(screen(1000)[5],/SSH .*▶.*demo@host:2222/);
  assert.notEqual(screen(1000)[5],screen(1200)[5]);
  d.push({...ssh,status:'success',durationMs:6199,result:{textPreview:'Initial output:\nPseudo-terminal will not be allocated\r\nssh: connect to host host port 2222: Connection timed out\r\n'}});
  assert.equal(d.errors,1);
  assert.equal(d.ok,0);
  assert.match(screen(8000)[5],/SSH · Falha.*6.2 s.*Tempo esgotado/);
  assert.match(render(d),/× SSH · Falha/);
  d.key('m');
  assert.match(render(d,120,30),/demo@host:2222/);
});
