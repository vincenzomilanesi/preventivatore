# ANALISI – Pillar › Practice › Aree di intervento (documento dello Studio, nov 2026) vs catalogo

Stato: **bozza di analisi (02/12/2026)**, nessuna modifica a catalogo o codice. Fonte: "Descrizione Pillar e Linee di
Servizio – ITA – Nov 2026" (docx, non nel repo). Catalogo confrontato: `db/DB_Catalogo.xlsx` del repo (stessi 80
servizi e ambiti del foglio reale, ma con i nomi pillar vecchi; il foglio reale su Drive non è stato riletto).

## 1. Il problema

Il documento dello Studio ha **tre livelli**: Pillar › **Practice** (descrizione, "Aree di intervento") › Area di
intervento. Il catalogo e il portale ne hanno **due**: Pillar › Ambito › Servizio; il dipartimento (`DIP_OWNER`) c'è
ma non si vede nei passi Ambito/Servizi.

Effetti concreti oggi:

| # | Effetto | Dove |
|---|---|---|
| E1 | Nel passo Ambito di Legal & Tax compaiono 18 ambiti (52 servizi) di 5 dipartimenti in un'unica lista alfabetica | `serviziPillar_` (`Logic.gs`), `stepAmbito` (`app.js`) |
| E2 | L'ambito è identificato **solo dal nome**: "Pareri e quesiti" raccoglie insieme ICL-PAR, TAX-XBV, TP-PAR, TP-FIP, TP-FNP, GM-PAR | idem; `draft.ambiti` = nomi |
| E3 | Gli ambiti del catalogo non sono le "Aree di intervento" del documento (nomi e tagli diversi) | `SERVIZI.AMBITO` |
| E4 | Practice e dipartimenti TO-BE (05/08) **non coincidono 1:1** (tabella §2) | `_LISTE › DIPARTIMENTI` |

## 2. Practice del documento ↔ dipartimenti del catalogo

| Pillar (doc) | Practice (doc) | Aree | Dip. catalogo | Servizi oggi | Nota |
|---|---|---|---|---|---|
| Legal & Tax | International Commercial Law | 5 | ICL | 8 (+AQ disattivo) | 1:1 (salvo ICL-CTE → Litigation) |
| Legal & Tax | Corporate Law | 3 | CL | 12 | 1:1 |
| Legal & Tax | Corporate Compliance | 4 | CNT (parte) | 0 | **CNT oggi → Tech & Law (P1)**: il doc mette la compliance in Legal & Tax |
| Legal & Tax | Labour Law | 6 | LAB | 0 | 1:1 |
| Legal & Tax | **Tax** | 6 | **TAX (IVA) + TP** | 4 + 19 | Il doc **unisce** TP e fiscalità internazionale a IVA in un'unica practice; TP è un'area, non una practice |
| Legal & Tax | Global Mobility | 5 | GM | 8 | 1:1 |
| Legal & Tax | **Customs Law** | 5 | TAX (parte) | 1 (TAX-DOG, Bozza) | Practice nuova, oggi dentro TAX |
| Legal & Tax | Real Estate – Legal & Tax | 4 | RE (parte) | 3–4 | |
| Legal & Tax | **Succession & Estate Planning** | 1 | RE (parte) | 1 (RE-SUC) | Practice nuova, oggi dentro RE |
| Legal & Tax | International Litigation & Arbitration | 4 | LIT | 0 (+ICL-CTE) | |
| Strategic Advisory | **M&A** | 2 | CF (parte) | ~12 | |
| Strategic Advisory | Special Situations | 5 | SSI (+CF?) | 0 | debt advisory / riorganizzazione CF da collocare |
| Strategic Advisory | Organization & People | 6 | OPE (+CF?) | 0 | CF-FOR, CF-GEN candidati |
| Strategic Advisory | Real Estate Investment & Development | 5 | RE (parte) | 1 (RE-PRJ, Bozza) | Decide P5: RE-PRJ è Strategic Advisory, non Legal & Tax |
| Strategic Advisory | *(nessuna)* | – | CF | CF-STR, CF-BP, CF-RPT, CF-BIL | **Buco**: "controllo di gestione e performance management" è nella descrizione del pillar ma non ha practice |
| Private Wealth | Private Wealth & Estate Planning | 3 | – | (RE-SUC/LOC/DIC via aggiuntivi) | Nessun dipartimento né Head |
| Private Wealth | Wealth Transition & Capital Deployment | 2 | – | 0 | |
| Tech & Law | AI & Digital Governance | 2 | CNT (parte) | 0 | |
| Tech & Law | Data Governance & Cybersecurity | 2 | CNT (parte) | 0 | |
| Tech & Law | Digital Business & Technology Contracts | 2 | CNT (parte) | 0 | sovrapposizione con ICL "contratti software/SaaS" |

Totale documento: 4 pillar, **19 practice**, 72 aree. Catalogo: 12 dipartimenti, 28 ambiti (18 visibili in Legal & Tax).

## 3. Collocazione proposta dei servizi (Practice › Area di intervento)

Legenda affidabilità: ● chiara dal testo del documento · ◐ ragionevole, da confermare · ○ dubbia (decide lo Studio).

### Legal & Tax

| Servizio | Practice › Area proposta | |
|---|---|---|
| ICL-RED, ICL-REV, ICL-NEG | ICL › Contrattualistica di impresa | ● |
| ICL-PAR | ICL › Contrattualistica di impresa (o ambito "Pareri" della practice) | ◐ |
| ICL-GCR, ICL-RCE | ICL › Gestione delle crisi contrattuali, cessazione dei rapporti e recupero crediti | ● |
| ICL-PAG | ICL › Pagamenti internazionali e Trade Finance | ● |
| ICL-CTE | Litigation › Contenzioso cross-border e arbitrato internazionale (owner resta ICL?) | ○ |
| CL-COS-V01, CL-COS-V02, CL-JV, CL-SOC | CL › Veicoli societari, assetti parasociali e joint venture | ● |
| CL-GOV, CL-SEG | CL › Segreteria societaria e governance operativa | ● |
| CL-MNA-V01, CL-MNA-V02, CL-OST-V01…V04 | CL › Operazioni societarie e sul capitale | ● |
| TP-PRE, TP-LF-V01, TP-LF-V02, TP-BMK, TP-BRF, TP-AGG, TP-YEA | Tax › Transfer Pricing e rapporti infragruppo | ● |
| TP-POL, TP-CTR, TP-CTC, TP-CTS, TP-CTX, TP-FIN, TP-SRV, TP-ROY, TP-PAR | Tax › Transfer Pricing e rapporti infragruppo | ● |
| TP-FIP, TP-FSO | Tax › Fiscalità internazionale e investimenti cross-border | ● |
| TP-FNP | Tax › Fiscalità delle operazioni straordinarie e delle riorganizzazioni | ● |
| TP-VER | Tax › Verifiche fiscali e contenzioso tributario | ● |
| TAX-IVA, TAX-XBV | Tax › IVA nelle operazioni domestiche, intra-UE ed extra-UE | ● |
| TAX-APP | Tax › Fiscalità internazionale e investimenti cross-border | ◐ |
| TAX-CIS (UK) | Tax › Fiscalità internazionale (non è IVA: ritenuta per appalti edili UK) | ○ |
| TAX-DOG | Customs Law › Pianificazione doganale (servizio generico: forse da spezzare) | ◐ |
| GM-ASS, GM-AES | GM › Strutturazione delle assegnazioni internazionali | ● |
| GM-AIT | GM › Strutturazione delle assegnazioni (o Immigrazione e diritto al lavoro) | ◐ |
| GM-VIT, GM-VES | GM › Immigrazione e diritto al lavoro | ● |
| GM-CIT | GM › Immigrazione e diritto al lavoro (la cittadinanza non è nel documento) | ○ |
| GM-CAE | GM › Fiscalità e previdenza | ◐ |
| GM-PAR | GM › Fiscalità e previdenza (o ambito "Pareri" della practice) | ◐ |
| RE-CMP | RE L&T › Due diligence, acquisizione e dismissione di asset immobiliari | ● |
| RE-LOC | RE L&T › Sviluppo, gestione e messa a reddito degli immobili | ● |
| RE-DIC | RE L&T › Sviluppo, gestione e messa a reddito (o Private Wealth › Private Wealth Tax Planning) | ○ |
| RE-SUC | Succession & Estate Planning › Succession Planning & Estate Transfer | ◐ |

### Strategic Advisory

| Servizio | Practice › Area proposta | |
|---|---|---|
| CF-SEL, CF-MKP | M&A › Sell-Side Advisory | ● |
| CF-BUY, CF-PMI | M&A › Buy-Side Advisory | ● |
| CF-ASS, CF-INV, CF-FDD, CF-IND | M&A (sell e buy: area "trasversale M&A"?) | ◐ |
| CF-FUS | M&A (o lasciato a Corporate Law: doppione con CL-OST) | ○ |
| CF-VAL, CF-PER | M&A (il documento cita la valutazione solo dentro sell/buy-side) | ◐ |
| CF-ECR | M&A › Sell-Side (o Special Situations › Value Recovery: "ingresso di nuovi capitali") | ○ |
| CF-PDE, CF-BNK | Special Situations › Financial & Operational Restructuring (il debt advisory non è nel documento) | ○ |
| CF-RIO | Special Situations (o O&P › Organizational Assessment & Design) | ○ |
| CF-GEN | O&P › Leadership & Management Development ("passaggi generazionali") o Private Wealth | ○ |
| CF-FOR | O&P › Leadership & Management Development | ◐ |
| CF-STR, CF-BP, CF-RPT, CF-BIL | **nessuna practice**: "controllo di gestione e performance management" | ○ |
| RE-PRJ | RE Investment & Development › Development, Repositioning & Value Creation | ◐ |

### Private Wealth e Tech & Law

Nessun servizio proprio. Private Wealth oggi vede RE-SUC, RE-LOC, RE-DIC tramite `PILLAR_AGGIUNTIVI` (P2): di questi,
secondo il documento, solo RE-SUC (successioni) e forse RE-DIC (fiscalità del patrimonio) hanno senso; RE-LOC è
gestione immobiliare.

## 4. Modello proposto (da decidere prima di S2–S8)

1. **Livello Practice nel catalogo**: foglio `PRACTICE` (COD, PRACTICE, PILLAR, DIP, HEAD, ORDINE, DESCRIZIONE dal
   documento, ATTIVO) e colonna `PRACTICE` in `SERVIZI`. Il pillar di origine di un servizio diventa quello della sua
   practice (sostituisce la mappa dipartimento → pillar P1). `DIP_OWNER` resta per Head, entità, prefisso ID e permessi.
2. **Ambito = Area di intervento** del documento, univoco **dentro la practice** (chiave practice + ambito): "Pareri e
   quesiti" può esistere in più practice senza mescolarsi.
3. **Portale**: passo Ambito a blocchi Pillar › Practice (titolo practice, poi le sue aree con servizi); nessun passo
   in più. Con i pillar secondari (S1) i blocchi diventano: principale › sue practice, poi ogni secondario › sue practice.
4. **Aree senza servizi** non compaiono (come oggi i pillar senza servizi); practice senza servizi idem.
5. Allineamento con un menu come "Allinea pillar ufficiali" (anteprima, conferma, copia di sicurezza), non a mano e non
   rigenerando il catalogo dal repo.
