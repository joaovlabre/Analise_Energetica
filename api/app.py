"""API (FastAPI) e telas web. Somente leitura do banco."""
from __future__ import annotations

from datetime import date, datetime, timedelta
from pathlib import Path

from fastapi import Body, FastAPI, HTTPException, Query, Request
from fastapi.responses import HTMLResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from sqlalchemy import and_, func, select
from sqlalchemy.engine import Engine

from armazenamento import esquema as E
from armazenamento.esquema import criar_engine, criar_tabelas
from api import consumo_linha, exportacao, rateio
from calculo import demanda_energia as demanda_energia_calc
from comum.config import Config, carregar_hierarquia, carregar_tarifas
from comum.diagramas import carregar_diagramas
from comum.periodo import TIPOS as TIPOS_PERIODO, resolver_periodo
from coletor.mapa import carregar_mapa
from comum.tempo import FUSO_EXIBICAO, agora_utc, para_local, para_utc_ingenuo

RAIZ = Path(__file__).resolve().parent.parent
WEB = RAIZ / "web"

# grandezas mostradas em destaque no painel (se existirem no medidor)
DESTAQUES = [
    "potencia_ativa_total",
    "potencia_reativa_total",
    "potencia_aparente_total",
    "fp_total",
    "tensao_ff_media",
    "tensao_fn_media",
    "corrente_media",
    "frequencia",
    "energia_ativa_importada",
    "energia_reativa_importada",
]

# exportação para Excel: teto do período (mesmo da /api/tendencia); 1 leitura/min = ~132 mil linhas por aba
MAX_DIAS_EXPORTACAO = 92


# Painéis montados em código (fase atual: sem edição pelo usuário)
PAINEIS = [
    dict(slug="visao-geral", nome="Visão geral", descricao="Valores em tempo real de cada medidor", template="painel.html"),
    dict(slug="consumo-linha", nome="Consumo por linha",
         descricao="Energia, ração produzida e consumo específico (kWh/t) por linha de produção", template="consumo_linha.html"),
]


def _iso(dt: datetime | None) -> str | None:
    return para_local(dt).isoformat(timespec="seconds") if dt else None


def criar_app(cfg: Config, engine: Engine | None = None) -> FastAPI:
    engine = engine or criar_engine(cfg.banco.url)
    criar_tabelas(engine)
    app = FastAPI(title="SGE Agronorte — Gestão de Energia", version="0.2.0")
    app.state.engine = engine
    hierarquia = carregar_hierarquia(cfg)
    diagramas = {d.slug: d for d in carregar_diagramas(cfg)}
    # sem leitura boa há mais que isso = valor antigo (coletor parado ou dispositivo fora): não mostrar como "online"
    taxas_vivo = [t.leitura_s for g, t in cfg.coleta.taxas.items() if g in ("instantaneo", "energia", "demanda", "qualidade")]
    limite_vivo = timedelta(seconds=3 * max(taxas_vivo or [60.0]))
    # dispositivos que aparecem como filtro num diagrama abrem a tela própria do filtro
    filtros = {
        t.filtro.dispositivo: dict(transformador=t.nome, potencia_kva=t.potencia_kva,
                                   medidor_tc=t.medidor.dispositivo if t.filtro.tc_do_medidor and t.medidor else None)
        for d in diagramas.values() for t in d.transformadores if t.filtro
    }
    # controladores de FP de banco de capacitores num diagrama abrem a tela própria do controlador
    controladores = {
        t.banco_capacitores.dispositivo: dict(transformador=t.nome, potencia_kva=t.potencia_kva, potencia_kvar=t.banco_capacitores.potencia_kvar,
                                              estagios=t.banco_capacitores.estagios, fase_tc=t.banco_capacitores.fase_tc)
        for d in diagramas.values() for t in d.transformadores if t.banco_capacitores
    }

    def _tela(nome: str) -> str:
        return "filtro" if nome in filtros else ("controlador_fp" if nome in controladores else "medidor")
    app.mount("/static", StaticFiles(directory=WEB / "static"), name="static")
    templates = Jinja2Templates(directory=WEB / "templates")

    def estatico(nome: str) -> str:
        """URL de um arquivo de web/static com a versão = data de modificação: o navegador baixa de novo quando muda."""
        try:
            versao = int((WEB / "static" / nome).stat().st_mtime)
        except OSError:
            versao = 0
        return f"/static/{nome}?v={versao}"

    templates.env.globals["estatico"] = estatico

    # ------------------------------------------------------------------ API
    @app.get("/api/saude")
    def saude():
        return {"status": "ok", "agora": _iso(agora_utc())}

    @app.get("/api/dispositivos")
    def dispositivos():
        D, S = E.dispositivo, E.estado_comunicacao
        q = select(D, S.c.online, S.c.ts_ultima_ok_utc, S.c.pedidos_ok, S.c.pedidos_falha, S.c.ultimo_erro).select_from(
            D.outerjoin(S, S.c.dispositivo_id == D.c.id)
        ).order_by(D.c.nome)
        with engine.connect() as con:
            linhas = con.execute(q).mappings().all()
        return [
            dict(
                id=l["id"], nome=l["nome"], modelo=l["modelo"], origem=l["origem"], barramento=l["barramento"],
                endereco_modbus=l["endereco_modbus"], local=l["local"], ativo=l["ativo"], online=l["online"],
                ultima_ok=_iso(l["ts_ultima_ok_utc"]), pedidos_ok=l["pedidos_ok"], pedidos_falha=l["pedidos_falha"],
                ultimo_erro=l["ultimo_erro"], tela=_tela(l["nome"]),
            )
            for l in linhas
        ]

    @app.get("/api/dispositivos/{dispositivo_id}/atual")
    def valores_atuais(dispositivo_id: int):
        V = E.valor_atual
        with engine.connect() as con:
            if con.execute(select(E.dispositivo.c.id).where(E.dispositivo.c.id == dispositivo_id)).first() is None:
                raise HTTPException(404, "dispositivo não encontrado")
            linhas = con.execute(select(V).where(V.c.dispositivo_id == dispositivo_id).order_by(V.c.grupo, V.c.grandeza)).mappings().all()
        valores = [
            dict(grandeza=l["grandeza"], valor=l["valor"], unidade=l["unidade"], qualidade=l["qualidade"], grupo=l["grupo"], ts=_iso(l["ts_utc"]))
            for l in linhas
        ]
        return {"dispositivo_id": dispositivo_id, "destaques": DESTAQUES, "valores": valores}

    @app.get("/api/dispositivos/{dispositivo_id}/detalhe")
    def detalhe_dispositivo(dispositivo_id: int):
        """Configuração, comunicação e diagnóstico do medidor (aba Configuração/Diagnóstico e Limites)."""
        D, S, EI = E.dispositivo, E.estado_comunicacao, E.energia_intervalo
        with engine.connect() as con:
            d = con.execute(select(D).where(D.c.id == dispositivo_id)).mappings().first()
            if d is None:
                raise HTTPException(404, "dispositivo não encontrado")
            s = con.execute(select(S).where(S.c.dispositivo_id == dispositivo_id)).mappings().first()
            demanda = {}
            for g in ("energia_ativa_importada", "energia_reativa_importada"):
                u = con.execute(select(EI.c.ts_inicio_utc, EI.c.consumo, EI.c.unidade, EI.c.qualidade, EI.c.intervalo_min).where(
                    EI.c.dispositivo_id == dispositivo_id, EI.c.grandeza == g).order_by(EI.c.ts_inicio_utc.desc()).limit(1)).first()
                if u:
                    demanda[g] = dict(inicio=_iso(u.ts_inicio_utc), valor=u.consumo * 60 / u.intervalo_min,
                                      unidade={"kWh": "kW", "kvarh": "kvar"}.get(u.unidade, u.unidade + "/h"), qualidade=u.qualidade)
            grandezas_disp = set(con.execute(select(E.ponto.c.grandeza).where(E.ponto.c.dispositivo_id == dispositivo_id)).scalars())
            ativos = con.execute(select(E.alarme).where(E.alarme.c.dispositivo_id == dispositivo_id, E.alarme.c.ts_fim_utc.is_(None))).mappings().all()
            filtro = filtros.get(d["nome"])
            if filtro:
                filtro = dict(filtro)
                nome_med = filtro.pop("medidor_tc")
                id_med = con.execute(select(D.c.id).where(D.c.nome == nome_med)).scalar() if nome_med else None
                filtro["tc_compartilhado"] = dict(dispositivo_id=id_med, nome=nome_med) if nome_med else None
        cfg_disp = next((x for x in cfg.dispositivos if x.nome == d["nome"]), None)
        bar = cfg.barramento(cfg_disp.barramento) if cfg_disp else None
        return dict(
            id=d["id"], nome=d["nome"], modelo=d["modelo"], local=d["local"], origem=d["origem"], ativo=d["ativo"],
            endereco_modbus=d["endereco_modbus"], mapa=Path(d["mapa"]).name if d["mapa"] else None,
            grupos=cfg_disp.grupos if cfg_disp else [],
            barramento=dict(nome=bar.nome, tipo=bar.tipo, host=bar.host, porta_tcp=bar.porta_tcp, porta=bar.porta, baudrate=bar.baudrate,
                            paridade=bar.paridade, timeout_s=bar.timeout_s, retentativas=bar.retentativas) if bar else None,
            faixas={k: dict(minimo=f.minimo, maximo=f.maximo) for k, f in cfg.coleta.faixas.items()},
            estado=dict(online=s["online"], ultima_ok=_iso(s["ts_ultima_ok_utc"]), atualizado=_iso(s["ts_atualizacao_utc"]),
                        pedidos_ok=s["pedidos_ok"], pedidos_falha=s["pedidos_falha"], ultimo_erro=s["ultimo_erro"]) if s else None,
            demanda_calculada=demanda,
            regras_alarme=[
                dict(id=r.id, descricao=r.descricao, severidade=r.severidade, condicao=r.condicao, limite=r.limite, histerese=r.histerese,
                     atraso_s=r.atraso_s, grandezas=[g for g in r.grandezas if g in grandezas_disp],
                     ativas=[dict(grandeza=a["grandeza"], desde=_iso(a["ts_inicio_utc"])) for a in ativos if a["regra"] == r.id])
                for r in cfg.alarmes
                if (r.dispositivos is None or d["nome"] in r.dispositivos) and grandezas_disp.intersection(r.grandezas)
            ],
            tela=_tela(d["nome"]), filtro=filtro, controlador=controladores.get(d["nome"]),
            hora_servidor=_iso(agora_utc()),
        )

    @app.get("/api/dispositivos/{dispositivo_id}/demanda_energia")
    def demanda_energia(dispositivo_id: int, periodo: str = "dia", data: date | None = None):
        """Demanda (15 min) e energia por posto tarifário no dia ou no mês de `data` (horário local; padrão = hoje)."""
        if periodo not in ("dia", "mes"):
            raise HTTPException(422, "período deve ser 'dia' ou 'mes'")
        EI = E.energia_intervalo
        dia = data or para_local(agora_utc()).date()
        ini, fim = demanda_energia_calc.limites_periodo(periodo, dia)
        ini_utc, fim_utc = (para_utc_ingenuo(datetime.combine(x, datetime.min.time(), tzinfo=FUSO_EXIBICAO)) for x in (ini, fim))
        series = {}
        with engine.connect() as con:
            if con.execute(select(E.dispositivo.c.id).where(E.dispositivo.c.id == dispositivo_id)).first() is None:
                raise HTTPException(404, "dispositivo não encontrado")
            for g in ("energia_ativa_importada", "energia_reativa_importada"):
                linhas = con.execute(select(EI.c.ts_inicio_utc, EI.c.intervalo_min, EI.c.consumo, EI.c.qualidade).where(
                    EI.c.dispositivo_id == dispositivo_id, EI.c.grandeza == g,
                    EI.c.ts_inicio_utc >= ini_utc, EI.c.ts_inicio_utc < fim_utc).order_by(EI.c.ts_inicio_utc)).all()
                series[g] = [demanda_energia_calc.Intervalo(l.ts_inicio_utc, l.intervalo_min, l.consumo, l.qualidade) for l in linhas]
        tarifas = carregar_tarifas(cfg)
        r = demanda_energia_calc.calcular(series["energia_ativa_importada"], series["energia_reativa_importada"], tarifas.postos,
                                          tarifas.fp_referencia, periodo, ini)
        p = tarifas.postos
        r["postos"] = dict(ponta_inicio=p.ponta_inicio.strftime("%H:%M"), ponta_fim=p.ponta_fim.strftime("%H:%M"), dias_semana=p.dias_semana) if p else None
        return r

    @app.get("/api/dispositivos/{dispositivo_id}/exportar")
    def exportar(dispositivo_id: int, inicio: date, fim: date, grandezas: list[str] = Query(default=[])):
        """Histórico das grandezas escolhidas no período (datas locais, fim inclusive) em .xlsx, uma aba por grandeza."""
        if not grandezas:
            raise HTTPException(422, "escolha ao menos uma grandeza")
        if fim < inicio:
            raise HTTPException(422, "a data final é anterior à inicial")
        if (fim - inicio).days + 1 > MAX_DIAS_EXPORTACAO:
            raise HTTPException(422, f"período máximo: {MAX_DIAS_EXPORTACAO} dias")
        ini_utc, fim_utc = resolver_periodo("personalizado", agora_utc(), inicio, fim)
        L, P, D = E.leitura, E.ponto, E.dispositivo
        with engine.connect() as con:
            d = con.execute(select(D).where(D.c.id == dispositivo_id)).mappings().first()
            if d is None:
                raise HTTPException(404, "dispositivo não encontrado")
            pontos = {r.grandeza: r for r in con.execute(select(P.c.id, P.c.grandeza, P.c.unidade).where(P.c.dispositivo_id == dispositivo_id))}
            faltam = [g for g in grandezas if g not in pontos]
            if faltam:
                raise HTTPException(422, f"grandeza(s) que este equipamento não tem: {', '.join(faltam)}")
            descricoes = {}
            if d["mapa"]:
                try:
                    descricoes = {p.grandeza: p.descricao for p in carregar_mapa(d["mapa"])}
                except Exception:  # mapa ausente ou inválido: fica o nome canônico
                    descricoes = {}
            series = []
            for g in dict.fromkeys(grandezas):  # sem repetir, na ordem escolhida
                linhas = con.execute(select(L.c.ts_utc, L.c.valor, L.c.qualidade).where(
                    L.c.ponto_id == pontos[g].id, L.c.ts_utc >= ini_utc, L.c.ts_utc < fim_utc).order_by(L.c.ts_utc)).all()
                series.append(exportacao.Serie(g, descricoes.get(g, ""), pontos[g].unidade or "", [tuple(l) for l in linhas]))
        titulo = " · ".join(x for x in (d["nome"], d["modelo"], d["local"]) if x)
        conteudo = exportacao.gerar_planilha(titulo, series, inicio, fim)
        nome = exportacao.nome_arquivo(d["nome"], inicio, fim)
        return Response(conteudo, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        headers={"Content-Disposition": f'attachment; filename="{nome}"'})

    @app.get("/api/grandezas")
    def grandezas(dispositivo_id: int):
        P = E.ponto
        with engine.connect() as con:
            r = con.execute(select(P.c.grandeza).distinct().where(P.c.dispositivo_id == dispositivo_id).order_by(P.c.grandeza)).scalars().all()
        return list(r)

    @app.get("/api/tendencia")
    def tendencia(dispositivo_id: int, grandeza: str, horas: float = Query(24, gt=0, le=24 * 92)):
        L, P = E.leitura, E.ponto
        desde = agora_utc() - timedelta(hours=horas)
        q = (
            select(L.c.ts_utc, L.c.valor, P.c.unidade, L.c.qualidade)
            .select_from(L.join(P, P.c.id == L.c.ponto_id))
            .where(and_(P.c.dispositivo_id == dispositivo_id, P.c.grandeza == grandeza, L.c.ts_utc >= desde))
            .order_by(L.c.ts_utc)
        )
        with engine.connect() as con:
            linhas = con.execute(q).all()
        unidade = linhas[-1].unidade if linhas else ""
        return {"grandeza": grandeza, "unidade": unidade, "pontos": [[_iso(l.ts_utc), l.valor, l.qualidade] for l in linhas]}

    @app.get("/api/energia")
    def energia(dispositivo_id: int, grandeza: str = "energia_ativa_importada", horas: float = Query(24, gt=0, le=24 * 92)):
        EI = E.energia_intervalo
        desde = agora_utc() - timedelta(hours=horas)
        q = (
            select(EI)
            .where(and_(EI.c.dispositivo_id == dispositivo_id, EI.c.grandeza == grandeza, EI.c.ts_inicio_utc >= desde))
            .order_by(EI.c.ts_inicio_utc)
        )
        with engine.connect() as con:
            linhas = con.execute(q).mappings().all()
        total = sum(l["consumo"] for l in linhas)
        return {
            "grandeza": grandeza,
            "unidade": linhas[-1]["unidade"] if linhas else "",
            "total": total,
            "intervalos": [
                dict(inicio=_iso(l["ts_inicio_utc"]), consumo=l["consumo"], qualidade=l["qualidade"], flag=l["flag"], motivo=l["motivo"])
                for l in linhas
            ],
        }

    @app.get("/api/comunicacao")
    def comunicacao(dispositivo_id: int | None = None, limite: int = Query(200, gt=0, le=5000)):
        EV, D = E.evento_comunicacao, E.dispositivo
        q = select(EV, D.c.nome).select_from(EV.join(D, D.c.id == EV.c.dispositivo_id)).order_by(EV.c.ts_utc.desc(), EV.c.id.desc()).limit(limite)
        if dispositivo_id is not None:
            q = q.where(EV.c.dispositivo_id == dispositivo_id)
        with engine.connect() as con:
            linhas = con.execute(q).mappings().all()
        return [
            dict(ts=_iso(l["ts_utc"]), dispositivo=l["nome"], tipo=l["tipo"], detalhe=l["detalhe"], duracao_s=l["duracao_s"])
            for l in linhas
        ]

    @app.get("/api/linhas")
    def linhas():
        return [dict(nome=l.nome, descricao=l.descricao, medidores=[m.dispositivo for m in l.eletricidade]) for l in hierarquia.linhas]

    @app.get("/api/consumo_especifico")
    def consumo_especifico(linha: str, periodo: str = "mes_anterior", inicio: date | None = None, fim: date | None = None):
        try:
            lin = hierarquia.linha(linha)
        except KeyError as e:
            raise HTTPException(404, str(e.args[0]))
        if periodo not in TIPOS_PERIODO:
            raise HTTPException(422, f"período desconhecido: {periodo}")
        agora = agora_utc()
        try:
            ini, f = resolver_periodo(periodo, agora, inicio, fim)
        except ValueError as e:
            raise HTTPException(422, str(e))
        return consumo_linha.consultar(engine, cfg, lin, ini, f, agora)

    @app.get("/api/rateio_produto")
    def rateio_produto(linha: str, inicio: datetime, fim: datetime):
        """Rateio da energia da linha entre os produtos. inicio/fim em horário local (America/Araguaina)."""
        try:
            lin = hierarquia.linha(linha)
        except KeyError as e:
            raise HTTPException(404, str(e.args[0]))
        ini, f = (para_utc_ingenuo(d if d.tzinfo else d.replace(tzinfo=FUSO_EXIBICAO)) for d in (inicio, fim))
        if f <= ini:
            raise HTTPException(422, "o fim deve ser depois do início")
        return rateio.consultar(engine, lin, carregar_tarifas(cfg), ini, f)

    @app.get("/api/diagramas")
    def lista_diagramas():
        return [dict(slug=d.slug, nome=d.nome, descricao=d.descricao) for d in diagramas.values()]

    @app.get("/api/diagramas/{slug}")
    def diagrama(slug: str):
        d = diagramas.get(slug)
        if d is None:
            raise HTTPException(404, "diagrama não encontrado")
        with engine.connect() as con:
            ids = dict(con.execute(select(E.dispositivo.c.nome, E.dispositivo.c.id)).all())
        dados = d.model_dump()
        for t in dados["transformadores"]:
            for papel in ("medidor", "filtro", "banco_capacitores"):
                if t[papel]:
                    t[papel]["dispositivo_id"] = ids.get(t[papel]["dispositivo"])
            for c in t["ccms"]:
                c["dispositivo_id"] = ids.get(c["dispositivo"])
            if t["referencia_total"]:
                t["referencia_total"]["dispositivo_id"] = ids.get(t["referencia_total"]["dispositivo"])
        return dados

    @app.post("/api/ao_vivo")
    def ao_vivo(itens: list[dict] = Body(..., embed=True)):
        """Valores atuais de vários dispositivos numa chamada: itens = [{dispositivo_id, grandezas: [...]}]."""
        V, S, A = E.valor_atual, E.estado_comunicacao, E.alarme
        saida = {}
        with engine.connect() as con:
            for it in itens[:200]:
                disp_id = it.get("dispositivo_id")
                grandezas = [str(g) for g in it.get("grandezas", [])][:50]
                if not isinstance(disp_id, int):
                    continue
                est = con.execute(select(S.c.online, S.c.ts_ultima_ok_utc).where(S.c.dispositivo_id == disp_id)).first()
                ativo = con.execute(select(E.dispositivo.c.ativo).where(E.dispositivo.c.id == disp_id)).scalar()
                online = est.online if est else None
                situacao = None
                if ativo is False:
                    online, situacao = False, "desativado"
                elif online and (est.ts_ultima_ok_utc is None or agora_utc() - est.ts_ultima_ok_utc > limite_vivo):
                    online, situacao = False, "sem leitura recente"
                linhas = con.execute(select(V).where(V.c.dispositivo_id == disp_id, V.c.grandeza.in_(grandezas))).mappings().all() if grandezas else []
                ativos = con.execute(
                    select(A.c.descricao, A.c.grandeza, A.c.severidade, A.c.ts_inicio_utc)
                    .where(A.c.dispositivo_id == disp_id, A.c.ts_fim_utc.is_(None)).order_by(A.c.ts_inicio_utc)
                ).mappings().all()
                saida[str(disp_id)] = dict(
                    online=online,
                    situacao=situacao,
                    ultima_ok=_iso(est.ts_ultima_ok_utc) if est else None,
                    valores={l["grandeza"]: dict(valor=l["valor"], unidade=l["unidade"], qualidade=l["qualidade"], ts=_iso(l["ts_utc"])) for l in linhas},
                    alarmes=[dict(descricao=a["descricao"], grandeza=a["grandeza"], severidade=a["severidade"], desde=_iso(a["ts_inicio_utc"])) for a in ativos],
                )
        return saida

    @app.get("/api/alarmes/resumo")
    def alarmes_resumo():
        A = E.alarme
        with engine.connect() as con:
            contagem = dict(con.execute(
                select(A.c.severidade, func.count()).where(A.c.ts_fim_utc.is_(None)).group_by(A.c.severidade)
            ).all())
        return {k: contagem.get(k, 0) for k in ("alta", "media", "baixa")}

    @app.get("/api/alarmes")
    def lista_alarmes(dias: int = Query(30, gt=0, le=3660), limite: int = Query(500, gt=0, le=5000)):
        """Ativos (com o valor atual da grandeza) e histórico dos últimos `dias`."""
        A, D, V = E.alarme, E.dispositivo, E.valor_atual
        desde = agora_utc() - timedelta(days=dias)
        base = select(A, D.c.nome, D.c.local).select_from(A.join(D, D.c.id == A.c.dispositivo_id))
        with engine.connect() as con:
            ativos = con.execute(base.where(A.c.ts_fim_utc.is_(None)).order_by(A.c.ts_inicio_utc.desc())).mappings().all()
            historico = con.execute(
                base.where(A.c.ts_fim_utc.is_not(None), A.c.ts_fim_utc >= desde).order_by(A.c.ts_inicio_utc.desc()).limit(limite)
            ).mappings().all()
            atuais = {(l["dispositivo_id"], l["grandeza"]): l for l in con.execute(select(V).where(
                V.c.grandeza.in_({a["grandeza"] for a in ativos}))).mappings()} if ativos else {}

        def item(a):
            d = dict(id=a["id"], regra=a["regra"], dispositivo=a["nome"], local=a["local"], grandeza=a["grandeza"],
                     descricao=a["descricao"], severidade=a["severidade"], condicao=a["condicao"], limite=a["limite"],
                     inicio=_iso(a["ts_inicio_utc"]), fim=_iso(a["ts_fim_utc"]), valor_inicio=a["valor_inicio"],
                     valor_fim=a["valor_fim"], valor_extremo=a["valor_extremo"])
            if a["ts_fim_utc"] is not None:
                d["duracao_s"] = (a["ts_fim_utc"] - a["ts_inicio_utc"]).total_seconds()
            else:
                d["duracao_s"] = (agora_utc() - a["ts_inicio_utc"]).total_seconds()
                v = atuais.get((a["dispositivo_id"], a["grandeza"]))
                d["valor_atual"] = v["valor"] if v else None
                d["qualidade_atual"] = v["qualidade"] if v else None
            return d

        return dict(ativos=[item(a) for a in ativos], historico=[item(a) for a in historico])

    @app.get("/api/usuario")
    def usuario():
        return {"nome": "local", "perfil": "admin"}  # sem login por enquanto

    # ------------------------------------------------------------------ telas
    def _pagina(nome: str, request: Request, titulo: str, menu: str, **extra):
        return templates.TemplateResponse(request, nome, {"titulo": titulo, "menu": menu, "paineis": PAINEIS, **extra})

    @app.get("/")
    def raiz():
        return RedirectResponse("/paineis")

    @app.get("/paineis", response_class=HTMLResponse)
    def tela_paineis(request: Request):
        return _pagina("paineis.html", request, "Painéis", "paineis")

    @app.get("/paineis/{slug}", response_class=HTMLResponse)
    def tela_painel(request: Request, slug: str):
        p = next((p for p in PAINEIS if p["slug"] == slug), None)
        if p is None:
            raise HTTPException(404, "painel não encontrado")
        return _pagina(p["template"], request, p["nome"], "paineis", painel=p)

    @app.get("/graficos", response_class=HTMLResponse)
    def tela_graficos(request: Request):
        return _pagina("graficos.html", request, "Gráficos", "graficos")

    @app.get("/tendencias")
    def tela_tendencias_antiga():
        return RedirectResponse("/graficos", status_code=301)  # endereço antigo (menu "Tendências")

    @app.get("/energia", response_class=HTMLResponse)
    def tela_energia(request: Request):
        return _pagina("energia.html", request, "Energia 15 min", "relatorios")

    @app.get("/rateio", response_class=HTMLResponse)
    def tela_rateio(request: Request):
        return _pagina("rateio.html", request, "Rateio por produto", "relatorios", linhas=[l.nome for l in hierarquia.linhas])

    @app.get("/comunicacao", response_class=HTMLResponse)
    def tela_comunicacao(request: Request):
        return _pagina("comunicacao.html", request, "Comunicação", "comunicacao")

    @app.get("/diagramas", response_class=HTMLResponse)
    def tela_diagramas(request: Request):
        return _pagina("diagramas.html", request, "Diagramas", "diagramas", diagramas=list(diagramas.values()))

    @app.get("/diagramas/{slug}", response_class=HTMLResponse)
    def tela_diagrama(request: Request, slug: str):
        d = diagramas.get(slug)
        if d is None:
            raise HTTPException(404, "diagrama não encontrado")
        return _pagina("diagrama.html", request, d.nome, "diagramas", diagrama=d)

    @app.get("/alarmes", response_class=HTMLResponse)
    def tela_alarmes(request: Request):
        return _pagina("alarmes.html", request, "Alarmes", "alarmes")

    return app
