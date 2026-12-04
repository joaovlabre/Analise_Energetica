// Tela do filtro ativo de harmônicos (Schneider EasyLogic APF), no mesmo estilo da tela do medidor:
// abas Visão geral, Rede × carga, Compensação e módulo, Alarmes e Configuração/Diagnóstico.
// Lado da rede = corrente da fonte (já compensada); lado da carga = corrente que a carga pede.
// Se o filtro usa o mesmo TC do medidor do trafo (tc_do_medidor no diagrama), a tela confere a relação
// do TC e compara as correntes lidas pelos dois aparelhos.
const FIL = (() => {
  const U = MED.util;
  const { s, caixa, rotulo, linha, seta, setaH } = U;
  let timer = null, atualId = null;

  const ABAS = [
    ["vg", "Visão geral"], ["rc", "Rede × carga"], ["cm", "Compensação e módulo"], ["al", "Alarmes"], ["cd", "Configuração/Diagnóstico"],
  ];
  const FASES = ["a", "b", "c"];

  // descrições dos bits de alarme (FC 02) do protocolo "APF MODBUS2"
  const ALARMES = {
    alarme_curto_inversor: "Curto-circuito no inversor", alarme_corrente_saida: "Corrente de saída anormal",
    alarme_fonte_auxiliar: "Falha da fonte auxiliar", alarme_ventilador: "Falha do ventilador",
    alarme_sobretemperatura_inversor: "Sobretemperatura do inversor", alarme_relacao_tc: "Relação do TC mal configurada",
    alarme_sobrecarga_inversor: "Sobrecarga do inversor", alarme_falha_sistema: "Falha do sistema",
    alarme_frequencia_entrada: "Frequência de entrada anormal", alarme_tensao_entrada: "Tensão de entrada anormal",
    alarme_sequencia_fase: "Sequência de fases invertida", alarme_compatibilidade_software: "Incompatibilidade do software de controle",
    alarme_parametro_controlador: "Parâmetro do controlador inválido", alarme_parametro_monitoracao: "Parâmetro da monitoração inválido",
    alarme_leitura_capacidade: "Falha na leitura da capacidade local", alarme_parada_emergencia: "Parada de emergência",
    alarme_diferenca_barramento: "Diferença anormal entre barramentos CC", alarme_sensor_hall: "Falha do sensor Hall",
    alarme_desequilibrio_corrente_saida: "Desequilíbrio da corrente de saída", alarme_sobrecarga_harmonica: "Sobrecarga harmônica",
    alarme_comunicacao_422: "Falha de comunicação 422", alarme_comunicacao_can: "Falha de comunicação CAN",
    alarme_falta_fase_entrada: "Falta de fase na entrada", alarme_tensao_barramento_cc: "Sobre/subtensão no barramento CC",
    alarme_fonte_alimentacao: "Falha da fonte de alimentação",
  };

  // ------------------------------------------------------------ aba Visão geral (esquema rede -> TC -> derivação -> carga)
  function abaVG() {
    const svg = s("svg", { viewBox: "0 0 1220 590", class: "pme-svg" });
    const yL = 160, xNo = 610;
    // tensões e frequência no topo
    rotulo(svg, 666, 36, "Tensões F-N");
    ["an", "bn", "cn"].forEach((f, i) => caixa(svg, 470 + i * 134, 46, 124, 36, `tensao_${f}`, f));
    rotulo(svg, 962, 36, "Frequência"); caixa(svg, 900, 46, 124, 36, "frequencia_a", "", 2);
    // linha principal: rede -> TC -> nó do filtro -> carga
    linha(svg, 40, yL, 1180, yL); setaH(svg, 1180, yL, "dir");
    svg.appendChild(s("text", { x: 40, y: yL - 16, class: "pme-rotulo forte" }, "Rede"));
    svg.appendChild(s("text", { x: 40, y: yL - 34, class: "pme-rotulo", id: "vg-rede" }, ""));
    svg.appendChild(s("text", { x: 1180, y: yL - 16, class: "pme-rotulo forte", "text-anchor": "end" }, "Carga"));
    svg.appendChild(s("circle", { cx: 330, cy: yL, r: 13, class: "pme-tc" }));
    svg.appendChild(s("text", { x: 330, y: yL + 36, class: "pme-rotulo", "text-anchor": "middle", id: "vg-tc" }, "TC do filtro"));
    svg.appendChild(s("circle", { cx: xNo, cy: yL, r: 6, class: "pme-no" }));
    linha(svg, xNo, yL, xNo, 300); seta(svg, xNo, yL + 8, "cima");
    rotulo(svg, xNo + 12, yL - 12, "injeção do filtro", "start");
    // o filtro
    svg.appendChild(s("rect", { x: 520, y: 300, width: 180, height: 92, rx: 6, class: "pme-filtro", id: "vg-caixa-filtro" }));
    svg.appendChild(s("text", { x: xNo, y: 324, class: "pme-rotulo forte", "text-anchor": "middle" }, "Filtro ativo APF"));
    svg.appendChild(s("text", { x: xNo, y: 350, class: "pme-rotulo", "text-anchor": "middle", id: "vg-status" }, "—"));
    svg.appendChild(s("text", { x: xNo, y: 374, class: "pme-rotulo", "text-anchor": "middle", id: "vg-alarmes" }, "—"));
    // lados da rede e da carga: corrente, THDi, FP por fase
    const lado = (x0, titulo, sufixo) => {
      rotulo(svg, x0 + 210, 222, titulo);
      ["Corrente", "THDi", "Fator de potência"].forEach((t, k) => rotulo(svg, x0 + [62, 202, 335][k], 246, t));
      FASES.forEach((f, i) => {
        const y = 256 + i * 44;
        rotulo(svg, x0 - 12, y + 23, f.toUpperCase(), "end");
        caixa(svg, x0, y, 124, 36, `corrente${sufixo}_${f}`);
        caixa(svg, x0 + 140, y, 124, 36, `thd_corrente${sufixo}_${f}`);
        caixa(svg, x0 + 280, y, 110, 36, `fp${sufixo}_${f}`, "", 3);
      });
      rotulo(svg, x0 - 12, 411, "N", "end");
      caixa(svg, x0, 388, 124, 36, `corrente${sufixo}_n`);
    };
    lado(70, "Lado da rede (com o filtro)", "");
    lado(740, "Lado da carga (sem o filtro)", "_carga");
    // compensação por fase
    rotulo(svg, xNo, 430, "Compensação por fase");
    rotulo(svg, 552, 452, "Corrente"); rotulo(svg, 685, 452, "Carregamento");
    FASES.forEach((f, i) => {
      const y = 462 + i * 42;
      rotulo(svg, 478, y + 23, f.toUpperCase(), "end");
      caixa(svg, 490, y, 124, 36, `corrente_compensacao_${f}`);
      caixa(svg, 630, y, 110, 36, `carregamento_compensacao_${f}`);
    });
    // redução de THDi (carga -> rede), calculada na tela
    rotulo(svg, 1010, 470, "THDi: carga → rede");
    FASES.forEach((f, i) => {
      const g = s("g", { class: "pme-caixa", id: `vg-reducao-${f}` });
      g.appendChild(s("rect", { x: 880, y: 480 + i * 34, width: 260, height: 30 }));
      g.appendChild(s("text", { x: 1010, y: 500 + i * 34, "text-anchor": "middle" }, "—"));
      svg.appendChild(g);
    });
    const div = document.createElement("div"); div.className = "pme-painel"; div.appendChild(svg);
    return div;
  }

  // ------------------------------------------------------------ aba Rede × carga (tabela por fase)
  function abaRC() {
    const linhaTab = (titulo, base, casas, unid) => {
      const cel = (lado) => FASES.map(f => `<td data-g="${base.replace("{l}", lado)}_${f}" data-casas="${casas}"></td>`).join("");
      return `<tr><th>${titulo}${unid ? ` (${unid})` : ""}</th>${cel("")}${cel("_carga")}</tr>`;
    };
    const div = document.createElement("div"); div.className = "pme-grade dois";
    div.innerHTML = `
      <section class="pme-secao pme-largo"><h3>Por fase: rede (com o filtro) × carga (sem o filtro)</h3>
        <table class="pme-tabela"><thead>
          <tr><th></th><th colspan="3">Rede</th><th colspan="3">Carga</th></tr>
          <tr><th></th><th>A</th><th>B</th><th>C</th><th>A</th><th>B</th><th>C</th></tr></thead><tbody>
          ${linhaTab("Corrente", "corrente{l}", 1, "A")}
          ${linhaTab("THD de corrente", "thd_corrente{l}", 1, "%")}
          ${linhaTab("Potência ativa", "potencia_ativa{l}", 2, "kW")}
          ${linhaTab("Potência reativa", "potencia_reativa{l}", 2, "kvar")}
          ${linhaTab("Potência aparente", "potencia_aparente{l}", 2, "kVA")}
          ${linhaTab("Fator de potência", "fp{l}", 3, "")}
          ${linhaTab("cos φ", "cos_phi{l}", 3, "")}
          <tr><th>Corrente de neutro (A)</th><td colspan="3" data-g="corrente_n" data-casas="1"></td><td colspan="3" data-g="corrente_carga_n" data-casas="1"></td></tr>
        </tbody></table>
      </section>
      <section class="pme-secao"><h3>Tensão no ponto de ligação</h3>
        <table class="pme-tabela"><thead><tr><th></th><th>A</th><th>B</th><th>C</th></tr></thead><tbody>
          <tr><th>Tensão F-N (V)</th>${FASES.map(f => `<td data-g="tensao_${f}n" data-casas="1"></td>`).join("")}</tr>
          <tr><th>THD de tensão (%)</th>${FASES.map(f => `<td data-g="thd_tensao_${f}" data-casas="1"></td>`).join("")}</tr>
          <tr><th>Frequência (Hz)</th>${FASES.map(f => `<td data-g="frequencia_${f}" data-casas="2"></td>`).join("")}</tr>
        </tbody></table>
      </section>
      <section class="pme-secao"><h3 id="rc-titulo-tc">Conferência com o medidor do mesmo TC</h3>
        <div id="rc-tc"></div>
      </section>`;
    return div;
  }

  // ------------------------------------------------------------ aba Compensação e módulo
  function abaCM() {
    const div = document.createElement("div"); div.className = "pme-grade dois";
    div.innerHTML = `
      <section class="pme-secao"><h3>Compensação por fase</h3>
        <table class="pme-tabela"><thead><tr><th></th><th>A</th><th>B</th><th>C</th></tr></thead><tbody>
          <tr><th>Corrente de compensação (A)</th>${FASES.map(f => `<td data-g="corrente_compensacao_${f}" data-casas="1"></td>`).join("")}</tr>
          <tr><th>Corrente do indutor (A)</th>${FASES.map(f => `<td data-g="corrente_indutor_${f}" data-casas="1"></td>`).join("")}</tr>
          <tr><th>Carregamento (%)</th>${FASES.map(f => `<td data-g="carregamento_compensacao_${f}" data-casas="1"></td>`).join("")}</tr>
        </tbody></table>
        <div class="fil-barras">${FASES.map(f => `<div class="fil-barra"><span>${f.toUpperCase()}</span>
          <div class="fil-trilho"><div class="fil-nivel" id="cm-nivel-${f}"></div></div><b id="cm-pct-${f}">—</b></div>`).join("")}</div>
        <p class="pme-sub">Carregamento: taxa de carga da compensação informada pelo filtro (\"load rate\" do protocolo).</p>
      </section>
      <section class="pme-secao"><h3>Módulo</h3>
        <div class="pme-form">
          <span>Barramento CC positivo</span><b data-g="barramento_cc_positivo" data-casas="1"></b>
          <span>Barramento CC negativo</span><b data-g="barramento_cc_negativo" data-casas="1"></b>
          ${[1, 2, 3, 4, 5, 6].map(n => `<span>Temperatura ${n}</span><b data-g="temperatura_${n}" data-casas="1"></b>`).join("")}
        </div>
        <p class="pme-sub">O protocolo não diz qual sensor é cada temperatura (IGBT por fase, entrada e saída de ar): identificar comparando com a IHM.</p>
      </section>
      <section class="pme-secao"><h3>Tempo de operação</h3><div class="pme-form" id="cm-tempos"></div></section>`;
    return div;
  }

  // ------------------------------------------------------------ aba Alarmes
  function abaAL() {
    const div = document.createElement("div"); div.className = "pme-grade dois";
    div.innerHTML = `<section class="pme-secao pme-largo"><h3>Estado e alarmes do filtro</h3>
      <table class="pme-tabela pme-limites"><thead><tr><th>Sinal</th><th>Situação</th><th>Lido em</th></tr></thead><tbody id="al-tabela"></tbody></table>
      <p class="pme-sub">Bits lidos pela função 02 (1 = ativo), na taxa do grupo <i>status</i> da configuração de coleta.</p></section>`;
    return div;
  }

  // ------------------------------------------------------------ aba Configuração/Diagnóstico
  function abaCD() {
    const div = document.createElement("div"); div.className = "pme-grade tres";
    div.innerHTML = `
      <section class="pme-secao"><h3>Filtro</h3><div class="pme-form" id="cd-filtro"></div></section>
      <section class="pme-secao"><h3>Parâmetros e TC</h3><div class="pme-form" id="cd-param"></div>
        <p class="pme-sub">Parâmetros só lidos (o coletor nunca escreve no filtro). Valores como o protocolo entrega.</p></section>
      <section class="pme-secao"><h3>Comunicação</h3><div class="pme-form" id="cd-com"></div></section>`;
    return div;
  }

  const CONSTRUTORES = { vg: abaVG, rc: abaRC, cm: abaCM, al: abaAL, cd: abaCD };

  // ------------------------------------------------------------ cálculos da tela
  const val = (porNome, g) => porNome[g] ? porNome[g].valor : null;

  // relação do TC do medidor (primário/secundário) × relação configurada no filtro
  function conferirTC(porNome, med) {
    const rf = val(porNome, "relacao_tc");
    const p = med ? val(med, "tc_primario") : null, sc = med ? val(med, "tc_secundario") : null;
    const rm = p !== null && sc ? p / sc : null;
    let sit = ["Sem leitura", "neutro"];
    if (rf !== null && rm !== null) {
      if (Math.abs(rf - rm) <= 0.005 * rm) sit = ["Conferem", "ok"];
      else if (Math.abs(rf - p) <= 0.005 * p) sit = ["Conferem (o filtro informa o primário)", "ok"];
      else sit = ["Divergem: conferir na IHM", "alarme"];
    }
    return { rf, p, sc, rm, sit };
  }

  function preencher(corpo, porNome, det, med) {
    U.preencherCampos(corpo, porNome);
    const txt = (id, t) => { const e = corpo.querySelector("#" + id); if (e) e.textContent = t; };
    const alarmesAtivos = Object.keys(ALARMES).filter(g => val(porNome, g));
    const op = porNome.status_em_operacao;
    const f = det.filtro || {};
    const tcc = f.tc_compartilhado;

    // visão geral
    txt("vg-rede", f.transformador ? `Secundário ${f.transformador}${f.potencia_kva ? ` (${SGE.num(f.potencia_kva, 0)} kVA)` : ""}` : "");
    txt("vg-tc", tcc ? `TC compartilhado com ${tcc.nome}` : "TC do filtro");
    txt("vg-status", !op ? "Estado: sem leitura" : (op.valor ? "Em operação" : "Em espera (standby)"));
    txt("vg-alarmes", Object.keys(ALARMES).some(g => porNome[g]) ? (alarmesAtivos.length ? `${alarmesAtivos.length} alarme(s) ativo(s)` : "Sem alarmes") : "Alarmes: sem leitura");
    const cx = corpo.querySelector("#vg-caixa-filtro");
    if (cx) { cx.classList.toggle("alarme", alarmesAtivos.length > 0); cx.classList.toggle("operando", !!(op && op.valor) && !alarmesAtivos.length); }
    FASES.forEach(fz => {
      const e = corpo.querySelector(`#vg-reducao-${fz} text`);
      if (!e) return;
      const c = val(porNome, `thd_corrente_carga_${fz}`), r = val(porNome, `thd_corrente_${fz}`);
      e.textContent = c !== null && r !== null ? `${fz.toUpperCase()}: ${SGE.num(c, 1)} % → ${SGE.num(r, 1)} %` + (c > 0 ? ` (−${SGE.num((1 - r / c) * 100, 0)} %)` : "") : `${fz.toUpperCase()}: —`;
    });

    // conferência com o medidor do mesmo TC
    const rc = corpo.querySelector("#rc-tc");
    if (rc) {
      if (!tcc) rc.innerHTML = '<p class="pme-nd-aviso">O diagrama não indica medidor no mesmo TC deste filtro.</p>';
      else {
        const t = conferirTC(porNome, med);
        const linhaI = fz => {
          const a = val(porNome, `corrente_${fz}`), b = med ? val(med, `corrente_${fz}`) : null;
          const dif = a !== null && b ? (a - b) / b * 100 : null;
          return `<tr><th>Corrente ${fz.toUpperCase()} (A)</th><td>${SGE.num(a, 1)}</td><td>${SGE.num(b, 1)}</td><td>${dif === null ? "—" : SGE.num(dif, 1) + " %"}</td></tr>`;
        };
        rc.innerHTML = `<table class="pme-tabela"><thead><tr><th></th><th>Filtro (rede)</th><th>${tcc.nome}</th><th>Diferença</th></tr></thead><tbody>
          ${FASES.map(linhaI).join("")}
          <tr><th>Relação do TC</th><td>${SGE.num(t.rf, 0)}</td><td>${t.p !== null ? `${SGE.num(t.p, 0)}/${SGE.num(t.sc, 0)} = ${SGE.num(t.rm, 0)}` : "—"}</td><td class="pme-sit ${t.sit[1]}">${t.sit[0]}</td></tr>
        </tbody></table>
        <p class="pme-sub">Mesmo TC: as correntes de rede do filtro e do medidor devem ficar próximas.</p>`;
      }
    }

    // compensação: barras de carregamento
    FASES.forEach(fz => {
      const v = val(porNome, `carregamento_compensacao_${fz}`);
      const n = corpo.querySelector(`#cm-nivel-${fz}`);
      if (n) { n.style.width = `${Math.max(0, Math.min(100, v ?? 0))}%`; n.classList.toggle("alto", (v ?? 0) >= 90); }
      txt(`cm-pct-${fz}`, v === null ? "—" : `${SGE.num(v, 0)} %`);
    });
    const horas = g => porNome[g] ? `${SGE.num(porNome[g].valor / 3600, 1)} h` : null;
    U.formulario(corpo, "cm-tempos", [["Tempo total de operação", horas("tempo_operacao")],
      ["Com carga acima de 50%", horas("tempo_carga_acima_50")], ["Com carga abaixo de 50%", horas("tempo_carga_abaixo_50")]]);

    // alarmes
    const tab = corpo.querySelector("#al-tabela");
    if (tab) {
      const linhaA = (nome, g, ativo, normal, ruimSeAtivo = true) => {
        const v = porNome[g];
        const sit = !v ? ["Sem leitura", "neutro"] : (v.valor ? [ativo, ruimSeAtivo ? "alarme" : "ok"] : [normal, ruimSeAtivo ? "ok" : "neutro"]);
        return `<tr><td>${nome}</td><td class="pme-sit ${sit[1]}">${sit[0]}</td><td>${v ? SGE.dataHora(v.ts) : "—"}</td></tr>`;
      };
      const ordem = Object.keys(ALARMES).sort((a, b) => (val(porNome, b) ? 1 : 0) - (val(porNome, a) ? 1 : 0));  // ativos primeiro
      tab.innerHTML = linhaA("Filtro em operação", "status_em_operacao", "Em operação", "Em espera", false)
        + linhaA("Inicialização pendente", "status_inicializacao_pendente", "Pendente", "Não")
        + ordem.map(g => linhaA(ALARMES[g], g, "Ativo", "Normal")).join("");
    }

    // configuração / diagnóstico
    const n = g => porNome[g] ? SGE.num(porNome[g].valor, 0) : null;
    const v2 = (g, c) => porNome[g] ? SGE.num(porNome[g].valor, c) : null;
    U.formulario(corpo, "cd-filtro", [["Nome", det.nome], ["Modelo", det.modelo], ["Local", det.local], ["Mapa de registradores", det.mapa],
      ["Software DSP / IHM", porNome.software_versao_dsp ? `${n("software_versao_dsp")} / ${n("software_versao_ihm")}` : null],
      ["Protocolo DSP / IHM", porNome.protocolo_versao_dsp ? `${n("protocolo_versao_dsp")} / ${n("protocolo_versao_ihm")}` : null],
      ["Endereço DSP / IHM", porNome.endereco_dsp ? `${n("endereco_dsp")} / ${n("endereco_ihm")}` : null],
      ["Grupos lidos", det.grupos.join(", ")]]);
    const t = conferirTC(porNome, med);
    U.formulario(corpo, "cd-param", [["Relação do TC (filtro)", v2("relacao_tc", 0)],
      ["TC compartilhado com", tcc ? tcc.nome : "não (TC próprio)"],
      ["TC do medidor", tcc && t.p !== null ? `${SGE.num(t.p, 0)}/${SGE.num(t.sc, 0)} A (relação ${SGE.num(t.rm, 0)})` : null],
      ["Conferência da relação", tcc ? t.sit[0] : null],
      ["Relação do trafo externo", v2("relacao_trafo_externo", 2)], ["Taxa de compensação harmônica", v2("taxa_compensacao_harmonica", 1)],
      ["FP alvo", v2("fp_alvo", 3)], ["Modo de operação", v2("modo_operacao", 0)]]);
    U.formulario(corpo, "cd-com", U.paresComunicacao(det));
  }

  async function atualizar(dlg) {
    try {
      const [r, det] = await Promise.all([SGE.get(`/api/dispositivos/${atualId}/atual`), SGE.get(`/api/dispositivos/${atualId}/detalhe`)]);
      const porNome = Object.fromEntries(r.valores.map(v => [v.grandeza, v]));
      const tcc = det.filtro && det.filtro.tc_compartilhado;
      let med = null;
      if (tcc && tcc.dispositivo_id) {
        const rm = await SGE.get(`/api/dispositivos/${tcc.dispositivo_id}/atual`);
        med = Object.fromEntries(rm.valores.map(v => [v.grandeza, v]));
      }
      dlg.querySelector(".pme-titulo").textContent = `${det.nome} · ${det.modelo}${det.local ? " · " + det.local : ""}`;
      const e = det.estado || {};
      dlg.querySelector(".pme-estado").innerHTML = `${SGE.selo(e.online)} <span>última leitura ok: ${SGE.dataHora(e.ultima_ok)}</span>`;
      dlg.querySelector(".pme-hora").textContent = `Hora do servidor: ${SGE.dataHora(det.hora_servidor)}`;
      dlg.classList.toggle("offline", e.online === false);
      preencher(dlg.querySelector(".pme-corpo"), porNome, det, med);
    } catch (err) { console.error(err); }
  }

  function mostrarAba(dlg, aba) {
    dlg.querySelectorAll(".pme-abas button").forEach(b => b.classList.toggle("ativa", b.dataset.aba === aba));
    const corpo = dlg.querySelector(".pme-corpo");
    corpo.innerHTML = "";
    corpo.appendChild(CONSTRUTORES[aba]());
    atualizar(dlg);
  }

  function garantirDialogo() {
    let dlg = document.getElementById("pme-filtro");
    if (dlg) return dlg;
    dlg = document.createElement("dialog");
    dlg.id = "pme-filtro"; dlg.className = "pme";
    dlg.innerHTML = `<div class="pme-cabecalho"><h2 class="pme-titulo">—</h2><div class="pme-estado"></div>
        <button class="pme-exportar" title="Exportar dados deste equipamento para Excel">Exportar</button>
        <button class="pme-fechar" aria-label="Fechar">✕</button></div>
      <nav class="pme-abas">${ABAS.map(([id, nome]) => `<button data-aba="${id}">${nome}</button>`).join("")}</nav>
      <div class="pme-corpo"></div><div class="pme-hora"></div>`;
    document.body.appendChild(dlg);
    dlg.querySelector(".pme-fechar").onclick = () => dlg.close();
    dlg.querySelector(".pme-exportar").onclick = () => EXP.abrir(atualId, dlg.querySelector(".pme-titulo").textContent.split(" · ")[0]);
    dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener("close", () => clearInterval(timer));
    dlg.querySelectorAll(".pme-abas button").forEach(b => b.onclick = () => mostrarAba(dlg, b.dataset.aba));
    return dlg;
  }

  function abrir(dispositivoId, aba = "vg") {
    const dlg = garantirDialogo();
    atualId = dispositivoId;
    clearInterval(timer);
    if (!dlg.open) dlg.showModal();
    mostrarAba(dlg, aba);
    timer = setInterval(() => dlg.open && atualizar(dlg), 2000);
  }

  return { abrir };
})();
