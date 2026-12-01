"""Importação de produção por CSV e rateio por produto pela API (SQLite)."""
from datetime import datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from api.app import criar_app
from armazenamento import esquema as E
from armazenamento import gravador
from armazenamento.gravador import sincronizar_dispositivos
from comum.config import carregar_config
from ferramentas.importar_producao import importar, ler_csv

RAIZ = Path(__file__).resolve().parents[2]

CSV = """inicio;fim;linha;produto;quantidade_t;obs
2026-11-28 10:00;2026-11-28 12:30;Linha 1;Pasto Verde 20;18;antes do coletor
2026-11-28 12:55;2026-11-28 13:25;Linha 1;Pasto Zero;4;
2026-11-30;2026-11-30;Linha 1;Pasto Zero;34;dia inteiro
2026-11-30;2026-11-30;Linha 1;Pasto Verde 20;10;dia inteiro
"""


@pytest.fixture
def base(tmp_path):
    cfg = carregar_config(RAIZ / "config/dispositivos.simulador.yaml")
    cfg.banco.url = f"sqlite:///{(tmp_path / 't.db').as_posix()}"
    tarifas = tmp_path / "tarifas.yaml"
    tarifas.write_text("energia_eletrica:\n  - vigencia_inicio: 2026-11-01\n    preco_kwh: null\n", encoding="utf-8")
    cfg.tarifas = str(tarifas)
    engine = E.criar_engine(cfg.banco.url)
    E.criar_tabelas(engine)
    ids = sincronizar_dispositivos(engine, cfg)
    arq = tmp_path / "producao.csv"
    arq.write_text(CSV, encoding="utf-8")
    return cfg, engine, ids, arq, tarifas


def test_importa_csv_horario_local_dia_inteiro_e_sem_duplicar(base):
    cfg, engine, _, arq, _ = base
    regs = ler_csv(arq)
    assert regs[0]["ts_inicio_utc"] == datetime(2026, 11, 28, 13, 0) and regs[0]["ts_fim_utc"] == datetime(2026, 11, 28, 15, 30)
    assert regs[2]["ts_inicio_utc"] == datetime(2026, 11, 30, 3, 0) and regs[2]["ts_fim_utc"] == datetime(2026, 12, 1, 3, 0)
    assert importar(engine, regs, "manual", "local", {"Linha 1"}) == (4, 0)
    assert importar(engine, regs, "manual", "local", {"Linha 1"}) == (0, 4)
    with engine.connect() as con:
        assert con.execute(select(func.sum(E.producao.c.quantidade_t))).scalar() == 66.0
    with pytest.raises(ValueError, match="hierarquia"):
        importar(engine, regs, "manual", "local", {"Outra"})


def test_rateio_desde_a_instalacao_com_leitura_manual(base):
    cfg, engine, ids, arq, tarifas = base
    importar(engine, ler_csv(arq), "manual", "local", {"Linha 1"})
    disp = ids["SIM_SCH_EM3261"]
    gravador.gravar_leituras(engine, [
        dict(ts_utc=datetime(2026, 11, 28, 13, 0), dispositivo_id=disp, grandeza="energia_ativa_importada", valor=0.0, unidade="kWh", qualidade="manual"),
        dict(ts_utc=datetime(2026, 12, 1, 13, 8, 47), dispositivo_id=disp, grandeza="energia_ativa_importada", valor=660.0, unidade="kWh", qualidade="ok"),
    ])
    c = TestClient(criar_app(cfg, engine))
    r = c.get("/api/rateio_produto", params=dict(linha="Linha 1", inicio="2026-11-28T10:00", fim="2026-12-01T10:08:47")).json()
    assert r["energia_kwh"] == 660.0 and r["producao_t"] == 66.0 and r["kwh_t"] == 10.0
    assert [(p["produto"], p["quantidade_t"], p["energia_kwh"]) for p in r["parcelas"]] == [("Pasto Zero", 38.0, 380.0), ("Pasto Verde 20", 28.0, 280.0)]
    assert r["custo_total"] is None and r["parcelas"][0]["custo"] is None and r["preco"]["preco_kwh"] is None
    assert any("manual" in a for a in r["avisos"])
    assert r["medidores"][0]["leitura_inicio"]["qualidade"] == "manual"

    tarifas.write_text("energia_eletrica:\n  - vigencia_inicio: 2026-11-01\n    preco_kwh: 0.5\n", encoding="utf-8")
    r = c.get("/api/rateio_produto", params=dict(linha="Linha 1", inicio="2026-11-28T10:00", fim="2026-12-01T10:08:47")).json()
    assert r["custo_total"] == 330.0 and r["parcelas"][0]["custo"] == 190.0

    # período sem leitura perto dos limites: avisa qual trecho a energia realmente cobre
    r = c.get("/api/rateio_produto", params=dict(linha="Linha 1", inicio="2026-11-29T00:00", fim="2026-12-01T10:08:47")).json()
    assert any("não há leitura" in a for a in r["avisos"])
    assert c.get("/api/rateio_produto", params=dict(linha="Nao existe", inicio="2026-11-28T10:00", fim="2026-12-01T10:00")).status_code == 404
    assert c.get("/rateio").status_code == 200
