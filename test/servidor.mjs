// Servidor local de teste: telas + API sobre o banco simulado. Só para testes.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { sign } from 'hono/jwt';
import { novoD1 } from './d1.mjs';
import app from '../src/index.js';

const SEG = 'segredo-de-teste-com-mais-de-32-caracteres-ok';
const raiz = new URL('..', import.meta.url);
const db = novoD1([readFileSync(new URL('database/schema.sql', raiz), 'utf8') + readFileSync(new URL('database/Migracao 008 repasse assinado.sql', raiz), 'utf8'), readFileSync(new URL('database/Migracao 009 lacunas grupos encontros cancelamento.sql', raiz), 'utf8'), readFileSync(new URL('database/Migracao 010 guia de uso.sql', raiz), 'utf8')]);
const dAtras = (n) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date(Date.now() - n * 864e5));
db._db.exec(`
INSERT INTO unidades (id, nome) VALUES ('u1','UBS Centro'),('u2','UBS Jordanésia');
INSERT INTO equipes (id, nome) VALUES ('e1','eMulti Centro');
INSERT INTO equipe_unidades VALUES ('e1','u1'),('e1','u2');
INSERT INTO usuarios (id, username, senha_hash, nome_completo, nivel_acesso, especialidade, equipe_id, unidade_id) VALUES
 ('sa','admin','00:00','Super Admin','Super Administrador',NULL,NULL,NULL),
 ('psi','psi','00:00','Paula Psicóloga','Profissional Executante','Psicologia','e1',NULL),
 ('gl1','gl1','00:00','Gerente UBS Centro','Gerenciamento Local',NULL,NULL,'u1');
INSERT INTO etiquetas VALUES ('et1','Ansiedade','Psicologia');
INSERT INTO guias (cpf_paciente,nome_paciente,especialidade,prioridade,data_emissao,motivo_encaminhamento,status,equipe_id,unidade_id,modalidade,n_faltas) VALUES
 ('52998224725','Ana Souza','Psicologia',1,'${dAtras(45)}','Ansiedade','Aguardando agendamento','e1','u1','Atividade Coletiva',0),
 ('15350946056','Bruno Lima','Psicologia',0,'${dAtras(20)}','Luto','Aguardando agendamento','e1','u1','Atendimento Individual',0),
 ('11144477735','Carla Dias','Psicologia',2,'${dAtras(70)}','Estresse','Aguardando agendamento','e1','u2','Atividade Coletiva',0);
`);
const env = { DB_REGULACAO: db, JWT_SECRET: SEG, REPASSE_CHAVE: SEG, ASSETS: { fetch: async () => new Response(pagina(), { headers: { 'content-type': 'text/html; charset=utf-8' } }) } };
const pagina = () => readFileSync(new URL('public/index.html', raiz), 'utf8');
const quem = { sa: ['Super Admin', 'Super Administrador'], psi: ['Paula Psicóloga', 'Profissional Executante', 'Psicologia', 'e1'], gl1: ['Gerente UBS Centro', 'Gerenciamento Local', null, null, 'u1'] };
http.createServer(async (req, res) => {
  const url = 'http://localhost:8799' + req.url;
  if (req.url.startsWith('/__token')) {
    const id = new URL(url).searchParams.get('u'), [nome, role, esp, eq, uni] = quem[id];
    const user = { id, nome, role, esp: esp ?? null, eq: eq ?? null, uni: uni ?? null };
    const token = await sign({ ...user, exp: Math.floor(Date.now() / 1e3) + 3600 }, SEG, 'HS256');
    res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ token, user }));
  }
  if (req.url.startsWith('/__sql')) { let b = ''; for await (const c of req) b += c; db._db.exec(b); return res.end('ok'); }
  let body = ''; for await (const c of req) body += c;
  const r = await app.fetch(new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body }), env);
  res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
}).listen(8799, () => console.log('ok 8799'));
