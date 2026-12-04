// Tela do multimedidor: abas Visão geral, Demanda e energia, Ligação e qualidade, Limites e
// Configuração/Diagnóstico. Só mostra grandezas que existem no mapa do medidor; o que o aparelho não
// fornece aparece como "—". Faixas dos velocímetros de tensão e FP vêm das regras de alarme do medidor.
const MED = (() => {
  const NS = "http://www.w3.org/2000/svg";
  let timer = null, timerDE = null, atualId = null, abaAtual = "vg", escalaP = 0;
  let graficos = [];
  const estadoDE = { tipo: "ativa", periodo: "dia", data: null };
  const fasorAnterior = {};

  const ABAS = [
    ["vg", "Visão geral"], ["de", "Demanda e energia"], ["lq", "Ligação e qualidade"], ["li", "Limites"], ["cd", "Configuração/Diagnóstico"],
  ];
  const CASAS = { V: 1, A: 1, kW: 2, kvar: 2, kVA: 2, Hz: 2, "%": 1, kWh: 0, kvarh: 0, kVAh: 0 };
  const FASES = ["a", "b", "c"];
  const COR = { verde: "#7fd3a3", amarelo: "#f6c56b", vermelho: "#e8a29a", neutro: "#dfe5e1", fora: "#00A651", ponta: "#f08c2e", limite: "#9a3b12" };
  const COR_FASE = ["#016F45", "#1f6fb2", "#c2410c"];
  // Frequência em regime permanente: PRODIST Módulo 8 (59,9 a 60,1 Hz; retorno a 59,5–60,5 Hz após distúrbio)
  const FREQ = { normal: [59.9, 60.1], tolerada: [59.5, 60.5], escala: [59, 61] };
  // THD de tensão: limite do PRODIST Módulo 8 para tensão nominal até 2,3 kV
  const THDV_LIMITE = 10;

  function fmt(v, unidade, sufixo = "", casas) {
    if (!v) return { texto: "—", classe: "nd" };
    const c = casas ?? CASAS[v.unidade] ?? 3;
    const u = unidade ?? v.unidade;
    return { texto: `${SGE.num(v.valor, c)}${u ? " " + u : ""}${sufixo ? " " + sufixo : ""}`, classe: v.qualidade === "ok" ? "" : "ruim" };
  }

  // ------------------------------------------------------------ SVG helpers (também usados por filtro.js e controlador_fp.js)
  const s = (tag, a = {}, txt) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); if (txt !== undefined) e.textContent = txt; return e; };
  function caixa(svg, x, y, w, h, grandeza, sufixo = "", casas) {
    const g = s("g", { class: "pme-caixa", "data-g": grandeza, "data-sufixo": sufixo, ...(casas !== undefined ? { "data-casas": casas } : {}) });
    g.appendChild(s("rect", { x, y, width: w, height: h }));
    g.appendChild(s("text", { x: x + w / 2, y: y + h / 2 + 5, "text-anchor": "middle" }, "—"));
    svg.appendChild(g);
  }
  const rotulo = (svg, x, y, t, anchor = "middle") => svg.appendChild(s("text", { x, y, class: "pme-rotulo", "text-anchor": anchor }, t));
  const linha = (svg, x1, y1, x2, y2, tracejada) => svg.appendChild(s("line", { x1, y1, x2, y2, class: tracejada ? "pme-linha tracejada" : "pme-linha" }));
  const seta = (svg, x, y, dir) => svg.appendChild(s("path", { d: dir === "baixo" ? `M ${x - 7} ${y - 12} L ${x + 7} ${y - 12} L ${x} ${y} Z` : `M ${x - 7} ${y + 12} L ${x + 7} ${y + 12} L ${x} ${y} Z`, class: "pme-seta" }));
  const setaH = (svg, x, y, dir) => svg.appendChild(s("path", { d: dir === "dir" ? `M ${x - 10} ${y - 5} L ${x} ${y} L ${x - 10} ${y + 5}` : `M ${x + 10} ${y - 5} L ${x} ${y} L ${x + 10} ${y + 5}`, class: "pme-linha", fill: "none" }));

  // ------------------------------------------------------------ utilidades
  const primeiro = (pn, ...nomes) => { for (const n of nomes) if (pn[n]) return pn[n]; return null; };
  const valor = v => (v && v.valor !== null && v.valor !== undefined ? v.valor : null);
  const esc = t => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const dica = v => (v ? `qualidade: ${v.qualidade} · leitura ${SGE.dataHora(v.ts)}` : "o medidor não fornece esta grandeza");
  function celula(v, casas, extra = "") {
    const f = fmt(v, "", "", casas);
    return `<td class="${f.classe} ${extra}" title="${esc(dica(v))}">${f.texto}</td>`;
  }
  // desequilíbrio (NEMA): maior desvio em relação à média, em % da média
  function desequilibrio(vals) {
    if (vals.some(x => x === null)) return null;
    const m = vals.reduce((a, b) => a + b, 0) / vals.length;
    return m > 0 ? Math.max(...vals.map(x => Math.abs(x - m))) / m * 100 : null;
  }
  const arredondarEscala = x => { const p = 10 ** Math.floor(Math.log10(x)); return [1, 2, 2.5, 5, 10].map(k => k * p).find(k => k >= x); };
  const norm180 = g => ((g % 360) + 540) % 360 - 180;

  // ------------------------------------------------------------ velocímetro (arco de 180°, faixas coloridas e ponteiro)
  function velocimetro(id, titulo) {
    const div = document.createElement("div");
    div.className = "med-vel"; div.id = id;
    div.innerHTML = `<span class="med-vel-titulo">${titulo}</span>
      <svg viewBox="-10 0 260 150" role="img" aria-label="${titulo}"><g class="faixas"></g><g class="marcas"></g>
        <line class="ponteiro" x1="120" y1="120" x2="120" y2="46"></line><circle cx="120" cy="120" r="7" class="eixo"></circle></svg>
      <div class="med-vel-valor"><b>—</b><span></span></div><div class="med-vel-sit"></div><div class="med-vel-det"></div>`;
    return div;
  }
  const ARCO = "M30 120 A90 90 0 0 1 210 120";
  const pontoArco = (f, r) => { const a = Math.PI * (1 - f); return [120 + r * Math.cos(a), 120 - r * Math.sin(a)]; };
  function desenharVelocimetro(el, c) {
    if (!el) return;
    const svg = el.querySelector("svg");
    const gf = svg.querySelector(".faixas"), gm = svg.querySelector(".marcas");
    const chave = JSON.stringify([c.faixas, c.marcas]);
    if (el.dataset.chave !== chave) {  // faixas e marcas só mudam com a configuração
      el.dataset.chave = chave;
      gf.innerHTML = ""; gm.innerHTML = "";
      gf.appendChild(s("path", { d: ARCO, class: "trilho", pathLength: 100 }));
      c.faixas.forEach(([de, ate, cor]) => gf.appendChild(s("path", { d: ARCO, class: "faixa", stroke: cor, pathLength: 100,
        "stroke-dasharray": `0 ${(de * 100).toFixed(2)} ${((ate - de) * 100).toFixed(2)} 100` })));
      c.marcas.forEach(([f, t]) => { const [x, y] = pontoArco(f, 112); gm.appendChild(s("text", { x, y: y + 3, "text-anchor": "middle", class: "marca" }, t)); });
    }
    const p = svg.querySelector(".ponteiro");
    if (c.frac === null) { p.style.display = "none"; } else {
      p.style.display = "";
      const [x, y] = pontoArco(Math.min(1, Math.max(0, c.frac)), 74);
      p.setAttribute("x2", x.toFixed(1)); p.setAttribute("y2", y.toFixed(1));
    }
    el.querySelector(".med-vel-valor b").textContent = c.valor;
    el.querySelector(".med-vel-valor b").className = c.classe || "";
    el.querySelector(".med-vel-valor span").textContent = c.unidade || "";
    el.querySelector(".med-vel-sit").textContent = c.situacao || "";
    el.querySelector(".med-vel-sit").className = `med-vel-sit ${c.classe || ""}`;
    el.querySelector(".med-vel-det").textContent = c.detalhe || "";
    el.title = c.dica || "";
  }

  // faixas de tensão a partir das regras de alarme (abaixo/acima; média = precária, alta = crítica)
  function limitesTensao(det, grandezas) {
    const regras = (det.regras_alarme || []).filter(r => r.grandezas.some(g => grandezas.includes(g)));
    const pega = (cond, sev, fn) => { const l = regras.filter(r => r.condicao === cond && (sev === "alta" ? r.severidade === "alta" : r.severidade !== "alta")).map(r => r.limite); return l.length ? fn(...l) : null; };
    return { precMin: pega("abaixo", "media", Math.max), precMax: pega("acima", "media", Math.min), critMin: pega("abaixo", "alta", Math.max), critMax: pega("acima", "alta", Math.min) };
  }
  function cfgTensao(v, det, grandezas, detalhe) {
    const L = limitesTensao(det, grandezas);
    const x = valor(v);
    const base = { valor: v ? SGE.num(x, 1) : "—", unidade: "V", detalhe, dica: dica(v) };
    if (L.precMin === null || L.precMax === null) {
      return { ...base, frac: x === null ? null : 0.5, faixas: [[0, 1, COR.neutro]], marcas: [], situacao: "sem faixa configurada" };
    }
    const cMin = L.critMin ?? L.precMin, cMax = L.critMax ?? L.precMax;
    const folga = (cMax - cMin) * 0.25, lo = cMin - folga, hi = cMax + folga, f = t => (t - lo) / (hi - lo);
    const faixas = [[0, f(cMin), COR.vermelho], [f(cMin), f(L.precMin), COR.amarelo], [f(L.precMin), f(L.precMax), COR.verde], [f(L.precMax), f(cMax), COR.amarelo], [f(cMax), 1, COR.vermelho]];
    const marcas = [[f(cMin) - 0.03, SGE.num(cMin, 0)], [f(L.precMin) + 0.02, SGE.num(L.precMin, 0)], [f(L.precMax) - 0.02, SGE.num(L.precMax, 0)], [f(cMax) + 0.03, SGE.num(cMax, 0)]];
    let situacao = "", classe = "";
    if (x !== null) {
      if (x < cMin || x > cMax) { situacao = "Faixa crítica (PRODIST)"; classe = "critico"; }
      else if (x < L.precMin || x > L.precMax) { situacao = "Faixa precária (PRODIST)"; classe = "ruim"; }
      else { situacao = "Faixa adequada (PRODIST)"; classe = "bom"; }
    }
    return { ...base, frac: x === null ? null : f(x), faixas, marcas, situacao, classe };
  }

  // ------------------------------------------------------------ aba Visão geral
  function abaVG() {
    const div = document.createElement("div");
    div.className = "med-vg";
    const linhaVel = document.createElement("div");
    linhaVel.className = "med-vel-linha";
    [["vel-p", "Potência ativa"], ["vel-fn", "Tensão F-N (média)"], ["vel-ff", "Tensão F-F (média)"], ["vel-fp", "Fator de potência"], ["vel-f", "Frequência"]]
      .forEach(([id, t]) => linhaVel.appendChild(velocimetro(id, t)));
    div.appendChild(linhaVel);
    div.insertAdjacentHTML("beforeend", `
      <div class="med-legenda"><span><i style="background:${COR.verde}"></i> adequada / aceitável</span>
        <span><i style="background:${COR.amarelo}"></i> precária</span><span><i style="background:${COR.vermelho}"></i> crítica / FP abaixo do mínimo</span></div>
      <div class="med-dupla">
        <section class="pme-secao"><h3>Medições por fase</h3>
          <table class="pme-tabela med-tab"><thead><tr><th></th><th>Fase A</th><th>Fase B</th><th>Fase C</th><th>Total / média</th></tr></thead><tbody id="vg-fases"></tbody></table>
          <table class="pme-tabela med-tab" style="margin-top:10px"><thead><tr><th></th><th>A-B</th><th>B-C</th><th>C-A</th><th>Média</th></tr></thead><tbody id="vg-ff"></tbody></table>
          <p class="pme-sub med-nota">Passe o mouse sobre um valor para ver a qualidade e a hora da leitura. Valor com qualidade diferente de “ok” fica destacado.</p>
        </section>
        <div class="med-coluna">
          <section class="pme-secao"><h3>Corrente de neutro</h3><div id="vg-neutro" class="med-neutro">—</div></section>
          <section class="pme-secao"><h3>Indicadores</h3><div class="med-indicadores" id="vg-ind"></div></section>
        </div>
      </div>`);
    return div;
  }

  function preencherVG(corpo, pn, det) {
    // potência ativa
    const P = pn.potencia_ativa_total, pv = valor(P);
    const pico = valor(pn.demanda_ativa_pico);
    escalaP = Math.max(escalaP, arredondarEscala(Math.max(Math.abs(pv ?? 0) * 1.25, pico ?? 0, 10)));
    const carreg = pn.carregamento_medio;
    desenharVelocimetro(corpo.querySelector("#vel-p"), {
      frac: pv === null ? null : Math.abs(pv) / escalaP, faixas: [[0, pv === null ? 0 : Math.min(1, Math.abs(pv) / escalaP), COR.fora]],
      marcas: [[0, "0"], [0.5, SGE.num(escalaP / 2, 0)], [1, SGE.num(escalaP, 0)]],
      valor: P ? SGE.num(pv, 1) : "—", unidade: "kW", dica: dica(P),
      situacao: carreg ? `Carregamento médio: ${SGE.num(carreg.valor, 0)} %` : (pico !== null ? `Pico de demanda (medidor): ${SGE.num(pico, 0)} kW` : ""),
      detalhe: `Reativa ${fmt(pn.potencia_reativa_total).texto} · aparente ${fmt(pn.potencia_aparente_total).texto}`,
    });
    // tensões
    const fn = pn.tensao_fn_media, ff = pn.tensao_ff_media;
    desenharVelocimetro(corpo.querySelector("#vel-fn"), cfgTensao(fn, det, ["tensao_an", "tensao_bn", "tensao_cn"],
      ["an", "bn", "cn"].map(f => `${f.toUpperCase()[0]}-N ${pn[`tensao_${f}`] ? SGE.num(pn[`tensao_${f}`].valor, 1) : "—"}`).join(" · ")));
    desenharVelocimetro(corpo.querySelector("#vel-ff"), cfgTensao(ff, det, ["tensao_ab", "tensao_bc", "tensao_ca"],
      ["ab", "bc", "ca"].map(f => `${f[0].toUpperCase()}-${f[1].toUpperCase()} ${pn[`tensao_${f}`] ? SGE.num(pn[`tensao_${f}`].valor, 1) : "—"}`).join(" · ")));
    // FP: escala 0,70 indutivo (esquerda) .. 1,00 (centro) .. 0,70 capacitivo (direita); indutivo/capacitivo pelo sinal da reativa
    const FPv = pn.fp_total, fp = valor(FPv), q = valor(pn.potencia_reativa_total);
    const regraFP = (det.regras_alarme || []).find(r => r.condicao === "abs_abaixo" && r.grandezas.includes("fp_total"));
    const lim = regraFP ? regraFP.limite : null;
    const cap = q !== null && q < 0;
    const ffp = (x, c) => { const a = Math.min(1, Math.max(0.7, Math.abs(x))); return c ? 0.5 + (1 - a) / 0.3 * 0.5 : (a - 0.7) / 0.3 * 0.5; };
    const ruimFP = fp !== null && lim !== null && Math.abs(fp) < lim;
    desenharVelocimetro(corpo.querySelector("#vel-fp"), {
      frac: fp === null ? null : ffp(fp, cap),
      faixas: lim === null ? [[0, 1, COR.neutro]] : [[0, ffp(lim, false), COR.vermelho], [ffp(lim, false), ffp(lim, true), COR.verde], [ffp(lim, true), 1, COR.vermelho]],
      marcas: [[0, "0,70"], ...(lim === null ? [] : [[ffp(lim, false), SGE.num(lim, 2)], [ffp(lim, true), SGE.num(lim, 2)]]), [0.5, "1,00"], [1, "0,70"]],
      valor: fp === null ? "—" : SGE.num(Math.abs(fp), 3), unidade: fp === null || q === null ? "" : (cap ? "capacitivo" : "indutivo"), dica: dica(FPv),
      classe: fp === null ? "" : (ruimFP ? "critico" : "bom"),
      situacao: lim === null ? "" : (ruimFP ? `Abaixo de ${SGE.num(lim, 2)}` : `Aceitável (≥ ${SGE.num(lim, 2)})`),
      detalhe: lim === null ? "" : `Aceitável de ${SGE.num(lim, 2)} indutivo a ${SGE.num(lim, 2)} capacitivo`,
    });
    // frequência
    const F = primeiro(pn, "frequencia", "frequencia_a"), fv = valor(F);
    const [flo, fhi] = FREQ.escala, fq = t => (t - flo) / (fhi - flo);
    const normal = fv !== null && fv >= FREQ.normal[0] && fv <= FREQ.normal[1];
    const tolerada = fv !== null && fv >= FREQ.tolerada[0] && fv <= FREQ.tolerada[1];
    desenharVelocimetro(corpo.querySelector("#vel-f"), {
      frac: fv === null ? null : fq(fv),
      faixas: [[0, fq(FREQ.tolerada[0]), COR.vermelho], [fq(FREQ.tolerada[0]), fq(FREQ.normal[0]), COR.amarelo], [fq(FREQ.normal[0]), fq(FREQ.normal[1]), COR.verde],
        [fq(FREQ.normal[1]), fq(FREQ.tolerada[1]), COR.amarelo], [fq(FREQ.tolerada[1]), 1, COR.vermelho]],
      marcas: [[0, "59,0"], [fq(59.5), "59,5"], [0.5, "60,0"], [fq(60.5), "60,5"], [1, "61,0"]],
      valor: fv === null ? "—" : SGE.num(fv, 2), unidade: "Hz", dica: dica(F),
      classe: fv === null ? "" : (normal ? "bom" : tolerada ? "ruim" : "critico"),
      situacao: fv === null ? "" : (normal ? "Normal (59,9 a 60,1 Hz)" : tolerada ? "Fora da faixa normal" : "Fora de 59,5–60,5 Hz"),
      detalhe: "PRODIST Módulo 8 (regime permanente)",
    });

    // tabela por fase
    const fpFase = f => primeiro(pn, `fp_${f}`, `fp_${f}_4q`);
    const LINHAS = [
      ["Tensão F-N (V)", ["tensao_an", "tensao_bn", "tensao_cn"].map(g => pn[g]), pn.tensao_fn_media, 1],
      ["Corrente (A)", FASES.map(f => pn[`corrente_${f}`]), pn.corrente_media, 1],
      ["Potência ativa (kW)", FASES.map(f => pn[`potencia_ativa_${f}`]), pn.potencia_ativa_total, 2],
      ["Potência reativa (kvar)", FASES.map(f => pn[`potencia_reativa_${f}`]), pn.potencia_reativa_total, 2],
      ["Potência aparente (kVA)", FASES.map(f => pn[`potencia_aparente_${f}`]), pn.potencia_aparente_total, 2],
      ["Fator de potência", FASES.map(fpFase), pn.fp_total, 3],
    ];
    corpo.querySelector("#vg-fases").innerHTML = LINHAS.filter(([, fs, t]) => fs.some(Boolean) || t)
      .map(([rot, fs, t, c]) => `<tr><th>${rot}</th>${fs.map(v => celula(v, c)).join("")}${celula(t, c, "forte")}</tr>`).join("")
      || '<tr><td colspan="5" class="nd">Sem medições por fase.</td></tr>';
    corpo.querySelector("#vg-ff").innerHTML = `<tr><th>Tensão F-F (V)</th>${["tensao_ab", "tensao_bc", "tensao_ca"].map(g => celula(pn[g], 1)).join("")}${celula(pn.tensao_ff_media, 1, "forte")}</tr>`;

    // neutro
    const N = pn.corrente_n, im = valor(pn.corrente_media);
    corpo.querySelector("#vg-neutro").innerHTML = N
      ? `<div class="med-grande ${N.qualidade === "ok" ? "" : "ruim"}" title="${esc(dica(N))}">${SGE.num(N.valor, 1)} <small>A</small></div>
         ${im ? `<div class="med-barra"><div style="width:${Math.min(100, N.valor / im * 100).toFixed(1)}%"></div></div>
         <p class="pme-sub">${SGE.num(N.valor / im * 100, 1)} % da corrente média de fase</p>` : ""}`
      : '<p class="pme-nd-aviso">Este medidor não fornece a corrente de neutro.</p>';

    // indicadores (desequilíbrios calculados pelo SGE quando o medidor não fornece)
    const ind = (rot, v, calc) => {
      if (v) return `<div><span>${rot}</span><b class="${v.qualidade === "ok" ? "" : "ruim"}" title="${esc(dica(v))}">${SGE.num(v.valor, 1)} %</b></div>`;
      if (calc !== null && calc !== undefined) return `<div><span>${rot}</span><b title="calculado pelo SGE: maior desvio em relação à média (o medidor não fornece)">${SGE.num(calc, 1)} % <small>calc.</small></b></div>`;
      return `<div><span>${rot}</span><b class="nd">—</b></div>`;
    };
    const vals = gs => gs.map(g => valor(pn[g]));
    corpo.querySelector("#vg-ind").innerHTML =
      ind("Desequilíbrio de corrente (máx.)", pn.desequilibrio_corrente_max, desequilibrio(vals(["corrente_a", "corrente_b", "corrente_c"])))
      + ind("Carregamento médio", pn.carregamento_medio, null)
      + ind("Desequilíbrio de tensão F-F (máx.)", pn.desequilibrio_tensao_ff_max, desequilibrio(vals(["tensao_ab", "tensao_bc", "tensao_ca"])))
      + ind("Desequilíbrio de tensão F-N (máx.)", pn.desequilibrio_tensao_fn_max, desequilibrio(vals(["tensao_an", "tensao_bn", "tensao_cn"])));
  }

  // ------------------------------------------------------------ aba Demanda e energia
  function abaDE() {
    const div = document.createElement("div");
    div.className = "med-de";
    div.innerHTML = `
      <div class="med-controles">
        <span>Grandeza</span><div class="med-seg" data-chave="tipo"><button data-v="ativa">Ativa (kW · kWh)</button><button data-v="reativa">Reativa (kvar · kvarh)</button></div>
        <span>Período</span><div class="med-seg" data-chave="periodo"><button data-v="dia">Dia</button><button data-v="mes">Mês</button></div>
        <input type="date" id="de-dia" aria-label="Dia"><input type="month" id="de-mes" aria-label="Mês">
        <span class="med-legenda"><span><i style="background:${COR.fora}"></i> fora de ponta</span><span><i style="background:${COR.ponta}"></i> <span id="de-ponta-txt">ponta</span></span>
          <span id="de-leg-lim" hidden><i class="tracejado"></i> limite para FP <span id="de-fpref"></span></span></span>
      </div>
      <p class="avisos" id="de-aviso"></p>
      <div class="med-cartoes" id="de-cartoes"></div>
      <div class="pme-grade dois">
        <section class="pme-secao"><h3>Totalizadores do medidor</h3>
          <table class="pme-tabela"><thead><tr><th></th><th>kWh</th><th>kvarh</th><th>kVAh</th></tr></thead><tbody>
            <tr><th>Importada</th><td data-g="energia_ativa_importada" data-casas="0"></td><td data-g="energia_reativa_importada" data-casas="0"></td><td data-g="energia_aparente" data-casas="0"></td></tr>
            <tr><th>Exportada</th><td data-g="energia_ativa_exportada" data-casas="0"></td><td data-g="energia_reativa_exportada" data-casas="0"></td><td>—</td></tr>
            <tr><th>Líquida (imp − exp)</th><td data-g="energia_ativa_liquida" data-casas="0"></td><td data-g="energia_reativa_liquida" data-casas="0"></td><td>—</td></tr>
            <tr><th>Bruta (imp + exp)</th><td data-g="energia_ativa_bruta" data-casas="0"></td><td data-g="energia_reativa_bruta" data-casas="0"></td><td>—</td></tr>
          </tbody></table>
          <p class="pme-sub med-nota">Valores acumulados, para conferir com o display. A energia dos gráficos sai da diferença destes totalizadores.</p>
        </section>
        <section class="pme-secao"><h3>Demanda: medidor × SGE</h3>
          <table class="pme-tabela"><thead><tr><th></th><th>kW</th><th>kvar</th><th>kVA</th></tr></thead><tbody>
            <tr><th>Medidor · prevista</th><td data-g="demanda_ativa_prevista"></td><td data-g="demanda_reativa_prevista"></td><td data-g="demanda_aparente_prevista"></td></tr>
            <tr><th>Medidor · último intervalo</th><td data-g="demanda_ativa_ultima"></td><td data-g="demanda_reativa_ultima"></td><td data-g="demanda_aparente_ultima"></td></tr>
            <tr><th>Medidor · pico</th><td data-g="demanda_ativa_pico"></td><td data-g="demanda_reativa_pico"></td><td data-g="demanda_aparente_pico"></td></tr>
            <tr><th>SGE · calculada <span id="dem-ini"></span></th><td id="dem-kw">—</td><td id="dem-kvar">—</td><td>—</td></tr>
          </tbody></table>
          <p class="pme-sub med-nota">SGE: último intervalo de 15 min (alinhado ao relógio), pela energia do totalizador.</p>
        </section>
      </div>
      <section class="pme-secao"><h3 id="de-t1">Demanda</h3><div class="med-grafico"><canvas id="de-c1"></canvas></div></section>
      <section class="pme-secao"><h3 id="de-t2">Energia</h3><div class="med-grafico"><canvas id="de-c2"></canvas></div></section>`;
    const hoje = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Araguaina" });
    if (!estadoDE.data) estadoDE.data = hoje;
    div.querySelector("#de-dia").value = estadoDE.data;
    div.querySelector("#de-mes").value = estadoDE.data.slice(0, 7);
    div.querySelectorAll(".med-seg button").forEach(b => b.onclick = () => {
      estadoDE[b.parentElement.dataset.chave] = b.dataset.v;
      carregarDE(div);
    });
    div.querySelector("#de-dia").onchange = e => { if (e.target.value) { estadoDE.data = e.target.value; carregarDE(div); } };
    div.querySelector("#de-mes").onchange = e => { if (e.target.value) { estadoDE.data = `${e.target.value}-01`; carregarDE(div); } };
    setTimeout(() => carregarDE(div), 0);
    return div;
  }

  // sombra das horas de ponta atrás das barras (gráficos do dia)
  const sombraPonta = {
    id: "sombraPonta",
    beforeDatasetsDraw(ch, _a, op) {
      const idx = op && op.indices;
      if (!idx || !idx.length) return;
      const { ctx, chartArea: { top, bottom }, scales: { x } } = ch;
      const meio = x.getPixelForValue(1) - x.getPixelForValue(0);
      ctx.save();
      ctx.fillStyle = "rgba(240, 140, 46, 0.13)";
      let ini = idx[0], ant = idx[0];
      const pinta = (a, b) => ctx.fillRect(x.getPixelForValue(a) - meio / 2, top, x.getPixelForValue(b) - x.getPixelForValue(a) + meio, bottom - top);
      idx.slice(1).forEach(i => { if (i !== ant + 1) { pinta(ini, ant); ini = i; } ant = i; });
      pinta(ini, ant);
      ctx.restore();
    },
  };

  function destruirGraficos() { graficos.forEach(g => g.destroy()); graficos = []; }

  async function carregarDE(div) {
    clearTimeout(timerDE);
    if (!div.isConnected || atualId === null) return;
    const { tipo, periodo, data } = estadoDE;
    div.querySelectorAll(".med-seg").forEach(seg => seg.querySelectorAll("button").forEach(b => b.classList.toggle("ativa", estadoDE[seg.dataset.chave] === b.dataset.v)));
    div.querySelector("#de-dia").hidden = periodo !== "dia";
    div.querySelector("#de-mes").hidden = periodo !== "mes";
    let r;
    try {
      r = await SGE.get(`/api/dispositivos/${atualId}/demanda_energia?periodo=${periodo}&data=${data}`);
    } catch (e) { console.error(e); div.querySelector("#de-aviso").textContent = "Não foi possível carregar a demanda e a energia."; return; }
    if (!div.isConnected) return;
    const ativa = tipo === "ativa", un = ativa ? ["kW", "kWh"] : ["kvar", "kvarh"];
    const ptxt = r.postos ? `ponta (${r.postos.ponta_inicio}–${r.postos.ponta_fim}, dias úteis)` : "ponta";
    div.querySelector("#de-ponta-txt").textContent = ptxt;
    div.querySelector("#de-fpref").textContent = SGE.num(r.fp_referencia, 2);
    div.querySelector("#de-leg-lim").hidden = ativa;
    const avisos = [];
    if (!r.postos_configurados) avisos.push("Postos tarifários não configurados (tarifas.yaml): tudo aparece como fora de ponta.");
    const vazio = periodo === "dia" ? !r.intervalos.length : !r.dias.length;
    if (vazio) avisos.push("Sem energia por intervalo neste período.");
    div.querySelector("#de-aviso").textContent = avisos.join(" ");

    // cartões de resumo
    const maxOuNulo = (...xs) => { const v = xs.filter(x => x !== null && x !== undefined); return v.length ? Math.max(...v) : null; };
    const R = r.resumo, n0 = v => (v === null || v === undefined ? "—" : SGE.num(v, 0));
    const cartao = (rot, v, u, cls = "") => `<div class="med-cartao ${cls}"><span>${rot}</span><b>${v} <small>${u}</small></b></div>`;
    const ea = R.energia_ativa, er = R.energia_reativa;
    div.querySelector("#de-cartoes").innerHTML = ativa
      ? cartao("Energia fora de ponta", n0(ea.fora_ponta), "kWh", "fora") + cartao("Energia na ponta", n0(ea.ponta), "kWh", "ponta")
        + cartao("Demanda máx. fora de ponta", n0(R.demanda_ativa_max.fora_ponta), "kW", "fora") + cartao("Demanda máx. na ponta", n0(R.demanda_ativa_max.ponta), "kW", "ponta")
        + cartao("Fator de carga", R.fator_carga === null ? "—" : SGE.num(R.fator_carga, 2), "")
      : cartao("Energia reativa total", n0(er.fora_ponta + er.ponta), "kvarh")
        + cartao(`Excedente (acima de FP ${SGE.num(r.fp_referencia, 2)})`, n0(R.reativo_excedente_kvarh), "kvarh", R.reativo_excedente_kvarh > 0 ? "ruim" : "")
        + cartao("Demanda reativa máx.", n0(maxOuNulo(R.demanda_reativa_max.fora_ponta, R.demanda_reativa_max.ponta)), "kvar")
        + cartao("FP médio do período", R.fp_medio === null ? "—" : SGE.num(R.fp_medio, 2), "", R.fp_medio !== null && R.fp_medio < r.fp_referencia ? "ruim" : "")
        + cartao(`Intervalos com FP < ${SGE.num(r.fp_referencia, 2)}`, `${R.intervalos_fp_baixo} de ${R.intervalos}`, "", R.intervalos_fp_baixo ? "ruim" : "");

    // gráficos
    destruirGraficos();
    const cor = p => (p === "ponta" ? COR.ponta : COR.fora);
    const opcoes = (u, empilhado, extra = {}) => ({
      animation: false, responsive: true, maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      scales: { x: { stacked: empilhado, ticks: { maxTicksLimit: 25, autoSkip: true } }, y: { stacked: empilhado, beginAtZero: true, title: { display: true, text: u } } },
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: it => `${it.dataset.label}: ${SGE.num(it.parsed.y, 1)} ${u}` } }, ...extra },
    });
    const linhaLim = (dados, rot) => ({ type: "line", label: rot, data: dados, borderColor: COR.limite, borderDash: [5, 4], borderWidth: 2, pointRadius: 0, stepped: "middle", fill: false });
    const tit = (id, t) => (div.querySelector(id).textContent = t);
    const c1 = div.querySelector("#de-c1"), c2 = div.querySelector("#de-c2");
    const nomeTipo = ativa ? "ativa" : "reativa";
    if (periodo === "dia") {
      const dataBr = data.split("-").reverse().join("/");
      tit("#de-t1", `Demanda ${nomeTipo} — intervalos de 15 min · ${dataBr}`);
      tit("#de-t2", `Energia ${nomeTipo} por hora · ${dataBr}`);
      const I = r.intervalos, H = r.horas;
      const rotI = I.map(i => i.inicio.slice(11, 16)), rotH = H.map(h => `${String(h.hora).padStart(2, "0")}h`);
      const pontaI = I.map((i, k) => (i.posto === "ponta" ? k : -1)).filter(k => k >= 0);
      const pontaH = H.map((h, k) => (h.posto === "ponta" ? k : -1)).filter(k => k >= 0);
      const ds1 = [{ label: `Demanda ${nomeTipo}`, data: I.map(i => (ativa ? i.kw : i.kvar)), backgroundColor: I.map(i => cor(i.posto)), barPercentage: 1, categoryPercentage: 0.9 }];
      if (!ativa) ds1.push(linhaLim(I.map(i => i.kvar_permitido), `Limite FP ${SGE.num(r.fp_referencia, 2)}`));
      const ds2 = [{ label: `Energia ${nomeTipo}`, data: H.map(h => (ativa ? h.kwh : h.kvarh)), backgroundColor: H.map(h => cor(h.posto)) }];
      if (!ativa) ds2.push(linhaLim(H.map(h => h.kvarh_permitido), `Limite FP ${SGE.num(r.fp_referencia, 2)}`));
      graficos.push(new Chart(c1, { type: "bar", data: { labels: rotI, datasets: ds1 }, options: opcoes(un[0], false, { sombraPonta: { indices: pontaI } }), plugins: [sombraPonta] }));
      graficos.push(new Chart(c2, { type: "bar", data: { labels: rotH, datasets: ds2 }, options: opcoes(un[1], false, { sombraPonta: { indices: pontaH } }), plugins: [sombraPonta] }));
    } else {
      const mes = data.slice(5, 7) + "/" + data.slice(0, 4);
      tit("#de-t1", `Demanda ${nomeTipo} máxima por dia — fora de ponta × ponta · ${mes}`);
      tit("#de-t2", `Energia ${nomeTipo} por dia — fora de ponta + ponta · ${mes}`);
      const D = r.dias, rot = D.map(d => d.dia.slice(8, 10) + "/" + d.dia.slice(5, 7));
      const dem = ativa ? D.map(d => d.demanda_ativa_max) : D.map(d => d.demanda_reativa_max);
      const en = ativa ? D.map(d => d.energia_ativa) : D.map(d => d.energia_reativa);
      graficos.push(new Chart(c1, { type: "bar", data: { labels: rot, datasets: [
        { label: "Fora de ponta", data: dem.map(x => x.fora_ponta), backgroundColor: COR.fora },
        { label: "Ponta", data: dem.map(x => x.ponta), backgroundColor: COR.ponta },
      ] }, options: opcoes(un[0], false) }));
      const ds2 = [
        { label: "Fora de ponta", data: en.map(x => x.fora_ponta), backgroundColor: COR.fora, stack: "e" },
        { label: "Ponta", data: en.map(x => x.ponta), backgroundColor: COR.ponta, stack: "e" },
      ];
      if (!ativa) ds2.push({ ...linhaLim(D.map(d => d.kvarh_permitido), `Limite FP ${SGE.num(r.fp_referencia, 2)}`), stepped: false, showLine: false, pointStyle: "line", pointRadius: 10, pointBorderWidth: 2 });
      graficos.push(new Chart(c2, { type: "bar", data: { labels: rot, datasets: ds2 }, options: opcoes(un[1], true) }));
    }
    timerDE = setTimeout(() => carregarDE(div), 60000);
  }

  // ------------------------------------------------------------ aba Ligação e qualidade
  function abaLQ() {
    const div = document.createElement("div");
    div.className = "med-lq";
    const svg = s("svg", { viewBox: "0 0 360 360", class: "med-fasor", role: "img", "aria-label": "Diagrama fasorial" });
    const defs = s("defs");
    COR_FASE.forEach((c, i) => { const m = s("marker", { id: `fs${i}`, viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: "auto" }); m.appendChild(s("path", { d: "M0 0L10 5L0 10z", fill: c })); defs.appendChild(m); });
    svg.appendChild(defs);
    svg.appendChild(s("circle", { cx: 180, cy: 180, r: 130, class: "grade" }));
    svg.appendChild(s("line", { x1: 35, y1: 180, x2: 325, y2: 180, class: "grade" }));
    svg.appendChild(s("line", { x1: 180, y1: 35, x2: 180, y2: 325, class: "grade" }));
    [[338, 184, "0°"], [172, 28, "90°"], [6, 184, "180°"], [166, 346, "−90°"]].forEach(([x, y, t]) => svg.appendChild(s("text", { x, y, class: "eixo-txt" }, t)));
    ["v", "i"].forEach(tipo => FASES.forEach((f, k) => {
      const g = s("g", { class: `fasor ${tipo}`, id: `fz-${tipo}${f}` });
      g.appendChild(s("line", { x1: 180, y1: 180, x2: 180 + (tipo === "v" ? 125 : 92), y2: 180, stroke: COR_FASE[k], "stroke-width": tipo === "v" ? 4 : 2.5, "marker-end": `url(#fs${k})` }));
      svg.appendChild(g);
      svg.appendChild(s("text", { id: `fzt-${tipo}${f}`, class: "fasor-txt", fill: COR_FASE[k], "text-anchor": "middle" }, `${tipo.toUpperCase()}${f}`));
    }));
    svg.appendChild(s("circle", { cx: 180, cy: 180, r: 3, fill: "#1f2a24" }));
    const fas = document.createElement("section");
    fas.className = "pme-secao";
    fas.innerHTML = "<h3>Diagrama fasorial</h3>";
    fas.appendChild(svg);
    fas.insertAdjacentHTML("beforeend", `<div class="med-legenda centro"><span><i class="grosso"></i> tensão</span><span><i class="fino"></i> corrente</span></div>
      <p class="pme-sub med-nota" id="lq-nota">Referência Va = 0°; Vb = −120°; Vc = −240°. Ângulos positivos no sentido anti-horário.
        φ = ângulo da tensão − ângulo da corrente: φ positivo = corrente atrasada (indutivo).</p>`);
    div.appendChild(fas);
    div.insertAdjacentHTML("beforeend", `
      <div class="med-coluna">
        <section class="pme-secao"><h3>Diagnóstico automático da ligação</h3><div id="lq-diag" class="med-diag"></div></section>
        <section class="pme-secao"><h3>Por fase</h3><table class="pme-tabela med-tab"><thead><tr><th></th><th>A</th><th>B</th><th>C</th></tr></thead><tbody id="lq-tab"></tbody></table></section>
      </div>
      <section class="pme-secao med-largo"><h3>Qualidade de energia</h3><div class="med-chips" id="lq-recursos"></div><div id="lq-thd" class="med-thd"></div></section>`);
    return div;
  }

  function preencherLQ(corpo, pn, det) {
    const P = FASES.map(f => valor(pn[`potencia_ativa_${f}`])), Q = FASES.map(f => valor(pn[`potencia_reativa_${f}`]));
    const Sx = FASES.map(f => valor(pn[`potencia_aparente_${f}`]));
    const I = FASES.map(f => valor(pn[`corrente_${f}`]));
    const temAngulo = P.every(x => x !== null) && Q.every(x => x !== null);
    const vang = [0, -120, -240];
    const phi = temAngulo ? FASES.map((_, k) => Math.atan2(Q[k], P[k]) * 180 / Math.PI) : [null, null, null];
    const iang = phi.map((p, k) => (p === null ? null : norm180(vang[k] - p)));
    const imax = Math.max(...I.filter(x => x !== null), 0);
    // fasores: cada um gira (transição CSS) até o novo ângulo pelo caminho mais curto
    const girar = (id, ang, comp) => {
      const g = corpo.querySelector(`#fz-${id}`), t = corpo.querySelector(`#fzt-${id}`);
      if (!g) return;
      if (ang === null) { g.style.display = "none"; t.style.display = "none"; return; }
      g.style.display = ""; t.style.display = "";
      const ant = fasorAnterior[id] ?? ang;
      const alvo = ant + norm180(ang - ant);
      fasorAnterior[id] = alvo;
      g.style.transform = `rotate(${-alvo}deg)`;
      g.querySelector("line").setAttribute("x2", (180 + comp).toFixed(1));
      const r = comp + 16, a = ang * Math.PI / 180;
      t.setAttribute("x", (180 + r * Math.cos(a)).toFixed(1)); t.setAttribute("y", (184 - r * Math.sin(a)).toFixed(1));
    };
    FASES.forEach((f, k) => {
      girar(`v${f}`, vang[k], 125);
      girar(`i${f}`, iang[k], imax > 0 && I[k] !== null ? Math.max(30, I[k] / imax * 95) : 92);
    });

    // diagnóstico
    const OK = ["OK", "ok"], FALHA = ["FALHA", "falha"], INFO = ["INFO", "info"];
    const item = ([t, c], texto) => `<div><span class="med-tag ${c}">${t}</span><span>${texto}</span></div>`;
    let diag = item(INFO, "O medidor não informa o ângulo das tensões: o diagrama supõe sequência ABC (0°, −120°, −240°).");
    if (!temAngulo) diag += item(INFO, "Sem potência ativa e reativa por fase: não é possível calcular os ângulos das correntes.");
    else {
      const neg = FASES.filter((_, k) => P[k] < 0).map(f => f.toUpperCase());
      const fora = FASES.filter((_, k) => Math.abs(phi[k]) > 60).map(f => f.toUpperCase());
      const disp = Math.max(...phi.map(a => Math.max(...phi.map(b => Math.abs(norm180(a - b))))));
      diag += neg.length ? item(FALHA, `Potência ativa negativa na fase ${neg.join(", ")}: TC invertido (S1/S2) ou trocado de fase.`) : item(OK, "Potência ativa positiva nas três fases.");
      diag += fora.length ? item(FALHA, `φ fora de ±60° na fase ${fora.join(", ")}.`) : item(OK, "φ dentro de ±60° nas três fases.");
      diag += disp > 30 ? item(FALHA, `Defasagens muito diferentes entre as fases (até ${SGE.num(disp, 0)}°): conferir a correspondência TC × fase.`) : item(OK, "Defasagens semelhantes nas três fases.");
      if (neg.length || fora.length || disp > 30) diag += `<p class="med-causa">Verifique a ligação dos TCs: polaridade (S1/S2) e se cada TC está na fase da tensão correspondente.</p>`;
    }
    corpo.querySelector("#lq-diag").innerHTML = diag;
    const grau = g => (g === null ? "—" : `${g > 0.5 ? "+" : g < -0.5 ? "−" : ""}${SGE.num(Math.abs(g), 0)}°`);
    const lin = (rot, vals, ruins = []) => `<tr><th>${rot}</th>${vals.map((v, k) => `<td class="${v === "—" ? "nd" : ""} ${ruins[k] ? "critico" : ""}">${v}</td>`).join("")}</tr>`;
    corpo.querySelector("#lq-tab").innerHTML =
      lin("Ângulo da tensão", vang.map(grau)) + lin("Ângulo da corrente", iang.map(grau))
      + lin("φ (V − I)", phi.map(grau), phi.map(p => p !== null && Math.abs(p) > 60))
      + lin("Potência ativa (kW)", P.map(x => (x === null ? "—" : SGE.num(x, 2))), P.map(x => x !== null && x < 0))
      + lin("Potência reativa (kvar)", Q.map(x => (x === null ? "—" : SGE.num(x, 2))))
      + lin("Potência aparente (kVA)", Sx.map(x => (x === null ? "—" : SGE.num(x, 2))));

    // qualidade: THD de tensão e de corrente, só se o medidor fornece
    const thdv = FASES.map(f => pn[`thd_tensao_${f}`]), thdi = FASES.map(f => pn[`thd_corrente_${f}`]);
    const temV = thdv.some(Boolean), temI = thdi.some(Boolean);
    const chip = (t, tem) => `<span class="med-chip ${tem ? "sim" : ""}">${tem ? "✓" : "—"} ${t}</span>`;
    corpo.querySelector("#lq-recursos").innerHTML = chip("THDv", temV) + chip("THDi", temI);
    const cartao = (titulo, ref, vals, escala, limite) => {
      const barras = vals.map((v, k) => {
        const x = valor(v), larg = x === null ? 0 : Math.min(100, x / escala * 100);
        return `<div class="med-thd-linha"><span>Fase ${FASES[k].toUpperCase()}</span><div class="med-trilho">
          <div class="${limite && x !== null && x > limite ? "alto" : ""}" style="width:${larg.toFixed(1)}%"></div>
          ${limite ? `<i style="left:${(limite / escala * 100).toFixed(1)}%"></i>` : ""}</div>
          <b class="${v && v.qualidade !== "ok" ? "ruim" : ""}" title="${esc(dica(v))}">${x === null ? "—" : SGE.num(x, 1) + " %"}</b></div>`;
      }).join("");
      return `<div class="med-thd-cartao"><div class="med-thd-cab"><b>${titulo}</b><span>${ref}</span></div>${barras}
        <div class="med-thd-escala"><span>0 %</span><span>${SGE.num(escala, 0)} %</span></div></div>`;
    };
    const escalaI = Math.max(40, arredondarEscala(Math.max(...thdi.map(v => valor(v) ?? 0)) * 1.1 || 1));
    corpo.querySelector("#lq-thd").innerHTML = (!temV && !temI)
      ? '<p class="pme-nd-aviso">Este medidor não fornece THD.</p>'
      : (temV ? cartao("THD de tensão (THDv)", `Limite PRODIST em BT: ${THDV_LIMITE} %`, thdv, 15, THDV_LIMITE) : "")
        + (temI ? cartao("THD de corrente (THDi)", "O PRODIST não define limite", thdi, escalaI, null) : "");
  }

  // ------------------------------------------------------------ aba Limites
  function abaLI() {
    const div = document.createElement("div");
    div.className = "med-li";
    div.innerHTML = `<section class="pme-secao"><h3>Faixas físicas de validação (coleta.faixas)</h3>
        <table class="pme-tabela pme-limites"><thead><tr><th>Grandeza</th><th>Situação</th><th>Valor atual</th><th>Faixa</th></tr></thead><tbody id="tab-limites"></tbody></table>
        <p class="pme-sub med-nota">Leitura fora da faixa é gravada com qualidade “fora_faixa” (não é descartada).</p></section>
      <section class="pme-secao"><h3>Regras de alarme deste medidor</h3>
        <table class="pme-tabela pme-limites"><thead><tr><th>Regra</th><th>Grandezas</th><th>Severidade</th><th>Atraso / histerese</th><th>Estado</th></tr></thead><tbody id="tab-regras"></tbody></table></section>`;
    return div;
  }

  function preencherLI(corpo, pn, det) {
    const tl = corpo.querySelector("#tab-limites");
    const prefixos = Object.keys(det.faixas).sort((a, b) => b.length - a.length);
    const linhas = Object.values(pn).sort((a, b) => a.grandeza.localeCompare(b.grandeza)).map(v => {
      const pfx = prefixos.find(p => v.grandeza.startsWith(p));
      if (!pfx) return null;
      const fx = det.faixas[pfx];
      const dentro = v.valor !== null && v.valor >= fx.minimo && v.valor <= fx.maximo;
      const sit = v.valor === null ? ["Sem leitura", "neutro"] : (dentro && v.qualidade !== "fora_faixa" ? ["Normal", "ok"] : ["Fora da faixa", "alarme"]);
      return `<tr><td>${SGE.rotulo(v.grandeza)}</td><td class="pme-sit ${sit[1]}">${sit[0]}</td>
        <td class="num" title="${esc(dica(v))}">${SGE.num(v.valor, CASAS[v.unidade] ?? 3)} ${v.unidade}</td><td>${SGE.num(fx.minimo, 0)} a ${SGE.num(fx.maximo, 0)} ${v.unidade}</td></tr>`;
    }).filter(Boolean);
    tl.innerHTML = linhas.join("") || '<tr><td colspan="4" class="vazio">Nenhuma grandeza deste medidor tem faixa configurada.</td></tr>';
    const SEV = { alta: "Alta", media: "Média", baixa: "Baixa" };
    corpo.querySelector("#tab-regras").innerHTML = (det.regras_alarme || []).map(r => {
      const ativo = r.ativas.length > 0;
      const estado = ativo ? `Ativo desde ${SGE.dataHora(r.ativas[0].desde)} (${r.ativas.map(a => SGE.rotulo(a.grandeza)).join(", ")})` : "Normal";
      return `<tr><td>${esc(r.descricao)}</td><td>${r.grandezas.map(SGE.rotulo).join(", ")}</td><td>${SEV[r.severidade] || r.severidade}</td>
        <td>${SGE.num(r.atraso_s, 0)} s · ${SGE.num(r.histerese, 2)}</td><td class="pme-sit ${ativo ? "alarme" : "ok"}">${estado}</td></tr>`;
    }).join("") || '<tr><td colspan="5" class="vazio">Nenhuma regra de alarme vale para as grandezas deste medidor.</td></tr>';
  }

  // ------------------------------------------------------------ aba Configuração/Diagnóstico
  function abaCD() {
    const div = document.createElement("div"); div.className = "pme-grade tres";
    div.innerHTML = `
      <section class="pme-secao"><h3>Medidor</h3><div class="pme-form" id="cd-medidor"></div></section>
      <section class="pme-secao"><h3>Comunicação</h3><div class="pme-form" id="cd-com"></div></section>
      <section class="pme-secao"><h3>Medição e relógio</h3><div class="pme-form" id="cd-relogio"></div></section>`;
    return div;
  }

  function preencherCD(corpo, pn, det) {
    const form = (id, pares) => formulario(corpo, id, pares);
    const vv = g => pn[g] ? SGE.num(pn[g].valor, CASAS[pn[g].unidade] ?? 0) + (pn[g].unidade ? " " + pn[g].unidade : "") : null;
    form("cd-medidor", [["Nome", det.nome], ["Modelo", det.modelo], ["Local", det.local], ["Nº de série", pn.numero_serie ? String(pn.numero_serie.valor) : null],
      ["Mapa de registradores", det.mapa], ["Grupos lidos", det.grupos.join(", ")], ["Ativo", det.ativo ? "sim" : "não"]]);
    form("cd-com", paresComunicacao(det));
    form("cd-relogio", [["TP primário / secundário", pn.tp_primario ? `${vv("tp_primario")} / ${vv("tp_secundario")}` : null],
      ["TC primário / secundário", pn.tc_primario ? `${vv("tc_primario")} / ${vv("tc_secundario")}` : null],
      ["Falhas de alimentação", pn.falhas_alimentacao ? SGE.num(pn.falhas_alimentacao.valor, 0) : null],
      ["Tempo de operação", pn.tempo_operacao ? `${SGE.num(pn.tempo_operacao.valor / 3600, 1)} h` : null],
      ["Hora do servidor", SGE.dataHora(det.hora_servidor)], ["Fuso de exibição", "America/Araguaina"]]);
  }

  const CONSTRUTORES = { vg: abaVG, de: abaDE, lq: abaLQ, li: abaLI, cd: abaCD };
  const PREENCHER = { vg: preencherVG, lq: preencherLQ, li: preencherLI, cd: preencherCD };

  // ------------------------------------------------------------ preenchimento comum
  // caixas/células com data-g recebem o valor atual da grandeza (tabelas: unidade no cabeçalho)
  function preencherCampos(corpo, porNome) {
    corpo.querySelectorAll("[data-g]").forEach(el => {
      const v = porNome[el.dataset.g];
      const casas = el.dataset.casas !== undefined ? +el.dataset.casas : undefined;
      const f = fmt(v, el.tagName === "TD" ? "" : undefined, el.dataset.sufixo || "", casas);  // tabelas: unidade no cabeçalho
      const alvo = el.tagName.toLowerCase() === "g" ? el.querySelector("text") : el;
      alvo.textContent = f.texto;
      el.classList.toggle("ruim", f.classe === "ruim");
      el.classList.toggle("nd", f.classe === "nd");
      el.setAttribute("title", v ? `${SGE.rotulo(el.dataset.g)} · qualidade: ${v.qualidade} · ${SGE.dataHora(v.ts)}` : "o medidor não fornece esta grandeza");
    });
  }

  function formulario(corpo, id, pares) {
    const e = corpo.querySelector("#" + id);
    if (e) e.innerHTML = pares.map(([k, v]) => `<span>${k}</span><b class="${v === null || v === undefined || v === "" ? "nd" : ""}">${v ?? "—"}</b>`).join("");
  }

  function paresComunicacao(det) {
    const b = det.barramento || {};
    const ender = b.tipo === "serial" ? `${b.porta} · ${b.baudrate} 8${b.paridade}1` : (b.host ? `${b.host}:${b.porta_tcp}` : null);
    const e = det.estado || {};
    return [["Protocolo", det.origem], ["Barramento", b.nome ? `${b.nome} (${b.tipo})` : null], ["Endereço do gateway", ender], ["ID Modbus", det.endereco_modbus],
      ["Timeout / retentativas", b.nome ? `${SGE.num(b.timeout_s, 1)} s / ${b.retentativas}` : null],
      ["Situação", e.online === true ? "Online" : e.online === false ? "Sem comunicação" : null], ["Última leitura ok", e.ultima_ok ? SGE.dataHora(e.ultima_ok) : null],
      ["Pedidos ok / falhas", e.pedidos_ok !== undefined ? `${SGE.num(e.pedidos_ok, 0)} / ${SGE.num(e.pedidos_falha, 0)}` : null], ["Último erro", e.ultimo_erro]];
  }

  function preencher(corpo, porNome, det) {
    preencherCampos(corpo, porNome);
    if (!det) return;
    const dk = det.demanda_calculada.energia_ativa_importada, dq = det.demanda_calculada.energia_reativa_importada;
    const txt = (id, t) => { const e = corpo.querySelector("#" + id); if (e) e.textContent = t; };
    txt("dem-kw", dk ? SGE.num(dk.valor, 2) : "—");
    txt("dem-kvar", dq ? SGE.num(dq.valor, 2) : "—");
    txt("dem-ini", dk ? `(${SGE.hora(dk.inicio)})` : "");
    const f = PREENCHER[abaAtual];
    if (f) f(corpo, porNome, det);
  }

  async function atualizar(dlg) {
    try {
      const [r, det] = await Promise.all([SGE.get(`/api/dispositivos/${atualId}/atual`), SGE.get(`/api/dispositivos/${atualId}/detalhe`)]);
      const porNome = Object.fromEntries(r.valores.map(v => [v.grandeza, v]));
      dlg.querySelector(".pme-titulo").textContent = `${det.nome} · ${det.modelo}${det.local ? " · " + det.local : ""}`;
      const e = det.estado || {};
      const ativos = (det.regras_alarme || []).filter(x => x.ativas.length);
      const alarmes = ativos.length
        ? `<span class="med-alarme" title="${esc(ativos.map(x => x.descricao).join(" · "))}">${SGE.iconeAtencao(16)} ${ativos.length} alarme${ativos.length > 1 ? "s" : ""} ativo${ativos.length > 1 ? "s" : ""}</span>` : "";
      dlg.querySelector(".pme-estado").innerHTML = `${SGE.selo(e.online)} <span>última leitura ok: ${SGE.dataHora(e.ultima_ok)}</span> ${alarmes}`;
      dlg.querySelector(".pme-hora").textContent = `Hora do servidor: ${SGE.dataHora(det.hora_servidor)}`;
      dlg.classList.toggle("offline", e.online === false);
      preencher(dlg.querySelector(".pme-corpo"), porNome, det);
    } catch (err) { console.error(err); }
  }

  function mostrarAba(dlg, aba) {
    abaAtual = aba;
    clearTimeout(timerDE);
    destruirGraficos();
    dlg.querySelectorAll(".pme-abas button").forEach(b => b.classList.toggle("ativa", b.dataset.aba === aba));
    const corpo = dlg.querySelector(".pme-corpo");
    corpo.innerHTML = "";
    corpo.appendChild(CONSTRUTORES[aba]());
    atualizar(dlg);
  }

  function garantirDialogo() {
    let dlg = document.getElementById("pme-medidor");
    if (dlg) return dlg;
    dlg = document.createElement("dialog");
    dlg.id = "pme-medidor"; dlg.className = "pme";
    dlg.innerHTML = `<div class="pme-cabecalho"><h2 class="pme-titulo">—</h2><div class="pme-estado"></div>
        <button class="pme-exportar" title="Exportar dados deste equipamento para Excel">Exportar</button>
        <button class="pme-fechar" aria-label="Fechar">✕</button></div>
      <nav class="pme-abas">${ABAS.map(([id, nome]) => `<button data-aba="${id}">${nome}</button>`).join("")}</nav>
      <div class="pme-corpo"></div><div class="pme-hora"></div>`;
    document.body.appendChild(dlg);
    dlg.querySelector(".pme-fechar").onclick = () => dlg.close();
    dlg.querySelector(".pme-exportar").onclick = () => EXP.abrir(atualId, dlg.querySelector(".pme-titulo").textContent.split(" · ")[0]);
    dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener("close", () => { clearInterval(timer); clearTimeout(timerDE); destruirGraficos(); });
    dlg.querySelectorAll(".pme-abas button").forEach(b => b.onclick = () => mostrarAba(dlg, b.dataset.aba));
    return dlg;
  }

  function abrir(dispositivoId, aba = "vg") {
    const dlg = garantirDialogo();
    if (atualId !== dispositivoId) { escalaP = 0; Object.keys(fasorAnterior).forEach(k => delete fasorAnterior[k]); estadoDE.data = null; }
    atualId = dispositivoId;
    clearInterval(timer);
    if (!dlg.open) dlg.showModal();
    mostrarAba(dlg, CONSTRUTORES[aba] ? aba : "vg");
    timer = setInterval(() => dlg.open && atualizar(dlg), 2000);
  }

  return { abrir, util: { s, caixa, rotulo, linha, seta, setaH, fmt, preencherCampos, formulario, paresComunicacao, CASAS } };
})();
