from pathlib import Path

import pytest

from coletor.blocos import dividir_bloco, montar_blocos
from coletor.mapa import ErroMapa, carregar_mapa

RAIZ = Path(__file__).resolve().parents[2]
MAPA_WEG = RAIZ / "config" / "mapas" / "weg_mmw02.csv"
MAPA_SCH = RAIZ / "config" / "mapas" / "schneider_gologic_em3261.csv"
MAPA_APF = RAIZ / "config" / "mapas" / "schneider_easylogic_apf.csv"

CABECALHO = "grandeza,descricao,funcao,endereco,base,tipo,word_order,escala,unidade,grupo,verificado,obs\n"


def test_mapas_reais_carregam():
    weg = carregar_mapa(MAPA_WEG)
    sch = carregar_mapa(MAPA_SCH)
    assert len(weg) > 50 and len(sch) > 40


def test_mapa_filtro_apf():
    """Endereços conferidos com o 'APF MODBUS2 Communication protocols 20230302' (base 0, hex)."""
    apf = {p.grandeza: p for p in carregar_mapa(MAPA_APF)}
    assert apf["corrente_carga_a"].endereco == 0x0000 and apf["corrente_carga_a"].tipo == "FLOAT32"
    assert apf["corrente_a"].endereco == 0x0028 and apf["thd_corrente_a"].endereco == 0x002E
    assert apf["tensao_an"].endereco == 0x0076 and apf["thd_tensao_c"].endereco == 0x0086
    assert apf["barramento_cc_negativo"].endereco == 0x009C
    assert apf["status_em_operacao"].funcao == 2 and apf["status_em_operacao"].endereco == 0x0001
    assert apf["alarme_fonte_alimentacao"].endereco == 0x004D and apf["alarme_fonte_alimentacao"].tipo == "BIT"
    assert all(p.funcao in (2, 3) for p in apf.values())  # o coletor só lê o filtro
    assert all(p.verificado for p in apf.values())  # conferido com a IHM em campo (2026-12-01)
    # o protocolo limita a 50 valores analógicos por quadro (100 registradores)
    assert all(b.quantidade <= 100 for b in montar_blocos(list(apf.values())))


def test_base1_convertida_para_protocolo():
    sch = {p.grandeza: p for p in carregar_mapa(MAPA_SCH)}
    p = sch["energia_ativa_importada"]
    assert p.endereco_manual == 3304 and p.endereco == 3303
    assert p.tipo == "INT64" and p.n_registros == 4
    assert p.escala == pytest.approx(0.001) and p.unidade == "kWh"


def test_base0_mantida():
    weg = {p.grandeza: p for p in carregar_mapa(MAPA_WEG)}
    assert weg["tensao_an"].endereco == 4
    assert weg["tensao_an"].funcao == 4


def test_a_verificar_nao_utilizavel(tmp_path):
    arq = _mapa(tmp_path, ["e64,E,04,12008,0,INT64,ABCD,A_VERIFICAR,A_VERIFICAR,energia,nao,",
                           "e32,E,04,304,0,FLOAT32,ABCD,1,kWh,energia,nao,"])
    pontos = {p.grandeza: p for p in carregar_mapa(arq)}
    assert not pontos["e64"].utilizavel
    assert pontos["e32"].utilizavel


def test_energia_64_bits_do_mmw02():
    """Tabela de 64 bits do MMW02: FLOAT64 em Wh com as words invertidas (conferido em campo, 2026-12-04)."""
    weg = {p.grandeza: p for p in carregar_mapa(MAPA_WEG)}
    p = weg["energia_ativa_importada"]
    assert (p.tipo, p.word_order, p.escala, p.unidade) == ("FLOAT64", "CDAB", 0.001, "kWh") and p.utilizavel
    assert weg["fp_caracteristica_total"].tipo == "INT32"


def test_unidade_vazia_e_adimensional():
    weg = {p.grandeza: p for p in carregar_mapa(MAPA_WEG)}
    assert weg["fp_total"].unidade == "" and weg["fp_total"].utilizavel


def _mapa(tmp_path, linhas):
    arq = tmp_path / "m.csv"
    arq.write_text(CABECALHO + "\n".join(linhas) + "\n", encoding="utf-8")
    return arq


def test_funcao_de_escrita_recusada(tmp_path):
    arq = _mapa(tmp_path, ["x,X,06,10,0,UINT16,ABCD,1,,status,nao,"])
    with pytest.raises(ErroMapa, match="somente leitura"):
        carregar_mapa(arq)


def test_sobreposicao_detectada(tmp_path):
    arq = _mapa(tmp_path, ["a,A,03,10,0,FLOAT32,ABCD,1,V,instantaneo,nao,", "b,B,03,11,0,FLOAT32,ABCD,1,V,instantaneo,nao,"])
    with pytest.raises(ErroMapa, match="sobrepõem"):
        carregar_mapa(arq)


def test_blocos_contiguos_e_limites():
    weg = [p for p in carregar_mapa(MAPA_WEG) if p.grupo == "instantaneo"]
    blocos = montar_blocos(weg, max_registros=60, max_buraco=6)
    # todos os pontos aparecem exatamente uma vez
    assert sorted(p.grandeza for b in blocos for p in b.pontos) == sorted(p.grandeza for p in weg)
    for b in blocos:
        assert b.quantidade <= 60
        for p in b.pontos:
            assert b.inicio <= p.endereco and p.fim <= b.fim


def test_blocos_separam_por_buraco_grande():
    sch = [p for p in carregar_mapa(MAPA_SCH) if p.grupo == "energia"]
    blocos = montar_blocos(sch, max_registros=125, max_buraco=0)
    inicios = [b.inicio for b in blocos]
    assert 2699 in inicios and 3303 in inicios  # FLOAT32 2700 e INT64 3304 (base 1)


def test_dividir_bloco():
    weg = [p for p in carregar_mapa(MAPA_WEG) if p.grupo == "demanda"]
    (bloco,) = montar_blocos(weg, max_registros=60, max_buraco=0)
    partes = dividir_bloco(bloco)
    assert len(partes) == len(weg)
    assert all(b.quantidade == 2 for b in partes)
