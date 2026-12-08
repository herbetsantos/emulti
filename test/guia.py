import json, urllib.request
from playwright.sync_api import sync_playwright

B = 'http://localhost:8799'
erros = []
def tok(u): return json.loads(urllib.request.urlopen(B + '/__token?u=' + u).read())
def ok(c, m):
    print(('OK   ' if c else 'FALHA ') + m)
    if not c: erros.append(m)

with sync_playwright() as pw:
    br = pw.chromium.launch()
    p = br.new_page(viewport={'width': 1300, 'height': 850})
    p.on('dialog', lambda d: d.accept())
    p.on('pageerror', lambda e: erros.append('JS: ' + str(e)))
    t = tok('psi')
    p.goto(B + '/'); p.evaluate("t => {sessionStorage.setItem('token', t.token); sessionStorage.setItem('user', JSON.stringify(t.user));}", t)
    p.goto(B + '/'); p.wait_for_selector('.og-card', timeout=8000)
    passo = p.locator('.og-card .passo').inner_text()
    ok('Passo 1 de' in passo and 'Boas-vindas' in p.locator('.og-card h3').inner_text(), 'guia da tela Guias abre sozinho: ' + passo)
    n = int(passo.split('de ')[1])
    for _ in range(n - 1): p.click('.og-card .prox'); p.wait_for_timeout(120)
    ok(p.locator('.og-card .prox').inner_text() == 'Entendi', 'último passo tem "Entendi"')
    p.screenshot(path='/tmp/guia_ultimo.png')
    p.click('.og-card .prox'); p.wait_for_timeout(300)
    ok(p.locator('.og-card').count() == 0, 'guia fecha')
    p.reload(); p.wait_for_timeout(1500)
    ok(p.locator('.og-card').count() == 0, 'não reabre depois de visto (marca na conta)')
    p.click('#navGrupos'); p.wait_for_selector('.og-card', timeout=5000)
    ok('Novo grupo' in p.locator('.og-card h3').inner_text(), 'guia da tela Grupos (profissional vê "Novo grupo")')
    p.click('.og-card .pular'); p.wait_for_timeout(200)
    p.click('#navGuias'); p.wait_for_timeout(600); p.click('#btnNova')
    p.wait_for_selector('#dlg .og-card', timeout=5000)
    ok('Elegibilidade' in p.locator('#dlg .og-card h3').inner_text(), 'guia dentro da janela Nova guia')
    p.keyboard.press('Escape'); p.wait_for_timeout(200)
    ok(p.locator('#dlg').evaluate('d => d.open') and p.locator('.og-card').count() == 0, 'Esc fecha o guia sem fechar a janela')
    p.click('#btnCancelar'); p.wait_for_timeout(200)
    p.click('#btnGuiaTopo'); p.wait_for_selector('.og-card', timeout=3000)
    ok('Boas-vindas' in p.locator('.og-card h3').inner_text(), 'botão ? reabre o guia da tela')
    p.click('.og-card .pular')
    p.click('#accountButton'); p.click('#btnGuiaTodos'); p.wait_for_selector('.og-card', timeout=4000)
    ok(True, 'rever todos reabre o guia')
    p.click('.og-card .pular'); p.wait_for_timeout(200)
    vistos = p.evaluate("fetch('/api/eu',{headers:{Authorization:'Bearer '+sessionStorage.getItem('token')}}).then(r=>r.json()).then(j=>j.guias)")
    ok(vistos.get('guias') == 1 and 'grupos' not in vistos, 'contas: rever zerou e marcou de novo só a tela vista: ' + json.dumps(vistos))
    # gerência: passo "Novo grupo" não aparece
    t2 = tok('gl1'); p.evaluate("t => {sessionStorage.setItem('token', t.token); sessionStorage.setItem('user', JSON.stringify(t.user));}", t2)
    p.goto(B + '/'); p.wait_for_selector('.og-card'); p.click('.og-card .pular')
    p.click('#navGrupos'); p.wait_for_timeout(1500)
    h = p.locator('.og-card h3').inner_text() if p.locator('.og-card').count() else ''
    ok(h != 'Novo grupo', 'gerência local não vê o passo "Novo grupo" (' + h + ')')
    br.close()
print('\nERROS:' if erros else '\nSem erros.', *erros, sep='\n')
