"""Genera la guida utente interattiva del Preventivatore (un solo file HTML, immagini incluse).

Uso:  python3 -I scripts/guida_build.py .
Input:  output/guida/*.png + scenes.json (da dev/guida_cattura.cjs)
Output: docs/guida/Guida_Preventivatore.html  (anche stampabile in PDF: una pagina per scena, A4 orizzontale)
"""
import base64
import io
import json
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(sys.argv[1] if len(sys.argv) > 1 else '.').resolve()
SRC = ROOT / 'output' / 'guida'
OUT = ROOT / 'docs' / 'guida' / 'Guida_Preventivatore.html'
SCALA = 1.5            # deviceScaleFactor delle catture
X0, X1 = 150, 1210     # ritaglio orizzontale comune (px CSS): via i margini vuoti

# tipo della scheda → colore della barra: fai (azione), leggi (risultato), opz (facoltativo), att (attenzione)
SCENE = [
    {'id': 'accesso', 'cap': 1, 'tab': 'Accedi', 'img': 's00a_email', 'y': (70, 560), 'x': (330, 1030),
     'titolo': 'Accesso con l\'e-mail dello Studio',
     'intro': 'Non ci sono password: si entra con l\'indirizzo e-mail dello Studio e un codice usa e getta.',
     'note': [
         {'k': 'email', 't': 'fai', 'h': 'E-mail', 'p': 'Scrivi il tuo indirizzo dello Studio. Sono ammessi solo gli utenti abilitati dall\'amministratore.'},
         {'k': 'invia', 't': 'fai', 'h': 'Ricevi il codice', 'p': 'Premi il pulsante: arriva per e-mail un codice di 6 cifre. Se non lo vedi entro un minuto, controlla lo spam.'},
     ]},
    {'id': 'codice', 'cap': 1, 'tab': 'Codice', 'img': 's00_accesso', 'y': (70, 560), 'x': (330, 1030),
     'titolo': 'Codice di accesso',
     'intro': 'Il codice vale pochi minuti e una sola volta. La sessione resta aperta sul tuo browser.',
     'note': [
         {'k': 'otp', 't': 'fai', 'h': 'Codice', 'p': 'Copia le 6 cifre dalla mail. Nella fase di prova il messaggio arriva da un account personale di Vincenzo Milanesi.'},
         {'k': 'invia', 't': 'fai', 'h': 'Accedi', 'p': 'Entri nell\'elenco Preventivi. Il primo caricamento può richiedere 5–10 secondi.'},
         {'r': {'x': 612, 'y': 440, 'w': 136, 'h': 22}, 't': 'opz', 'h': 'Usa un\'altra e-mail', 'p': 'Se hai sbagliato indirizzo torni al passo precedente.'},
     ]},
    {'id': 'elenco', 'cap': 1, 'tab': 'Preventivi', 'img': 's07_elenco', 'y': (0, 700),
     'titolo': 'Elenco Preventivi: il punto di partenza',
     'intro': 'Qui trovi tutti i preventivi dello Studio, in bozza o emessi. Da qui ne apri uno o ne inizi uno nuovo.',
     'note': [
         {'k': 'menu', 't': 'leggi', 'h': 'Menu', 'p': 'Preventivo = quello aperto ora; Preventivi = l\'elenco; Cestino = quelli eliminati (si possono ripristinare).'},
         {'k': 'nuovo', 't': 'fai', 'h': 'Nuovo preventivo', 'p': 'Apre i 5 passi guidati: Pillar, Cliente, Ambito, Servizi, Preventivo.'},
         {'k': 'filtri', 't': 'opz', 'h': 'Filtri', 'p': 'Cerca per numero, cliente o oggetto; filtra per stato, pillar, ambito, entità, anno, date, autore. "Azzera filtri" torna all\'elenco completo.'},
         {'r': {'x': 196, 'y': 486, 'w': 970, 'h': 103}, 't': 'leggi', 'h': 'Una riga = un preventivo', 'p': 'Numero (con la revisione), data di emissione, cliente, oggetto, stato e totale. Le bozze non hanno ancora numero: si vede il codice PRE-…'},
         {'k': 'apri', 't': 'fai', 'h': 'Apri, Duplica, Elimina', 'p': 'Apri per lavorarci; Duplica per partire da un preventivo simile; Elimina lo sposta nel Cestino.'},
         {'k': 'csv', 't': 'opz', 'h': 'Esporta CSV', 'p': 'Scarica l\'elenco filtrato per Excel.'},
     ]},
    {'id': 'pillar', 'cap': 2, 'tab': '1 · Pillar', 'img': 's01_pillar', 'y': (60, 620),
     'titolo': 'Passo 1 · Pillar',
     'intro': 'Il pillar decide quali servizi vedrai e il colore del preventivo (portale e PDF).',
     'note': [
         {'k': 'stepper', 't': 'leggi', 'h': 'I 5 passi', 'p': 'Il passo attivo è evidenziato. Puoi cliccare su un passo già fatto per tornarci: nulla si perde.'},
         {'k': 'card', 't': 'fai', 'h': 'Scegli il pillar', 'p': 'Un clic sulla scheda. Ogni pillar ha il suo colore: Legal & Tax azzurro, Strategic Advisory verde, Private Wealth rosso, Tech & Law giallo.'},
         {'k': 'meta', 't': 'leggi', 'h': 'Servizi disponibili', 'p': 'Quanti servizi del catalogo puoi offrire in quel pillar.'},
         {'r': {'x': 1118, 'y': 98, 'w': 66, 'h': 24}, 't': 'att', 'h': 'Salvataggio automatico', 'p': 'Non serve premere "Salva": ogni scelta viene salvata sul server. Attendi la scritta "Salvato" (5–10 secondi) prima di chiudere la pagina.'},
     ]},
    {'id': 'cliente', 'cap': 2, 'tab': '2 · Cliente', 'img': 's02_cliente', 'y': (60, 780),
     'titolo': 'Passo 2 · Cliente',
     'intro': 'L\'anagrafica arriva da eLibra e HubSpot: non devi riscrivere i dati del cliente.',
     'note': [
         {'k': 'titolo', 't': 'leggi', 'h': 'Bozza numerata', 'p': 'Dalla prima scelta il preventivo è una bozza (PRE-…) visibile nell\'elenco. Il numero ufficiale (es. 1/2026) arriva all\'emissione.'},
         {'k': 'cerca', 't': 'fai', 'h': 'Cerca', 'p': 'Scrivi una parte del nome, della ragione sociale, della P.IVA, del codice fiscale o dell\'e-mail (anche di un referente).'},
         {'k': 'conteggio', 't': 'leggi', 'h': 'Risultati', 'p': 'Quanti clienti corrispondono. Se sono troppi aggiungi una parola per restringere.'},
         {'k': 'risultato', 't': 'fai', 'h': 'Scegli il cliente', 'p': 'Clic sulla riga. Sotto il nome: città, P.IVA e se è già cliente con pratiche.'},
         {'k': 'nonpresente', 't': 'att', 'h': 'Cliente non presente', 'p': 'L\'inserimento di un cliente nuovo dal portale arriva con un prossimo aggiornamento: per ora segnalalo all\'amministratore.'},
     ]},
    {'id': 'cliente2', 'cap': 2, 'tab': 'Referente', 'img': 's02b_cliente_scelto', 'y': (60, 700),
     'titolo': 'Passo 2 · Cliente scelto e referente',
     'intro': 'Controlla i dati: sono quelli che finiranno nel PDF.',
     'note': [
         {'r': {'x': 201, 'y': 280, 'w': 520, 'h': 170}, 't': 'leggi', 'h': 'Scheda cliente', 'p': 'Tipo, stato, P.IVA, indirizzo e telefono dall\'anagrafica. Si possono correggere per il solo preventivo al passo 5.'},
         {'k': 'referente', 't': 'opz', 'h': 'Alla cortese attenzione di', 'p': 'Il referente del cliente a cui è indirizzato il preventivo. Facoltativo.'},
         {'r': {'x': 201, 'y': 556, 'w': 145, 'h': 45}, 't': 'opz', 'h': 'Cambia cliente', 'p': 'Torna alla ricerca se hai scelto il cliente sbagliato.'},
     ]},
    {'id': 'ambito', 'cap': 2, 'tab': '3 · Ambito', 'img': 's03_ambito', 'y': (180, 880),
     'titolo': 'Passo 3 · Ambito',
     'intro': 'Gli ambiti sono raggruppati per Practice: scegline uno o più, filtrano i servizi del passo successivo.',
     'note': [
         {'k': 'practice', 't': 'leggi', 'h': 'Practice', 'p': 'Il titolo blu è la practice dello Studio (es. International Commercial Law, Corporate Law, Tax).'},
         {'k': 'scelto', 't': 'fai', 'h': 'Ambito scelto', 'p': 'Clic per selezionare (bordo e spunta), di nuovo clic per togliere. Sotto: quanti servizi contiene.'},
         {'k': 'altro', 't': 'att', 'h': 'Stesso nome, practice diversa', 'p': '"Pareri e quesiti" esiste in più practice: sono ambiti distinti con servizi diversi. Scegli quello della practice giusta.'},
     ]},
    {'id': 'servizi', 'cap': 2, 'tab': '4 · Servizi', 'img': 's04_servizi', 'y': (300, 1130),
     'titolo': 'Passo 4 · Servizi (Time & Material)',
     'intro': 'Spunta i servizi da offrire. Per ciascuno scegli la modalità e scrivi l\'importo: gli importi sono sempre inseriti da te.',
     'note': [
         {'k': 'gruppo', 't': 'leggi', 'h': 'Practice › Ambito', 'p': 'I servizi sono divisi per gli ambiti scelti al passo 3.'},
         {'r': {'x': 204, 'y': 365, 'w': 954, 'h': 116}, 't': 'fai', 'h': 'Spunta il servizio', 'p': 'Si apre il dettaglio. Sotto il nome: dipartimento, head responsabile ed entità che emette (SLB o BPCF).'},
         {'r': {'x': 250, 'y': 520, 'w': 272, 'h': 42}, 't': 'fai', 'h': 'Modalità', 'p': 'A corpo (importo fisso) oppure Time & Material (tariffa oraria × ore stimate).'},
         {'r': {'x': 250, 'y': 580, 'w': 892, 'h': 84}, 't': 'leggi', 'h': 'Attività incluse', 'p': 'Le attività del catalogo con le ore stimate min–max.'},
         {'r': {'x': 250, 'y': 683, 'w': 892, 'h': 115}, 't': 'opz', 'h': 'Attività opzionali', 'p': 'Da spuntare solo se il cliente le chiede: aggiungono ore alla stima.'},
         {'r': {'x': 250, 'y': 822, 'w': 490, 'h': 92}, 't': 'fai', 'h': 'Tariffa e ore', 'p': 'Tariffa €/h; ore min e max già proposte dal catalogo, modificabili. "Ripristina le ore dal catalogo" annulla le modifiche.'},
         {'k': 'budget', 't': 'leggi', 'h': 'Budget stimato', 'p': 'Forbice min–max calcolata da tariffa e ore, con lo sconto del servizio se c\'è.'},
     ]},
    {'id': 'servizi2', 'cap': 2, 'tab': 'Corpo', 'img': 's04_servizi', 'y': (1100, 2260),
     'titolo': 'Passo 4 · Servizi (a corpo) e riepilogo',
     'intro': 'Con la modalità a corpo basta un importo. In basso il riepilogo si aggiorna a ogni modifica.',
     'note': [
         {'k': 'check', 't': 'fai', 'h': 'Secondo servizio', 'p': 'Puoi offrire più servizi nello stesso preventivo, anche con modalità diverse.'},
         {'k': 'importo', 't': 'fai', 'h': 'Importo a corpo', 'p': 'Il prezzo fisso del servizio, in euro, IVA esclusa. Lo sconto % è facoltativo.'},
         {'r': {'x': 250, 'y': 1918, 'w': 340, 'h': 55}, 't': 'opz', 'h': 'Descrizione nel PDF', 'p': 'Spunta per stampare la descrizione del servizio; "Cosa è incluso ed escluso" mostra il dettaglio del catalogo.'},
         {'k': 'riepilogo', 't': 'leggi', 'h': 'Riepilogo', 'p': 'Numero di servizi, imponibile e totale con CPA e IVA. È un\'anteprima: il calcolo definitivo lo fa il server all\'emissione.'},
     ]},
    {'id': 'prev', 'cap': 3, 'tab': '5 · Preventivo', 'img': 's05_preventivo', 'y': (60, 930),
     'titolo': 'Passo 5 · La pagina del preventivo',
     'intro': 'Tutto il preventivo in una pagina: dati del cliente, del documento e dello Studio, servizi, note e totali.',
     'note': [
         {'k': 'cliente', 't': 'opz', 'h': 'Cliente', 'p': 'Dati modificabili per questo preventivo (es. indirizzo di fatturazione). L\'anagrafica non cambia.'},
         {'k': 'oggetto', 't': 'fai', 'h': 'Oggetto', 'p': 'Il titolo che compare nel PDF. L\'oggetto interno serve solo a ritrovarlo nell\'elenco.'},
         {'r': {'x': 574, 'y': 330, 'w': 257, 'h': 125}, 't': 'leggi', 'h': 'Dati documento', 'p': 'Numero (assegnato all\'emissione), data, stato e pillar.'},
         {'k': 'studio', 't': 'fai', 'h': 'Studio', 'p': 'L\'entità che emette (dipende dai servizi), modalità di pagamento e IBAN. Sotto: chi firma per lo Studio.'},
         {'k': 'sync', 't': 'att', 'h': 'Salvato', 'p': 'Ogni campo si salva da solo dopo pochi secondi. Se compare un errore di salvataggio, ricarica il preventivo dal link proposto.'},
     ]},
    {'id': 'prev2', 'cap': 3, 'tab': 'Totali', 'img': 's05_preventivo', 'y': (900, 2200),
     'titolo': 'Passo 5 · Servizi, note, totali ed emissione',
     'intro': 'Rifinisci servizi e sconti, scrivi le note, controlla i totali, poi guarda l\'anteprima ed emetti.',
     'note': [
         {'k': 'fisarmonica', 't': 'opz', 'h': 'Servizi a fisarmonica', 'p': 'Clic sul titolo per aprire o chiudere un servizio e correggere modalità, importi o sconto. "Aggiungi o togli servizi" torna al passo 4.'},
         {'k': 'note', 't': 'opz', 'h': 'Note', 'p': 'Validità dell\'offerta, tempi, condizioni. Grassetto, corsivo, sottolineato, elenco; massimo 1000 caratteri.'},
         {'k': 'sconto', 't': 'opz', 'h': 'Sconto sul totale', 'p': 'Percentuale applicata al totale dei servizi. Il riepilogo mostra imponibile, CPA, IVA e totale.'},
         {'k': 'anteprima', 't': 'fai', 'h': 'Anteprima PDF', 'p': 'Mostra il documento senza emetterlo. Se manca qualcosa, compare l\'elenco degli errori con il link al passo da correggere.'},
         {'k': 'emetti', 't': 'fai', 'h': 'Emetti preventivo', 'p': 'Assegna il numero ufficiale (es. 1/2026), genera il PDF e lo archivia su Drive. Lo stato diventa "Da approvare". Attendi la conferma: 5–10 secondi.'},
     ]},
    {'id': 'emesso', 'cap': 3, 'tab': 'Stati', 'img': 's06_emesso', 'y': (60, 1420),
     'titolo': 'Dopo l\'emissione: stato, revisioni, esito',
     'intro': 'Il preventivo emesso resta modificabile: ogni nuova emissione crea una revisione (Rev 2, Rev 3…).',
     'note': [
         {'k': 'numero', 't': 'leggi', 'h': 'Numero e stato', 'p': 'Numero ufficiale e stato: Bozza → Da approvare → Approvato o Rifiutato.'},
         {'r': {'x': 574, 'y': 470, 'w': 257, 'h': 43}, 't': 'att', 'h': 'Modifiche dopo l\'emissione', 'p': 'Se cambi qualcosa compare "modifiche da emettere" e il pulsante diventa "Emetti Rev 2". Il PDF precedente resta in archivio.'},
         {'k': 'approvato', 't': 'fai', 'h': 'Approvato dal cliente', 'p': 'Quando il cliente accetta. Un preventivo approvato non si elimina (solo l\'amministratore può).'},
         {'k': 'rifiutato', 't': 'fai', 'h': 'Rifiutato', 'p': 'Quando il cliente rifiuta: resta nell\'elenco per lo storico.'},
         {'k': 'duplica', 't': 'opz', 'h': 'Duplica', 'p': 'Crea una nuova bozza con gli stessi contenuti: utile per offerte simili o un altro cliente.'},
     ]},
    {'id': 'pdf', 'cap': 3, 'tab': 'PDF', 'img': 's06_emesso', 'y': (2190, 3020),
     'titolo': 'Il documento emesso',
     'intro': 'PDF A4 con carta intestata dell\'entità che emette, nel colore del pillar.',
     'note': [
         {'r': {'x': 750, 'y': 2263, 'w': 163, 'h': 43}, 't': 'fai', 'h': 'Salva PDF / Stampa', 'p': 'Apre la stampa del browser: scegli "Salva come PDF" per inviarlo al cliente.'},
         {'r': {'x': 932, 'y': 2263, 'w': 203, 'h': 43}, 't': 'opz', 'h': 'Copia d\'archivio', 'p': 'La copia salvata automaticamente nella cartella Drive dei preventivi.'},
         {'r': {'x': 333, 'y': 2346, 'w': 697, 'h': 230}, 't': 'leggi', 'h': 'Intestazione', 'p': 'Dati dello Studio, numero e data, destinatario e referente.'},
         {'r': {'x': 333, 'y': 2650, 'w': 697, 'h': 120}, 't': 'leggi', 'h': 'Servizi e modalità', 'p': 'Per il Time & Material: tariffa, ore stimate e sconto. Poi le note.'},
         {'r': {'x': 697, 'y': 2829, 'w': 333, 'h': 150}, 't': 'leggi', 'h': 'Totali', 'p': 'Totale servizi, sconto, imponibile, CPA e IVA. Con il T&M il totale è una forbice stimata.'},
     ]},
]

CAPITOLI = {1: 'Accedi e trova', 2: 'Compila i 4 passi', 3: 'Emetti e gestisci'}


def jpeg_b64(img):
    buf = io.BytesIO()
    img.convert('RGB').save(buf, 'JPEG', quality=80, optimize=True, progressive=True)
    return 'data:image/jpeg;base64,' + base64.b64encode(buf.getvalue()).decode()


def main():
    shots = json.loads((SRC / 'scenes.json').read_text())
    cache = {}
    out = []
    for sc in SCENE:
        meta = shots[sc['img']]
        if sc['img'] not in cache:
            cache[sc['img']] = Image.open(SRC / (sc['img'] + '.png'))
        im = cache[sc['img']]
        y0, y1 = sc['y']
        y1 = min(y1, meta['h'])
        x0, x1 = sc.get('x', (X0, X1))
        crop = im.crop((round(x0 * SCALA), round(y0 * SCALA), round(x1 * SCALA), round(y1 * SCALA)))
        note = []
        for i, n in enumerate(sc['note'], 1):
            r = n.get('r') or meta['rects'][n['k']]
            # coordinate in px CSS relative al ritaglio
            note.append({'n': i, 't': n['t'], 'h': n['h'], 'p': n['p'],
                         'r': [r['x'] - x0, r['y'] - y0, r['w'], r['h']]})
        out.append({'id': sc['id'], 'cap': sc['cap'], 'tab': sc['tab'], 'titolo': sc['titolo'], 'intro': sc['intro'],
                    'w': x1 - x0, 'h': y1 - y0, 'src': jpeg_b64(crop), 'note': note})
    tpl = (ROOT / 'scripts' / 'guida_template.html').read_text(encoding='utf-8')
    fonts = ''.join(
        "@font-face{font-family:Manrope;font-style:normal;font-weight:%d;font-display:swap;src:url(data:font/woff2;base64,%s) format('woff2')}"
        % (w, base64.b64encode((ROOT / 'public/assets/fonts' / f'manrope-latin-{w}-normal.woff2').read_bytes()).decode())
        for w in (400, 600, 700))
    html = tpl.replace('/*__FONTS__*/', fonts)
    html = html.replace('/*__SCENE__*/[]', json.dumps(out, ensure_ascii=False)) \
              .replace('/*__CAPITOLI__*/{}', json.dumps(CAPITOLI, ensure_ascii=False))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(html, encoding='utf-8')
    print(f'{OUT.relative_to(ROOT)}: {len(out)} scene, {sum(len(s["note"]) for s in out)} note, {len(html) // 1024} KB')


if __name__ == '__main__':
    main()
