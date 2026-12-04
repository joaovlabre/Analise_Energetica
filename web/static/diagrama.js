// Diagrama unifilar em SVG (montado a partir da configuração do diagrama) com valores ao vivo.
const NS = "http://www.w3.org/2000/svg";

function el(tag, attrs = {}, filhos = []) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) e.setAttribute(k, v);
  for (const f of [].concat(filhos)) if (f) e.appendChild(typeof f === "string" ? document.createTextNode(f) : f);
  return e;
}
const texto = (x, y, t, attrs = {}) => el("text", { x, y, ...attrs }, [t]);
const kv = v => (v === null || v === undefined) ? null : Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 3 });

// Conversão só para exibição (o banco guarda a unidade nativa do mapa)
const FATOR_EXIBICAO = { "kW>W": 1000, "W>kW": 0.001, "kWh>Wh": 1000, "kvar>var": 1000, "kVA>VA": 1000 };
function converter(valor, de, para) {
  if (!para || de === para) return { valor, unidade: de };
  const f = FATOR_EXIBICAO[`${de}>${para}`];
  return f ? { valor: valor === null ? null : valor * f, unidade: para } : { valor, unidade: de };
}

// ---------------------------------------------------------------- ícones dos medidores
// Desenhos próprios, inspirados no formato dos aparelhos (sem logotipos de fabricante).
const ICONES = {
  // Schneider GoLogic EM3261: caixa quadrada cinza-clara, 3 LEDs (L1 L2 L3), visor LCD largo e 4 botões redondos.
  schneider_em3261(g) {
    g.appendChild(el("rect", { x: 0, y: 0, width: 110, height: 104, rx: 8, fill: "#e6e8ea", stroke: "#a9b0b5", "stroke-width": 1.5 }));
    g.appendChild(el("rect", { x: 4, y: 4, width: 102, height: 96, rx: 6, fill: "none", stroke: "#f7f8f9", "stroke-width": 1 }));
    g.appendChild(texto(9, 15, "EM3261", { "font-size": 7, fill: "#5f676d", "font-weight": 600 }));
    [30, 55, 80].forEach((x, i) => {
      g.appendChild(el("circle", { cx: x, cy: 25, r: 2.6, fill: "#3dbb5c", class: "led" }));
      g.appendChild(texto(x + 5, 27.5, `L${i + 1}`, { "font-size": 5.5, fill: "#7a8288" }));
    });
    g.appendChild(el("rect", { x: 10, y: 34, width: 90, height: 34, rx: 2, fill: "#c4d6e2", stroke: "#7d8f99", "stroke-width": 1.2 }));
    [41, 50, 59].forEach((y, i) => g.appendChild(el("rect", { x: 16, y, width: [60, 70, 48][i], height: 3, fill: "#5d7180", opacity: 0.75 })));
    [32, 48, 64, 80].forEach(x => g.appendChild(el("circle", { cx: x, cy: 84, r: 5.5, fill: "#f3f4f5", stroke: "#8e979d", "stroke-width": 1 })));
    return { largura: 110, altura: 104 };
  },
  // WEG MMW02: caixa preta, frente cinza-azulada, visor LCD azul, teclado em losango e teclas PROG / CLEAR.
  weg_mmw02(g) {
    g.appendChild(el("rect", { x: 0, y: 0, width: 104, height: 104, rx: 5, fill: "#1e2124", stroke: "#000", "stroke-width": 1 }));
    g.appendChild(el("rect", { x: 7, y: 7, width: 90, height: 90, rx: 3, fill: "#c9ced6", stroke: "#8f98a3", "stroke-width": 1 }));
    g.appendChild(texto(91, 18, "MMW02", { "font-size": 7.5, "font-style": "italic", "text-anchor": "end", fill: "#2b3440" }));
    g.appendChild(el("rect", { x: 15, y: 23, width: 74, height: 32, rx: 2, fill: "#1f62c6", stroke: "#123f86", "stroke-width": 1.2 }));
    [30, 38, 46].forEach((y, i) => g.appendChild(el("rect", { x: 20, y, width: [44, 52, 36][i], height: 2.4, fill: "#dfe9fb", opacity: 0.85 })));
    g.appendChild(texto(52, 61, "ELECTRICAL POWER METER", { "font-size": 3.6, "text-anchor": "middle", fill: "#3b4552" }));
    const cx = 32, cy = 78;
    g.appendChild(el("rect", { x: cx - 11, y: cy - 11, width: 22, height: 22, transform: `rotate(45 ${cx} ${cy})`, fill: "#2b6fd6", stroke: "#164a99" }));
    g.appendChild(el("circle", { cx, cy, r: 3, fill: "#dfe9fb" }));
    g.appendChild(el("rect", { x: 54, y: 72, width: 14, height: 11, rx: 1.5, fill: "#2b6fd6" }));
    g.appendChild(el("rect", { x: 71, y: 72, width: 14, height: 11, rx: 1.5, fill: "#2b6fd6" }));
    g.appendChild(texto(61, 79, "PROG", { "font-size": 3.6, "text-anchor": "middle", fill: "#fff" }));
    g.appendChild(texto(78, 79, "CLEAR", { "font-size": 3.6, "text-anchor": "middle", fill: "#fff" }));
    return { largura: 104, altura: 104 };
  },
  // Schneider EasyLogic APF (módulo de parede): gabinete alto claro, IHM touch de 4,3" no topo,
  // LEDs de estado verde (operação) e vermelho (falha) como no manual, e grade de ventilação.
  schneider_apf(g) {
    g.appendChild(el("rect", { x: 0, y: 0, width: 84, height: 116, rx: 4, fill: "#f1f3f4", stroke: "#9aa3a8", "stroke-width": 1.5 }));
    g.appendChild(el("rect", { x: 0, y: 0, width: 84, height: 9, rx: 4, fill: "#3a4045" }));
    g.appendChild(el("rect", { x: 0, y: 5, width: 84, height: 4, fill: "#3a4045" }));
    g.appendChild(texto(8, 21, "APF", { "font-size": 7, fill: "#5f676d", "font-weight": 600 }));
    // IHM touch 4,3" com mini-gráfico de barras (harmônicos)
    g.appendChild(el("rect", { x: 14, y: 26, width: 56, height: 34, rx: 2, fill: "#2a2f33", stroke: "#1b1f22" }));
    g.appendChild(el("rect", { x: 17, y: 29, width: 50, height: 28, rx: 1, fill: "#e8f3ec" }));
    [[21, 14], [27, 9], [33, 6], [39, 4], [45, 3], [51, 2.5], [57, 2]].forEach(([x, h]) =>
      g.appendChild(el("rect", { x, y: 54 - h, width: 4, height: h, fill: "#00A651" })));
    g.appendChild(el("line", { x1: 19, y1: 54.5, x2: 65, y2: 54.5, stroke: "#5f676d", "stroke-width": 0.6 }));
    // LEDs de estado
    g.appendChild(el("circle", { cx: 34, cy: 69, r: 2.6, fill: "#3dbb5c", class: "led" }));
    g.appendChild(el("circle", { cx: 50, cy: 69, r: 2.6, fill: "#c7cdd1" }));
    // grade de ventilação
    for (let i = 0; i < 6; i++) g.appendChild(el("rect", { x: 14, y: 80 + i * 5.5, width: 56, height: 2.2, rx: 1, fill: "#b9c1c6" }));
    return { largura: 84, altura: 116 };
  },
  // Schneider PowerLogic / VarPlus Logic VL12 (controlador de FP, 144 x 144 mm): moldura quadrada cinza-grafite,
  // painel frontal mais escuro, indicador verde de comunicação no canto, visor LCD e teclas ESC, setas em losango e OK.
  schneider_vpl12(g) {
    g.appendChild(el("rect", { x: 0, y: 0, width: 104, height: 104, rx: 6, fill: "#4a4f54", stroke: "#2c3034", "stroke-width": 1.5 }));
    g.appendChild(el("rect", { x: 8, y: 8, width: 88, height: 88, rx: 3, fill: "#33373b", stroke: "#25292c", "stroke-width": 1 }));
    g.appendChild(texto(15, 21, "PFC", { "font-size": 6, fill: "#c9cdd1", "font-weight": 600 }));
    // indicador de comunicação (setas em quadrado verde)
    g.appendChild(el("rect", { x: 75, y: 13, width: 14, height: 11, rx: 2, fill: "#00A651", class: "led" }));
    g.appendChild(el("path", { d: "M 78 17 L 86 17 M 84 15 L 86 17 L 84 19 M 86 21 L 78 21 M 80 19 L 78 21 L 80 23", stroke: "#fff", "stroke-width": 1, fill: "none" }));
    g.appendChild(texto(22, 38, "VL12", { "font-size": 5.5, fill: "#c9cdd1" }));
    // visor LCD: FP e barra de estágios
    g.appendChild(el("rect", { x: 22, y: 41, width: 60, height: 22, rx: 1.5, fill: "#9fb3a3", stroke: "#1b1e21", "stroke-width": 1.2 }));
    g.appendChild(texto(27, 53, "0.92", { "font-size": 8, fill: "#24302a", "font-weight": 600 }));
    for (let k = 0; k < 12; k++) g.appendChild(el("rect", { x: 26 + k * 4.4, y: 57, width: 3, height: 3, fill: "#24302a", opacity: k < 7 ? 0.85 : 0.25 }));
    // teclado: ESC, setas em losango e OK
    const cx = 52, cy = 80;
    g.appendChild(el("path", { d: `M ${cx} ${cy - 9} L ${cx + 6} ${cy - 3} L ${cx - 6} ${cy - 3} Z`, fill: "#1f2225" }));
    g.appendChild(el("path", { d: `M ${cx} ${cy + 9} L ${cx + 6} ${cy + 3} L ${cx - 6} ${cy + 3} Z`, fill: "#1f2225" }));
    g.appendChild(el("path", { d: `M ${cx - 16} ${cy} L ${cx - 9} ${cy - 6} L ${cx - 9} ${cy + 6} Z`, fill: "#1f2225" }));
    g.appendChild(el("path", { d: `M ${cx + 16} ${cy} L ${cx + 9} ${cy - 6} L ${cx + 9} ${cy + 6} Z`, fill: "#1f2225" }));
    g.appendChild(texto(cx - 30, cy - 5, "ESC", { "font-size": 4, fill: "#c9cdd1" }));
    g.appendChild(texto(cx + 22, cy - 5, "OK", { "font-size": 4, fill: "#c9cdd1" }));
    return { largura: 104, altura: 104 };
  },
  // WAGO 2857-570/024-005: módulo estreito de trilho DIN (sem display), cinza-claro, bornes de tensão/corrente
  // em cima e embaixo, LEDs de estado na frente e dois RJ-45 (RS-485 IN/OUT).
  // WAGO 2857-570 (módulo de trilho DIN sem display): carcaça cinza-clara escalonada, régua de bornes
  // dos TCs (S1/S2 de IL1..ILN) no topo, janela frontal com 5 LEDs quadrados, porta Config e tampa µSD
  // redonda; embaixo bornes de alimentação (vermelho 24 V / azul GND), DO e tensões L1 L2 L3 N.
  wago_2857(g) {
    const corpo = { fill: "#e3e5e6", stroke: "#a3abb0", "stroke-width": 1.2 };
    const miudo = (x, y, t, extra = {}) => g.appendChild(texto(x, y, t, { "font-size": 3.6, fill: "#4f575c", "text-anchor": "middle", ...extra }));
    // degraus superior e inferior (perfil DIN) e corpo central
    g.appendChild(el("rect", { x: 9, y: 0, width: 70, height: 30, rx: 3, ...corpo }));
    g.appendChild(el("rect", { x: 5, y: 76, width: 78, height: 28, rx: 3, ...corpo }));
    g.appendChild(el("rect", { x: 0, y: 26, width: 88, height: 54, rx: 4, ...corpo }));
    // régua de bornes dos TCs: 8 bornes S1/S2, pares alternando claro/escuro
    g.appendChild(el("rect", { x: 25, y: 2, width: 40, height: 18, rx: 1, fill: "#7e868b" }));
    for (let i = 0; i < 8; i++) {
      const claro = Math.floor(i / 2) % 2 === 0;
      g.appendChild(el("rect", { x: 25.5 + i * 4.9, y: 2.5, width: 4.4, height: 17, fill: claro ? "#d6d9db" : "#8f979c" }));
      g.appendChild(el("circle", { cx: 27.7 + i * 4.9, cy: 7.5, r: 1.2, fill: claro ? "#9aa1a6" : "#4c5357" }));
      g.appendChild(el("rect", { x: 26.3 + i * 4.9, y: 12, width: 2.8, height: 5, rx: 0.5, fill: "#f4f5f6" }));
    }
    miudo(16, 12, "EXT"); miudo(72, 12, "EXT");
    miudo(14, 27, "IN"); miudo(30, 27, "IL1"); miudo(40, 27, "IL2"); miudo(50, 27, "IL3"); miudo(60, 27, "ILN"); miudo(74, 27, "OUT");
    // janela frontal: LEDs, identificação, porta Config e tampa do µSD
    g.appendChild(el("rect", { x: 8, y: 33, width: 72, height: 41, rx: 2, fill: "#eef0f1", stroke: "#b5bcc0", "stroke-width": 1 }));
    [["µSD", "#9aa1a6"], ["TxD", "#ffcc33"], ["DO", "#9aa1a6"], ["ERR", "#9aa1a6"], ["PWR", "#3dbb5c"]].forEach(([rot, cor], i) => {
      const x = 38 + i * 9;
      miudo(x, 39, rot, { "font-size": 2.8 });
      g.appendChild(el("rect", { x: x - 2.5, y: 40.5, width: 5, height: 4, rx: 0.6, fill: "#3a4045" }));
      g.appendChild(el("rect", { x: x - 1.3, y: 41.5, width: 2.6, height: 2, fill: cor, class: cor === "#9aa1a6" ? null : "led" }));
    });
    g.appendChild(texto(12, 52, "3~ POWER MEASUREMENT", { "font-size": 4, fill: "#3a4045", "font-weight": 600 }));
    g.appendChild(texto(12, 57.5, "5 A · Modbus RTU", { "font-size": 3.6, fill: "#5f676d" }));
    miudo(20, 63.5, "Config", { "font-size": 3 });
    g.appendChild(el("rect", { x: 12, y: 65, width: 16, height: 6, rx: 0.8, fill: "#2f3538" }));
    [0, 1, 2, 3].forEach(i => g.appendChild(el("rect", { x: 14.5 + i * 3, y: 67.5, width: 1.4, height: 1.2, fill: "#c9ced2" })));
    g.appendChild(el("circle", { cx: 68, cy: 63, r: 8, fill: "#f6f7f8", stroke: "#c3c9cc", "stroke-width": 1 }));
    g.appendChild(el("rect", { x: 62, y: 62, width: 12, height: 2, rx: 0.6, fill: "#2f3538" }));
    miudo(68, 54, "µSD", { "font-size": 2.8 });
    // bornes inferiores: alimentação, saída digital e tensões
    miudo(19, 82, "POWER", { "font-size": 3 }); miudo(39, 82, "DO", { "font-size": 3 });
    ["L1", "L2", "L3", "N"].forEach((r, i) => miudo(55 + i * 8.5, 82, r, { "font-size": 3 }));
    const borne = (x, cor) => {
      g.appendChild(el("rect", { x, y: 84, width: 7.6, height: 17, fill: cor }));
      g.appendChild(el("circle", { cx: x + 3.8, cy: 87, r: 1.1, fill: "#d6d9db" }));
      g.appendChild(el("rect", { x: x + 1.2, y: 90, width: 5.2, height: 6, rx: 0.8, fill: "#f4f5f6" }));
    };
    borne(11, "#c0392b"); borne(19, "#2f7fd0"); borne(32, "#8f979c"); borne(40, "#8f979c");
    [0, 1, 2, 3].forEach(i => borne(51 + i * 8.5, "#8f979c"));
    return { largura: 88, altura: 104 };
  },
  generico(g) {
    g.appendChild(el("rect", { x: 0, y: 0, width: 90, height: 90, rx: 6, fill: "#eceff1", stroke: "#90a4ae" }));
    g.appendChild(el("rect", { x: 10, y: 14, width: 70, height: 30, rx: 2, fill: "#cfd8dc" }));
    [22, 30].forEach(y => g.appendChild(el("rect", { x: 16, y, width: 50, height: 3, fill: "#78909c" })));
    return { largura: 90, altura: 90 };
  },
};

// ---------------------------------------------------------------- desenho do unifilar
function desenharUnifilar(svg, d) {
  const n = d.transformadores.length;
  const passo = 260, x0 = 210, yBarra = 120, extraFiltro = 330, xFiltro = 250;
  // trafo com filtro ativo e/ou banco de capacitores ganha uma coluna a mais à direita para cada derivação
  const passoCcm = 250;  // distância entre as saídas de CCM de um mesmo trafo
  // largura ocupada pelos CCMs além da coluna do trafo (o último CCM tem medidor + caixa de valor à direita)
  const larguraCcmsDe = t => ((t.ccms || []).length ? (t.ccms.length - 1) * passoCcm + 110 : 0);
  const extra = t => (t.filtro ? extraFiltro : 0) + (t.banco_capacitores ? extraFiltro : 0)
    + larguraCcmsDe(t);
  // barra quebrada em `niveis` linhas: divide os trafos pela largura acumulada (linhas de largura parecida)
  const largurasT = d.transformadores.map(t => passo + extra(t));
  const totalLarg = largurasT.reduce((a, b) => a + b, 0);
  const niveis = Math.max(1, Math.min(d.niveis || 1, n || 1));
  const linhaDe = [];
  let acum = 0;
  largurasT.forEach((w, i) => {
    const restantes = n - i;
    let lin = Math.min(niveis - 1, Math.floor((acum + w / 2) / (totalLarg / niveis)));
    lin = Math.max(lin, niveis - restantes);  // garante ao menos um trafo por linha
    linhaDe.push(Math.max(lin, i ? linhaDe[i - 1] : 0));
    acum += w;
  });
  const xs = [];
  const fimLinha = Array(niveis).fill(x0);
  d.transformadores.forEach((t, i) => {
    const l = linhaDe[i];
    xs.push(fimLinha[l]);
    fimLinha[l] += largurasT[i];
  });
  const largura = Math.max(...fimLinha) - passo + 230;
  const alturaLinha = d.transformadores.some(t => (t.ccms || []).length) ? 545 : 520;
  const altura = alturaLinha * niveis;
  svg.setAttribute("viewBox", `0 0 ${largura} ${altura}`);
  svg.innerHTML = "";
  const medidores = [];
  const totais = [];  // total do trafo = soma dos medidores dos CCMs (medidor virtual)

  // entrada e barra (uma por linha; a continuação desce pela direita, fora dos equipamentos)
  const xIni = 70, xDir = largura - 30;
  if (d.entrada) {
    svg.appendChild(el("line", { x1: xIni + 30, y1: 30, x2: xIni + 30, y2: yBarra, class: "linha-mt" }));
    svg.appendChild(el("path", { d: `M ${xIni + 24} 44 L ${xIni + 30} 56 L ${xIni + 36} 44`, class: "linha-mt", fill: "none" }));
    svg.appendChild(texto(xIni + 40, 42, d.entrada, { class: "rotulo" }));
  }
  for (let l = 0; l < niveis; l++) {
    const y = yBarra + l * alturaLinha;
    const xsL = xs.filter((_, i) => linhaDe[i] === l);
    const xFim = niveis > 1 ? xDir : Math.max(...xsL) + 90;
    svg.appendChild(el("line", { x1: xIni, y1: y, x2: xFim, y2: y, class: "barra-mt" }));
    const nome = l === 0 ? d.barra.nome : `${d.barra.nome} (continuação)`;
    svg.appendChild(texto(l === 0 && d.entrada ? xIni + 44 : xIni, y - 14, nome, { class: "rotulo forte" }));
    if (l < niveis - 1) {
      // ligação entre as linhas da mesma barra
      svg.appendChild(el("line", { x1: xDir, y1: y, x2: xDir, y2: y + alturaLinha, class: "barra-mt" }));
    }
  }

  d.transformadores.forEach((t, i) => {
    const cx = xs[i];
    const g = el("g", { class: "trafo" });
    // ligação à barra (com ponto de conexão)
    g.appendChild(el("circle", { cx, cy: yBarra, r: 4, class: "no" }));
    g.appendChild(el("line", { x1: cx, y1: yBarra, x2: cx, y2: 180, class: "linha-mt" }));
    // símbolo do transformador: dois enrolamentos
    g.appendChild(el("circle", { cx, cy: 206, r: 26, class: "enrolamento" }));
    g.appendChild(el("circle", { cx, cy: 244, r: 26, class: "enrolamento" }));
    const ccms = t.ccms || [];
    const larguraCcms = larguraCcmsDe(t);  // filtro e banco ficam à direita dos CCMs
    if (ccms.length) {
      // barramento de BT com uma saída por CCM (cada uma com TC e medidor próprios)
      const xFimBt = cx + (ccms.length - 1) * passoCcm;
      g.appendChild(el("line", { x1: cx, y1: 270, x2: cx, y2: 300, class: "linha-bt" }));
      if (ccms.length > 1) g.appendChild(el("line", { x1: cx, y1: 300, x2: xFimBt, y2: 300, class: "linha-bt" }));
      ccms.forEach((c, k) => {
        const xc = cx + k * passoCcm;
        g.appendChild(el("circle", { cx: xc, cy: 300, r: 3.5, class: "no" }));
        g.appendChild(el("line", { x1: xc, y1: 300, x2: xc, y2: 352, class: "linha-bt" }));
        g.appendChild(el("path", { d: `M ${xc - 6} 344 L ${xc} 356 L ${xc + 6} 344`, class: "linha-bt", fill: "none" }));
        const rotCcm = texto(xc + 10, 352, [c.nome, ...(c.inclui || [])].join(" + "), { class: "rotulo forte" });
        if ((c.inclui || []).length) rotCcm.appendChild(el("title", {}, [`O ${c.nome} alimenta ${c.inclui.join(", ")}: a medição do ${c.nome} engloba todos`]));
        g.appendChild(rotCcm);
        if (c.pendencia) {
          const pend = texto(xc + 10, 365, `⚠ ${c.pendencia}`, { class: "rotulo pequeno pendencia" });
          pend.appendChild(el("title", {}, [`Pendência do ${c.nome}: ${c.pendencia}`]));
          g.appendChild(pend);
        }
        g.appendChild(el("circle", { cx: xc, cy: 318, r: 7, class: "tc" }));
        g.appendChild(el("line", { x1: xc - 7, y1: 318, x2: xc - 30, y2: 318, class: "ligacao-medicao" }));
        g.appendChild(el("line", { x1: xc - 30, y1: 318, x2: xc - 30, y2: 372, class: "ligacao-medicao" }));
        medidores.push(equipamento(g, c, xc - 30, 372));
      });
    } else {
      g.appendChild(el("line", { x1: cx, y1: 270, x2: cx, y2: 330, class: "linha-bt" }));
      g.appendChild(el("path", { d: `M ${cx - 6} 322 L ${cx} 334 L ${cx + 6} 322`, class: "linha-bt", fill: "none" }));
    }
    // rótulos
    const xr = cx + 34;
    const volts = v => v === null || v === undefined ? null : (v < 1 ? `${Math.round(v * 1000)}` : kv(v));
    const tp = kv(t.tensao_primaria_kv);
    const sec = t.tensao_secundaria_kv ? `${volts(t.tensao_secundaria_kv)}${t.tensao_secundaria_fn_kv ? "/" + volts(t.tensao_secundaria_fn_kv) : ""} ${t.tensao_secundaria_kv < 1 ? "V" : "kV"}` : null;
    const linhas = [
      [t.nome, "rotulo forte"],
      [t.area || "", "rotulo area"],
      [t.potencia_kva ? `${kv(t.potencia_kva)} kVA` : "potência a definir", t.potencia_kva ? "rotulo" : "rotulo indefinido"],
      [`${tp ? tp + " kV" : "?"} / ${sec ?? "?"}`, sec ? "rotulo" : "rotulo indefinido"],
      [[t.ligacao, t.impedancia_pct ? `Z ${kv(t.impedancia_pct)}%` : null].filter(Boolean).join(" · "), "rotulo pequeno"],
      [t.corrente_nominal_primaria_a ? `In ${kv(t.corrente_nominal_primaria_a)} A (13,8 kV)` : "", "rotulo pequeno"],
    ];
    linhas.forEach(([txt, cls], i) => txt && g.appendChild(texto(xr, 196 + i * 15, txt, { class: cls })));
    if (sec && !ccms.length) g.appendChild(texto(cx + 10, 318, sec, { class: "rotulo pequeno" }));
    if (ccms.length) {
      const tTotal = texto(cx + 48, 322, "Total: —", { class: "rotulo forte total-trafo" });
      tTotal.appendChild(el("title", {}, [`Soma de ${ccms.map(c => c.nome).join(" + ")} (${SGE.rotulo(ccms[0].grandeza)})`]));
      g.appendChild(tTotal);
      let tRef = null;
      if (t.referencia_total) {
        // outro aparelho que mede o trafo inteiro: a diferença é o consumo não medido pelos CCMs (nunca escondido)
        tRef = texto(cx + 48, 336, "—", { class: "rotulo pequeno referencia-total" });
        tRef.appendChild(el("title", {}, [""]));
        g.appendChild(tRef);
      }
      totais.push({ t, texto: tTotal, ccms, ref: t.referencia_total, textoRef: tRef });
    }

    if (t.medidor) {
      // TC no secundário e ligação tracejada até o medidor
      g.appendChild(el("circle", { cx, cy: 292, r: 7, class: "tc" }));
      g.appendChild(el("line", { x1: cx - 7, y1: 292, x2: cx - 30, y2: 292, class: "ligacao-medicao" }));
      g.appendChild(el("line", { x1: cx - 30, y1: 292, x2: cx - 30, y2: 360, class: "ligacao-medicao" }));
      if (t.medidor.pendencia) {
        const pend = texto(cx + 10, 345, `⚠ ${t.medidor.pendencia}`, { class: "rotulo pequeno pendencia" });
        pend.appendChild(el("title", {}, [`Pendência do medidor do ${t.nome}: ${t.medidor.pendencia}`]));
        g.appendChild(pend);
      }
      medidores.push(equipamento(g, t.medidor, cx - 30, 360));
    }
    if (t.filtro) {
      // filtro ativo em derivação no secundário (abaixo do TC), numa coluna à direita
      const xf = cx + xFiltro + larguraCcms;
      g.appendChild(el("circle", { cx, cy: 308, r: 3.5, class: "no" }));
      g.appendChild(el("line", { x1: cx, y1: 308, x2: xf, y2: 308, class: "linha-bt" }));
      g.appendChild(el("line", { x1: xf, y1: 308, x2: xf, y2: 352, class: "linha-bt" }));
      if (t.filtro.tc_do_medidor && t.medidor) {
        // mesmo TC do medidor: secundário em série no medidor e no filtro
        const xm = xf + 22;
        const lig = el("path", { d: `M ${cx + 7} 292 L ${xm} 292 L ${xm} 347`, class: "ligacao-medicao", fill: "none" });
        lig.appendChild(el("title", {}, [`TC compartilhado: ${t.medidor.dispositivo} e ${t.filtro.dispositivo}`]));
        g.appendChild(lig);
        g.appendChild(texto(cx + 40, 286, "TC compartilhado", { class: "rotulo pequeno" }));
        g.appendChild(texto(xm + 8, 330, "Filtro ativo", { class: "rotulo pequeno" }));
      } else {
        g.appendChild(texto(xf + 8, 300, "Filtro ativo", { class: "rotulo pequeno" }));
      }
      medidores.push(equipamento(g, t.filtro, xf, 352, "filtro"));
    }
    if (t.banco_capacitores) {
      // banco de capacitores em derivação no secundário; o controlador de FP mede a corrente de uma fase (TC próprio)
      const b = t.banco_capacitores;
      const xb = cx + xFiltro + larguraCcms + (t.filtro ? extraFiltro : 0);
      // com medidor geral ou CCMs, o TC do controlador e a derivação ficam acima (o barramento dos CCMs está em 300)
      const yTc = (t.medidor || ccms.length) ? 280 : 292;
      // com CCMs, o banco deriva do próprio barramento de BT (prolongado até ele)
      const yDer = ccms.length ? 300 : 304;
      if (!ccms.length) g.appendChild(el("circle", { cx, cy: yDer, r: 3.5, class: "no" }));
      g.appendChild(el("line", { x1: cx, y1: yDer, x2: xb, y2: yDer, class: "linha-bt" }));
      g.appendChild(el("line", { x1: xb, y1: yDer, x2: xb, y2: 326, class: "linha-bt" }));
      const pot = b.potencia_kvar ? `${kv(b.potencia_kvar)} kvar` : "potência a definir";
      g.appendChild(texto(xb + 20, 326, "Banco de capacitores", { class: "rotulo pequeno" }));
      g.appendChild(texto(xb + 20, 339, [pot, b.estagios ? `${b.estagios} estágios` : null].filter(Boolean).join(" · "),
        { class: b.potencia_kvar ? "rotulo pequeno" : "rotulo pequeno indefinido" }));
      // TC do controlador na fase indicada e ligação tracejada até ele
      const xm = xb - 70;
      g.appendChild(el("circle", { cx, cy: yTc, r: 7, class: "tc" }));
      const lig = el("path", { d: `M ${cx + 7} ${yTc} L ${xm} ${yTc} L ${xm} 347`, class: "ligacao-medicao", fill: "none" });
      lig.appendChild(el("title", {}, [`TC na fase ${b.fase_tc}: corrente medida pelo ${b.dispositivo}`]));
      g.appendChild(lig);
      if (ccms.length) g.appendChild(texto(cx - 12, yTc + 4, `TC fase ${b.fase_tc}`, { class: "rotulo pequeno", "text-anchor": "end" }));
      else g.appendChild(texto(cx + 14, yTc - 6, `TC fase ${b.fase_tc}`, { class: "rotulo pequeno" }));
      medidores.push(equipamento(g, b, xm, 352, "banco_capacitores"));
    }
    if (linhaDe[i]) g.setAttribute("transform", `translate(0 ${linhaDe[i] * alturaLinha})`);
    svg.appendChild(g);
  });
  medidores.totais = totais;
  return medidores;
}

// Total do trafo = soma da grandeza dos medidores dos CCMs. Só soma com todos comunicando e com qualidade ok:
// parcial é mostrado como "incompleto", nunca como total.
function atualizarTotais(totais, vivo) {
  for (const { texto: tx, ccms, ref, textoRef } of totais || []) {
    let soma = 0, unidade = "", faltam = [];
    for (const c of ccms) {
      const est = vivo[String(c.dispositivo_id)];
      const lido = est && est.online !== false && est.valores[c.grandeza];
      if (!lido || lido.qualidade !== "ok") { faltam.push(c.nome); continue; }  // offline/desativado/antigo não entra
      soma += lido.valor; unidade = lido.unidade || unidade;
    }
    // texto curto (cabe entre os CCMs); a composição fica na dica (title)
    tx.firstChild.nodeValue = faltam.length ? "Total: incompleto" : `Total: ${SGE.num(soma, 1)} ${unidade}`;
    tx.lastChild.textContent = `Total do trafo = ${ccms.map(c => c.nome).join(" + ")}` + (faltam.length ? ` · sem leitura: ${faltam.join(", ")}` : "");
    tx.classList.toggle("indefinido", faltam.length > 0);
    if (ref && textoRef) {
      const est = vivo[String(ref.dispositivo_id)];
      const lido = est && est.online !== false && est.valores[ref.grandeza];
      const nome = ref.rotulo || ref.dispositivo;
      if (!lido || lido.qualidade !== "ok") {
        textoRef.firstChild.nodeValue = `${nome}: sem leitura`;
        textoRef.lastChild.textContent = `${ref.dispositivo} mede o trafo inteiro; sem leitura agora`;
      } else if (faltam.length) {
        textoRef.firstChild.nodeValue = `${nome}: ${SGE.num(lido.valor, 1)} ${lido.unidade}`;
        textoRef.lastChild.textContent = `${ref.dispositivo} mede o trafo inteiro. Soma dos CCMs incompleta: diferença não calculada`;
      } else {
        const dif = lido.valor - soma;
        const pct = lido.valor ? dif / lido.valor * 100 : 0;
        textoRef.firstChild.nodeValue = `${nome}: ${SGE.num(lido.valor, 1)} ${lido.unidade} · não medido ${SGE.num(dif, 1)} (${SGE.num(pct, 0)} %)`;
        textoRef.lastChild.textContent = `${ref.dispositivo} mede o trafo inteiro. Diferença para a soma dos CCMs = carga não medida + `
          + `erro do controlador (1 TC, carga suposta simétrica)`;
      }
    }
  }
}

// Ícone clicável de um equipamento (medidor ou filtro), centrado em xCentro, com o valor ao lado.
function equipamento(g, m, xCentro, ym, papel = "medidor") {
  const gm = el("g", { class: "medidor sem-dados" });
  const corpo = el("g");
  const tam = (ICONES[m.icone] || ICONES.generico)(corpo);
  gm.setAttribute("transform", `translate(${xCentro - tam.largura / 2} ${ym})`);
  gm.appendChild(el("rect", { x: -5, y: -5, width: tam.largura + 10, height: tam.altura + 10, rx: 10, class: "moldura" }));
  gm.appendChild(corpo);
  gm.appendChild(texto(tam.largura / 2, tam.altura + 20, m.dispositivo, { class: "rotulo pequeno", "text-anchor": "middle" }));
  gm.appendChild(el("text", { x: tam.largura / 2, y: tam.altura + 34, class: "estado", "text-anchor": "middle" }, [""]));
  const dica = el("title", {}, [m.dispositivo]);
  gm.appendChild(dica);
  const lateral = el("g", { transform: `translate(${tam.largura + 12} ${tam.altura / 2 - 26})` });
  lateral.appendChild(el("rect", { x: 0, y: 0, width: 126, height: 52, rx: 6, class: "caixa-valor" }));
  const celulas = [];
  if (m.fases && m.fases.length) {
    // tabela compacta no mesmo espaço: cabeçalho A/B/C e uma linha por grandeza
    const colunas = [56, 83, 110];
    ["A", "B", "C"].forEach((f, i) => lateral.appendChild(texto(colunas[i], 12, f, { class: "rotulo mini", "text-anchor": "middle" })));
    const passoLinha = 36 / m.fases.length;
    m.fases.forEach((linha, j) => {
      const y = 16 + passoLinha * (j + 0.5) + 4;
      lateral.appendChild(texto(7, y, linha.rotulo, { class: "rotulo mini" }));
      linha.grandezas.forEach((gr, i) => {
        const t = el("text", { x: colunas[i], y, class: "valor-fase", "text-anchor": "middle" }, ["—"]);
        lateral.appendChild(t);
        celulas.push({ grandeza: gr, casas: linha.casas, rotulo: linha.rotulo, fase: "ABC"[i], t });
      });
    });
  } else {
    lateral.appendChild(texto(10, 16, SGE.rotulo(m.grandeza), { class: "rotulo pequeno" }));
    lateral.appendChild(el("text", { x: 10, y: 40, class: "valor-lateral" }, ["—"]));
  }
  gm.appendChild(lateral);
  // triângulo de atenção no canto superior direito do ícone (visível com alarme ativo: classe com-alarme)
  const A = SGE.ATENCAO, tamAt = 26;
  const atencao = el("g", { class: "atencao", transform: `translate(${tam.largura - tamAt / 2} ${-tamAt / 2 - 4}) scale(${tamAt / 24})` });
  atencao.appendChild(el("path", { d: A.triangulo, fill: "#FFD400", stroke: "#000", "stroke-width": 1.6, "stroke-linejoin": "round" }));
  atencao.appendChild(el("rect", { ...A.barra, fill: "#000" }));
  atencao.appendChild(el("circle", { ...A.ponto, fill: "#000" }));
  const tituloAtencao = el("title", {}, ["Alarme ativo"]);
  atencao.appendChild(tituloAtencao);
  gm.appendChild(atencao);
  gm.setAttribute("tabindex", "0");
  gm.setAttribute("role", "button");
  gm.addEventListener("click", () => abrirDetalhe(m, papel));
  gm.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); abrirDetalhe(m, papel); } });
  g.appendChild(gm);
  return { m, gm, lateral, dica, celulas, tituloAtencao };
}

// Mostra o triângulo de atenção quando o dispositivo tem alarme ativo; devolve o texto dos alarmes para a dica.
function atualizarAtencao(gm, tituloAtencao, est) {
  const alarmes = (est && est.alarmes) || [];
  gm.classList.toggle("com-alarme", alarmes.length > 0);
  const linhas = alarmes.map(a => `⚠ ${a.descricao} · ${SGE.rotulo(a.grandeza)} (desde ${SGE.dataHora(a.desde)})`);
  tituloAtencao.textContent = linhas.length ? `${linhas.length} alarme(s) ativo(s)\n${linhas.join("\n")}` : "";
  return linhas.length ? "\n" + linhas.join("\n") : "";
}

// grandezas que o diagrama pede ao vivo para um equipamento
const grandezasDe = m => (m.fases && m.fases.length) ? m.fases.flatMap(l => l.grandezas) : [m.grandeza];

function atualizarMedidores(medidores, vivo) {
  for (const { m, gm, lateral, dica, celulas, tituloAtencao } of medidores) {
    const est = vivo[String(m.dispositivo_id)];
    const online = est ? est.online : null;
    gm.classList.toggle("online", online === true);
    gm.classList.toggle("offline", online === false);
    gm.classList.toggle("sem-dados", online === null || online === undefined);
    const textoAlarmes = atualizarAtencao(gm, tituloAtencao, est);
    if (celulas.length) { atualizarTabelaFases(m, gm, celulas, dica, est, online, textoAlarmes); continue; }
    const lido = est && est.valores[m.grandeza];
    const ruim = lido && lido.qualidade !== "ok";
    gm.classList.toggle("qualidade-ruim", !!ruim);
    let txt = "—", unid = "";
    if (lido && online !== false) {
      const c = converter(lido.valor, lido.unidade, m.unidade_exibicao);
      txt = SGE.num(c.valor, c.unidade === "W" ? 0 : 2);
      unid = c.unidade;
    }
    const estado = online === false ? ((est && est.situacao) || "sem comunicação") : (ruim ? `qualidade: ${lido.qualidade}` : (lido ? SGE.dataHora(lido.ts).split(" ")[1] || "" : "sem leitura"));
    gm.querySelector(".estado").textContent = estado;
    lateral.querySelector(".valor-lateral").textContent = `${txt} ${unid}`.trim();
    dica.textContent = `${m.dispositivo} · ${SGE.rotulo(m.grandeza)}: ${txt} ${unid}` + (lido ? ` · lido em ${SGE.dataHora(lido.ts)}` : "") + textoAlarmes + "\nClique para abrir a tela do equipamento";
  }
}

function atualizarTabelaFases(m, gm, celulas, dica, est, online, textoAlarmes = "") {
  let maisRecente = null, algumRuim = false;
  const linhasDica = [];
  for (const c of celulas) {
    const lido = est && est.valores[c.grandeza];
    const ruim = !!lido && lido.qualidade !== "ok";
    algumRuim = algumRuim || ruim;
    const txt = (lido && online !== false) ? SGE.num(lido.valor, c.casas) : "—";
    c.t.textContent = txt;
    c.t.classList.toggle("ruim", ruim);
    if (lido && (!maisRecente || lido.ts > maisRecente)) maisRecente = lido.ts;
    linhasDica.push(`${c.rotulo} ${c.fase}: ${txt}${lido && lido.unidade ? " " + lido.unidade : ""}`);
  }
  gm.classList.toggle("qualidade-ruim", algumRuim);
  gm.querySelector(".estado").textContent = online === false ? ((est && est.situacao) || "sem comunicação")
    : (algumRuim ? "qualidade: verificar" : (maisRecente ? SGE.dataHora(maisRecente).split(" ")[1] || "" : "sem leitura"));
  dica.textContent = `${m.dispositivo}\n${linhasDica.join("\n")}` + (maisRecente ? `\nlido em ${SGE.dataHora(maisRecente)}` : "") + textoAlarmes + "\nClique para abrir a tela do equipamento";
}

// ---------------------------------------------------------------- telas do medidor (medidor.js) e do filtro (filtro.js)
function abrirDetalhe(m, papel) {
  if (!m.dispositivo_id) return;
  if (papel === "filtro") FIL.abrir(m.dispositivo_id);
  else if (papel === "banco_capacitores") CFP.abrir(m.dispositivo_id);  // tela própria do controlador de FP
  else MED.abrir(m.dispositivo_id);
}

async function iniciarDiagrama(svg, slug) {
  const d = await SGE.get(`/api/diagramas/${slug}`);
  const medidores = desenharUnifilar(svg, d);
  // um item por dispositivo (a API devolve um registro por id): junta as grandezas do ícone e das referências de total
  const porId = new Map();
  const pedir = (id, gs) => { if (id) porId.set(id, [...new Set([...(porId.get(id) || []), ...gs])]); };
  medidores.forEach(x => pedir(x.m.dispositivo_id, grandezasDe(x.m)));
  (medidores.totais || []).forEach(t => t.ref && pedir(t.ref.dispositivo_id, [t.ref.grandeza]));
  const itens = [...porId].map(([dispositivo_id, grandezas]) => ({ dispositivo_id, grandezas }));
  async function ciclo() {
    try {
      const r = await fetch("/api/ao_vivo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ itens }) });
      const vivo = r.ok ? await r.json() : {};
      atualizarMedidores(medidores, vivo);
      atualizarTotais(medidores.totais, vivo);
    } catch (e) { console.error(e); }
  }
  await ciclo();
  setInterval(ciclo, 2000);
}
