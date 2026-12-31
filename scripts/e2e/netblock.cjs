// Bloqueio de rede para testes que rodam o backend real (scripts/test_chat_e2e.mjs).
// Carregado com `node -r` ANTES do server.js: toda conexão TCP/TLS (fetch/undici, node-fetch,
// http, https, net — ESM e CJS passam todos por net.Socket.prototype.connect) e toda
// resolução DNS fora de localhost é recusada e registrada como ESCAPE no arquivo E2E_LOG.
// Só é permitido 127.0.0.1/localhost na porta E2E_ALLOW_PORT (o próprio servidor de teste) —
// outras portas locais também são bloqueadas (ex.: um proxy HTTPS em 127.0.0.1).
// O teste FALHA se o log tiver qualquer ESCAPE.
// E2E_ALLOW_HOSTS (opcional, só a avaliação com o Gemini real usa): lista explícita de hosts
// liberados na porta 443, ex.: "generativelanguage.googleapis.com". Sem ela, nada sai (padrão).
'use strict';
const net = require('net');
const dns = require('dns');
const fs = require('fs');

const LOG = process.env.E2E_LOG;
const ALLOW_PORT = Number(process.env.E2E_ALLOW_PORT);
const LOCAL = new Set(['localhost', '127.0.0.1', '::1', '::ffff:127.0.0.1']);
if (!LOG || !Number.isInteger(ALLOW_PORT)) throw new Error('netblock: E2E_LOG e E2E_ALLOW_PORT são obrigatórios');
const ALLOW_HOSTS = new Set(String(process.env.E2E_ALLOW_HOSTS || '').split(',').map(h => h.trim().toLowerCase()).filter(Boolean));
for (const h of ALLOW_HOSTS) if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h)) throw new Error(`netblock: host inválido em E2E_ALLOW_HOSTS: ${h}`);
const allowedRemote = (host, port) => ALLOW_HOSTS.has(String(host).toLowerCase()) && port === 443;

function escape(target) {
  fs.appendFileSync(LOG, JSON.stringify({ ESCAPE: target }) + '\n');
  return new Error(`BLOQUEADO: rede externa em teste (${target})`);
}

const origConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const first = args[0];
  const o = typeof first === 'object' && first !== null
    ? (Array.isArray(first) ? first[0] : first)
    : { port: first, host: typeof args[1] === 'string' ? args[1] : undefined };
  const host = String(o.host || 'localhost');
  const port = Number(o.port);
  if (!o.path && allowedRemote(host, port)) return origConnect.apply(this, args);
  if (o.path || !LOCAL.has(host) || port !== ALLOW_PORT) {
    const err = escape(o.path ? `unix:${o.path}` : `${host}:${o.port}`);
    process.nextTick(() => this.destroy(err));
    return this;
  }
  return origConnect.apply(this, args);
};

for (const api of [dns, dns.promises]) {
  for (const name of ['lookup', 'resolve', 'resolve4', 'resolve6', 'resolveAny']) {
    const orig = api[name];
    if (typeof orig !== 'function') continue;
    api[name] = function (hostname, ...rest) {
      if (LOCAL.has(String(hostname)) || ALLOW_HOSTS.has(String(hostname).toLowerCase())) return orig.call(this, hostname, ...rest);
      const err = escape(`dns:${hostname}`);
      if (api === dns.promises) return Promise.reject(err);
      const cb = rest.find(a => typeof a === 'function');
      if (cb) process.nextTick(() => cb(err));
      return undefined;
    };
  }
}
