# Pomodoro Timer

Jednoduchá webová aplikácia na sledovanie času pomocou technológie **Pomodoro** (25 minút). Aplikácia umožňuje spustiť, pauzovať a resetovať časovač, sledovať počet dokončených cyklov a je optimalizovaná pre mobilné zariadenia.

## Funkcie

- **Časovač 25:00** (MM:SS formát)
- **Tlačidlá Štart, Pauza, Reset**
- **Počítadlo dokončených cyklov**
- **Responzívny dizajn** (optimalizované pre mobil)
- **Podpora klávesnice** (ovládanie pomocou klávesnice)
- **Lokalizácia do slovenčiny**

## Použitie

1. **Štart**: Kliknite na tlačidlo **Štart** pre spustenie časovača.
2. **Pauza**: Kliknite na tlačidlo **Pauza** pre pozastavenie časovača.
3. **Reset**: Kliknite na tlačidlo **Reset** pre obnovenie časovača do pôvodného stavu.
4. **Počítadlo cyklov**: Po dokončení cyklu sa automaticky zvýši počítadlo o 1.

## Technológie

- **React 18**
- **Vite**
- **TypeScript**
- **CSS pre responzívny dizajn**

## Inštalácia a spustenie

### Požadované nástroje

- [Node.js](https://nodejs.org/) (verzia 18 alebo novšia)
- [npm](https://www.npmjs.com/) (alebo [yarn](https://yarnpkg.com/))

### Kroky

1. Naklonujte repozitár:
   ```bash
   git clone https://github.com/vas-uzivatelske-meno/pomodoro-timer.git
   cd pomodoro-timer
   ```

2. Nainštalujte závislosti:
   ```bash
   npm install
   ```

3. Spustite aplikáciu v režime vývoja:
   ```bash
   npm run dev
   ```

4. Aplikácia bude dostupná na adrese [http://localhost:5173](http://localhost:5173).

### Build pre produkciu

```bash
npm run build
```

Výsledný statický obsah bude generovaný do priečinka `dist`.

### Náhľad v produkčnom režime

```bash
npm run preview
```

## Prispievanie

Ak máte záujem prispieť k projektu, vytvorte pull request alebo otvorte issue s detailným popisom.

## Licencia

Tento projekt je licencovaný pod [MIT licenciou](LICENSE).