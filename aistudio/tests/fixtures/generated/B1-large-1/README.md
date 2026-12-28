# Pomodoro časovač

Jednoduchá webová aplikácia v slovenčine na sústredenie pomocou Pomodoro techniky. Zobrazuje časovač 25:00 vo formáte MM:SS, veľké tlačidlá Štart / Pauza / Reset a počítadlo dokončených cyklov, ktoré sa ukladá do `localStorage`.

## Funkcie

- Časovač 25:00 (formát MM:SS) so stavmi: pripravený, beží, pozastavené, dokončené
- Tlačidlá **Štart**, **Pauza** a **Reset** (veľké, prispôsobené mobilu)
- Počítadlo dokončených pomodoro cyklov s ukladaním do `localStorage`
- Responzívny, čistý dizajn (mobile-first)
- Slovenčina vrátane správneho množného čísla („1 dokončený cyklus“, „2 dokončené cykly“, „5 dokončených cyklov“)

## Technológie

- React 18 + TypeScript (strict)
- Vite
- Žiadne externé UI knižnice — čistý CSS

## Skripty

```bash
npm install
npm run dev      # vývojový server
npm run build    # produkčný build
npm run preview  # náhľad buildu
```

## Štruktúra projektu

```
src/
├── main.tsx              # vstupný bod
├── App.tsx               # prepojenie stavu a komponentov
├── index.css             # globálne štýly a CSS premenné
├── types.ts              # doménové typy a konštanty
├── data/pomodoro.ts      # ukladanie cyklov do localStorage
├── utils/format.ts       # formátovanie času a počtu cyklov
├── hooks/usePomodoro.ts  # logika časovača (custom hook)
└── components/
    ├── AppShell.tsx      # rozloženie stránky
    ├── TimerDisplay.tsx  # zobrazenie času MM:SS
    ├── Controls.tsx      # tlačidlá Štart / Pauza / Reset
    └── CycleCounter.tsx  # počítadlo dokončených cyklov
```
