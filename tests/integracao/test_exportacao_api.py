"""Rota de exportação para Excel (SQLite)."""
import io
from datetime import datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from sqlalchemy import insert, select

from api.app import criar_app
from armazenamento import esquema as E
from armazenamento.gravador import sincronizar_dispositivos
from comum.config import carregar_config

RAIZ = Path(__file__).resolve().parents[2]


@pytest.fixture
def cliente(tmp_path, monkeypatch):
    cfg = carregar_config(RAIZ / "config/dispositivos.simulador.yaml")
    cfg.banco.url = f"sqlite:///{(tmp_path / 't.db').as_posix()}"
    engine = E.criar_engine(cfg.banco.url)
    E.criar_tabelas(engine)
    disp = sincronizar_dispositivos(engine, cfg)["SIM_WEG_MMW02"]
    with engine.begin() as con:
        con.execute(insert(E.ponto), [dict(dispositivo_id=disp, grandeza=g, unidade=u) for g, u in (("tensao_an", "V"), ("corrente_a", "A"))])
        ids = dict(con.execute(select(E.ponto.c.grandeza, E.ponto.c.id).where(E.ponto.c.dispositivo_id == disp)).all())
        con.execute(insert(E.leitura), [
            dict(ponto_id=ids["tensao_an"], ts_utc=datetime(2026, 12, 3, 12, 0), valor=220.1, qualidade="ok"),
            dict(ponto_id=ids["tensao_an"], ts_utc=datetime(2026, 12, 3, 12, 1), valor=219.8, qualidade="ok"),
            dict(ponto_id=ids["tensao_an"], ts_utc=datetime(2026, 12, 4, 2, 0), valor=221.0, qualidade="ok"),   # 03/12 23:00 local
            dict(ponto_id=ids["tensao_an"], ts_utc=datetime(2026, 12, 4, 3, 0), valor=999.0, qualidade="ok"),   # 04/12 00:00 local: fora
            dict(ponto_id=ids["corrente_a"], ts_utc=datetime(2026, 12, 2, 12, 0), valor=5.0, qualidade="ok"),   # fora
        ])
    import api.app as modulo
    monkeypatch.setattr(modulo, "agora_utc", lambda: datetime(2026, 12, 4, 15, 0))
    return TestClient(criar_app(cfg, engine)), disp


def test_exporta_uma_aba_por_grandeza(cliente):
    c, disp = cliente
    r = c.get(f"/api/dispositivos/{disp}/exportar", params={"inicio": "2026-12-03", "fim": "2026-12-03", "grandezas": ["tensao_an", "corrente_a"]})
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("application/vnd.openxmlformats")
    assert 'filename="SIM_WEG_MMW02_20261203_20261203.xlsx"' in r.headers["content-disposition"]
    wb = load_workbook(io.BytesIO(r.content))
    assert wb.sheetnames == ["tensao_an", "corrente_a"]
    v = [row[1] for row in wb["tensao_an"].iter_rows(min_row=8, values_only=True)]
    assert v == [220.1, 219.8, 221.0]
    assert wb["corrente_a"]["A8"].value == "Sem leituras no período"


def test_validacoes(cliente):
    c, disp = cliente
    url = f"/api/dispositivos/{disp}/exportar"
    base = {"inicio": "2026-12-03", "fim": "2026-12-03"}
    assert c.get(url, params=base).status_code == 422                                              # sem grandeza
    assert c.get(url, params={**base, "grandezas": "nao_existe"}).status_code == 422
    assert c.get(url, params={"inicio": "2026-12-04", "fim": "2026-12-03", "grandezas": "tensao_an"}).status_code == 422
    assert c.get(url, params={"inicio": "2026-01-01", "fim": "2026-12-03", "grandezas": "tensao_an"}).status_code == 422
    assert c.get("/api/dispositivos/999/exportar", params={**base, "grandezas": "tensao_an"}).status_code == 404
