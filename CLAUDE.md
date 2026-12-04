# CLAUDE.md — Sistema de Gestão de Energia (SGE)

> Nome provisório. Este arquivo orienta o Claude Code neste projeto. Itens marcados com **[A DEFINIR]** ainda precisam de decisão.

## 1. Visão geral

Software de gestão de energia e utilidades para plantas industriais, inspirado no Schneider Power Monitoring Expert (PME) e no ABB Ability Energy Manager.

Ele cobre **todos os vetores energéticos** da planta: energia elétrica, gás (GN/GLP), vapor, biomassa (lenha/cavaco), ar comprimido e água.

Objetivos:
1. **Coletar** leituras de campo de multimedidores, medidores de vazão (gás, vapor, ar, água), relés de proteção, CLPs e balanças.
2. **Exibir** em tela: valores instantâneos, tendências, alarmes e diagrama simplificado da distribuição de cada vetor.
3. **Armazenar** histórico confiável (séries temporais).
4. **Converter** todos os vetores para uma base energética comum, para comparar e somar.
5. **Gerar relatórios e KPIs** para **ratear os custos de energia e utilidades** por linha de produção, setor e equipamento.

Usuários: engenharia elétrica/manutenção (técnico), utilidades/caldeira, produção e gestão (relatórios e custos).

## 2. Regras invioláveis

- **Nunca inventar endereço de registrador, escala, tipo de dado ou fator de conversão.** Use sempre os mapas em `config/mapas/` e os fatores em `config/fatores_conversao.yaml`. Se um dado não estiver lá, pergunte ou consulte o manual do fabricante em `docs/manuais/`.
- **Consumo vem de totalizadores acumulados** (kWh, m³, kg), nunca da integração de grandezas instantâneas (kW, m³/h, kg/h). Consumo de um período = diferença entre leituras do totalizador. Integrar vazão só é aceito como último recurso, com qualidade `estimado`.
- **Preferir totalizadores de 64 bits (inteiros).** FLOAT32 tem só cerca de 7 dígitos significativos: com acumulados altos, o incremento de 15 min some no arredondamento. Use FLOAT32 apenas se o equipamento não oferecer alternativa.
- **Guardar a grandeza na unidade nativa** (m³, kg, t, kWh). A conversão para energia é feita no cálculo, com fator versionado, nunca na coleta.
- **Não apagar nem sobrescrever dados históricos.** Correções são registradas como novos dados com marcação (flag) e motivo.
- Credenciais, IPs de produção e dados de tarifa ficam em `.env` ou `config/local/`, **fora do git**.

## 3. Vetores energéticos e fontes de dados

| Vetor | Grandeza medida (unidade nativa) | Fontes típicas | Conversão para energia |
|---|---|---|---|
| Eletricidade | kWh, kvarh, kW | Multimedidores Modbus | Direta (kWh) |
| Gás natural / GLP | Volume corrigido (Nm³ ou m³ ref.) ou kg | Computador de vazão / corretor PTZ (Modbus), medidor com saída de pulso | Volume × PCI do contrato/nota fiscal |
| Vapor | Massa (kg ou t) | Medidor vortex/placa de orifício com compensação P e T (Modbus ou 4–20 mA via CLP) | Massa × (h vapor − h água de alimentação), entalpias pela IAPWS-IF97 |
| Biomassa (lenha/cavaco) | t ou m³ st | Balança, apontamento manual, nota fiscal | Massa × PCI em função da umidade |
| Ar comprimido | Nm³ | Medidor de vazão térmico (Modbus), kWh dos compressores | Indicador: kWh/Nm³ |
| Água | m³ | Hidrômetro com pulso, medidor eletromagnético | Sem conversão energética (custo e consumo) |

### Tipos de origem (`dispositivos.yaml`, campo `origem`)
- `modbus_rtu` / `modbus_tcp`: leitura direta pelo coletor.
- `pulso_clp`: contador de pulsos no CLP ou módulo de I/O remoto, lido via Modbus. Peso do pulso (ex.: 0,1 m³/pulso) fica na configuração do ponto.
- `analogico_clp`: 4–20 mA escalonado no CLP. **Exigir totalizador no CLP ou no instrumento**; não confiar em totalização no coletor.
- `manual`: lançamento pela interface (lenha recebida, leitura de hidrômetro), com usuário, data e justificativa.
- `importacao`: faturas e notas fiscais (Energisa, distribuidora de gás, fornecedor de lenha) em CSV/planilha.

### Regras específicas por vetor
- **Gás:** usar o volume **corrigido** do corretor ou computador de vazão. Volume não corrigido só com flag `estimado`. Registrar a condição de referência (20 °C e 1 atm ou outra do contrato). O PCI vem do contrato ou da nota da distribuidora e tem data de vigência.
- **Vapor:** medir massa com compensação de pressão e temperatura. Para energia, usar a biblioteca `iapws` (IF97). Precisa de pressão e temperatura do vapor e temperatura da água de alimentação: se não houver medição, usar valores de projeto configurados e marcar `estimado`. Diferenciar vapor saturado e superaquecido. Considerar retorno de condensado quando medido.
- **Biomassa:** o PCI depende fortemente da umidade. Guardar a umidade (medida ou de referência) junto com a massa. Converter m³ st para t com densidade configurável.
- **Ar comprimido:** a energia dele é a eletricidade dos compressores. O vetor serve para o indicador kWh/Nm³ e para ratear o custo do ar.

## 4. Equipamentos iniciais

| Equipamento | Fabricante | Interface | Mapa | Observações |
|---|---|---|---|---|
| MMW02 | WEG | RS-485 Modbus RTU (mapa conferido com o display em campo, TR-04, 2026-12-04: 64 pontos `verificado = sim`) | `config/mapas/weg_mmw02.csv` | Input registers (FC 04), base 0. Em CFG › COM Modbus: **Formato = Short (16 bits)** (o padrão de fábrica é Long e muda os endereços), Swap = None (ABCD), serial 19200 **8-E-1** (fábrica: 19200 8-N-1, ID 1). **Tabela de energia de 64 bits (12000+) = FLOAT64 em Wh com as 4 words invertidas (`CDAB`, escala 0,001)**: o manual público não diz; descoberto em campo, bate com o FLOAT32 e com o display (19,21 GWh). Preferir esses pontos aos FLOAT32 (resolução de 2 kWh nesse patamar). Característica do FP (34) é inteiro (`INT32`: 1 = indutivo). **Energias reversas acumulam com sinal negativo** (também no display): usar |valor| em cálculos. No TR-04 · CCM1, **ID 4**, no `gateway_ccms` (validado em campo pelo conversor USB). Referência: `docs/manuais/weg_manual_mmw02_pt.pdf`. |
| GoLogic EM3261 (GLEM3261) | Schneider | RS-485 Modbus RTU (mapa conferido com o display em campo, 2026-12-01: 37 pontos `verificado = sim`) | `config/mapas/schneider_gologic_em3261.csv` | Holding registers (FC 03). Lista da Schneider em numeração base 1: endereço no protocolo = registrador − 1. Big-endian (ABCD). **Não tem demanda nem THD**: a demanda é calculada pelo sistema a partir da energia.  **Entrega só uma grandeza de potência por vez** (kW, kvar ou kVA, escolhida na configuração do medidor): as demais leem NaN/FFFF e são gravadas como "sem dado". Em campo (TR-03, 2026-12-01) está em kW; ID 1 (de fábrica). Usar o acumulador **permanente** (3304), que não é zerado pelo IHM. Referência: `docs/manuais/schneider_gologic_pmc_register_list_V2.00.xx_rev0.xls`. |
| EasyLogic APF 100 A (filtro ativo de harmônicos) | Schneider | RS-485 Modbus RTU, porta **485-2 (2A/2B)** da IHM (a 485-1 não está liberada) | `config/mapas/schneider_easylogic_apf.csv` (111 pontos, `verificado = sim`: conferidos com a IHM em campo, 2026-12-01), gerado de `docs/manuais/schneider_easylogic_apf_modbus2_communication_protocols_20230302.pdf` (protocolo enviado pela Schneider; os manuais de usuário/instalação não têm a tabela) | Instalado no TR-03 (500 kVA), junto do EM3261. Protocolo: FC 02, 03, 04 e 16; inteiros de 16 bits e FLOAT32 IEEE big-endian (ABCD); padrão 19200 8N1, resposta em até 100 ms. Serial configurável na IHM (menu Communication: paridade nenhuma/ímpar/par): usar o mesmo 19200 8E1 da rede, com endereço diferente dos medidores. O resistor de 120 Ω que acompanha a IHM é para o barramento interno entre módulos (J1); na porta 485-2 usar resistor comum se o filtro for ponta do cabo. Dados que a IHM mostra (candidatos ao mapa): lado rede e lado carga (tensão, frequência, THDu, corrente por fase, THDi, P/Q/S, FP/cos φ), corrente de compensação e % de carga por fase, tensões de barramento CC, temperaturas dos IGBT e de entrada/saída de ar, horas de operação, alarmes/eventos. **Coletor só lê**: nunca escrever no filtro (o mapa não tem FC 16). Grandezas do lado da rede usam os nomes comuns (`corrente_a`, `thd_corrente_a`, `tensao_an`...); lado da carga com `_carga`; alarmes em FC 02 (`alarme_*`, 1 = ativo). No unifilar entra como `filtro:` do trafo (ícone `schneider_apf`), com `tc_do_medidor: true`: **o filtro usa o mesmo TC do EM3261** (TC a montante da derivação do filtro, secundário em série nos dois aparelhos). Tela própria em `web/static/filtro.js` (aberta para todo dispositivo que é `filtro:` num diagrama): confere a relação do TC do filtro com o TC primário/secundário do medidor e compara as correntes de rede dos dois; por isso os dois leem também o grupo `config`. |
| VarPlus Logic VL12 (VPL12N, controlador de FP, 12 saídas) | Schneider | RS-485 Modbus RTU (terminais D0-/D1+/0V) | `config/mapas/schneider_varplus_logic_vl12.csv` (74 pontos; 63 `verificado = sim` com o display em campo, TR-05, 2026-12-04; THD/harmônicas e OL com escala a confirmar), gerado de `docs/manuais/schneider_varplus_logic_vl_modbus_user_manual_7EN02-0376-01.pdf` (os manuais de usuário e a instrução de instalação não têm a tabela) | Banco de capacitores do TR-05; **TC na fase A (L1)**: a corrente é de uma fase e P/Q/S/FP são calculados supondo sistema simétrico. Endereço no manual em base 1 (registrador − 1 = protocolo); espaço único (FC 03 ou 04), FLOAT32/INT32/UINT32 big-endian (ABCD); 0x8000 = não aplicável. Serial no menu 700: 19200, paridade par, ID 1 de fábrica (sem paridade exige 2 stop bits). Máscaras de bits (relés/estágios em 302, alarmes em 702, estágios fixos/defeituosos) gravadas como UINT16 bruto. Parâmetros 109–127 com posição deduzida da tabela do PDF (desalinhada) e confirmada em campo (tensão nominal, TC 400, FP alvo 0,96). **Coletor só lê** (o aparelho aceita FC 06/16; nunca escrever). No unifilar entra como `banco_capacitores:` do trafo (ícone `schneider_vpl12`). Em campo: **ID 1**, no `gateway_peletizado` (validado pelo conversor USB); relação de TC 400, FP alvo 0,96, 11 estágios de ~35 kvar (estágio 12 vazio). Menu 700 com PIN 242 (só alterar 701-703). |
| Módulo de medição trifásica 2857-570/024-005 (5 A, trilho DIN, **sem display**) | WAGO | RS-485 Modbus RTU por RJ-45 (X1 IN: pino 4 = A/Data+, 5 = B/Data−, 8 = comum) | `config/mapas/wago_2857_570_024_005.csv` (56 pontos; 50 `verificado = sim`: correntes conferidas com alicate e energia com a potência média em campo, TR-04 · CCM5, 2026-12-04) | Medidas em input registers (FC 04), parâmetros em holding (FC 03), base 0, 2 registradores por valor, big-endian (ABCD); medidas FLOAT32, energias INT32 (**kWh/kvarh no firmware ≥ 3.0**, Wh antes; o campo tem FW 3). Palavra de status na word alta do registro 0x0000 (UINT16). Fábrica: ID 1, 19200 8-E-1; **endereço, baud e paridade só mudam pela porta Config com o cabo 750-923** (não há registrador Modbus): o do CCM5 veio no **ID 2** e **fica nele** (não temos o cabo: os WAGO usam o endereço que já têm, descoberto por varredura com `ferramentas.varrer_serial`). **Relação de TC configurada no próprio módulo** (divisor 200 = 1000/5 em L1-L3, parâmetros 0x0058-0x005A + bits 12-14 de 0x004E), para a energia acumular no primário; o limite de sobrecorrente (0x006A/6C/6E, FLOAT32) é comparado com a corrente já no primário (gravado 1100 A). Gravados com `ferramentas/configurar_wago_tc.py` (pontual, simula sem `--aplicar`, log em `relatorios/saida/escritas_wago.log`); o coletor só lê. THD lê 400 % (saturação) e `fp_lf_*` tem sinal incoerente: fora de uso (`A_VERIFICAR` / `nao`). Segundo módulo no **CCM Peletizado novo (TR-06)** (`WAGO_TR06`), no `gateway_peletizado` junto com o VL12, **TC 1000/5 (projeto)**, a conferir no módulo e gravar com `configurar_wago_tc.py` se estiver no 1:1: **endereço a descobrir por varredura** (se for 1, o VL12 muda para 5 pelo menu 703; pendência no diagrama; inativo até lá). Referência: `docs/manuais/wago_2857-570_024-005_manual_v2.0.0_en.pdf`. |

### Arquitetura de comunicação (decidida)
```
[medidores em série na rede RS-485] -> [gateway RS485/TCP USR-DR302] -> [switch] -> [servidor (coletor)]
```
- **Gateways da planta (decisão de 2026-12-04)**, todos no switch central, serial 19200 8-E-1:
  - **IPs: pendência, aguardando a TI definir a malha dos gateways**;
  - `gateway_ruminantes` (IP atual em `config/local/`; pode mudar com a malha da TI): TR-03, EM3261 (ID 1) e filtro APF (ID 3);
  - `gateway_ccms` (IP pendente), uma rede em série no mesmo cabo: MMW02 CCM4 (ID 1, mudar do 2 no painel), WAGO CCM5 (ID 2, fixo), MMW02 CCM2+CCM3 (ID 3), MMW02 CCM1 (ID 4);
  - `gateway_peletizado` (IP pendente): VL12 do TR-05 (ID 1, ou 5 se o WAGO estiver no 1) e WAGO do CCM Peletizado novo, TR-06 (ID a descobrir por varredura).
  - **Os WAGO ficam no endereço que já têm** (sem o cabo 750-923): quem se ajusta são os MMW02 (CFG › COM) e o VL12 (menu 703).
  - Todo DR302 sai de fábrica com o mesmo IP padrão (o mesmo do da Ruminantes hoje): gravar o IP de cada novo gateway antes de ligá-lo no switch.
- O servidor fala **Modbus TCP** com o gateway: barramento `tcp` (gateway convertendo TCP <-> RTU) ou `rtu_over_tcp` (gateway transparente). Um barramento por gateway; o `endereco_modbus` de cada medidor é o ID dele na rede RS-485 (Unit ID).
- **Gateway escolhido: PUSR USR-DR302** (trilho DIN, 1× RS-485, 1× Ethernet, 5–36 VCC, até 8 clientes TCP). Usar o modo **"Modbus RTU to Modbus TCP"** (barramento `tcp`), servidor TCP na porta 502, IP fixo (desligar DHCP). Não usar o modo transparente: com mais de um cliente conectado ele repassa a resposta RTU a todos, e o RTU não tem número de transação.
- Baud, paridade e bits do lado serial são configurados **no gateway** e iguais em todos os medidores da rede.
- **Configuração do DR302 validada em bancada (2026-11-26, firmware V5014)**, pela página web do gateway (padrão de fábrica 192.168.0.7):
  - *Serial Port*: baud, bits, paridade e stop bits iguais aos dos medidores; **Work Mode = TCP Server**; **Local Port Number = 502**; **Similar RFC2217 desmarcado**.
  - *Expand Function*: **Modbus TCP marcado** (é a conversão RTU <-> TCP) e **Modbus Abnormal Response marcado** (devolve exceção 0B quando o medidor não responde, em vez de silêncio); Poll desmarcado; Heartbeat/Register Packet = None.
  - *Local IP Config*: IP estático da rede da planta. Salvar e reiniciar pela aba *Reboot*.
- O coletor mantém **uma conexão TCP por gateway** e faz um pedido por vez (a rede RS-485 é half-duplex). Ferramentas como `validar_campo` abrem outra conexão (o DR302 aceita até 8), **mas em campo (2026-12-01) duas conexões ativas ao mesmo tempo geraram exceção 0B e timeouts nos dois clientes**: parar o coletor antes de rodar `validar_campo` (ou aceitar lacunas de ~13 s e erros a repetir).
- Exceções **0A/0B** (gateway sem caminho / medidor não respondeu) e **05/06** (ocupado) contam como **falha de comunicação** do medidor, nunca como ponto inválido. Gateway inteiro fora = todos os medidores dele sem comunicação.
- O conversor USB-RS485 (`usb_bancada`, COM4) fica só para validar equipamentos em campo ou bancada; nenhum dispositivo fica nele.

Futuros: medidores de gás e vapor, relés de proteção, CLPs (dado de produção e pulsos), balanças/totalizadores.

### Formato padrão do mapa de registradores (CSV)

```
grandeza,descricao,funcao,endereco,base,tipo,word_order,escala,unidade,grupo,verificado,obs
```
- `grandeza`: nome canônico (seção 8). O mesmo nome em todos os fabricantes, para que telas e cálculos não dependam do modelo.
- `funcao`: 01, 02, 03 ou 04.
- `endereco` + `base`: endereço como aparece no manual e se o manual numera a partir de 0 ou de 1. O coletor converte para o endereço do protocolo.
- `tipo`: INT16, UINT16, INT32, UINT32, INT64, UINT64, FLOAT32, FLOAT64, ou tipos especiais de fabricante (ex.: `FLOAT32_4Q_PF` da Schneider), cada um com decodificador próprio e teste.
- `word_order`: ABCD, CDAB, BADC, DCBA.
- `escala`: multiplicador para chegar à `unidade` canônica (ex.: W → kW = 0,001). `A_VERIFICAR` impede o uso do ponto até ser validado.
- `grupo`: instantaneo | energia | demanda | qualidade | status | config (define a taxa de coleta).
- `verificado`: `sim` só depois de conferir a leitura contra o display do equipamento em campo.

## 5. Arquitetura

```
[Equipamentos / CLPs] --Modbus--> [Coletor] --> [Banco de séries temporais] --> [API] --> [Interface web]
[Lançamentos manuais / faturas] ---------------------^          |
                                                                +--> [Motor de cálculo: conversão / rateio / KPIs] --> [Relatórios PDF/Excel]
```

Módulos:
- **coletor/**: polling por dispositivo, filas por barramento serial (um mestre por porta RS-485), reconexão, timeout, retentativas, marcação de qualidade. Agrupar leituras de registradores contíguos num único pedido.
- **entrada_manual/**: lançamentos manuais e importação de faturas e notas.
- **armazenamento/**: gravação das leituras e agregados (15 min, hora, dia, mês).
- **calculo/**: consumo por período, medidores virtuais, conversões energéticas (gás, vapor, biomassa), custo das utilidades produzidas na planta, rateio e KPIs.
- **api/**: endpoints para a interface e para relatórios.
- **web/**: telas (painel geral, por vetor, por dispositivo, tendências, alarmes, relatórios).
- **relatorios/**: geração agendada e sob demanda.
- **alarmes/**: regras por limite (`alarmes:` no dispositivos.yaml) avaliadas pelo coletor a cada leitura (`alarmes/avaliador.py`, lógica pura com atraso e histerese). Cada ocorrência é uma linha na tabela `alarme` (aberta no início, completada uma vez ao normalizar). API `/api/alarmes` e `/api/alarmes/resumo`; tela Alarmes (ativos + histórico); no unifilar, triângulo de atenção amarelo no ícone do equipamento com alarme ativo. Sem reconhecimento manual (decisão do usuário).

## 6. Stack

- Linguagem: Python 3.12+
- Modbus: `pymodbus` (RTU e TCP, assíncrono)
- Propriedades do vapor: `iapws`
- Banco: **PostgreSQL 17 + TimescaleDB** em Docker (`docker-compose.yml`, credenciais no `.env`, modelo em `.env.exemplo`). SQLite continua nos testes e no simulador (`dados/*.db`). Acesso só via SQLAlchemy 2 Core (`armazenamento/esquema.py`); o único SQL específico é `preparar_timescale` (hypertable e compressão da `leitura`). Datas em UTC ingênuo. A `leitura` é enxuta: `(ponto_id, ts_utc, valor, qualidade)`, com dispositivo, grandeza e unidade em `ponto`; gravar sempre por `gravador.gravar_leituras`. URL do banco no YAML aceita `${VAR}` do `.env`; nunca registrar a URL sem `url_sem_senha`.
- API: **FastAPI** (`api/app.py`)
- Interface: **web própria**, sempre em tema claro, com as cores da logo Agronorte (verde escuro #016F45, verde claro #00A651, branco; logo em `web/static/img/logo_agronorte.png`) (Jinja2 + JS puro + Chart.js local em `web/static`, sem CDN: a planta pode ficar sem internet). Shell no estilo PME (barra verde, menu Painéis | Diagramas | Gráficos | Alarmes | Relatórios | Comunicação). Por enquanto, painéis, diagramas e tabelas são **montados em código** (lista `PAINEIS` em `api/app.py`); a edição pelo usuário fica para depois. Diagramas unifilares vêm de YAML (`diagramas:` no dispositivos.yaml, modelo em `comum/diagramas.py`), desenhados em SVG por `web/static/diagrama.js`. TR-04 alimenta o CCM1 e o CCM5; TR-05 alimenta o CCM2 (+CCM3) e o CCM4. Trafo com o secundário dividido em CCMs usa `ccms:` (lista de saídas, cada uma com `nome` e medidor, em vez de `medidor:`); a tela mostra o total = soma da grandeza dos CCMs, só com todos online e qualidade ok (senão "incompleto"). No CCM, `inclui:` lista CCMs alimentados a jusante e medidos junto (ex.: CCM2 alimenta o CCM3); `pendencia:` (CCM ou `medidor:` do trafo) mostra um aviso no diagrama; `referencia_total:` no trafo compara a soma dos CCMs com um aparelho que mede o trafo inteiro (ex.: VL12) e mostra a diferença como "não medido". `niveis:` no diagrama quebra a barra em N linhas. Tudo exibido em kW (sem `unidade_exibicao: W`). A tela do multimedidor (`web/static/medidor.js`) tem as abas Visão geral (velocímetros de potência, tensão F-N e F-F, FP e frequência; faixas de tensão e FP tiradas das regras de alarme do medidor, frequência pelo PRODIST), Demanda e energia (gráficos de 15 min/hora/dia com ponta destacada, ativa ou reativa, via `/api/dispositivos/{id}/demanda_energia`, cálculo em `calculo/demanda_energia.py`; totalizadores; demanda do medidor × SGE), Ligação e qualidade (diagrama fasorial com Va = 0°, ângulo das correntes = atan2(Q, P) por fase, diagnóstico da ligação dos TCs; THDv/THDi só se o mapa tiver), Limites (faixas + regras de alarme) e Configuração/Diagnóstico. O controlador de FP (`banco_capacitores:`) abre a tela própria `web/static/controlador_fp.js` (tela `controlador_fp` na API). Botão **Exportar** no cabeçalho das telas de equipamento e no painel por dispositivo (`web/static/exportar.js`): janela com listas Disponíveis --> A exportar e período (datas locais, até 92 dias); baixa `.xlsx` de `/api/dispositivos/{id}/exportar` com uma planilha por grandeza (leituras do histórico, hora local, qualidade), gerado por `api/exportacao.py`. A API não mostra como online dispositivo desativado nem sem leitura há mais de 3× a maior taxa de leitura. Arquivos de `web/static` entram nas páginas por `estatico('arquivo')`, com versão = data de modificação (evita cache antigo). Os ícones dos medidores são desenhos próprios, sem logotipo de fabricante. Sem bibliotecas JS novas: grade e editor de diagramas serão próprios.
- Relatórios: **[A DEFINIR]** PDF; Excel com openpyxl (já usado na validação de campo)
- Simulador: servidor Modbus próprio em asyncio (`tests/simulador/servidor.py`), não o servidor do pymodbus (API em transição para a v4); espelha a planta (IDs 1 MMW02 TR-04 CCM1, 2 EM3261, 3 APF, 4 VL12, 5 WAGO TR-05 CCM5, 6 MMW02 TR-05 CCM4, 7 MMW02 TR-05 CCM2, 8 WAGO TR-06 em barramento próprio `simulador_tr06`), com carga e FP próprios por ID (`PERFIS` em `tests/simulador/__main__.py`)
- Testes: `pytest` + simulador Modbus (`pymodbus` server) com dados sintéticos

## 7. Estrutura de pastas

```
/coletor
/entrada_manual
/armazenamento
/calculo
/api
/web
/relatorios
/config
    dispositivos.yaml        # equipamentos: origem, porta, ID, mapa, taxas, peso de pulso
    hierarquia.yaml          # árvore de distribuição por vetor + centros de custo
    tarifas.yaml             # tarifas de energia elétrica, preços de gás, lenha, água
    fatores_conversao.yaml   # PCI, densidades, condições de referência, com vigência
    /mapas                   # mapas de registradores por modelo
/tests
    /simulador               # escravos Modbus simulados
/docs
    /manuais                 # manuais dos fabricantes (PDF/XLS)
```

## 8. Regras de domínio

### Nomes canônicos de grandezas
Padrão: `<grandeza>[_<fase ou qualificador>]`, sem unidade no nome (a unidade fica no mapa e no banco). Exemplos:
- Elétricas: `tensao_an`, `tensao_ab`, `tensao_fn_media`, `corrente_a`, `corrente_n`, `potencia_ativa_total`, `fp_total`, `frequencia`, `energia_ativa_importada`, `energia_ativa_exportada`, `energia_reativa_importada`, `demanda_ativa_pico`, `thd_tensao_a`
- Fluidos: `vazao_volumetrica`, `vazao_volumetrica_corrigida`, `vazao_massica`, `volume_corrigido_acumulado`, `massa_acumulada`, `pressao`, `temperatura`
- Unidades canônicas: V, A, kW, kvar, kVA, kWh, kvarh, Hz, %, m³, Nm³, kg, t, bar(g), °C

### Coleta
- Taxas de coleta (configuráveis em `coleta.taxas`): instantâneos lidos a cada 2 s (tela, tabela `valor_atual`) e gravados no histórico 1×/min; totalizadores, demanda e qualidade 1 min; status 5 min; config 1 h.
- Todo valor gravado leva: timestamp (UTC), dispositivo, grandeza, valor, unidade e qualidade (`ok`, `timeout`, `fora_faixa`, `estimado`, `manual`).
- Fuso de exibição: America/Araguaina (Tocantins). Gravação sempre em UTC.
- Tratar **reset/rollover do totalizador** e **troca de medidor**: nunca gerar consumo negativo nem picos falsos.
- Lacunas de comunicação: o consumo do período é recuperado pela diferença do totalizador quando a comunicação volta. Registrar a lacuna.
- Validar faixas físicas (tensão, vazão, pressão) e marcar `fora_faixa` em vez de descartar.

### Intervalos e tarifação
- Intervalo de integração padrão: **15 min**, alinhado ao relógio (:00, :15, :30, :45), compatível com a medição da concessionária (Energisa TO).
- Postos tarifários em `tarifas.yaml` (`postos:` ponta 18h–21h em dias úteis, horário local; `feriados:` sem ponta, pela REN ANEEL 1.000/2021) e `fp_referencia: 0.92` (reativo excedente). **[A DEFINIR]** confirmar o horário de ponta no contrato com a Energisa TO; bandeiras e valores.
- Custo elétrico = energia por posto × tarifa + rateio de demanda contratada/medida + encargos. **[A DEFINIR]** método de rateio da demanda.
- Gás, biomassa e água: preço unitário com vigência (R$/m³, R$/t). Conferir mensalmente contra as faturas e notas.

### Base energética comum
- Consolidação em **kWh** (ou GJ) e, para relatórios institucionais, em **tep** usando os fatores do Balanço Energético Nacional (BEN). **[A DEFINIR]** unidade principal.
- Todo fator de conversão em `fatores_conversao.yaml` tem fonte e data de vigência. Recalcular o histórico só por pedido explícito, gerando nova versão.
- **[OPCIONAL]** emissões de CO₂e por vetor, com fatores configuráveis.

### Utilidades produzidas na planta (rateio em cascata)
- Vapor e ar comprimido são **energia secundária**: o custo deles vem dos insumos.
  - Custo do vapor (R$/t) = (combustível + eletricidade dos auxiliares da caldeira + água/tratamento) ÷ vapor produzido.
  - Custo do ar (R$/Nm³) = eletricidade dos compressores ÷ ar produzido.
- Esse custo unitário é repassado aos consumidores pelo consumo medido de vapor ou ar. Sem medição por consumidor, usar critério configurável e deixar explícito no relatório.
- Indicadores de eficiência: rendimento da caldeira (energia no vapor ÷ energia do combustível), kg vapor/kg combustível, kWh/Nm³ dos compressores.

### Hierarquia e rateio
- `hierarquia.yaml` monta uma árvore **por vetor** e liga cada medidor a setor, linha ou equipamento e a um centro de custo.
- **Medidores virtuais**: soma ou diferença de medidores reais (ex.: geral − soma dos setores = perdas + não medido).
- O consumo **não medido** é exibido explicitamente e rateado por critério configurável (proporcional ao medido, por área, fixo). Nunca escondê-lo.
- Validação: a soma dos filhos deve fechar com o pai dentro de uma tolerância configurável. Gerar alerta quando não fechar.

### KPIs iniciais
- Consumo e custo (R$) por vetor, centro de custo, período e posto tarifário
- **Consumo específico**: kWh/t, kg vapor/t, m³ gás/t, energia total (kWh eq.)/t e R$/t por linha e por produto (requer dado de produção)
- Custo unitário das utilidades (R$/t vapor, R$/Nm³ ar) e eficiência da caldeira e dos compressores
- Demanda máxima, fator de carga e fator de potência por setor
- Consumo fora de produção (base load) e consumo em horário de ponta
- Ranking dos maiores consumidores

## 9. Convenções de código

- Interface, relatórios, mensagens ao usuário, código e nomes de variáveis em **português do Brasil** (nomes de identificadores sem acento).
- Unidades sempre explícitas: no mapa, no banco e nas variáveis de cálculo (`energia_kwh`, `vapor_t`).
- Configuração em YAML/CSV. Nada de endereço, IP, ID, fator ou preço fixo no código.
- Toda nova grandeza ou dispositivo entra primeiro no mapa/configuração, depois no código.
- Funções de cálculo (conversão, rateio, custo, KPI) são puras e cobertas por testes com casos conhecidos, incluindo conferência das entalpias do vapor contra tabela de referência.

## 10. Comandos

Ambiente: `python -m venv .venv` e `.venv\Scripts\pip install -r requirements.txt` (Python 3.12).

**Fluxo principal (campo):**
```
docker compose up -d                                           # banco PostgreSQL + TimescaleDB (127.0.0.1:5432)
python -m coletor --config config/local/dispositivos.yaml     # coleta (Ctrl+C para parar)
python -m api --config config/local/dispositivos.yaml         # telas em http://127.0.0.1:8000
```
**Fluxo de testes / depuração:**
```
pytest                                                         # unitários + integração (sem hardware)
python -m tests.simulador [--acelerar 60] [--queda 120:45] [--reset 300] [--estrito]
python -m coletor --config config/dispositivos.simulador.yaml --debug   # TX/RX em hex + valores decodificados
python -m api --config config/dispositivos.simulador.yaml
python -m ferramentas.varrer_serial --listar | --porta COM3 --mapa config/mapas/weg_mmw02.csv
python -m ferramentas.validar_campo --config <yaml> --dispositivo <nome>   # Excel para conferir com o display
python -m ferramentas.simular_producao --config config/dispositivos.simulador.yaml --linha "Linha 1" --toneladas 3780 --mes 2026-10
```
`python -m ferramentas.migrar_banco --origem <url> --destino <url>` copia um banco para outro vazio (ex.: SQLite antigo -> PostgreSQL), convertendo a `leitura` do formato antigo; a origem só é lida.
`python -m ferramentas.importar_producao --config <yaml> --csv dados/producao/<arquivo>.csv` grava lançamentos de produção (horário local; só a data = dia inteiro; não duplica).
`simular_producao` só grava em banco com `simulador` no nome; tudo o que ela gera é marcado (`flag`/`origem` = `simulado`).
`config/local/` (fora do git) guarda a configuração real; o modelo é `config/dispositivos.exemplo.yaml`.

## 11. Fluxo de trabalho com o Claude

- Para funcionalidades grandes, apresentar o plano antes de implementar.
- Ao adicionar um equipamento: ler o manual em `docs/manuais/`, gerar o mapa CSV com `verificado = nao`, mostrar o mapa ao usuário para conferência e só então escrever o código.
- Testar contra o simulador antes de qualquer teste em campo.
- Antes de rodar algo que acesse a rede industrial ou a porta serial real, avisar o usuário.
- No primeiro teste em campo de cada modelo, gerar um relatório com as leituras ao lado de colunas vazias para o usuário anotar os valores do display. Ao conferir, marcar `verificado = sim` e corrigir escala/word order no mapa.

## 12. Roadmap

1. Coletor lendo MMW02 e EM3261 e gravando no banco (protótipo); validação dos mapas em campo. **Feito:** EM3261 em bancada pelo USB-RS485 e pelo gateway DR302 (Modbus TCP). **Próximo:** multimedidor instalado na fábrica de ruminantes, DR302 ligado ao switch central do escritório
2. Tela de tempo real e tendências
3. Hierarquia, medidores virtuais e energia por intervalo de 15 min
4. Tarifas, custos e rateio elétrico
5. Integração do dado de produção (CLP/balança/ERP) e KPIs de consumo específico. **Feito:** hierarquia linha → medidores (`hierarquia:` no YAML), painel "Consumo por linha" (kWh, t, kWh/t, perfil de demanda) com dados simulados. **Feito (2026-12-01):** linha real **Ruminantes** = TR-03 (EM3261, fator 1) em `config/local/hierarquia.yaml`; produção lançada por CSV (`importar_producao`); tela Relatórios › **Rateio por produto** (energia pela diferença do totalizador, rateada proporcionalmente às toneladas; custo = kWh × preço do `tarifas.yaml`, "a definir" enquanto nulo). **Falta:** preço do kWh (mercado, a informar), origem automática da produção e gás/vapor por linha
6. Vapor, gás e biomassa: medidores, lançamento manual, conversões e custo do vapor em cascata
7. Ar comprimido e água
8. Relatórios agendados (diário, mensal) e alarmes. **Feito:** alarme de FP < 0,92 (indutivo ou capacitivo, |FP|), 60 s de atraso, histerese 0,01, em todos os FP disponíveis; tensão pelo PRODIST Módulo 8, Anexo 8.A, Tabela 5 (380/220 V, REN ANEEL 956/2021): fora da faixa adequada (202–231 V F-N / 350–399 V F-F) = média, faixa crítica (< 191 ou > 233 V / < 331 ou > 403 V) = alta, 60 s de atraso, histerese 1 V. A NBR 5410 não define limites de tensão de fornecimento (só queda de tensão na instalação)
9. Novos equipamentos (relés, outros medidores)
