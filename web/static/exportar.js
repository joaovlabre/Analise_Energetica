// Janela "Exportar": escolhe grandezas (lista da esquerda --> lista da direita) e período, e baixa um .xlsx
// com uma planilha (aba) por grandeza. Usada nas telas de equipamento e no painel por dispositivo.
const EXP = (() => {
  let atualId = null, disponiveis = [];

  const hojeLocal = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Araguaina" });
  const opcao = g => `<option value="${g}" title="${g}">${SGE.rotulo(g)}</option>`;

  function garantirDialogo() {
    let dlg = document.getElementById("exp-dialogo");
    if (dlg) return dlg;
    dlg = document.createElement("dialog");
    dlg.id = "exp-dialogo"; dlg.className = "pme exp";
    dlg.innerHTML = `<div class="pme-cabecalho"><h2 class="pme-titulo">Exportar dados</h2>
        <button class="pme-fechar" aria-label="Fechar">✕</button></div>
      <div class="exp-corpo">
        <div class="exp-periodo">
          <label>De <input type="date" id="exp-ini"></label><label>até <input type="date" id="exp-fim"></label>
        </div>
        <div class="exp-listas">
          <div class="exp-lista"><b>Disponíveis</b><input type="search" id="exp-filtro" placeholder="Filtrar…">
            <select multiple id="exp-esq"></select></div>
          <div class="exp-botoes">
            <button data-m="dir" title="Passar os selecionados">--&gt;</button>
            <button data-m="esq" title="Devolver os selecionados">&lt;--</button>
            <button data-m="todos-dir" title="Passar todos">&gt;&gt;</button>
            <button data-m="todos-esq" title="Devolver todos">&lt;&lt;</button>
          </div>
          <div class="exp-lista"><b>A exportar</b>
            <select multiple id="exp-dir"></select></div>
        </div>
        <p class="avisos" id="exp-aviso"></p>
      </div>
      <div class="exp-rodape"><span id="exp-resumo"></span><button id="exp-ok" class="primario">Exportar</button></div>`;
    document.body.appendChild(dlg);
    const q = s => dlg.querySelector(s);
    q(".pme-fechar").onclick = () => dlg.close();
    dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });
    q("#exp-filtro").oninput = () => desenharEsquerda(dlg);
    q("#exp-ini").onchange = q("#exp-fim").onchange = () => resumo(dlg);
    dlg.querySelectorAll(".exp-botoes button").forEach(b => b.onclick = () => mover(dlg, b.dataset.m));
    q("#exp-esq").ondblclick = () => mover(dlg, "dir");
    q("#exp-dir").ondblclick = () => mover(dlg, "esq");
    q("#exp-ok").onclick = () => baixar(dlg);
    return dlg;
  }

  const escolhidas = dlg => [...dlg.querySelector("#exp-dir").options].map(o => o.value);

  function desenharEsquerda(dlg) {
    const filtro = dlg.querySelector("#exp-filtro").value.trim().toLowerCase();
    const usadas = new Set(escolhidas(dlg));
    dlg.querySelector("#exp-esq").innerHTML = disponiveis
      .filter(g => !usadas.has(g) && (!filtro || g.includes(filtro) || SGE.rotulo(g).toLowerCase().includes(filtro)))
      .map(opcao).join("");
    resumo(dlg);
  }

  function mover(dlg, modo) {
    const esq = dlg.querySelector("#exp-esq"), dir = dlg.querySelector("#exp-dir");
    if (modo === "dir" || modo === "todos-dir") {
      const ir = [...esq.options].filter(o => modo === "todos-dir" || o.selected).map(o => o.value);
      dir.insertAdjacentHTML("beforeend", ir.map(opcao).join(""));
    } else {
      [...dir.options].filter(o => modo === "todos-esq" || o.selected).forEach(o => o.remove());
    }
    desenharEsquerda(dlg);
  }

  function resumo(dlg) {
    const n = escolhidas(dlg).length;
    const ini = dlg.querySelector("#exp-ini").value, fim = dlg.querySelector("#exp-fim").value;
    const dias = ini && fim ? Math.round((new Date(fim) - new Date(ini)) / 86400000) + 1 : 0;
    dlg.querySelector("#exp-resumo").textContent = `${n} grandeza${n === 1 ? "" : "s"} · ${dias > 0 ? `${dias} dia${dias === 1 ? "" : "s"}` : "período inválido"}`;
    dlg.querySelector("#exp-ok").disabled = !n || dias <= 0;
  }

  async function baixar(dlg) {
    const aviso = dlg.querySelector("#exp-aviso"), ok = dlg.querySelector("#exp-ok");
    const p = new URLSearchParams({ inicio: dlg.querySelector("#exp-ini").value, fim: dlg.querySelector("#exp-fim").value });
    escolhidas(dlg).forEach(g => p.append("grandezas", g));
    aviso.textContent = "";
    ok.disabled = true; ok.textContent = "Gerando…";
    try {
      const r = await fetch(`/api/dispositivos/${atualId}/exportar?${p}`);
      if (!r.ok) {
        const e = await r.json().catch(() => ({}));
        throw new Error(typeof e.detail === "string" ? e.detail : `erro ${r.status}`);
      }
      const nome = (r.headers.get("content-disposition") || "").match(/filename="([^"]+)"/)?.[1] || "exportacao.xlsx";
      const url = URL.createObjectURL(await r.blob());
      const a = Object.assign(document.createElement("a"), { href: url, download: nome });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      aviso.textContent = `Arquivo ${nome} gerado.`;
    } catch (e) {
      aviso.textContent = `Não foi possível exportar: ${e.message}`;
    } finally {
      ok.textContent = "Exportar"; resumo(dlg);
    }
  }

  async function abrir(dispositivoId, nome = "") {
    const dlg = garantirDialogo();
    const trocou = atualId !== dispositivoId;
    atualId = dispositivoId;
    dlg.querySelector(".pme-titulo").textContent = `Exportar dados${nome ? " · " + nome : ""}`;
    if (trocou) {
      dlg.querySelector("#exp-dir").innerHTML = "";
      dlg.querySelector("#exp-filtro").value = "";
      dlg.querySelector("#exp-aviso").textContent = "";
    }
    if (!dlg.querySelector("#exp-ini").value) { const h = hojeLocal(); dlg.querySelector("#exp-ini").value = h; dlg.querySelector("#exp-fim").value = h; }
    if (!dlg.open) dlg.showModal();
    try { disponiveis = await SGE.get(`/api/grandezas?dispositivo_id=${dispositivoId}`); }
    catch (e) { disponiveis = []; dlg.querySelector("#exp-aviso").textContent = "Não foi possível carregar as grandezas."; }
    desenharEsquerda(dlg);
  }

  return { abrir };
})();
