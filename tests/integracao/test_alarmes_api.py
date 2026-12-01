"""Alarmes: gravação pelo coletor, retomada após reinício e exposição na API (SQLite)."""
from datetime import timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import insert, select

from api.app import criar_app
from armazenamento import esquema as E
from armazenamento import gravador
from armazenamento.gravador import sincronizar_dispositivos
from coletor.mapa import carregar_mapa
from coletor.servico import ColetorDispositivo, ValorLido
from comum.config import carregar_config
from comum.tempo import agora_utc

RAIZ = Path(__file__).resolve().parents[2]


@pytest.fixture
def base(tmp_path):
    cfg = carregar_config(RAIZ / "config/dispositivos.simulador.yaml")
    cfg.banco.url = f"sqlite:///{(tmp_path / 't.db').as_posix()}"
    engine = E.criar_engine(cfg.banco.url)
    E.criar_tabelas(engine)
    ids = sincronizar_dispositivos(engine, cfg)
    return cfg, engine, ids


def coletor_apf(cfg, engine, ids) -> ColetorDispositivo:
    d = cfg.dispositivo("SIM_SCH_APF")
    return ColetorDispositivo(d, carregar_mapa(d.mapa), barramento=None, cfg=cfg, dispositivo_id=ids[d.nome], engine=engine)


async def aplicar(c: ColetorDispositivo, ts, fp_carga_a: float):
    valores = [ValorLido("fp_carga_a", "instantaneo", fp_carga_a, "", "ok")]
    await c._ao_ler(ts, 0.0, ["instantaneo"], valores)


def test_config_do_simulador_tem_a_regra_de_fp(base):
    cfg, _, _ = base
    r = next(r for r in cfg.alarmes if r.id == "fp_baixo")
    assert r.condicao == "abs_abaixo" and r.limite == 0.92 and r.atraso_s == 60 and "fp_carga_a" in r.grandezas


@pytest.mark.asyncio
async def test_coletor_abre_fecha_e_retoma_alarme(base):
    cfg, engine, ids = base
    c = coletor_apf(cfg, engine, ids)
    t0 = agora_utc().replace(microsecond=0) - timedelta(minutes=10)
    for i in range(31):  # 60 s abaixo de 0,92
        await aplicar(c, t0 + timedelta(seconds=2 * i), 0.88 if i != 5 else 0.80)
    ativos = gravador.alarmes_ativos(engine, ids["SIM_SCH_APF"])
    assert len(ativos) == 1 and ativos[0]["grandeza"] == "fp_carga_a" and ativos[0]["regra"] == "fp_baixo"

    # coletor reiniciado: retoma o alarme aberto e o fecha quando normaliza
    c2 = coletor_apf(cfg, engine, ids)
    c2.restaurar_alarmes()
    t1 = t0 + timedelta(minutes=2)
    for i in range(31):
        await aplicar(c2, t1 + timedelta(seconds=2 * i), 0.97)
    with engine.connect() as con:
        a = con.execute(select(E.alarme)).mappings().one()
    assert a["ts_inicio_utc"] == t0 and a["valor_inicio"] == 0.88
    assert a["ts_fim_utc"] == t1 and a["valor_fim"] == 0.97
    assert gravador.alarmes_ativos(engine, ids["SIM_SCH_APF"]) == []


def test_regra_removida_fecha_alarme_ao_reiniciar(base):
    cfg, engine, ids = base
    regra = cfg.alarmes[0].model_copy(update={"id": "regra_antiga"})
    gravador.abrir_alarme(engine, ids["SIM_SCH_APF"], regra, "fp_carga_a", agora_utc(), 0.5)
    coletor_apf(cfg, engine, ids).restaurar_alarmes()
    assert gravador.alarmes_ativos(engine, ids["SIM_SCH_APF"]) == []


def test_api_alarmes_resumo_lista_e_ao_vivo(base):
    cfg, engine, ids = base
    regra = cfg.alarmes[0]
    agora = agora_utc().replace(microsecond=0)
    ativo = gravador.abrir_alarme(engine, ids["SIM_SCH_EM3261"], regra, "fp_total", agora - timedelta(minutes=5), 0.85)
    antigo = gravador.abrir_alarme(engine, ids["SIM_SCH_APF"], regra, "fp_carga_b", agora - timedelta(hours=3), -0.90)
    gravador.fechar_alarme(engine, antigo, agora - timedelta(hours=2), 0.95, -0.86)
    gravador.fechar_alarme(engine, antigo, agora, 0.99, 0.0)  # segunda tentativa de fechar não altera o registro
    with engine.begin() as con:
        con.execute(insert(E.valor_atual).values(dispositivo_id=ids["SIM_SCH_EM3261"], grandeza="fp_total", ts_utc=agora,
                                                 valor=0.87, unidade="", qualidade="ok", grupo="instantaneo"))
    c = TestClient(criar_app(cfg, engine))

    assert c.get("/api/alarmes/resumo").json() == {"alta": 0, "media": 1, "baixa": 0}
    dados = c.get("/api/alarmes?dias=1").json()
    (a,) = dados["ativos"]
    assert a["id"] == ativo and a["dispositivo"] == "SIM_SCH_EM3261" and a["valor_atual"] == 0.87 and a["fim"] is None
    assert 290 <= a["duracao_s"] <= 400
    (h,) = dados["historico"]
    assert h["id"] == antigo and h["valor_extremo"] == -0.86 and h["valor_fim"] == 0.95 and h["duracao_s"] == 3600

    vivo = c.post("/api/ao_vivo", json={"itens": [{"dispositivo_id": ids["SIM_SCH_EM3261"], "grandezas": ["fp_total"]},
                                                  {"dispositivo_id": ids["SIM_SCH_APF"], "grandezas": []}]}).json()
    assert [x["grandeza"] for x in vivo[str(ids["SIM_SCH_EM3261"])]["alarmes"]] == ["fp_total"]
    assert vivo[str(ids["SIM_SCH_APF"])]["alarmes"] == []

    r = c.get("/alarmes")
    assert r.status_code == 200 and "Alarmes ativos" in r.text


# PRODIST Módulo 8, Anexo 8.A, Tabela 5 (380/220 V): (tensão, F-N?, alarmes esperados) nas bordas das faixas
@pytest.mark.parametrize("tensao, grandeza, esperados", [
    (202.0, "tensao_an", set()), (231.0, "tensao_an", set()),                       # adequada (inclusive)
    (201.9, "tensao_an", {"tensao_fn_baixa_precaria"}), (191.0, "tensao_bn", {"tensao_fn_baixa_precaria"}),
    (231.1, "tensao_cn", {"tensao_fn_alta_precaria"}), (233.0, "tensao_cn", {"tensao_fn_alta_precaria"}),
    (190.9, "tensao_an", {"tensao_fn_baixa_precaria", "tensao_fn_baixa_critica"}),
    (233.1, "tensao_an", {"tensao_fn_alta_precaria", "tensao_fn_alta_critica"}),
    (350.0, "tensao_ab", set()), (399.0, "tensao_bc", set()),
    (349.9, "tensao_ab", {"tensao_ff_baixa_precaria"}), (331.0, "tensao_ab", {"tensao_ff_baixa_precaria"}),
    (399.1, "tensao_ca", {"tensao_ff_alta_precaria"}), (403.0, "tensao_ca", {"tensao_ff_alta_precaria"}),
    (330.9, "tensao_ab", {"tensao_ff_baixa_precaria", "tensao_ff_baixa_critica"}),
    (403.1, "tensao_bc", {"tensao_ff_alta_precaria", "tensao_ff_alta_critica"}),
])
def test_faixas_de_tensao_prodist(base, tensao, grandeza, esperados):
    from alarmes.avaliador import violando
    cfg, _, _ = base
    regras = [r for r in cfg.alarmes if grandeza in r.grandezas]
    assert {r.id for r in regras if violando(r, tensao)} == esperados
    severidade = {r.id: r.severidade for r in regras}
    assert all(severidade[i] == ("alta" if "critica" in i else "media") for i in esperados)
