import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '..');
const PORT = Number(process.env.VOICE_PORT || 4120);
const OPENCODE_BIN = '/home/sammyb/.opencode/bin/opencode';
const SESSION_FILE = path.join(__dirname, 'session.txt');
const INDEX_FILE = path.join(__dirname, 'index.html');

let sessionId = '';
if (process.env.OPENCODE_SESSION_ID) {
  sessionId = process.env.OPENCODE_SESSION_ID;
  try {
    fs.writeFileSync(SESSION_FILE, sessionId);
  } catch {
    // Non-fatal.
  }
}
if (!sessionId) {
  try {
    sessionId = fs.readFileSync(SESSION_FILE, 'utf8').trim();
  } catch {
    sessionId = '';
  }
}

const json = (res, status, body) => {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(data);
};

const readBody = (req) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });

// Voice prompts carry an instruction so the agent answers in a form that is
// pleasant to hear over a phone speaker.
const VOICE_PREFIX =
  '[Voice prompt from my phone. Reply very briefly: at most 2 short sentences, ' +
  'plain spoken text, no markdown, lists, or code blocks unless I explicitly ask ' +
  'for them. When asked to change something, just make the change and confirm in a few words.] ';

const askOpenCode = (text) =>
  new Promise((resolve, reject) => {
    if (!sessionId) {
      reject(new Error('No OpenCode session configured. Open the session first.'));
      return;
    }
    const args = ['run', '--session', sessionId, '--format', 'json', VOICE_PREFIX + text];
    const child = spawn(OPENCODE_BIN, args, {
      cwd: REPO,
      env: { ...process.env, OPENCODE_SESSION_ID: sessionId },
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, 10 * 60 * 1000);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) return reject(new Error('Request timed out'));
      // Parse JSON events: assistant text parts become the reply.
      const texts = [];
      let newSession = '';
      for (const line of stdout.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) continue;
        try {
          const event = JSON.parse(trimmed);
          if (event.sessionID) newSession = event.sessionID;
          if (event.type === 'text' && event.part?.text) texts.push(event.part.text);
        } catch {
          // Ignore non-JSON lines.
        }
      }
      if (newSession && newSession !== sessionId) {
        sessionId = newSession;
        try {
          fs.writeFileSync(SESSION_FILE, sessionId);
        } catch {
          // Non-fatal.
        }
      }
      const reply = texts.join('\n').trim();
      if (code !== 0 && !reply) {
        reject(new Error((stderr || stdout || `Exited ${code}`).slice(0, 500)));
        return;
      }
      resolve({ reply: reply || '(no text reply)', sessionID: sessionId });
    });
  });

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    // Works both at the root and mounted under /voice by tailscale serve.
    if (url.pathname === '/voice') {
      res.writeHead(302, { Location: '/voice/' });
      res.end();
      return;
    }
    const pathname = url.pathname.replace(/^\/voice(?=\/)/, '') || '/';
    if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      const html = fs.readFileSync(INDEX_FILE, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(html);
      return;
    }
    if (req.method === 'GET' && pathname === '/health') {
      json(res, 200, { ok: true, sessionId: Boolean(sessionId) });
      return;
    }
    if (req.method === 'GET' && pathname === '/session') {
      json(res, 200, { sessionID: sessionId });
      return;
    }
    if (req.method === 'POST' && pathname === '/session') {
      const raw = await readBody(req);
      const data = JSON.parse(raw || '{}');
      if (data.sessionID) {
        sessionId = String(data.sessionID);
        fs.writeFileSync(SESSION_FILE, sessionId);
      }
      json(res, 200, { sessionID: sessionId });
      return;
    }
    if (req.method === 'POST' && pathname === '/ask') {
      const raw = await readBody(req);
      const data = JSON.parse(raw || '{}');
      const text = String(data.text || '').trim();
      if (!text) {
        json(res, 400, { error: 'text required' });
        return;
      }
      try {
        const result = await askOpenCode(text);
        json(res, 200, { ok: true, ...result });
      } catch (error) {
        json(res, 502, { error: error.message || 'Agent request failed' });
      }
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  } catch (error) {
    json(res, 500, { error: error.message || 'Server error' });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Voice server on http://127.0.0.1:${PORT} (session ${sessionId || 'none'})`);
});
