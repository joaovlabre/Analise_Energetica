"""API da tela do multimedidor: demanda/energia por posto e regras de alarme no detalhe (SQLite)."""
from datetime import datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import insert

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
    ids = sincronizar_dispositivos(engine, cfg)
    disp = ids["SIM_WEG_MMW02"]
    ini = datetime(2026, 12, 3, 3, 0)  # 03/12 00:00 local
    with engine.begin() as con:
        for g, u, kwh in (("energia_ativa_importada", "kWh", 25.0), ("energia_reativa_importada", "kvarh", 20.0)):
            con.execute(insert(E.energia_intervalo), [
                dict(ts_inicio_utc=ini + timedelta(minutes=15 * i), intervalo_min=15, dispositivo_id=disp, grandeza=g, consumo=kwh,
                     unidade=u, qualidade="ok", ts_calculo_utc=ini) for i in range(96)])
        con.execute(insert(E.ponto), [dict(dispositivo_id=disp, grandeza=g, unidade=u) for g, u in
                                      (("fp_total", ""), ("tensao_an", "V"), ("frequencia", "Hz"))])
        con.execute(insert(E.alarme).values(regra="fp_baixo", dispositivo_id=disp, grandeza="fp_total", descricao="FP", severidade="media",
                                            condicao="abs_abaixo", limite=0.92, ts_inicio_utc=ini, valor_inicio=0.78))
    import api.app as modulo
    monkeypatch.setattr(modulo, "agora_utc", lambda: datetime(2026, 12, 3, 20, 0))
    return TestClient(criar_app(cfg, engine)), disp


def test_demanda_energia_dia_e_mes(cliente):
    c, disp = cliente
    r = c.get(f"/api/dispositivos/{disp}/demanda_energia").json()  # padrão: hoje (03/12, local)
    assert r["periodo"] == "dia" and r["inicio"] == "2026-12-03" and len(r["intervalos"]) == 96
    assert r["postos"] == {"ponta_inicio": "18:00", "ponta_fim": "21:00", "dias_semana": [0, 1, 2, 3, 4]}
    res = r["resumo"]
    assert res["energia_ativa"]["ponta"] == pytest.approx(300.0) and res["energia_ativa"]["fora_ponta"] == pytest.approx(2100.0)
    assert res["demanda_ativa_max"]["ponta"] == pytest.approx(100.0) and res["demanda_reativa_max"]["fora_ponta"] == pytest.approx(80.0)
    m = c.get(f"/api/dispositivos/{disp}/demanda_energia", params={"periodo": "mes", "data": "2026-12-10"}).json()
    assert m["inicio"] == "2026-12-01" and [d["dia"] for d in m["dias"]] == ["2026-12-03"]
    assert c.get(f"/api/dispositivos/{disp}/demanda_energia", params={"periodo": "ano"}).status_code == 422
    assert c.get("/api/dispositivos/999/demanda_energia").status_code == 404
    vazio = c.get(f"/api/dispositivos/{disp}/demanda_energia", params={"data": "2026-12-01"}).json()
    assert vazio["intervalos"] == [] and vazio["resumo"]["fator_carga"] is None


def test_detalhe_traz_regras_de_alarme_do_medidor(cliente):
    c, disp = cliente
    det = c.get(f"/api/dispositivos/{disp}/detalhe").json()
    regras = {r["id"]: r for r in det["regras_alarme"]}
    assert regras["fp_baixo"]["grandezas"] == ["fp_total"] and regras["fp_baixo"]["ativas"][0]["grandeza"] == "fp_total"
    assert "tensao_fn_baixa_precaria" in regras and regras["tensao_fn_baixa_precaria"]["ativas"] == []
    assert not any(r["grandezas"] == [] for r in det["regras_alarme"])  # só regras de grandezas que o medidor tem
