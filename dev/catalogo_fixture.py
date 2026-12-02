"""Estrae da un DB_Catalogo.xlsx i valori dei 4 fogli come li restituirebbe Google Sheets (getValues) e il
risultato del validatore Python, in JSON su stdout. Serve a dev/test_catalogo.mjs (parità Python ↔ Apps Script)
e al server di sviluppo (catalogo pubblicato in locale). Solo sviluppo.
Uso: python3 -I dev/catalogo_fixture.py <repo_root> [xlsx] [--negativo]
  --negativo applica le stesse modifiche di tests/test_integrita.py (R1–R4) più pillar e domini fuori lista.
"""
import sys, os, json, shutil, tempfile
import openpyxl

ROOT = os.path.abspath(sys.argv[1])
args = [a for a in sys.argv[2:] if not a.startswith("--")]
src = args[0] if args else os.path.join(ROOT, "db/DB_Catalogo.xlsx")
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import validate as V
from common import SERVIZI_COLS, ATTIVITA_COLS, PILLAR_COLS

tmp = tempfile.mkdtemp()
db = os.path.join(tmp, "db.xlsx")
shutil.copy(src, db)
if "--negativo" in sys.argv:
    wb = openpyxl.load_workbook(db)
    ws, wa, wp = wb["SERVIZI"], wb["ATTIVITA"], wb["PILLAR"]
    S = lambda c: SERVIZI_COLS.index(c) + 1
    A = lambda c: ATTIVITA_COLS.index(c) + 1
    r = ws.max_row + 1                     # R2: servizio attivo senza attività
    for c in range(1, ws.max_column + 1):
        v = ws.cell(2, c).value
        ws.cell(r, c, None if isinstance(v, str) and v.startswith("=") else v)
    ws.cell(r, S("ID_SERVIZIO"), "CL-TST"); ws.cell(r, S("DIP_OWNER"), "CL"); ws.cell(r, S("STATO"), "Da validare")
    ws.cell(r + 1, S("ID_SERVIZIO"), "CL-BZ"); ws.cell(r + 1, S("DIP_OWNER"), "CL"); ws.cell(r + 1, S("STATO"), "Bozza")
    ws.cell(r + 1, S("SERVIZIO"), "Bozza vuota"); ws.cell(r + 1, S("FONTE"), "test")
    ws.cell(3, S("PILLAR_AGGIUNTIVI"), "Inesistente; Legal & Corporate")          # R5 pillar + ripetuto
    ws.cell(4, S("ENTITA"), "ACME"); ws.cell(5, S("LIVELLO_COMPLETEZZA"), 7); ws.cell(6, S("ID_SERVIZIO"), "XX-1")
    ws.cell(7, S("ROUND_INCLUSI"), -1); ws.cell(8, S("AMBITO"), "Ambito ignoto"); ws.cell(9, S("DIP_OWNER"), "TP")
    r2 = wa.max_row + 1                    # R1 attività orfana, R3 ID duplicato, R4 ore incoerenti
    for i, c in enumerate(ATTIVITA_COLS):
        v = wa.cell(2, i + 1).value
        wa.cell(r2, i + 1, None if isinstance(v, str) and v.startswith("=") else v)
    wa.cell(r2, 1, "CL-NONE-010"); wa.cell(r2, 2, "CL-NONE")
    wa.cell(r2 + 1, 1, wa.cell(2, 1).value); wa.cell(r2 + 1, 2, wa.cell(2, 2).value); wa.cell(r2 + 1, A("ATTIVITA"), "duplicato")
    wa.cell(r2 + 1, A("FONTE"), "test"); wa.cell(r2 + 1, A("SEQ"), wa.cell(2, A("SEQ")).value)
    wa.cell(3, A("ORE_MIN"), 10); wa.cell(3, A("ORE_MAX"), 2.5); wa.cell(4, A("QUANDO"), "Mai"); wa.cell(5, A("GG_MAX"), 99999)
    wa.cell(6, A("SEQ"), "x"); wa.cell(7, A("QTA_STD"), -2)
    rp = wp.max_row + 1
    wp.cell(rp, 1, "Legal & Corporate"); wp.cell(rp, 3, "Altro"); wp.cell(rp, 5, "Forse")    # duplicato + domini
    wp.cell(rp + 1, 1, "Vuoto trasversale"); wp.cell(rp + 1, 3, "Trasversale"); wp.cell(rp + 1, 5, "Sì")
    wb.save(db)


def values(ws):
    """Come getValues(): celle vuote = '', formule = '' (nessun valore in cache nell'xlsx generato)."""
    out = []
    for row in ws.iter_rows(values_only=True):
        out.append(["" if v is None else v for v in row])
    while out and all(v == "" for v in out[-1]):
        out.pop()
    return out


wbv = openpyxl.load_workbook(db, data_only=True)
sheets = {n: values(wbv[n]) for n in ("SERVIZI", "ATTIVITA", "PILLAR", "_LISTE")}
s, a, amb, pil = V.load(db)
E, W = V.validate(s, a, amb, pil)
shutil.rmtree(tmp, ignore_errors=True)
print(json.dumps({"sheets": sheets, "python": {"errori": E, "avvisi": W}}, ensure_ascii=False, default=str))
