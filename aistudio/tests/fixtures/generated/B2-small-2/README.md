# Pomodoro časovač

Jednoduchá webová aplikácia na sledovanie času pomocou Pomodoro techniky. Aplikácia umožňuje spustiť, pozastaviť a resetovať 25-minútový časovač, pričom sleduje počet dokončených cyklov.

## Funkcie

- **Časovač 25:00** – Formát MM:SS s automatickým odpočítavaním
- **Ovládacie tlačidlá** – Štart, Pauza, Reset
- **Počítadlo cyklov** – Zobrazuje počet dokončených Pomodoro cyklov
- **Responzívny dizajn** – Optimalizované pre mobilné zariadenia
- **Prístupnosť** – Klávesové skratky a ARIA atribúty pre lepšiu použiteľnosť

## Použitie

1. **Štart** – Kliknite na tlačidlo **Štart** pre spustenie časovača
2. **Pauza** – Kliknite na tlačidlo **Pauza** pre pozastavenie časovača
3. **Reset** – Kliknite na tlačidlo **Reset** pre obnovenie časovača do pôvodného stavu
4. **Počítadlo cyklov** – Po dokončení cyklu sa zvýši počítadlo o 1

### Klávesové skratky

- **Enter** – Štart/Pauza časovača
- **Escape** – Reset časovača

## Spustenie aplikácie

### Lokálne spustenie

1. Naklonujte repozitár:
   ```bash
   git clone <repozitár>
   ```

2. Nainštalujte závislosti:
   ```bash
   npm install
   ```

3. Spustite vývojový server:
   ```bash
   npm run dev
   ```

4. Otvorte aplikáciu v prehliadači na adrese [http://localhost:5173](http://localhost:5173)

### Build a preview

1. Vytvorte produkčný build:
   ```bash
   npm run build
   ```

2. Náhľad produkčnej verzie:
   ```bash
   npm run preview
   ```

## Technológie

- **React 18** – Knižnica pre tvorbu používateľského rozhrania
- **Vite** – Moderný build nástroj pre rýchle spustenie vývoja
- **TypeScript** – Typovo bezpečný JavaScript pre lepšiu udržateľnosť kódu
- **CSS Variables** – Pre konzistentné farby a rozmery

## Štruktúra projektu

```
pomodoro-timer/
├── package.json          # Konfigurácia projektu a závislosti
├── index.html            # Hlavný HTML súbor
├── src/                  # Zdrojové súbory
│   ├── main.tsx          # Vstupný bod aplikácie
│   ├── App.tsx           # Hlavný komponent aplikácie
│   ├── types.ts          # Typy pre TypeScript
│   ├── data/             # Mock dátová vrstva
│   │   └── timerData.ts  # Funkcie pre manipuláciu s časovačom
│   ├── hooks/            # Custom hooky
│   │   ├── useTimer.ts   # Hook pre časovač
│   │   └── usePomodoro.ts # Hook pre Pomodoro logiku
│   ├── components/       # Reusable komponenty
│   │   ├── TimerDisplay.tsx      # Zobrazenie času
│   │   ├── ControlButtons.tsx    # Ovládacie tlačidlá
│   │   ├── CycleCounter.tsx      # Počítadlo cyklov
│   │   └── AppLayout.tsx         # Layout aplikácie
│   └── index.css         # Globálne štýly
└── README.md             # Dokumentácia
```

## Prispievanie

Ak nájdete chybu alebo máte návrh na zlepšenie, vytvorte prosím issue alebo pull request.

## Licencia

Tento projekt je licencovaný pod [MIT License](LICENSE).