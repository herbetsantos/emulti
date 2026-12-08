import json, urllib.request, datetime
from playwright.sync_api import sync_playwright

B = 'http://localhost:8799'
erros = []
def tok(u): return json.loads(urllib.request.urlopen(B + '/__token?u=' + u).read())
def sql(s): urllib.request.urlopen(urllib.request.Request(B + '/__sql', data=s.encode(), method='POST')).read()
hoje = datetime.date.today().isoformat()

def entrar(p, u):
    t = tok(u)
    p.goto(B + '/')
    p.evaluate("t => {sessionStorage.setItem('token', t.token); sessionStorage.setItem('user', JSON.stringify(t.user));}", t)
    for tela in ['guias','grupos','relatorios','admin','nova-guia','ficha-guia','encontros','grupo-form']:
        urllib.request.urlopen(urllib.request.Request(B + '/api/eu/guia', data=json.dumps({'tela': tela, 'versao': 1}).encode(), headers={'content-type': 'application/json', 'authorization': 'Bearer ' + t['token']}, method='POST')).read()
    p.goto(B + '/'); p.wait_for_selector('#tbl tr')

def ok(cond, msg):
    print(('OK   ' if cond else 'FALHA ') + msg)
    if not cond: erros.append(msg)

with sync_playwright() as pw:
    br = pw.chromium.launch()
    p = br.new_page(viewport={'width': 1300, 'height': 900})
    msgs = []
    def dlg(d):
        msgs.append(d.message)
        d.dismiss() if 'Já existe guia em aberto' in d.message else d.accept()
    p.on('dialog', dlg)
    p.on('pageerror', lambda e: erros.append('JS: ' + str(e)))
    p.on('console', lambda m: m.type == 'error' and erros.append('console: ' + m.text))
    entrar(p, 'psi')
    ok(p.locator('#tbl tr[data-id]').count() == 3, 'lista com 3 guias em aberto')
    p.fill('#fBusca', 'ana'); ok(p.locator('#tbl tr[data-id]').count() == 1, 'busca por nome')
    p.fill('#fBusca', '153.509'); ok(p.locator('#tbl tr[data-id]').count() == 1, 'busca por CPF')
    p.fill('#fBusca', '')
    # grupo
    p.click('#navGrupos'); p.click('#btnNovoGrupo')
    p.fill('#gpNome', 'Ansiedade em grupo'); p.fill('#gpIni', (datetime.date.today() - datetime.timedelta(days=30)).isoformat())
    p.fill('#gpVagas', '10'); p.fill('#gpPrev', '8'); p.fill('#gpLocal', 'UBS Centro - sala 3')
    p.click('#fGrupo button.primary'); p.wait_for_timeout(300)
    ok(p.locator('#tblG tr').first.inner_text().count('Ansiedade em grupo') == 1, 'grupo criado com ciclo e vagas')
    ok('0/10' in p.locator('#tblG').inner_text(), 'coluna de vagas 0/10')
    # alocar Ana
    p.click('#navGuias'); p.wait_for_timeout(200)
    p.click('#tbl tr:has-text("Ana Souza")'); p.wait_for_selector('#acGrp option[value^="gr"]', state='attached')
    p.select_option('#acGrp', index=1); p.click('[data-act=alocar]'); p.wait_for_timeout(300)
    t = p.locator('#acomp').inner_text()
    ok('Comunicação com o paciente' in t and 'Grupo: Ansiedade em grupo' in t, 'guia coletiva alocada mostra comunicação')
    p.select_option('#acRes', 'Contato realizado'); p.click('[data-act=contato]'); p.wait_for_timeout(300)
    ok('Paciente comunicado do grupo' in p.locator('#acomp').inner_text(), 'comunicação registrada')
    p.click('#btnCancelar')
    # encontro
    sql("UPDATE grupo_guias SET data_inclusao = '%s'" % (datetime.date.today() - datetime.timedelta(days=10)).isoformat())
    p.click('#navGrupos'); p.wait_for_timeout(200); p.click('[data-gen]'); p.wait_for_selector('#dlgEnc[open]')
    ok(p.locator('#encPres .pres-row').count() == 1, 'lista de presença com 1 participante')
    p.fill('#encData', (datetime.date.today() - datetime.timedelta(days=3)).isoformat()); p.dispatch_event('#encData', 'change')
    p.fill('#encTema', 'Respiração'); p.click('#encSalvar'); p.wait_for_timeout(300)
    ok('Respiração' in p.locator('#encLista').inner_text(), 'encontro registrado')
    p.uncheck('#encPres [data-pres]'); p.fill('#encPres [data-just]', 'Consulta médica'); p.click('#encSalvar'); p.wait_for_timeout(300)
    ok(p.locator('#encLista tbody tr').count() == 2, 'segundo encontro (ausência justificada)')
    p.click('#encFechar'); p.click('[data-gm]'); p.wait_for_selector('#dlgGM[open]')
    ok('1/2 (50%)' in p.locator('#gmLista').inner_text(), 'frequência 1/2 nos participantes')
    p.screenshot(path='/tmp/participantes.png'); p.click('#gmFechar')
    # falta com reagendamento
    p.click('#navGuias'); p.wait_for_timeout(200)
    p.click('#tbl tr:has-text("Bruno Lima")'); p.wait_for_selector('#acData')
    p.fill('#acData', hoje); p.fill('#acHora', '00:00'); p.click('[data-act=agendar]'); p.wait_for_timeout(300)
    p.check('input[name=acDes][value=Faltou]'); p.select_option('#acMot', 'Esqueceu a data'); p.click('[data-act=desfecho]'); p.wait_for_timeout(300)
    t = p.locator('#acomp').inner_text()
    ok('Aguardando agendamento' in t and 'Faltas registradas: 1' in t and 'Registrar o novo agendamento' in t, 'falta devolve para novo agendamento')
    p.click('#btnCancelar')
    # cancelamento
    p.click('#tbl tr:has-text("Carla Dias")'); p.wait_for_selector('#acMotC', state='attached')
    p.click('details.ac-box summary'); p.select_option('#acMotC', 'Lançada por engano'); p.click('[data-act=cancelar]'); p.wait_for_timeout(300)
    ok('Cancelada' in p.locator('#acomp .ac-head').inner_text() and p.is_hidden('#btnSalvarG'), 'guia cancelada e formulário travado')
    p.click('#btnCancelar'); p.wait_for_timeout(200)
    ok(p.locator('#tbl tr[data-id]').count() == 2, 'cancelada sai da lista “em aberto”')
    p.select_option('#fSit', 'todas'); ok(p.locator('#tbl tr[data-id]').count() == 3, 'filtro “Todas”')
    # duplicidade
    p.click('#btnNova'); p.wait_for_timeout(200); p.click('#gModal [data-m="Atendimento Individual"]')
    p.fill('#gNome', 'Bruno Lima'); p.fill('#gCpf', '15350946056'); p.fill('#gMotivo', 'teste'); p.select_option('#gUnidade', 'u1')
    p.click('#btnSalvarG'); p.wait_for_timeout(300)
    ok(any('Já existe guia em aberto' in m for m in msgs), 'aviso de duplicidade ao cadastrar')
    p.click('#btnCancelar')
    # relatório
    p.click('#navRel'); p.wait_for_selector('.kpi')
    t = p.locator('#relBody').inner_text()
    ok('Fila de espera' in t and 'Ansiedade em grupo' in t and '50%' in t, 'relatório com fila, grupos e frequência')
    p.screenshot(path='/tmp/relatorio.png', full_page=True)
    # gerência local: só UBS Centro
    entrar(p, 'gl1')
    p.select_option('#fSit', 'todas'); n = p.locator('#tbl tr[data-id]').count()
    ok(n == 2, f'gerência local vê só guias da UBS Centro ({n})')
    br.close()
print('\nERROS:' if erros else '\nSem erros.', *erros, sep='\n')
