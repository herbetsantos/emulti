import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sign } from 'hono/jwt';
import { novoD1 } from './d1.mjs';
import app from '../src/index.js';

const SEGREDO = 'segredo-de-teste-com-mais-de-32-caracteres-ok';
const schema = readFileSync(new URL('../database/schema.sql', import.meta.url), 'utf8') + readFileSync(new URL('../database/Migracao 008 repasse assinado.sql', import.meta.url), 'utf8');
const mig = readFileSync(new URL('../database/Migracao 009 lacunas grupos encontros cancelamento.sql', import.meta.url), 'utf8');
const mig6 = readFileSync(new URL('../database/Migracao 010 guia de uso.sql', import.meta.url), 'utf8');
const db = novoD1([schema, mig, mig6]);
const env = { DB_REGULACAO: db, JWT_SECRET: SEGREDO, REPASSE_CHAVE: SEGREDO, ASSETS: { fetch: async () => new Response('index') } };
const hoje = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const diasAtras = (n) => new Date(Date.now() - n * 864e5).toISOString();
const dataAtras = (n) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date(Date.now() - n * 864e5));

db._db.exec(`
INSERT INTO unidades (id, nome) VALUES ('u1','UBS Um'),('u2','UBS Dois'),('u3','UBS Tres');
INSERT INTO equipes (id, nome) VALUES ('e1','eMulti Norte'),('e2','eMulti Sul');
INSERT INTO equipe_unidades VALUES ('e1','u1'),('e1','u2'),('e2','u3');
INSERT INTO usuarios (id, username, senha_hash, nome_completo, nivel_acesso, especialidade, equipe_id, unidade_id) VALUES
 ('sa','admin','00:00','Super Admin','Super Administrador',NULL,NULL,NULL),
 ('psi','psi','00:00','Paula Psicologa','Profissional Executante','Psicologia','e1',NULL),
 ('fis','fis','00:00','Fabio Fisio','Profissional Executante','Fisioterapia','e1',NULL),
 ('psi2','psi2','00:00','Pedro Psicologo Sul','Profissional Executante','Psicologia','e2',NULL),
 ('gl1','gl1','00:00','Gerente UBS Um','Gerenciamento Local',NULL,NULL,'u1'),
 ('gl2','gl2','00:00','Gerente UBS Dois','Gerenciamento Local',NULL,NULL,'u2'),
 ('ger','ger','00:00','Gestao Municipal','Gerenciamento',NULL,NULL,NULL);
`);

const tokens = {};
for (const [id, role, esp, eq, uni, nome] of [['sa', 'Super Administrador'], ['psi', 'Profissional Executante', 'Psicologia', 'e1'], ['fis', 'Profissional Executante', 'Fisioterapia', 'e1'], ['psi2', 'Profissional Executante', 'Psicologia', 'e2'], ['gl1', 'Gerenciamento Local', null, null, 'u1'], ['gl2', 'Gerenciamento Local', null, null, 'u2'], ['ger', 'Gerenciamento']])
  tokens[id] = await sign({ id, nome, role, esp, eq, uni, exp: Math.floor(Date.now() / 1e3) + 3600 }, SEGREDO, 'HS256');

async function api(quem, metodo, caminho, corpo) {
  const r = await app.fetch(new Request('http://x' + caminho, { method: metodo, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tokens[quem] }, body: corpo ? JSON.stringify(corpo) : undefined }), env);
  return { status: r.status, dados: await r.json().catch(() => null) };
}
const CPF = ['52998224725', '15350946056', '11144477735', '12345678909', '98765432100', '39053344705', '71428793860', '04725498036'];
const guia = (o = {}) => ({ nome: 'Paciente Teste', cpf: CPF[0], especialidade: 'Psicologia', prioridade: 1, data_emissao: dataAtras(40), motivo_encaminhamento: 'Ansiedade', modalidade: 'Atendimento Individual', equipe_id: 'e1', unidade_id: 'u1', ...o });
const hist = (id) => db._db.prepare('SELECT acao, detalhe, status_novo FROM guia_historico WHERE guia_id = ? ORDER BY id').all(id);
const st = (id) => db._db.prepare('SELECT * FROM guias WHERE id = ?').get(id);

let gInd, gCol1, gCol2, gCol3, grupo;

test('cadastro: valida especialidade, data futura e alerta duplicidade', async () => {
  assert.equal((await api('sa', 'POST', '/api/guias', guia({ especialidade: 'Cardiologia' }))).status, 400);
  const fut = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
  const r0 = await api('sa', 'POST', '/api/guias', guia({ data_emissao: fut }));
  assert.equal(r0.status, 400); assert.match(r0.dados.erro, /futura/);
  const r1 = await api('psi', 'POST', '/api/guias', guia());
  assert.equal(r1.status, 201); gInd = r1.dados.id;
  const r2 = await api('psi', 'POST', '/api/guias', guia({ nome: 'Outro nome' }));
  assert.equal(r2.status, 409); assert.equal(r2.dados.duplicada, true); assert.match(r2.dados.erro, new RegExp('nº ' + gInd));
  const r3 = await api('psi', 'POST', '/api/guias', guia({ confirmar_duplicidade: true }));
  assert.equal(r3.status, 201);
  assert.match(hist(r3.dados.id)[0].detalhe, /guia em aberto/);
  // cancela a duplicada
  assert.equal((await api('psi', 'POST', `/api/guias/${r3.dados.id}/cancelar`, { motivo: 'Outro' })).status, 400);
  const c = await api('psi', 'POST', `/api/guias/${r3.dados.id}/cancelar`, { motivo: 'Guia duplicada' });
  assert.equal(c.status, 200); assert.equal(st(r3.dados.id).status, 'Cancelada');
  // depois de cancelada, não há mais duplicidade
  assert.equal((await api('psi', 'POST', `/api/guias/${r3.dados.id}/cancelar`, { motivo: 'Guia duplicada' })).status, 409);
});

test('edição registra no histórico e é bloqueada em guia finalizada', async () => {
  const r = await api('psi', 'PUT', `/api/guias/${gInd}`, guia({ nome: 'Paciente Corrigido', prioridade: 0, cpf: CPF[0] }));
  assert.equal(r.status, 200);
  const h = hist(gInd).at(-1);
  assert.equal(h.acao, 'Dados da guia alterados'); assert.match(h.detalhe, /Nome: Paciente Teste → Paciente Corrigido/); assert.match(h.detalhe, /Prioridade: 1 → 0/);
  const sem = await api('psi', 'PUT', `/api/guias/${gInd}`, guia({ nome: 'Paciente Corrigido', prioridade: 0 }));
  assert.equal(sem.status, 200); assert.equal(hist(gInd).length, 2, 'sem mudança, sem novo registro');
  const canc = db._db.prepare("SELECT id FROM guias WHERE status = 'Cancelada'").get().id;
  assert.equal((await api('psi', 'PUT', `/api/guias/${canc}`, guia())).status, 409);
});

test('falta: devolve para novo agendamento e conta faltas; encerrar também conta', async () => {
  assert.equal((await api('psi', 'POST', `/api/guias/${gInd}/agendamento`, { data: hoje, hora: '00:00' })).status, 200);
  const r = await api('psi', 'POST', `/api/guias/${gInd}/desfecho`, { resultado: 'Faltou', motivo_falta: 'Esqueceu a data', apos_falta: 'reagendar' });
  assert.equal(r.status, 200);
  let g = st(gInd);
  assert.equal(g.status, 'Aguardando agendamento'); assert.equal(g.n_faltas, 1); assert.equal(g.data_consulta, null);
  assert.match(hist(gInd).at(-1).detalhe, /Devolvida para novo agendamento/);
  assert.equal((await api('psi', 'POST', `/api/guias/${gInd}/agendamento`, { data: hoje, hora: '00:00' })).status, 200);
  assert.equal(hist(gInd).at(-1).acao, 'Novo agendamento após falta');
  assert.equal((await api('psi', 'POST', `/api/guias/${gInd}/desfecho`, { resultado: 'Faltou', apos_falta: 'xyz' })).status, 400);
  assert.equal((await api('psi', 'POST', `/api/guias/${gInd}/desfecho`, { resultado: 'Compareceu' })).status, 200);
  g = st(gInd); assert.equal(g.status, 'Encerrada'); assert.equal(g.desfecho, 'Compareceu'); assert.equal(g.n_faltas, 1);
});

test('grupo: exige vagas, início e local; conflito considera o período', async () => {
  const base = { nome: 'Ansiedade', horarios: [{ dia_semana: 2, hora_inicio: '14:00', hora_fim: '15:30' }], status: 'Ativo' };
  assert.match((await api('psi', 'POST', '/api/grupos', base)).dados.erro, /vagas/);
  assert.match((await api('psi', 'POST', '/api/grupos', { ...base, vagas: 2 })).dados.erro, /início/);
  assert.match((await api('psi', 'POST', '/api/grupos', { ...base, vagas: 2, data_inicio: dataAtras(30) })).dados.erro, /local/);
  const r = await api('psi', 'POST', '/api/grupos', { ...base, vagas: 2, data_inicio: dataAtras(30), data_fim: dataAtras(-60), encontros_previstos: 8, local: 'UBS Um - sala 2' });
  assert.equal(r.status, 200); grupo = r.dados.id;
  // mesmo horário em período que se cruza: conflito; em período posterior: permitido
  assert.equal((await api('psi', 'POST', '/api/grupos', { ...base, nome: 'B', vagas: 5, data_inicio: dataAtras(10), local: 'x' })).status, 409);
  assert.equal((await api('psi', 'POST', '/api/grupos', { ...base, nome: 'C', vagas: 5, data_inicio: dataAtras(-90), local: 'x' })).status, 200);
});

test('alocação: gerência local da unidade pode alocar; vagas são respeitadas', async () => {
  gCol1 = (await api('gl1', 'POST', '/api/guias', guia({ cpf: CPF[1], modalidade: 'Atividade Coletiva', nome: 'Ana' }))).dados.id;
  gCol2 = (await api('psi', 'POST', '/api/guias', guia({ cpf: CPF[2], modalidade: 'Atividade Coletiva', nome: 'Bia', unidade_id: 'u2' }))).dados.id;
  gCol3 = (await api('psi', 'POST', '/api/guias', guia({ cpf: CPF[3], modalidade: 'Atividade Coletiva', nome: 'Cida', unidade_id: 'u1' }))).dados.id;
  // gerente da UBS Dois não aloca guia da UBS Um (nem a enxerga)
  assert.equal((await api('gl2', 'POST', `/api/grupos/${grupo}/guias`, { guia_id: gCol1 })).status, 403);
  assert.equal((await api('gl1', 'POST', `/api/grupos/${grupo}/guias`, { guia_id: gCol1 })).status, 200);
  assert.equal((await api('ger', 'POST', `/api/grupos/${grupo}/guias`, { guia_id: gCol2 })).status, 200);
  const cheio = await api('psi', 'POST', `/api/grupos/${grupo}/guias`, { guia_id: gCol3 });
  assert.equal(cheio.status, 409); assert.match(cheio.dados.erro, /vagas ocupadas/);
  // fisioterapeuta (outra especialidade) não aloca no grupo de psicologia
  assert.equal((await api('fis', 'POST', `/api/grupos/${grupo}/guias`, { guia_id: gCol3 })).status, 403);
  const g = st(gCol1); assert.equal(g.status, 'Grupo agendado'); assert.ok(g.agendamento_registrado_em);
  const lista = (await api('psi', 'GET', '/api/grupos')).dados.find((x) => x.id === grupo);
  assert.equal(lista.ocupadas, 2); assert.equal(lista.vagas_livres, 0);
  // não pode reduzir vagas abaixo dos participantes
  const ed = await api('psi', 'PUT', `/api/grupos/${grupo}`, { nome: 'Ansiedade', horarios: [{ dia_semana: 2, hora_inicio: '14:00', hora_fim: '15:30' }], vagas: 1, data_inicio: dataAtras(30), local: 'x' });
  assert.equal(ed.status, 409);
});

test('guia coletiva passa pela comunicação e pode ser arquivada por falta de contato', async () => {
  const ac = (await api('psi', 'GET', `/api/guias/${gCol2}/acompanhamento`)).dados;
  assert.equal(ac.regra.comunicado, false); assert.equal(ac.grupo.ativo, true);
  for (let i = 0; i < 3; i++) assert.equal((await api('psi', 'POST', `/api/guias/${gCol2}/contatos`, { meio: 'Telefone', resultado: 'Sem sucesso' })).status, 200);
  // todas no mesmo momento: ainda não arquiva
  assert.equal((await api('psi', 'POST', `/api/guias/${gCol2}/arquivar`)).status, 409);
  const ids = db._db.prepare('SELECT id FROM guia_contatos WHERE guia_id = ? ORDER BY id').all(gCol2).map((x) => x.id);
  const alocada = st(gCol2).agendamento_registrado_em;
  const base = new Date(alocada).getTime();
  [base + 60e3, base + 3 * 3600e3, base + 26 * 3600e3].forEach((t, i) => db._db.prepare('UPDATE guia_contatos SET data_hora = ? WHERE id = ?').run(new Date(t).toISOString(), ids[i]));
  // ajusta "agora" relativo: as tentativas futuras não importam para a regra (só intervalos e dias)
  const r = await api('psi', 'POST', `/api/guias/${gCol2}/arquivar`);
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.equal(st(gCol2).status, 'Arquivada por falta de contato');
  assert.match(hist(gCol2).at(-1).detalhe, /Vaga liberada/);
  // vaga liberada: agora a terceira guia entra
  assert.equal((await api('psi', 'POST', `/api/grupos/${grupo}/guias`, { guia_id: gCol3 })).status, 200);
  assert.equal((await api('psi', 'POST', `/api/guias/${gCol1}/contatos`, { meio: 'WhatsApp', resultado: 'Contato realizado' })).status, 200);
  assert.equal(st(gCol1).comunicacao_realizada, 'Sim');
});

test('encontros: presença de todos é obrigatória; frequência calculada', async () => {
  // backdata inclusões para permitir encontros anteriores
  db._db.prepare('UPDATE grupo_guias SET data_inclusao = ? WHERE grupo_id = ?').run(diasAtras(20), grupo);
  const e = (data, pres, extra = {}) => api('psi', 'POST', `/api/grupos/${grupo}/encontros`, { data, hora_inicio: '14:00', tema: 'Psicoeducação', presencas: pres, ...extra });
  assert.equal((await e(dataAtras(14), [{ guia_id: gCol1, presente: true }])).status, 400, 'faltou informar Cida');
  assert.equal((await e(dataAtras(-2), [{ guia_id: gCol1, presente: true }, { guia_id: gCol3, presente: true }])).status, 400, 'data futura');
  assert.equal((await e(dataAtras(14), [{ guia_id: gCol1, presente: true }, { guia_id: gCol2, presente: true }])).status, 400, 'Bia não é mais participante');
  assert.equal((await api('gl1', 'POST', `/api/grupos/${grupo}/encontros`, { data: dataAtras(14), hora_inicio: '14:00', presencas: [] })).status, 403, 'gerência não registra encontro');
  assert.equal((await e(dataAtras(14), [{ guia_id: gCol1, presente: true }, { guia_id: gCol3, presente: false }])).status, 200);
  assert.equal((await e(dataAtras(14), [{ guia_id: gCol1, presente: true }, { guia_id: gCol3, presente: false }])).status, 409, 'duplicado');
  const r2 = await e(dataAtras(7), [{ guia_id: gCol1, presente: true }, { guia_id: gCol3, presente: false, justificativa: 'doente' }]);
  assert.equal(r2.status, 200);
  const p = (await api('psi', 'GET', `/api/grupos/${grupo}/guias`)).dados;
  const ana = p.guias.find((x) => x.id === gCol1), cida = p.guias.find((x) => x.id === gCol3);
  assert.deepEqual([ana.frequencia.presencas, ana.frequencia.encontros, ana.frequencia.percentual], [2, 2, 100]);
  assert.deepEqual([cida.frequencia.faltas, cida.frequencia.faltas_seguidas], [2, 2]);
  // corrige presença no segundo encontro
  assert.equal((await api('psi', 'PUT', `/api/grupos/${grupo}/encontros/${r2.dados.id}`, { data: dataAtras(7), hora_inicio: '14:00', presencas: [{ guia_id: gCol1, presente: true }, { guia_id: gCol3, presente: true }] })).status, 200);
  const en = (await api('gl1', 'GET', `/api/grupos/${grupo}/encontros`)).dados;
  assert.equal(en.encontros.length, 2); assert.equal(en.encontros[0].presentes, 2); assert.equal(en.pode_gerir, false);
  // encerrar por faltas excessivas com frequência no histórico
  const enc = await api('psi', 'POST', `/api/guias/${gCol3}/encerrar-grupo`, { motivo: 'Faltas excessivas' });
  assert.equal(enc.status, 200);
  assert.match(hist(gCol3).at(-1).detalhe, /Frequência: 1\/2 encontros \(50%\)/);
  // não exclui grupo com encontros
  assert.equal((await api('psi', 'DELETE', `/api/grupos/${grupo}`)).status, 409);
});

test('relatório: fila, acesso, faltas, comunicação e grupos, com escopo', async () => {
  const r = await api('sa', 'GET', '/api/relatorio');
  assert.equal(r.status, 200);
  const d = r.dados;
  assert.equal(d.consultas.compareceu, 1); assert.equal(d.consultas.faltou, 1); assert.equal(d.consultas.taxa_falta, 50);
  assert.equal(d.comunicacao.arquivadas_falta_contato, 1);
  assert.ok(d.acesso.guias_com_acesso >= 3);
  assert.equal(d.grupos.encontros, 2); assert.equal(d.grupos.frequencia_media, 75);
  const g = d.grupos.lista.find((x) => x.id === grupo); assert.equal(g.participantes, 1); assert.equal(g.ocupacao, 50);
  const gl2 = (await api('gl2', 'GET', '/api/relatorio')).dados;
  assert.ok(gl2.total < d.total, 'gerência local vê só a sua unidade');
  const per = (await api('sa', 'GET', `/api/relatorio?de=${hoje}&ate=${hoje}`)).dados;
  assert.equal(per.total, 0);
  assert.equal((await api('sa', 'GET', '/api/relatorio?de=2026-13-01')).status, 400);
});

test('reabertura de guia cancelada pelo Super Administrador', async () => {
  const canc = db._db.prepare("SELECT id FROM guias WHERE status = 'Cancelada'").get().id;
  assert.equal((await api('psi', 'POST', `/api/guias/${canc}/reabrir`)).status, 403);
  assert.equal((await api('sa', 'POST', `/api/guias/${canc}/reabrir`)).status, 200);
  assert.equal(st(canc).status, 'Aguardando agendamento');
});

test('administração: bloqueios de consistência', async () => {
  assert.equal((await api('sa', 'DELETE', '/api/admin/unidades/u1')).status, 409);
  assert.equal((await api('sa', 'POST', '/api/admin/etiquetas', { nome: 'X', escopo: 'Cardiologia' })).status, 400);
  assert.equal((await api('sa', 'POST', '/api/admin/permissoes', { origem: 'Psicologia', destino: 'Odontologia' })).status, 400);
  // a profissional conduz grupo com participante: não muda de equipe nem é inativada
  const u = { username: 'psi', nome: 'Paula Psicologa', nivel: 'Profissional Executante', especialidade: 'Psicologia', equipe_id: 'e2' };
  assert.equal((await api('sa', 'PUT', '/api/admin/usuarios/psi', u)).status, 409);
  assert.equal((await api('sa', 'PUT', '/api/admin/usuarios/psi', { ...u, equipe_id: 'e1', ativo: false })).status, 409);
  assert.equal((await api('sa', 'PUT', '/api/admin/usuarios/psi', { ...u, equipe_id: 'e1' })).status, 200);
  assert.equal((await api('sa', 'PUT', '/api/admin/equipes/e1', { nome: 'eMulti Norte', unidades: ['u1', 'u2'], profissionais: ['fis'] })).status, 409);
  assert.equal((await api('sa', 'PUT', '/api/admin/equipes/e1', { nome: 'eMulti Norte', unidades: ['u1', 'u2'], profissionais: ['fis', 'psi'] })).status, 200);
});

test('escopo: profissional de outra equipe não vê nem mexe', async () => {
  assert.equal((await api('psi2', 'GET', `/api/guias/${gCol1}/acompanhamento`)).status, 404);
  assert.equal((await api('psi2', 'GET', `/api/grupos/${grupo}/encontros`)).status, 404);
  assert.equal((await api('psi2', 'GET', '/api/guias')).dados.length, 0);
});

test('migração: guia antiga sem unidade recebe a única unidade da equipe', async () => {
  const d2 = novoD1([schema]);
  d2._db.exec(`INSERT INTO unidades (id, nome) VALUES ('a','A'),('b','B'); INSERT INTO equipes VALUES ('x','X'),('y','Y');
    INSERT INTO equipe_unidades VALUES ('x','a'),('y','a'),('y','b');
    INSERT INTO guias (cpf_paciente,nome_paciente,especialidade,prioridade,data_emissao,motivo_encaminhamento,equipe_id) VALUES ('1','n','Psicologia',1,'2026-01-01','m','x'),('2','n','Psicologia',1,'2026-01-01','m','y');`);
  d2._db.exec(mig);
  const r = d2._db.prepare('SELECT equipe_id, unidade_id, n_faltas FROM guias ORDER BY id').all();
  assert.deepEqual(r.map((x) => [x.equipe_id, x.unidade_id, x.n_faltas]), [['x', 'a', 0], ['y', null, 0]]);
});

test('guia de uso: marca as telas vistas na conta e permite rever', async () => {
  assert.deepEqual((await api('psi', 'GET', '/api/eu')).dados.guias, {});
  assert.equal((await api('psi', 'POST', '/api/eu/guia', { tela: 'guias', versao: 1 })).status, 200);
  assert.equal((await api('psi', 'POST', '/api/eu/guia', { tela: 'grupos', versao: 2 })).status, 200);
  assert.equal((await api('psi', 'POST', '/api/eu/guia', { tela: 'guias', versao: 1 })).status, 200);
  assert.equal((await api('psi', 'POST', '/api/eu/guia', { tela: '<script>', versao: 1 })).status, 400);
  assert.deepEqual((await api('psi', 'GET', '/api/eu')).dados.guias, { guias: 1, grupos: 2 });
  assert.deepEqual((await api('fis', 'GET', '/api/eu')).dados.guias, {}, 'cada pessoa tem o seu');
  assert.equal((await api('psi', 'DELETE', '/api/eu/guia')).status, 200);
  assert.deepEqual((await api('psi', 'GET', '/api/eu')).dados.guias, {});
});
