# Pomodoro Časovač

Jednoduchá webová aplikácia pre techniku Pomodoro v slovenčine. Aplikácia ponúka 25-minútový časovač s možnosťou štartu, pauzy a resetu, ako aj sledovanie počtu dokončených cyklov.

## Funkcie

- **Časovač**: Zobrazuje čas vo formáte MM:SS (prednastavené na 25:00)
- **Ovládacie tlačidlá**:
  - **Štart**: Spustí časovač
  - **Pauza**: Pozastaví časovač
  - **Reset**: Vynuluje časovač a vráti ho do počiatočného stavu
- **Počítadlo cyklov**: Zobrazuje počet dokončených Pomodoro cyklov
- **Automatické prestávky**: Po dokončení 25-minútového cyklu sa spustí 5-minútová prestávka. Po 4 cykloch nasleduje 15-minútová dlhá prestávka
- **Zvukové upozornenie**: Prehrá zvuk pri ukončení cyklu
- **Responzívny dizajn**: Optimalizovaný pre mobilné zariadenia s veľkými tlačidlami

## Inštalácia

1. Naklonujte si repozitár:
   ```bash
   git clone https://github.com/tvoje-uzivatelske-meno/pomodoro-timer.git
   cd pomodoro-timer
   ```

2. Nainštalujte závislosti:
   ```bash
   npm install
   ```

3. Spustite vývojový server:
   ```bash
   npm run dev
   ```

4. Aplikáciu nájdete na adrese [http://localhost:5173](http://localhost:5173)

## Build

Pre vytvorenie produkčnej verzie:
```bash
npm run build
```

Pre náhľad produkčnej verzie:
```bash
npm run preview
```

## Technológie

- **React 18** – Frontend framework
- **TypeScript** – Typová bezpečnosť
- **Vite** – Build tool
- **CSS Variables** – Farebná paleta a spacing
- **Semantické HTML** – Prístupnosť

## Štruktúra projektu

```
pomodoro-timer/
├── public/
├── src/
│   ├── components/
│   │   ├── ControlButtons.tsx
│   │   ├── CycleCounter.tsx
│   │   └── TimerDisplay.tsx
│   ├── data/
│   │   └── pomodoro.ts
│   ├── hooks/
│   │   ├── usePomodoro.ts
│   │   └── useLocalStorage.ts
│   ├── lib/
│   │   └── formatTime.ts
│   ├── types.ts
│   ├── App.tsx
│   ├── index.css
│   └── main.tsx
├── index.html
├── package.json
└── README.md
```

## Prístupnosť

- Semantické HTML elementy (`<time>`, `<header>`, `<main>`, `<footer>`)
- ARIA atribúty pre lepšiu prístupnosť
- Klávesová obsluha tlačidiel (Tab, Enter, Escape)
- Responzívny dizajn pre všetky zariadenia

## Licencia

MIT