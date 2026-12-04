// Tela do controlador de fator de potência (Schneider VarPlus Logic VL12) do banco de capacitores.
// Abas: Visão geral (FP x alvo, banco com os estágios, medições e as últimas 2 h), Estágios, Qualidade,
// Alarmes e Configuração/Diagnóstico. O controlador mede com 1 TC (fase indicada no diagrama) e supõe
// carga simétrica: P, Q e S são estimativas trifásicas.
const CFP = (() => {
  const U = MED.util;
  const { s, formulario, paresComunicacao } = U;
  let timer = null, atualId = null, grafico = null, ultimoGrafico = 0;

  const ABAS = [["vg", "Visão geral"], ["es", "Estágios"], ["qe", "Qualidade"], ["al", "Alarmes"], ["cd", "Configuração/Diagnóstico"]];
  const ESTAGIOS = 12;
  // bits de alarmes_ativos (manual Modbus 7EN02-0376-01, registrador 702)
  const ALARMES = ["Oscilação (hunting)", "Sobrecorrente no capacitor", "Máximo de manobras", "Máximo de horas de operação", "Temperatura 2",
    null, "Perda de potência de estágio", "Estágio defeituoso", "THD de tensão", "Controle (FP alvo não atingido)",
    "Sobrecorrente", "Subcorrente", "Tolerância de tensão"];
  const HARM = ["03", "05", "07", "09", "11", "13", "15", "17", "19"];
  const FP_MIN = 0.70;  // início da escala do indicador (indutivo)
  const FP_REF = 0.92;  // referência regulatória do alarme de FP

  const bit = (v, n) => !!v && ((Math.round(v.valor) >> n) & 1) === 1;
  const nn = k => String(k).padStart(2, "0");
  const val = (pn, g, casas, u = "") => pn[g] ? `${SGE.num(pn[g].valor, casas)}${u ? " " + u : ""}` : null;

  // ------------------------------------------------------------ indicador de FP (arco de FP_MIN a 1,00)
  function indicadorFP() {
    const svg = s("svg", { viewBox: "0 0 320 232", class: "cfp-indicador" });
    const cx = 160, cy = 160, r = 120;
    const ang = fp => Math.PI * (1 - (Math.min(Math.max(fp, FP_MIN), 1) - FP_MIN) / (1 - FP_MIN));
    const pt = (fp, rr) => [cx + rr * Math.cos(ang(fp)), cy - rr * Math.sin(ang(fp))];
    const arco = (de, ate, cls) => {
      const [x1, y1] = pt(de, r), [x2, y2] = pt(ate, r);
      svg.appendChild(s("path", { d: `M ${x1} ${y1} A ${r} ${r} 0 0 1 ${x2} ${y2}`, class: `cfp-arco ${cls}` }));
    };
    arco(FP_MIN, FP_REF, "ruim"); arco(FP_REF, 1, "bom");
    [0.70, 0.80, 0.90, 0.92, 1.00].forEach(f => {
      const [x1, y1] = pt(f, r - 14), [x2, y2] = pt(f, r + 4), [xt, yt] = pt(f, r + 20);
      svg.appendChild(s("line", { x1, y1, x2, y2, class: "cfp-marca" }));
      svg.appendChild(s("text", { x: xt, y: yt + 4, class: "cfp-escala", "text-anchor": "middle" }, SGE.num(f, 2)));
    });
    svg.appendChild(s("line", { id: "cfp-alvo", x1: cx, y1: cy, x2: cx, y2: cy, class: "cfp-alvo" }));
    svg.appendChild(s("line", { id: "cfp-ponteiro", x1: cx, y1: cy, x2: cx, y2: cy - r + 10, class: "cfp-ponteiro" }));
    svg.appendChild(s("circle", { cx, cy, r: 7, class: "cfp-eixo" }));
    // valor abaixo do eixo, fora do caminho do ponteiro
    svg.appendChild(s("text", { id: "cfp-fp", x: cx, y: cy + 46, class: "cfp-valor", "text-anchor": "middle" }, "—"));
    svg.appendChild(s("text", { x: cx, y: cy + 66, class: "cfp-escala", "text-anchor": "middle" }, "FP (P/S) · tracejado = alvo"));
    svg._pt = pt;
    return svg;
  }

  function atualizarIndicador(corpo, pn) {
    const svg = corpo.querySelector(".cfp-indicador");
    if (!svg) return;
    const fp = pn.fp_total, alvo = pn.fp_alvo;
    const [cx, cy] = [160, 160];
    if (fp) {
      const [x, y] = svg._pt(Math.abs(fp.valor), 110);
      const p = svg.querySelector("#cfp-ponteiro"); p.setAttribute("x2", x); p.setAttribute("y2", y);
      svg.querySelector("#cfp-fp").textContent = SGE.num(fp.valor, 3);
      svg.querySelector("#cfp-fp").classList.toggle("ruim", Math.abs(fp.valor) < FP_REF);
    }
    if (alvo) {
      const [x1, y1] = svg._pt(alvo.valor, 96), [x2, y2] = svg._pt(alvo.valor, 128);
      const a = svg.querySelector("#cfp-alvo");
      Object.entries({ x1, y1, x2, y2 }).forEach(([k, v]) => a.setAttribute(k, v));
      a.innerHTML = `<title>FP alvo ${SGE.num(alvo.valor, 2)}</title>`;
    }
  }

  // ------------------------------------------------------------ banco: um bloco por estágio
  function bancoVisual() {
    const div = document.createElement("div"); div.className = "cfp-banco";
    for (let k = 1; k <= ESTAGIOS; k++) {
      div.insertAdjacentHTML("beforeend", `<div class="cfp-estagio" id="cfp-e${k}"><span class="cfp-num">${k}</span>
        <svg viewBox="0 0 40 30" aria-hidden="true"><line x1="20" y1="0" x2="20" y2="11"/><line x1="8" y1="11" x2="32" y2="11"/>
        <line x1="8" y1="19" x2="32" y2="19"/><line x1="20" y1="19" x2="20" y2="30"/></svg><span class="cfp-kvar">—</span></div>`);
    }
    return div;
  }

  // situação de cada estágio + totais (usado na visão geral e na aba Estágios)
  function estadoEstagios(pn) {
    const reles = pn.reles_estado, fixos = pn.estagios_fixos, fixosLig = pn.estagios_fixos_ligados, def = pn.estagios_defeituosos;
    const lista = [];
    let kvarLigado = 0, kvarBanco = 0, emUso = 0;
    for (let k = 1; k <= ESTAGIOS; k++) {
      const atual = pn[`potencia_estagio_${nn(k)}`], inicial = pn[`potencia_estagio_inicial_${nn(k)}`], man = pn[`manobras_estagio_${nn(k)}`];
      const kA = atual ? Math.abs(atual.valor) : null, kI = inicial ? Math.abs(inicial.valor) : null;
      const semCap = kI === 0 && (kA === 0 || kA === null);
      const fixo = bit(fixos, k - 1);
      const ligado = bit(reles, k - 1) || (fixo && bit(fixosLig, k - 1));
      const defeito = bit(def, k - 1);
      const sit = defeito ? ["Defeituoso", "alarme", "defeito"] : semCap ? ["Sem capacitor", "neutro", "vazio"]
        : ligado ? [fixo ? "Fixo · ligado" : "Ligado", "ok", "ligado"] : [fixo ? "Fixo · desligado" : (reles ? "Desligado" : "—"), "neutro", ""];
      if (!semCap) { emUso++; kvarBanco += kI || 0; }
      if (ligado && !semCap) kvarLigado += kA || 0;
      lista.push({ k, kA, kI, man, sit, ligado: ligado && !semCap });
    }
    return { lista, kvarLigado, kvarBanco, emUso, ligados: lista.filter(e => e.ligado).map(e => e.k), reles };
  }

  // ------------------------------------------------------------ aba Visão geral
  function abaVG() {
    const div = document.createElement("div"); div.className = "pme-grade cfp-grade";
    const fp = document.createElement("section"); fp.className = "pme-secao";
    fp.innerHTML = "<h3>Fator de potência</h3>";
    fp.appendChild(indicadorFP());
    fp.insertAdjacentHTML("beforeend", `<div class="pme-form" id="cfp-controle"></div>`);
    const banco = document.createElement("section"); banco.className = "pme-secao";
    banco.innerHTML = `<h3>Banco de capacitores</h3><div class="cfp-resumo" id="cfp-resumo">—</div>
      <div class="cfp-barra"><div id="cfp-barra-ligado"></div></div><p class="pme-sub" id="cfp-barra-txt"></p>`;
    banco.appendChild(bancoVisual());
    banco.insertAdjacentHTML("beforeend", `<div class="pme-form" id="cfp-banco-extra"></div>`);
    const med = document.createElement("section"); med.className = "pme-secao";
    med.innerHTML = `<h3>Medições do controlador</h3><div class="pme-form" id="cfp-medicoes"></div>
      <p class="pme-sub" id="cfp-aviso-tc"></p>`;
    const hist = document.createElement("section"); hist.className = "pme-secao cfp-largo";
    hist.innerHTML = `<h3>Últimas 2 horas</h3><div class="cfp-grafico"><canvas id="cfp-canvas"></canvas></div>
      <p class="pme-sub">FP gravado 1×/min; estágios ligados contados a partir da máscara dos relés gravada no mesmo ritmo.</p>`;
    div.append(fp, banco, med, hist);
    ultimoGrafico = 0;
    return div;
  }

  // ------------------------------------------------------------ aba Estágios
  function abaES() {
    const div = document.createElement("div"); div.className = "pme-grade dois";
    const linhas = Array.from({ length: ESTAGIOS }, (_, i) => `<tr id="cfp-t${i + 1}"><th>${i + 1}</th><td class="pme-sit neutro">—</td>
      <td class="num">—</td><td class="num">—</td><td class="num">—</td><td class="num">—</td></tr>`).join("");
    div.innerHTML = `<section class="pme-secao pme-largo"><h3>Estágios</h3>
      <table class="pme-tabela"><thead><tr><th>Estágio</th><th>Situação</th><th>Potência atual (kvar)</th>
        <th>Potência inicial (kvar)</th><th>Variação</th><th>Manobras</th></tr></thead><tbody>${linhas}</tbody></table>
      <p class="pme-sub">Potência dos estágios referida à tensão nominal, medida pelo controlador. Perda de potência (variação negativa)
        indica capacitor degradado; aumento costuma vir de harmônicas. Situação a cada 2 s; potência e manobras a cada 5 min.</p></section>`;
    return div;
  }

  // ------------------------------------------------------------ aba Qualidade
  function abaQE() {
    const div = document.createElement("div"); div.className = "pme-grade dois";
    div.innerHTML = `<section class="pme-secao"><h3>Tensão e harmônicas</h3><div class="cfp-grafico baixo"><canvas id="cfp-harm"></canvas></div>
        <p class="pme-sub cfp-aviso">Escala do THD e das harmônicas ainda não conferida com o display (ponto não verificado no mapa).</p></section>
      <section class="pme-secao"><h3>Solicitação dos capacitores</h3><div class="pme-form" id="cfp-qe"></div></section>`;
    return div;
  }

  // ------------------------------------------------------------ aba Alarmes
  function abaAL() {
    const div = document.createElement("div"); div.className = "pme-grade dois";
    div.innerHTML = `<section class="pme-secao"><h3>Alarmes do controlador</h3>
        <table class="pme-tabela"><thead><tr><th>Alarme</th><th>Situação</th></tr></thead><tbody id="cfp-alarmes"></tbody></table></section>
      <section class="pme-secao"><h3>Saídas</h3><div class="pme-form" id="cfp-saidas"></div>
        <p class="pme-sub">Alarmes do SGE (FP, tensão) deste equipamento ficam na tela <a href="/alarmes">Alarmes</a>.
          Para limpar os alarmes do controlador: no próprio aparelho (ESC por 3 s); o SGE não escreve no VL12.</p></section>`;
    return div;
  }

  // ------------------------------------------------------------ aba Configuração/Diagnóstico
  function abaCD() {
    const div = document.createElement("div"); div.className = "pme-grade tres";
    div.innerHTML = `<section class="pme-secao"><h3>Controlador</h3><div class="pme-form" id="cfp-cd-ctrl"></div></section>
      <section class="pme-secao"><h3>Parâmetros de controle</h3><div class="pme-form" id="cfp-cd-param"></div></section>
      <section class="pme-secao"><h3>Comunicação</h3><div class="pme-form" id="cd-com"></div></section>`;
    return div;
  }

  const CONSTRUTORES = { vg: abaVG, es: abaES, qe: abaQE, al: abaAL, cd: abaCD };

  // ------------------------------------------------------------ preenchimento
  function preencher(corpo, pn, det) {
    const est = estadoEstagios(pn);
    const ctrl = det.controlador || {};

    // visão geral
    atualizarIndicador(corpo, pn);
    formulario(corpo, "cfp-controle", [
      ["cos φ (fundamental)", val(pn, "cos_phi", 3)], ["FP alvo / 2º alvo", pn.fp_alvo ? `${val(pn, "fp_alvo", 2)} / ${val(pn, "fp_alvo_2", 2) ?? "—"}` : null],
      ["Reativo faltante", val(pn, "potencia_reativa_faltante", 1, "kvar")], ["tan φ", val(pn, "tan_phi", 3)],
    ]);
    const resumo = corpo.querySelector("#cfp-resumo");
    if (resumo) {
      resumo.textContent = est.reles ? `${est.ligados.length} de ${est.emUso} estágios ligados` : "—";
      const pct = est.kvarBanco ? Math.min(100, est.kvarLigado / est.kvarBanco * 100) : 0;
      corpo.querySelector("#cfp-barra-ligado").style.width = `${pct}%`;
      corpo.querySelector("#cfp-barra-txt").textContent = est.kvarBanco
        ? `${SGE.num(est.kvarLigado, 1)} kvar ligados de ${SGE.num(est.kvarBanco, 1)} kvar (${SGE.num(pct, 0)} %)` : "";
      for (const e of est.lista) {
        const b = corpo.querySelector(`#cfp-e${e.k}`);
        b.className = `cfp-estagio ${e.sit[2]}`;
        b.querySelector(".cfp-kvar").textContent = e.sit[2] === "vazio" ? "vazio" : (e.kA !== null ? `${SGE.num(e.kA, 1)}` : "—");
        b.title = `Estágio ${e.k}: ${e.sit[0]}${e.kA !== null ? ` · ${SGE.num(e.kA, 1)} kvar` : ""}${e.man ? ` · ${SGE.num(e.man.valor, 0)} manobras` : ""}`;
      }
      formulario(corpo, "cfp-banco-extra", [
        ["Ventilador", est.reles ? (bit(est.reles, 12) ? "ligado" : "desligado") : null],
        ["Relé de alarme", est.reles ? (bit(est.reles, 13) ? "acionado" : "repouso") : null],
      ]);
    }
    formulario(corpo, "cfp-medicoes", [
      ["Tensão F-F / F-N", pn.tensao_ff ? `${val(pn, "tensao_ff", 1)} / ${val(pn, "tensao_fn", 1)} V` : null],
      [`Corrente (fase ${ctrl.fase_tc || "A"})`, val(pn, "corrente_a", 1, "A")],
      ["Potência ativa", val(pn, "potencia_ativa_total", 1, "kW")], ["Potência reativa", val(pn, "potencia_reativa_total", 1, "kvar")],
      ["Potência aparente", val(pn, "potencia_aparente_total", 1, "kVA")],
      ["Carregamento do trafo", pn.potencia_aparente_total && ctrl.potencia_kva ? `${SGE.num(pn.potencia_aparente_total.valor / ctrl.potencia_kva * 100, 0)} % de ${SGE.num(ctrl.potencia_kva, 0)} kVA` : null],
      ["Frequência", val(pn, "frequencia", 2, "Hz")],
      ["Temperatura (atual / máx.)", pn.temperatura_ambiente ? `${val(pn, "temperatura_ambiente", 0)} / ${val(pn, "temperatura_maxima", 0)} °C` : null],
    ]);
    const aviso = corpo.querySelector("#cfp-aviso-tc");
    if (aviso) aviso.textContent = `Medição com 1 TC na fase ${ctrl.fase_tc || "A"}: P, Q e S supõem carga equilibrada entre as fases.`;
    if (corpo.querySelector("#cfp-canvas") && Date.now() - ultimoGrafico > 60000) { ultimoGrafico = Date.now(); desenharHistorico(corpo); }

    // estágios
    for (const e of est.lista) {
      const tr = corpo.querySelector(`#cfp-t${e.k}`);
      if (!tr) break;
      const c = tr.children;
      c[1].textContent = e.sit[0]; c[1].className = `pme-sit ${e.sit[1]}`;
      c[2].textContent = e.kA !== null ? SGE.num(e.kA, 1) : "—";
      c[3].textContent = e.kI !== null ? SGE.num(e.kI, 1) : "—";
      const variacao = e.kA && e.kI ? (e.kA / e.kI - 1) * 100 : null;
      c[4].textContent = variacao !== null ? `${variacao >= 0 ? "+" : ""}${SGE.num(variacao, 1)} %` : "—";
      c[4].classList.toggle("ruim", variacao !== null && variacao < -10);
      c[5].textContent = e.man ? SGE.num(e.man.valor, 0) : "—";
    }

    // qualidade
    if (corpo.querySelector("#cfp-harm")) desenharHarmonicas(corpo, pn);
    formulario(corpo, "cfp-qe", [
      ["THD de tensão", val(pn, "thd_tensao", 2, "%")], ["Sobrecarga de corrente no capacitor (OL)", val(pn, "sobrecarga_corrente_capacitor", 2)],
      ["Temperatura atual", val(pn, "temperatura_ambiente", 0, "°C")], ["Temperatura máxima registrada", val(pn, "temperatura_maxima", 0, "°C")],
      ["Horas de operação", pn.tempo_operacao ? `${SGE.num(pn.tempo_operacao.valor / 3600, 0)} h` : null],
    ]);

    // alarmes
    const tal = corpo.querySelector("#cfp-alarmes");
    if (tal) {
      const al = pn.alarmes_ativos;
      tal.innerHTML = ALARMES.map((nome, k) => nome === null ? "" : `<tr><td>${nome}</td>${!al ? '<td class="pme-sit neutro">sem leitura</td>'
        : bit(al, k) ? '<td class="pme-sit alarme">ATIVO</td>' : '<td class="pme-sit ok">normal</td>'}</tr>`).join("");
      formulario(corpo, "cfp-saidas", [
        ["Relé de alarme", est.reles ? (bit(est.reles, 13) ? "acionado" : "repouso") : null],
        ["Ventilador", est.reles ? (bit(est.reles, 12) ? "ligado" : "desligado") : null],
        ["Estágios defeituosos", pn.estagios_defeituosos ? (est.lista.filter(e => e.sit[2] === "defeito").map(e => e.k).join(", ") || "nenhum") : null],
      ]);
    }

    // configuração
    formulario(corpo, "cfp-cd-ctrl", [["Nome", det.nome], ["Modelo", det.modelo], ["Local", det.local],
      ["Transformador", ctrl.transformador ? `${ctrl.transformador}${ctrl.potencia_kva ? ` (${SGE.num(ctrl.potencia_kva, 0)} kVA)` : ""}` : null],
      ["Banco (diagrama)", ctrl.potencia_kvar ? `${SGE.num(ctrl.potencia_kvar, 1)} kvar · ${ctrl.estagios ?? "?"} saídas` : null],
      ["Identificador do produto", pn.identificador_produto ? String(pn.identificador_produto.valor) : null], ["Mapa", det.mapa]]);
    formulario(corpo, "cfp-cd-param", [["Tensão nominal", val(pn, "tensao_nominal_ff", 0, "V")], ["Relação de TC", val(pn, "relacao_tc", 0)],
      ["Relação de TP", val(pn, "relacao_tp", 0)], ["FP alvo", val(pn, "fp_alvo", 2)], ["2º FP alvo", val(pn, "fp_alvo_2", 2)],
      ["Offset de reativo", val(pn, "potencia_reativa_offset", 1, "kvar")]]);
    formulario(corpo, "cd-com", paresComunicacao(det));
  }

  // ------------------------------------------------------------ gráficos
  function destruirGrafico() { if (grafico) { grafico.destroy(); grafico = null; } }

  async function desenharHistorico(corpo) {
    try {
      const [fp, rel] = await Promise.all([
        SGE.get(`/api/tendencia?dispositivo_id=${atualId}&grandeza=fp_total&horas=2`),
        SGE.get(`/api/tendencia?dispositivo_id=${atualId}&grandeza=reles_estado&horas=2`),
      ]);
      const canvas = corpo.querySelector("#cfp-canvas");
      if (!canvas) return;
      const conta = m => { let n = 0; for (let k = 0; k < ESTAGIOS; k++) n += (Math.round(m) >> k) & 1; return n; };
      destruirGrafico();
      grafico = new Chart(canvas, {
        type: "line",
        data: { datasets: [
          { label: "FP", data: fp.pontos.map(([t, v]) => ({ x: Date.parse(t), y: v })), borderColor: "#016F45", pointRadius: 0, yAxisID: "fp", tension: 0.2 },
          { label: "Estágios ligados", data: rel.pontos.map(([t, v]) => ({ x: Date.parse(t), y: conta(v) })), borderColor: "#00A651",
            backgroundColor: "rgba(0,166,81,.12)", fill: true, stepped: true, pointRadius: 0, yAxisID: "est" },
        ] },
        options: {
          animation: false, responsive: true, maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
          scales: {
            x: { type: "linear", ticks: { maxTicksLimit: 9, callback: v => SGE.hora(v) } },
            fp: { position: "left", min: 0.7, max: 1, title: { display: true, text: "FP" } },
            est: { position: "right", min: 0, max: ESTAGIOS, ticks: { stepSize: 2 }, grid: { drawOnChartArea: false }, title: { display: true, text: "estágios" } },
          },
          plugins: { tooltip: { callbacks: { title: it => SGE.dataHora(new Date(it[0].parsed.x).toISOString()) } } },
        },
      });
    } catch (e) { console.error(e); }
  }

  function desenharHarmonicas(corpo, pn) {
    const canvas = corpo.querySelector("#cfp-harm");
    const dados = HARM.map(h => pn[`harmonica_tensao_h${h}`] ? pn[`harmonica_tensao_h${h}`].valor : null);
    if (grafico && grafico.canvas === canvas) {
      grafico.data.datasets[0].data = dados; grafico.update("none"); return;
    }
    destruirGrafico();
    grafico = new Chart(canvas, {
      type: "bar",
      data: { labels: HARM.map(h => `${+h}ª`), datasets: [{ label: "Harmônica de tensão (%)", data: dados, backgroundColor: "#00A651" }] },
      options: { animation: false, responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } },
        scales: { y: { beginAtZero: true, title: { display: true, text: "% da fundamental" } } } },
    });
  }

  // ------------------------------------------------------------ diálogo
  async function atualizar(dlg) {
    try {
      const [r, det] = await Promise.all([SGE.get(`/api/dispositivos/${atualId}/atual`), SGE.get(`/api/dispositivos/${atualId}/detalhe`)]);
      const pn = Object.fromEntries(r.valores.map(v => [v.grandeza, v]));
      dlg.querySelector(".pme-titulo").textContent = `${det.nome} · ${det.modelo}${det.local ? " · " + det.local : ""}`;
      const e = det.estado || {};
      dlg.querySelector(".pme-estado").innerHTML = `${SGE.selo(e.online)} <span>última leitura ok: ${SGE.dataHora(e.ultima_ok)}</span>`;
      dlg.querySelector(".pme-hora").textContent = `Hora do servidor: ${SGE.dataHora(det.hora_servidor)}`;
      dlg.classList.toggle("offline", e.online === false);
      preencher(dlg.querySelector(".pme-corpo"), pn, det);
    } catch (err) { console.error(err); }
  }

  function mostrarAba(dlg, aba) {
    dlg.querySelectorAll(".pme-abas button").forEach(b => b.classList.toggle("ativa", b.dataset.aba === aba));
    destruirGrafico();
    const corpo = dlg.querySelector(".pme-corpo");
    corpo.innerHTML = "";
    corpo.appendChild(CONSTRUTORES[aba]());
    atualizar(dlg);
  }

  function garantirDialogo() {
    let dlg = document.getElementById("pme-controlador-fp");
    if (dlg) return dlg;
    dlg = document.createElement("dialog");
    dlg.id = "pme-controlador-fp"; dlg.className = "pme";
    dlg.innerHTML = `<div class="pme-cabecalho"><h2 class="pme-titulo">—</h2><div class="pme-estado"></div>
        <button class="pme-exportar" title="Exportar dados deste equipamento para Excel">Exportar</button>
        <button class="pme-fechar" aria-label="Fechar">✕</button></div>
      <nav class="pme-abas">${ABAS.map(([id, nome]) => `<button data-aba="${id}">${nome}</button>`).join("")}</nav>
      <div class="pme-corpo"></div><div class="pme-hora"></div>`;
    document.body.appendChild(dlg);
    dlg.querySelector(".pme-fechar").onclick = () => dlg.close();
    dlg.querySelector(".pme-exportar").onclick = () => EXP.abrir(atualId, dlg.querySelector(".pme-titulo").textContent.split(" · ")[0]);
    dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener("close", () => { clearInterval(timer); destruirGrafico(); });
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
