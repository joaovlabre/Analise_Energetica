"""Diagrama unifilar definido em YAML + valores ao vivo em lote."""
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import insert

from api.app import criar_app
from armazenamento import esquema as E
from armazenamento.gravador import sincronizar_dispositivos
from comum.config import carregar_config
from comum.diagramas import carregar_diagramas
from comum.tempo import agora_utc

RAIZ = Path(__file__).resolve().parents[2]


@pytest.fixture
def cliente(tmp_path):
    cfg = carregar_config(RAIZ / "config/dispositivos.simulador.yaml")
    cfg.banco.url = f"sqlite:///{(tmp_path / 't.db').as_posix()}"
    engine = E.criar_engine(cfg.banco.url)
    E.criar_tabelas(engine)
    ids = sincronizar_dispositivos(engine, cfg)
    agora = agora_utc()
    with engine.begin() as con:
        con.execute(insert(E.valor_atual), [
            dict(dispositivo_id=ids["SIM_SCH_EM3261"], grandeza="potencia_ativa_total", ts_utc=agora, valor=123.4, unidade="kW", qualidade="ok", grupo="instantaneo"),
            dict(dispositivo_id=ids["SIM_WEG_MMW02"], grandeza="potencia_ativa_total", ts_utc=agora, valor=456.7, unidade="kW", qualidade="timeout", grupo="instantaneo"),
        ])
        con.execute(insert(E.estado_comunicacao), [
            dict(dispositivo_id=ids["SIM_SCH_EM3261"], online=True, ts_ultima_ok_utc=agora, ts_atualizacao_utc=agora, pedidos_ok=1, pedidos_falha=0),
            dict(dispositivo_id=ids["SIM_WEG_MMW02"], online=False, ts_ultima_ok_utc=None, ts_atualizacao_utc=agora, pedidos_ok=0, pedidos_falha=1),
        ])
    return TestClient(criar_app(cfg, engine)), ids, cfg


def test_unifilar_geral(cliente):
    c, ids, cfg = cliente
    assert [d["slug"] for d in c.get("/api/diagramas").json()] == ["unifilar-geral"]
    d = c.get("/api/diagramas/unifilar-geral").json()
    assert d["barra"]["tensao_kv"] == 13.8 and len(d["transformadores"]) == 6
    tr = {t["nome"]: t for t in d["transformadores"]}
    assert [t["potencia_kva"] for t in d["transformadores"]] == [75, 112.5, 500, 1000, 1000, 1000]  # tabela da planta + TR-06
    assert tr["TR-03"]["medidor"]["dispositivo_id"] == ids["SIM_SCH_EM3261"] and tr["TR-03"]["impedancia_pct"] == 4.65
    assert tr["TR-04"]["medidor"] is None and tr["TR-04"]["impedancia_pct"] == 5.44
    assert [(c["nome"], c["dispositivo_id"]) for c in tr["TR-04"]["ccms"]] == [("CCM1", ids["SIM_WEG_MMW02"]), ("CCM5", ids["SIM_WAGO"])]
    assert [c["nome"] for c in tr["TR-05"]["ccms"]] == ["CCM2", "CCM4"] and tr["TR-03"]["ccms"] == []
    assert tr["TR-03"]["filtro"]["dispositivo_id"] == ids["SIM_SCH_APF"] and tr["TR-03"]["filtro"]["icone"] == "schneider_apf"
    assert tr["TR-04"]["filtro"] is None
    assert tr["TR-05"]["medidor"] is None and tr["TR-05"]["ligacao"] == "Dyn1"
    assert tr["TR-02"]["area"] == "Compressores"
    banco = tr["TR-05"]["banco_capacitores"]
    assert banco["dispositivo_id"] == ids["SIM_SCH_VPL12"] and banco["icone"] == "schneider_vpl12"
    assert banco["fase_tc"] == "A" and banco["estagios"] == 12 and banco["potencia_kvar"] == 386.1
    assert tr["TR-03"]["banco_capacitores"] is None
    assert tr["TR-06"]["tensao_secundaria_kv"] == 0.38 and tr["TR-06"]["ligacao"] == "Dyn1"
    assert tr["TR-06"]["impedancia_pct"] is None  # Z e In a definir
    pel = tr["TR-06"]["ccms"][0]
    assert tr["TR-06"]["medidor"] is None and pel["nome"] == "CCM Peletizado" and pel["dispositivo_id"] == ids["SIM_WAGO_TR06"]
    assert pel["pendencia"].startswith("descobrir endereço Modbus")
    assert c.get("/api/diagramas/nao-existe").status_code == 404
    for pagina in ("/diagramas", "/diagramas/unifilar-geral"):
        r = c.get(pagina)
        assert r.status_code == 200 and "SGE" in r.text


def test_ao_vivo_em_lote(cliente):
    c, ids, _ = cliente
    itens = [{"dispositivo_id": ids["SIM_SCH_EM3261"], "grandezas": ["potencia_ativa_total"]},
             {"dispositivo_id": ids["SIM_WEG_MMW02"], "grandezas": ["potencia_ativa_total", "nao_existe"]}]
    r = c.post("/api/ao_vivo", json={"itens": itens}).json()
    sch, weg = r[str(ids["SIM_SCH_EM3261"])], r[str(ids["SIM_WEG_MMW02"])]
    assert sch["online"] is True and sch["valores"]["potencia_ativa_total"]["valor"] == 123.4
    assert weg["online"] is False and weg["valores"]["potencia_ativa_total"]["qualidade"] == "timeout"
    assert "nao_existe" not in weg["valores"]


def test_diagrama_com_medidor_desconhecido_e_recusado(cliente, tmp_path):
    _, _, cfg = cliente
    arq = tmp_path / "d.yaml"
    arq.write_text("slug: x\nnome: X\nbarra: {nome: B}\ntransformadores:\n  - nome: T\n    medidor: {dispositivo: NAO_EXISTE}\n", encoding="utf-8")
    cfg.diagramas = [str(arq)]
    with pytest.raises(ValueError):
        carregar_diagramas(cfg)
    arq.write_text("slug: x\nnome: X\nbarra: {nome: B}\ntransformadores:\n  - nome: T\n    filtro: {dispositivo: NAO_EXISTE}\n", encoding="utf-8")
    with pytest.raises(ValueError, match="filtro"):
        carregar_diagramas(cfg)
    arq.write_text("slug: x\nnome: X\nbarra: {nome: B}\ntransformadores:\n  - nome: T\n    banco_capacitores: {dispositivo: NAO_EXISTE}\n", encoding="utf-8")
    with pytest.raises(ValueError, match="banco_capacitores"):
        carregar_diagramas(cfg)


def test_detalhe_do_medidor(cliente):
    c, ids, _ = cliente
    d = c.get(f"/api/dispositivos/{ids['SIM_SCH_EM3261']}/detalhe").json()
    assert d["nome"] == "SIM_SCH_EM3261" and d["mapa"] == "schneider_gologic_em3261.csv"
    assert d["barramento"]["tipo"] == "tcp" and d["estado"]["online"] is True
    assert "tensao_" in d["faixas"] and d["demanda_calculada"] == {}
    assert c.get("/api/dispositivos/999/detalhe").status_code == 404


def test_filtro_com_tc_do_medidor(cliente):
    c, ids, _ = cliente
    d = c.get("/api/diagramas/unifilar-geral").json()
    tr3 = next(t for t in d["transformadores"] if t["nome"] == "TR-03")
    assert tr3["filtro"]["tc_do_medidor"] is True
    det = c.get(f"/api/dispositivos/{ids['SIM_SCH_APF']}/detalhe").json()
    assert det["tela"] == "filtro" and det["filtro"]["transformador"] == "TR-03" and det["filtro"]["potencia_kva"] == 500
    assert det["filtro"]["tc_compartilhado"] == {"dispositivo_id": ids["SIM_SCH_EM3261"], "nome": "SIM_SCH_EM3261"}
    med = c.get(f"/api/dispositivos/{ids['SIM_SCH_EM3261']}/detalhe").json()
    assert med["tela"] == "medidor" and med["filtro"] is None
    telas = {x["nome"]: x["tela"] for x in c.get("/api/dispositivos").json()}
    assert telas == {"SIM_SCH_APF": "filtro", "SIM_SCH_EM3261": "medidor", "SIM_WEG_MMW02": "medidor", "SIM_SCH_VPL12": "controlador_fp",
                     "SIM_WAGO": "medidor", "SIM_WEG_MMW02_CCM4": "medidor", "SIM_WEG_MMW02_CCM2": "medidor", "SIM_WAGO_TR06": "medidor"}


def test_tc_do_medidor_sem_medidor_e_recusado(cliente, tmp_path):
    _, _, cfg = cliente
    arq = tmp_path / "d.yaml"
    arq.write_text("slug: x\nnome: X\nbarra: {nome: B}\ntransformadores:\n  - nome: T\n"
                   "    filtro: {dispositivo: SIM_SCH_APF, tc_do_medidor: true}\n", encoding="utf-8")
    cfg.diagramas = [str(arq)]
    with pytest.raises(ValueError, match="tc_do_medidor"):
        carregar_diagramas(cfg)


def test_filtro_com_tabela_de_fases(cliente):
    c, _, _ = cliente
    tr3 = next(t for t in c.get("/api/diagramas/unifilar-geral").json()["transformadores"] if t["nome"] == "TR-03")
    fases = tr3["filtro"]["fases"]
    assert [l["rotulo"] for l in fases] == ["THDi %", "FP carga"]
    assert fases[0]["grandezas"] == ["thd_corrente_a", "thd_corrente_b", "thd_corrente_c"] and fases[0]["casas"] == 1
    assert fases[1]["grandezas"] == ["fp_carga_a", "fp_carga_b", "fp_carga_c"]
    assert tr3["medidor"]["fases"] == []  # medidor continua com o valor único


def test_linha_de_fases_exige_tres_grandezas(cliente, tmp_path):
    _, _, cfg = cliente
    arq = tmp_path / "d.yaml"
    arq.write_text("slug: x\nnome: X\nbarra: {nome: B}\ntransformadores:\n  - nome: T\n"
                   "    filtro: {dispositivo: SIM_SCH_APF, fases: [{rotulo: FP, grandezas: [fp_a, fp_b]}]}\n", encoding="utf-8")
    cfg.diagramas = [str(arq)]
    with pytest.raises(Exception):
        carregar_diagramas(cfg)


def test_trafo_com_ccms():
    from comum.diagramas import Transformador
    t = Transformador.model_validate({
        "nome": "TR-X",
        "ccms": [
            {"nome": "CCM1", "dispositivo": "A", "icone": "weg_mmw02"},
            {"nome": "CCM5", "dispositivo": "B", "icone": "wago_2857"},
        ],
    })
    assert [c.nome for c in t.ccms] == ["CCM1", "CCM5"] and t.medidor is None
    assert all(c.grandeza == "potencia_ativa_total" for c in t.ccms)


def test_ccms_validacao(tmp_path):
    import yaml
    from comum.config import carregar_config
    from comum.diagramas import carregar_diagramas
    cfg = carregar_config("config/dispositivos.simulador.yaml")
    nomes = [d.nome for d in cfg.dispositivos][:2]
    base = {"slug": "t", "nome": "t", "barra": {"nome": "B"}}
    casos = {
        "repetido": [{"nome": "CCM1", "dispositivo": nomes[0]}, {"nome": "CCM1", "dispositivo": nomes[1]}],
        "grandezas": [{"nome": "CCM1", "dispositivo": nomes[0]},
                      {"nome": "CCM2", "dispositivo": nomes[1], "grandeza": "corrente_a"}],
        "inexistente": [{"nome": "CCM1", "dispositivo": "NAO_EXISTE"}],
    }
    for nome, ccms in casos.items():
        arq = tmp_path / f"{nome}.yaml"
        arq.write_text(yaml.safe_dump({**base, "transformadores": [{"nome": "TR", "ccms": ccms}]}), encoding="utf-8")
        cfg.diagramas = [str(arq)]
        with pytest.raises(ValueError):
            carregar_diagramas(cfg)
    ok = tmp_path / "ok.yaml"
    ok.write_text(yaml.safe_dump({**base, "transformadores": [{"nome": "TR", "ccms": [
        {"nome": "CCM1", "dispositivo": nomes[0]}, {"nome": "CCM5", "dispositivo": nomes[1]}]}]}), encoding="utf-8")
    cfg.diagramas = [str(ok)]
    assert len(carregar_diagramas(cfg)[0].transformadores[0].ccms) == 2


def test_controlador_fp_e_referencia_total(cliente):
    c, ids, _ = cliente
    det = c.get(f"/api/dispositivos/{ids['SIM_SCH_VPL12']}/detalhe").json()
    assert det["tela"] == "controlador_fp" and det["filtro"] is None
    assert det["controlador"] == {"transformador": "TR-05", "potencia_kva": 1000, "potencia_kvar": 386.1, "estagios": 12, "fase_tc": "A"}
    assert c.get(f"/api/dispositivos/{ids['SIM_WEG_MMW02']}/detalhe").json()["controlador"] is None
    d = c.get("/api/diagramas/unifilar-geral").json()
    assert d["niveis"] == 2
    tr5 = next(t for t in d["transformadores"] if t["nome"] == "TR-05")
    assert tr5["referencia_total"]["dispositivo_id"] == ids["SIM_SCH_VPL12"] and tr5["referencia_total"]["rotulo"] == "VL12"
    ccm2 = tr5["ccms"][0]
    assert ccm2["nome"] == "CCM2" and ccm2["inclui"] == ["CCM3"] and ccm2["pendencia"] is None
