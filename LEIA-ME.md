# Olhar eMulti

Acompanhamento das guias das equipes multiprofissionais (eMulti) e dos grupos de acompanhamento.

- **Produção:** https://olharemulti.pages.dev — Cloudflare **Pages**, conta **Equipes Multi**, projeto `olharemulti`.
- **Teste (dados fictícios, banco separado):** https://teste.olharemulti.pages.dev — branch `teste` do mesmo projeto.
- O antigo Worker `olharemulti` da conta **apoiosaude** virou o **repassador** do login (pasta `repassador/`).
- O antigo banco `emulti-db` (9c788fcf-…) da conta apoiosaude ficou só como **backup**: não usar.

## Estrutura
- `src/index.js` — servidor (Hono). `npm run build` empacota em `public/_worker.js` (modo avançado do Pages; o arquivo gerado não vai para o Git).
- `public/index.html` — telas, com o guia de uso embutido (segundo `<script>`). `public/_routes.json` manda `/` e `/api/*` para o servidor.
- `database/` — `schema.sql` (banco novo) e migrações numeradas.
- `repassador/` — Worker da conta apoiosaude que recebe o login do portal Apoio APS.
- `test/` — testes do servidor (`npm test`) e das telas (`node test/servidor.mjs` em um terminal; `python3 test/telas.py` e `python3 test/guia.py` em outro, com Playwright).

## Rodar localmente
```
cp .dev.vars.example .dev.vars      # JWT_SECRET e REPASSE_CHAVE: frases aleatórias de 32+ caracteres
npm install
npm run db:local      # cria tabelas, dados de teste e aplica as migrações 008–010 no D1 local
npm run dev           # wrangler pages dev
```
Usuários de teste (senha `emulti123`): `admin`, `ana.psi`, `carla.nutri`, `gestor.local`.

## Publicar (somente com a conta Equipes Multi)
```
npm run deploy:teste   # publica no ambiente de teste e confira em teste.olharemulti.pages.dev
npm run deploy         # produção
```
Ligações já configuradas no painel do Pages: `DB_REGULACAO` (produção: `olhar-emulti-db` 49816931-…; teste: `olhar-emulti-teste` a5ca3b6a-…) e os segredos `JWT_SECRET` e `REPASSE_CHAVE`.

**Migrações já aplicadas em produção (08/12/2026):** 008 (repasse assinado), 009 (lacunas: cancelamento, faltas, vagas e período dos grupos, encontros e presença) e 010 (guia de uso). Banco novo: `schema.sql` + 008 + 009 + 010, nessa ordem. Nunca aplique `seed.sql` em produção.

## Login pelo Apoio APS (repasse assinado)
O portal Apoio APS ainda envia o usuário ao endereço antigo (`olharemulti.apoiosaude.workers.dev`). O Worker de `repassador/`:
1. valida o código `handoff` no banco do portal (`portal-saude-db`) e o marca como usado;
2. redireciona para `https://olharemulti.pages.dev/?repasse=<dados>.<assinatura>` — HMAC-SHA256 com `REPASSE_CHAVE`, válido por 60 s e de uso único (tabela `repasses_usados`);
3. qualquer outro endereço antigo é redirecionado (308) para o Pages.

A `REPASSE_CHAVE` precisa ser **idêntica** no Worker repassador e no Pages. Se o portal passar a aceitar `olharemulti.pages.dev` como destino, o repassador pode ser desligado.

## Guia de uso (recurso autoinstrucional)
- Abre sozinho na primeira visita a cada tela e janela; botão **?** no topo; no menu da conta, **Como usar esta tela** e **Rever os guias de todas as telas**.
- Conteúdo conforme o perfil (profissional executante, gestão, Super Administrador).
- O que já foi visto fica no navegador e na conta (`usuarios.guias_vistos`; rotas `GET /api/eu`, `POST` e `DELETE /api/eu/guia`). Ao mudar um roteiro, aumente `VERSAO` no script do guia para ele reaparecer a todos.

## Login integrado (Apoio APS)
O botão "Acessar com Apoio APS" usa o mesmo fluxo do portal de Regulação. Requisitos:
- o retorno do login passa pelo repassador (seção acima);
- **banco já existente:** aplique antes `database/Migracao 005 vinculo apoio id.sql` (uma única vez; faça backup). Bancos novos já vêm com a coluna `apoio_id`;
- cada profissional deve ter cadastro no Olhar com o **mesmo username** do Apoio APS (coluna `username` do `profissionais.csv`);
- quem se autentica no Apoio APS sem cadastro ativo vê "sem acesso ao Olhar eMulti" (o cadastro NÃO é criado automaticamente).

**Como o vínculo funciona.** O vínculo definitivo é pelo ID imutável da conta no Apoio APS (`usuarios.apoio_id` = `users.id` do Apoio APS), e não pelo username:
- *Primeiro acesso* de um profissional comum: o Olhar acha o cadastro pelo username e grava o `apoio_id`. A partir daí só esse ID entra naquele cadastro; se outra pessoa do Apoio APS passar a usar o mesmo username, vê "já está vinculado a outra conta".
- *Super Administrador* nunca é vinculado automaticamente. Para liberar o acesso integrado de um administrador, vincule à mão, conferindo que a conta do Apoio APS é mesmo dele:
```
npx wrangler d1 execute portal-saude-db --remote --command "SELECT id, username, name, active FROM users WHERE username = 'fulano'"
npx wrangler d1 execute emulti-db --remote --command "UPDATE usuarios SET apoio_id = '<ID acima>' WHERE username = 'fulano'"
```
- Para desfazer um vínculo (conta recriada no Apoio APS, por exemplo): `UPDATE usuarios SET apoio_id = NULL WHERE username = 'fulano'`.

## Unidade e equipe da guia
Cada guia grava a **equipe** responsável e a **unidade** de origem (`guias.unidade_id`). A unidade precisa ser uma das que a equipe atende (vínculo em Administração → Equipes).
- *Profissional Executante*: a equipe vem do cadastro; se ela atende mais de uma unidade, ele escolhe; se atende só uma, é automática.
- *Gerenciamento Local*: a unidade é sempre a dele.
- *Super Administrador / Gerenciamento*: escolhe a equipe e, em seguida, a unidade.
- **Quem vê o quê:** o executante vê só as guias da sua equipe; o Gerenciamento Local, só as da sua unidade (inclusive nos participantes dos grupos); administradores veem todas.
- **Banco já existente:** aplique uma vez `database/Migracao 007 unidade na guia.sql` (guias antigas ficam sem unidade e só os administradores e a equipe as enxergam).

## Grupos (atividade coletiva)
Para alocar uma guia em um grupo: a guia deve ser de **Atividade Coletiva** e estar **Aguardando agendamento**; o grupo deve estar **Ativo**, ser da **mesma equipe e especialidade** da guia, e só o profissional responsável (ou o Super Administrador) aloca. Guias de Atendimento Individual seguem o fluxo de agendamento e não vão para grupo.

## Segurança (o que o Worker faz)
- O Worker recusa operar se `JWT_SECRET` faltar, tiver menos de 32 caracteres ou for o do exemplo.
- Perfil, equipe e situação do usuário são lidos do banco a cada requisição: inativar ou mudar o perfil vale na hora.
- Login: 5 falhas seguidas bloqueiam usuário+IP por 15 min (tabela `login_falhas`). Recomenda-se também uma regra de Rate Limiting da Cloudflare em `/api/login`.
- Cabeçalhos de segurança (CSP, X-Frame-Options, HSTS, nosniff, Referrer-Policy) em todas as respostas.
- Nunca aplique `database/seed.sql` em produção (senha de teste conhecida).

## Atividade coletiva (alocação em grupos)
Fluxo da guia com elegibilidade "Atividade Coletiva":
1. **Aguardando agendamento** → no painel da guia, o profissional escolhe um grupo ativo da mesma equipe e especialidade e usa **Alocar ao grupo**. A guia passa a **Grupo agendado**.
2. **Remover do grupo** devolve a guia a "Aguardando agendamento".
3. **Encerrar a participação** (motivos: concluiu o ciclo, desistiu, faltas excessivas, outro) leva a guia a **Encerrada**. O Super Administrador pode reabri-la; ela volta a aguardar alocação.

Regras: só o Super Administrador e o profissional responsável pelo grupo alocam, removem ou encerram; a guia precisa ser da mesma equipe e especialidade do grupo; grupo com participantes não pode ser inativado nem trocar de equipe/especialidade. A aba **Grupos** tem o botão **Participantes**. Não há banco novo a migrar: usa as tabelas `grupos` e `grupo_guias` que já existiam.

## Ciclo dos grupos, encontros e frequência (migração 009)
- Grupo exige **vagas** (até 200), **data de início** e **local**; data de término e número de encontros previstos são opcionais. Conflito de horário considera só períodos que se sobrepõem.
- Alocação respeita as vagas e o término do ciclo; também alocam o Gerenciamento e o Gerenciamento Local (guias da própria unidade).
- **Encontros:** registro de cada encontro com presença de todos os participantes ativos; a frequência (encontros, presenças, faltas, faltas seguidas e %) aparece por participante.
- **Guias:** cancelamento com motivo (situação **Cancelada**), contagem de faltas com opção de encerrar ou reagendar, aviso de guia duplicada, alterações registradas no histórico, edição bloqueada após finalizada.
- **Relatórios:** filtros por período, equipe, unidade e especialidade; indicadores de fila, acesso, consultas, comunicação e grupos. Lista de guias com filtros e exportação CSV.
