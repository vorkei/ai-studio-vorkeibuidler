# Pomodoro časovač

Jednoduchá webová aplikácia v slovenčine na sledovanie 25-minútových pracovných cyklov (Pomodoro technika).

## Funkcie

- Časovač 25:00 zobrazený vo formáte `MM:SS`
- Tlačidlá **Štart**, **Pauza** a **Reset**
- Počítadlo dokončených pomodoro cyklov
- Stav (čas, stav časovača, počet cyklov) uložený v `localStorage` — prežije obnovenie stránky
- Responzívny dizajn s veľkými tlačidlami na mobile

## Technológie

- React 18 + TypeScript
- Vite
- Žiadne externé UI knižnice — čisté CSS

## Spustenie

```bash
npm install
npm run dev
```

## Skripty

- `npm run dev` — vývojový server
- `npm run build` — produkčný build
- `npm run preview` — náhľad produkčného buildu

## Štruktúra projektu

```
src/
├── components/   # TimerDisplay, Controls, CycleCounter
├── data/         # ukladanie stavu do localStorage
├── hooks/        # usePomodoro, useLocalStorage
├── lib/          # formátovanie času a čísel
├── types.ts      # doménové typy
├── App.tsx       # hlavný layout
└── main.tsx      # vstupný bod
```
