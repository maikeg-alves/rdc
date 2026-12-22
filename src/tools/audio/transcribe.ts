import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const pythonScript = path.join(root, 'src', 'tools', 'audio', 'transcribe_local.py');
const formats = new Set(['.ogg', '.opus', '.mp3', '.m4a', '.wav', '.webm', '.mp4', '.flac']);
const models = new Set(['tiny', 'base', 'small', 'medium', 'large-v3']);

export async function transcribeLocalAudio(args: Record<string, unknown>): Promise<any> {
  const filepath = typeof args.filePath === 'string' ? path.resolve(args.filePath) : '';
  const model = typeof args.model === 'string' ? args.model : 'small';
  if (!filepath || !existsSync(filepath) || !statSync(filepath).isFile()) {
    return { content: [{type: 'text', text: 'Arquivo de áudio não encontrado.'}], isError: true };
  }
  if (!formats.has(path.extname(filepath).toLowerCase()) || statSync(filepath).size > 25 * 1024 * 1024) {
    return { content: [{type: 'text', text: 'Formato não suportado ou arquivo maior que 25 MiB.'}], isError: true };
  }
  if (!models.has(model)) {
    return { content: [{type: 'text', text: 'Modelo inválido.'}], isError: true };
  }
  const python = process.env.RDC_AUDIO_PYTHON || 'python';
  return new Promise(resolve => {
    const child = spawn(python, [pythonScript, '--file', filepath, '--model', model, '--language', 'pt'], {
      windowsHide: true, shell: false, env: process.env
    });
    let output = '';
    let error = '';
    let finished = false;
    const timer = setTimeout(() => child.kill(), 10 * 60 * 1000);
    child.stdout.on('data', b => { output += b.toString(); if (output.length > 2_000_000) child.kill(); });
    child.stderr.on('data', b => { error += b.toString(); if (error.length > 50_000) error = error.slice(-50_000); });
    child.on('error', e => {
      if (finished) return; finished = true; clearTimeout(timer);
      resolve({content:[{type:'text',text:`Não foi possível iniciar Python: ${e.message}`}],isError:true});
    });
    child.on('close', code => {
      if (finished) return; finished = true; clearTimeout(timer);
      if (code !== 0) {
        resolve({content:[{type:'text',text:`Falha na transcrição local: ${error.slice(-2500) || 'processo encerrado'}`}],isError:true});
        return;
      }
      try {
        const parsed = JSON.parse(output);
        resolve({content:[{type:'text',text:JSON.stringify(parsed)}]});
      } catch {
        resolve({content:[{type:'text',text:'Resultado de transcrição inválido.'}],isError:true});
      }
    });
  });
}

export async function getLocalAudioStatus(): Promise<any> {
  const python = process.env.RDC_AUDIO_PYTHON || 'python';
  const script = path.join(root, 'src', 'tools', 'audio', 'status_local.py');
  return new Promise(resolve => {
    const child = spawn(python, [script], { windowsHide: true, shell: false });
    let output = '';
    let error = '';
    const timeout = setTimeout(() => child.kill(), 15000);
    child.stdout.on('data', chunk => { output += String(chunk); });
    child.stderr.on('data', chunk => { error += String(chunk); });
    child.on('error', e => {
      clearTimeout(timeout);
      resolve({ content: [{ type: 'text', text: 'Audio status unavailable: ' + e.message }], isError: true });
    });
    child.on('close', code => {
      clearTimeout(timeout);
      if (code !== 0) {
        resolve({ content: [{ type: 'text', text: 'Audio status failed: ' + error.slice(-1000) }], isError: true });
        return;
      }
      resolve({ content: [{ type: 'text', text: output.trim() }] });
    });
  });
}
