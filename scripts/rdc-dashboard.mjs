import { stripVTControlCharacters as strip } from 'node:util';

const clean = value => strip(String(value ?? '')).replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, ' ');
const line = value => clean(value).replace(/\s+/g, ' ').trim();
const colors = { ink: '231', muted: '146', orange: '208', mint: '85', amber: '221', red: '210', violet: '147', rule: '60' };
const tint = (key, s) => '\x1b[38;5;' + colors[key] + 'm' + s + '\x1b[39m';
const size = ch => /\p{Mark}|\u200d/u.test(ch) ? 0 : /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff01-\uff60]|\p{Emoji_Presentation}/u.test(ch) ? 2 : 1;
function fit(value, width, pad = false) {
  if (width <= 0) return '';
  let out = '', used = 0, last = '';
  for (const c of line(value)) {
    if (used + size(c) > width) {
      if (used === width) { out = out.slice(0, -last.length); used -= size(last); }
      out += '…'; used++; break;
    }
    out += c; used += size(c); last = c;
  }
  return out + (pad ? ' '.repeat(Math.max(0, width - used)) : '');
}
const duration = n => n < 1000 ? n + ' ms' : n < 60000 ? (n/1000).toFixed(1) + ' s' : Math.floor(n/60000) + 'm ' + Math.floor(n/1000)%60 + 's';
const clock = iso => new Date(iso).toTimeString().slice(0, 8);
const verbs = { read_file:'Lendo', read_multiple_files:'Lendo arquivos', list_directory:'Listando', start_process:'Executando', edit_block:'Editando', write_file:'Gravando', start_search:'Buscando', rdc_read_batch:'Lendo em lote', get_file_info:'Consultando' };
function target(e) {
  const a = e.args || {};
  if (a.command) {
    const parts = String(a.command).trim().split(/\r?\n/);
    return line(parts.find(p => p.trim() && !/^(Set-Location |@['"])/i.test(p)) || parts[0]) +
      (parts.length > 1 ? ' · ' + parts.length + ' linhas' : '');
  }
  if (Array.isArray(a.operations)) return a.operations.length + ' operações';
  if (Array.isArray(a.paths)) return a.paths.length + ' arquivos';
  const path = a.path || a.file_path;
  if (path) return (a.pattern ? a.pattern + ' · ' : '') + String(path).split(/[\\/]/).slice(-3).join('/');
  return e.target || a.pageUrl || a.url || a.pattern || (a.pid ? 'PID ' + a.pid : e.action || e.category || '');
}
function summary(e) {
  const s = e.result?.textPreview || '';
  if (e.status === 'error') return line(s.slice(0, 300)) || 'Falha sem mensagem';
  if (e.tool === 'list_directory' && s) return (s.match(/^\[(DIR|FILE)\]/gm) || []).length + ' itens na prévia';
  if (e.tool === 'read_file') return s.match(/\[Reading (\d+) lines/)?.[1]?.concat(' linhas') || '';
  if (e.tool === 'start_process') return line(s.split(/Initial output:\s*/).pop().split('\n').find(x => x.trim() && !/Process started|has finished execution/.test(x)) || '');
  return '';
}

const wordmark = [
  '██████╗  ██████╗  ██████╗',
  '██╔══██╗ ██╔══██╗██╔════╝',
  '██████╔╝ ██║  ██║██║     ',
  '██╔══██╗ ██║  ██║██║     ',
  '██║  ██║ ██████╔╝╚██████╗',
  '╚═╝  ╚═╝ ╚═════╝  ╚═════╝',
];

function mascot(now, busy) {
  const tick = Math.floor(now / (busy ? 180 : 480));
  const eyes = now % 4200 < 190 ? ' ─   ─ ' : busy ? ' ▀   ▀ '
    : [' ▪   ▪ ', '  ▪   ▪', ' ▪   ▪ ', '▪   ▪  '][Math.floor(tick/2)%4];
  const step = tick % 2;
  return [
    step ? '    ▄█' : '     █▄',
    '  ▄██┴██▄',
    ' █' + eyes + '█',
    step ? '▀█▄▄▄▄▄▄▄█▄' : '▄█▄▄▄▄▄▄▄█▀',
    '   █▀▀▀█',
    busy ? (step ? '  ▀▀   ██' : '  ██   ▀▀') : '  ▀▀   ▀▀'
  ];
}

function sshFailure(row) {
  const output = clean(row.result?.textPreview);
  const error = output.match(/^(?:ssh(?:\.exe)?: |[^\n]*?@[^\n]*?: Permission denied|Host key verification failed|Connection (?:closed|reset) by ).*$/im);
  if (/connection timed out|operation timed out/i.test(error?.[0] || '')) return 'Tempo esgotado';
  if (/permission denied/i.test(error?.[0] || '')) return 'Autenticação recusada';
  if (/connection refused/i.test(error?.[0] || '')) return 'Conexão recusada';
  if (error && !/permanently added|warning:/i.test(error[0])) return line(error[0]);
  return '';
}
function serviceList(info, badge, link) {
  const health = info.mcp;
  const init = health?.details?.initialize;
  const state = info.tunnel === 'offline' || info.processState === 'stopped' ? 'offline'
    : health?.state === 'failed' || health?.status === 'degraded' ? 'error'
    : health?.status === 'ok' && init?.ok && info.tunnel === 'online' ? 'online'
    : info.processState === 'starting' ? 'starting' : 'unknown';
  const labels = {online:'Online', offline:'Offline', error:'Falha', starting:'Iniciando',
    checking:'Verificando', unknown:'Sem confirmação', setup:'Configurar', ready:'Configurado'};
  const service = (name, value) => {
    const key = value?.toLowerCase();
    const color = key === 'online' ? 'mint' : ['error','offline'].includes(key) ? 'red' : 'amber';
    return { name, color, label: labels[key] || labels.unknown };
  };
  return [{name:'Túnel', color:badge, label:link}, service('MCP',state),
    service('Chrome',info.chrome), service('Insomnia',info.insomnia)];
}

function masthead(info, width, services, busy, now, ssh) {
  const bot = mascot(now, busy);
  const details = ['RDC  v' + info.version, info.machine, info.git, busy ? 'Em execução' : 'Em espera', '', 'SSH  ·  Sem atividade'];
  const large = width >= 84;

  return wordmark.map((logo, i) => {
    const art = bot[i].padEnd(11) + (large ? '   ' + logo : '');
    const service = services[i];
    const suffix = service ? tint(service.color, '  ● ' + service.name + ' ' + service.label) : '';
    const space = width - art.length - 5 - strip(suffix).length;
    const brand = tint('orange',art) + tint('rule','  │  ');
    if (i === 4) return brand + tint('rule','─'.repeat(space));
    if (i === 5 && ssh) return brand + tint(ssh.color,fit(ssh.text,space));
    return brand + tint(i === 0 ? 'orange' : i === 1 ? 'ink' : 'muted', fit(details[i],space,true)) + suffix;
  });
}

export class Dashboard {
  items = [];
  active = new Map();
  known = new Map();
  logs = [];
  ok = 0; errors = 0; count = 0;
  view = 'normal'; selected = null; offset = 0; expanded = false;
  page = 8; wave = 0; completed = 0;
  push(e) {
    if (!e?.id || !['started','success','error'].includes(e.status)) return;
    let row = this.known.get(e.id);
    if (row && row.status !== 'started') return;
    if (!row) {
      row = { ...e, start: Date.parse(e.timestamp) || Date.now() };
      this.count++;
      this.items.push(row);
      this.known.set(e.id, row);
      if (this.items.length > 500) {
        const old = this.items.shift();
        if (!this.active.has(old.id)) this.known.delete(old.id);
        if (this.selected === old) this.live();
      }
    }
    Object.assign(row, e);
    const remote = row.category === 'ssh';
    row.label = remote ? line(row.ssh?.rawTarget || row.target || 'SSH') + (row.ssh?.port ? ':' + row.ssh.port : '') : line(target(row)).slice(0, 512);
    if (row.args) {
      const serialized = JSON.stringify(row.args);
      if (serialized.length > 16384) row.args = { preview: serialized.slice(0,16384) + '…' };
    }
    if (e.status === 'started') {
      if (!this.active.size) this.wave = this.completed = 0;
      if (!this.active.has(e.id)) this.wave++;
      this.active.set(e.id, row);
    } else {
      if (this.active.delete(e.id)) this.completed++;
      if (!this.items.includes(row)) this.known.delete(e.id);
      const failure = remote && row.action === 'connect' ? sshFailure(row) : '';
      if (failure) row.status = 'error';
      if (row.status === 'error') this.errors++; else this.ok++;
      row.note = failure || summary(row);
      row.result = { textPreview: e.result?.textPreview?.slice(0, 32768) };
    }
    row.details = null;
  }
  log(raw) {
    if (!raw.trim()) return;
    let title = raw;
    try { const j = JSON.parse(raw); title = [clock(j.time), j.level, j.component, j.msg].filter(Boolean).join('  '); } catch {}
    this.logs.push({ label: line(title), raw: clean(raw.slice(0, 8192)) });
    if (this.logs.length > 300 && this.logs.shift() === this.selected) this.live();
  }
  live() { this.selected = null; this.expanded = false; this.offset = 0; }
  list() { return this.view === 'debug' ? this.logs : this.items; }
  key(k) {
    const modes = {m:'services', d:'debug', s:'summary', p:'progress', c:'compact'};
    const mode = modes[k.toLowerCase()];
    if (Object.hasOwn(modes,k.toLowerCase())) { this.view = this.view === mode ? 'normal' : mode; this.live(); return; }
    if (k === '\x1b') {
      if (this.expanded) { this.expanded = false; this.offset = 0; }
      else { this.live(); this.view = 'normal'; }
      return;
    }
    if (['g','G','\x1b[F','\x1b[4~'].includes(k)) { this.live(); return; }
    const list = this.list();
    if (!list.length || ['summary','progress','services'].includes(this.view)) return;
    const i = this.selected ? list.indexOf(this.selected) : list.length - 1;
    if (k === '\r' || k === '\n') {
      this.selected = list[i]; this.expanded = !this.expanded; this.offset = 0; return;
    }
    const delta = { j:1, k:-1, '\x1b[A':-1, '\x1b[B':1, '\x1b[5~':-this.page, '\x1b[6~':this.page, '\x1b[H':-Infinity, '\x1b[1~':-Infinity }[k];
    if (delta === undefined) return;
    if (this.expanded) this.offset = Math.max(0, this.offset + delta);
    else this.selected = list[Math.max(0, Math.min(list.length-1, i+delta))];
  }
  frame(info, cols, rows, now = Date.now()) {
    const w = Math.max(1, cols-2);
    const wide = w >= 86;
    const active = [...this.active.values()];
    const current = active.at(-1);
    const spin = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'[Math.floor(now/100)%10];
    const elapsed = e => duration(e.durationMs ?? Math.max(0, now-e.start));
    const position = Math.floor(now/150)%7;
    const travel = '─'.repeat(position) + '▶' + '─'.repeat(6-position);
    const sshRow = active.findLast(e=>e.category==='ssh') || this.items.findLast(e=>e.category==='ssh');
    const sshTitle = e => e.status === 'started' ? 'SSH ' + travel :
      e.status === 'error' ? 'SSH · Falha' : 'SSH · Retorno';
    const ssh = sshRow && {
      color: sshRow.status === 'error' ? 'red' : sshRow.status === 'started' ? 'orange' : 'muted',
      text: (sshRow.status === 'started' && sshRow.action === 'connect' ? 'SSH conectando ' + travel : sshTitle(sshRow)) + '  ' + sshRow.label + '  ·  ' + elapsed(sshRow) +
        (sshRow.status === 'error' ? '  ·  ' + sshRow.note : '')
    };
    const label = e => e.category === 'ssh' ? sshTitle(e) + ' ' + e.label : (verbs[e.tool] || e.tool) + '  ' + e.label;
    const link = { online:'Conectado', connecting:'Conectando', degraded:'Instável', offline:'Desconectado' }[info.tunnel];
    const status = current ? spin + ' ' + label(current) : info.tunnel === 'online' ? '● Aguardando próxima ação' : info.health;
    const badge = info.tunnel === 'online' ? 'mint' : info.tunnel === 'offline' ? 'red' : 'amber';
    const bar = '─'.repeat(w);
    const meter = current && this.wave > 1 ? this.completed + '/' + this.wave + ' finalizadas' : '';
    const tail = current ? [meter, elapsed(current)].filter(Boolean).join('  ·  ') : duration(now-info.start) + ' de sessão';
    const footer = tint(current ? 'violet' : badge, fit(status, w-tail.length-2, true)) + '  ' + tint('ink', tail);
    const counts = '✓ ' + this.ok + '   × ' + this.errors + '   ' + active.length + ' em curso';
    const title = 'RDC  v' + info.version + '   ' + info.machine + (wide ? '    ' + info.git : '');
    const header = tint('orange', fit(title, w-link.length-4, true)) + tint(badge, '  ● ' + link);
    if (rows < 8 || w < 42) return [fit('RDC · ' + link,w), fit(status,w),fit(counts,w),fit('Q sair',w)].slice(0,rows);
    const services = serviceList(info, badge, link);
    const names = {services:'MCP E SERVIÇOS', normal:'ATIVIDADE', compact:'COMPACTO', summary:'SESSÃO', progress:'PROGRESSO', debug:'TÚNEL · DEBUG'};
    const mode = names[this.view] + (this.selected ? '  /  HISTÓRICO' : '');
    const banner = rows >= 18 && w >= 64 && this.view !== 'compact'
      ? masthead(info, w, services, Boolean(current), now, ssh) : [header];
    const top = [...banner, tint('rule',bar), tint('ink',fit(mode,w-counts.length,true)) + tint('muted',counts)];
    const height = this.page = rows - top.length - 3;
    const body = [];
    const add = (s,c='ink') => body.push(tint(c,fit(s,w)));
    if (this.view === 'services') {
      const detail = info.mcp?.details;
      const init = detail?.initialize;
      const tools = detail?.tools_list;
      const notes = [info.health, info.mcp?.reason_code || init?.server_name || info.processState,
        'DevTools local', 'Estado do conector'];
      for (const [i, service] of services.entries()) {
        const {name, label, color} = service;
        const note = w >= 60 && notes[i] ? '   ·   ' + notes[i] : '';
        body.push(tint(color, '● ') + tint('ink', name.padEnd(12)) + tint(color, label.padEnd(17))
          + tint('muted', '   ' + fit(note,w-34)));
      }
      if (ssh) add(ssh.text,ssh.color);
      add('─'.repeat(w),'rule');
      add('Protocolo MCP   ' + (init?.protocol_version || 'Sem confirmação'));
      add('Ferramentas   ' + (tools?.ok ? tools.retained_count + ' registradas' : 'Lista não confirmada pelo túnel'));
      if (info.checkedAt) add('Última verificação   ' + info.checkedAt, 'muted');
    } else if (this.view === 'summary') {
      for (const s of info.stats) add(s);
      add('Chamadas registradas   ' + this.count, 'orange');
      add('Última falha   ' + (this.items.findLast(e=>e.status==='error')?.note || 'Nenhuma nesta sessão'), 'amber');
    } else if (this.view === 'progress') {
      if (!current) add('Nenhuma operação em curso.', 'muted');
      else {
        const done = Math.floor(20*this.completed/this.wave);
        if (this.wave > 1) add('━'.repeat(done)+'─'.repeat(20-done)+'  '+meter, 'orange');
        for (const e of active) add(spin+'  '+elapsed(e)+'   '+label(e),'violet');
      }
    } else if (this.expanded && this.selected) {
      const e = this.selected;
      const title = e.raw ? e.label : e.tool + '   ·   ' + elapsed(e) + '   ·   ' + e.status;
      const width = w-3;
      if (e.details?.width !== width) {
        const raw = e.raw || [e.target, e.args?.command || JSON.stringify(e.args,null,2), e.result?.textPreview].filter(Boolean).join('\n\n');
        const lines = [];
        for (const s of clean(raw.slice(0,65536)).split('\n')) {
          let part='', n=0;
          for (const c of s) {
            if (n+size(c)>width) { lines.push(part); part=''; n=0; }
            part+=c; n+=size(c);
          }
          lines.push(part);
        }
        if (raw.length>65536 || e.result?.textPreview?.length===32768) lines.push('… prévia limitada');
        e.details = { width, lines };
      }
      const lines = e.details.lines;
      this.offset = Math.min(this.offset, Math.max(0, lines.length-height+1));
      add((this.offset+1)+'/'+lines.length+'   '+title, 'orange');
      for (const s of lines.slice(this.offset,this.offset+height-1)) body.push(tint('rule','│  ')+s);
    } else {
      const list = this.list();
      const index = this.selected ? list.indexOf(this.selected) : list.length-1;
      const budget = height;
      let start = index;
      const note = e => e?.note && (e.status==='error' || this.view==='normal') && height>1;
      let used = 0;
      while (start>=0) {
        const cost = note(list[start]) ? 2 : 1;
        if (used+cost>budget) break;
        used+=cost; start--;
      }
      for (const e of list.slice(start+1)) {
        if (body.length>=height) break;
        const pointer = this.selected === e ? '› ' : '  ';
        if (e.raw) { add(pointer+e.label, this.selected===e?'orange':'muted'); continue; }
        const [icon,c] = e.status==='error'?['×','red']:e.status==='success'?['✓','mint']:[spin,'amber'];
        const prefix = pointer+(wide?clock(e.timestamp)+'  ':'');
        const toolWidth = wide ? 22 : Math.min(16,Math.floor(w/3));
        const ms = elapsed(e);
        body.push(tint(this.selected===e?'orange':'muted',prefix)+tint(c,icon+' ')+
          tint('orange',fit(e.category==='ssh' ? sshTitle(e) : e.tool,toolWidth,true))+'  '+fit(e.label,w-prefix.length-toolWidth-ms.length-6,true)+'  '+tint(c,ms));
        if (note(e)) add('    ↳ '+e.note,e.status==='error'?'red':'muted');
      }
      if (!list.length) add(this.view==='debug'?'Aguardando eventos do túnel…':'Aguardando a primeira chamada…','muted');
    }
    const keys = this.view === 'services' ? 'M / Esc voltar   P progresso   Q sair' : this.expanded ? '↑↓ rolar   PgUp/PgDn página   Esc voltar   G ao vivo   Q sair' :
      w >= 99 ? '↑↓ navegar  Enter detalhes  G ao vivo  C compacto  P progresso  M MCP  S sessão  D debug  Q sair' :
      '↵ abrir  M MCP  P  C  S  D  G live  Q sair';
    return [...top,...Array.from({length:height},(_,i)=>body[i]||''),tint('rule',bar),footer,tint('muted',fit(keys,w))];
  }
}
