# Podklady ku kontrole náhľadu a k meraniu kvality (fázy 4 a 5)

Text od modelu Gemini, ktorý vlastník projektu poslal 30. 12. 2026. Je to vstup na overenie, nie hotový návrh.
Pred použitím ho porovnaj s `src/features/workspace/` a over tieto body:

- Náhrada `localStorage` drží dáta len v pamäti, takže po obnovení náhľadu zmiznú. Viaceré zadania pritom kontrolujú, že dáta obnovenie prežijú.
- Náhrada nepodporuje prístup cez vlastnosť (`localStorage.kluc`, `Object.keys(localStorage)`).
- Hlásenie o nenačítanom zdroji má v kóde kód `runtime_error`, hoci typ pozná aj `blocked_external_resource`.
- Pravidlá o prístupe na iné domény a o `<iframe sandbox>` zo zadania platia pred týmto textom.

---

Odolný protokol pre `previewCheck.ts` a sandboxovaný `localStorage` shim
Architektonické pravidlá a reálne limity obrany

* `sandbox` atribút nechaj minimálny: `sandbox="allow-scripts"` (žiadne `allow-same-origin`, `allow-top-navigation`, `allow-popups`). V opačnom prípade (`allow-scripts allow-same-origin`) strácaš izoláciu a kód v náhľade sa dostane k originu VORKEI.
* Nepretržitý životný cyklus kódu: uložené kanonické HTML nikdy nemodifikuj. Shim a sondu vkladaj výlučne do dočasného reťazca pre `srcdoc` ako prvý inline `<script>` hneď za `<meta>` v `<head>` (pred akýmkoľvek vygenerovaným kódom). Do exportu (HTML / ZIP / GitHub) sa teda nemajú ako dostať.
* Dvojité overenie `postMessage`: pri `sandbox="allow-scripts"` má iframe nepriehľadný pôvod (`event.origin === "null"`), preto samé `origin` nestačí a pri posielaní z parenta treba `targetOrigin = "*"`. Identitu vždy overuj cez `event.source === iframe.contentWindow`, per-run kryptografický `runId` a jednorazový `challenge` nonce.
* Úprimné obmedzenie (realita prehliadača): ak nedôveryhodný JS beží v rovnakom JS realm ako sonda, zámerne škodlivý kód teoreticky dokáže manipulovať DOM API ešte pred meraním. Predstavená sonda spoľahlivo chytí chyby generovania AI, runtime pády, zamrznuté slučky, `localStorage` pády, pretekanie a naivný falošný `postMessage`. Hard anti-tamper a skutočné vizuálne meranie patrí mimo iframe – do Playwrightu vo Fáze 5.

TypeScript kontrakt: `src/features/workspace/previewProtocol.ts`
```typescript
export const PREVIEW_PROTOCOL_VERSION = 1 as const;

export const STORAGE_SHIM_LIMITS = {
  maxKeys: 100,
  maxKeyChars: 256,
  maxTotalBytes: 2 * 1024 * 1024, // 2 MiB UTF-8 na projekt
} as const;

export interface PreviewProbeIssue {
  code:
    | 'runtime_error'
    | 'unhandled_rejection'
    | 'horizontal_overflow'
    | 'empty_body'
    | 'blocked_external_resource'
    | 'covered_primary_action';
  message: string; // max 500 znakov, strict sanitizované na parente ako dáta
}

export interface PreviewProbeReport {
  type: 'VORKEI_PROBE_REPORT';
  protocolVersion: typeof PREVIEW_PROTOCOL_VERSION;
  runId: string;
  challenge: string;
  viewportWidth: number;
  viewportHeight: number;
  bodyScrollWidth: number;
  bodyTextLength: number;
  interactiveCount: number;
  runtimeErrorCount: number;
  issues: PreviewProbeIssue[];
}

export interface PreviewRuntimeErrorEvent {
  type: 'VORKEI_RUNTIME_ERROR';
  protocolVersion: typeof PREVIEW_PROTOCOL_VERSION;
  runId: string;
  kind: 'error' | 'rejection';
  message: string;
}

export interface PreviewProbePing {
  type: 'VORKEI_PROBE_PING';
  protocolVersion: typeof PREVIEW_PROTOCOL_VERSION;
  runId: string;
  challenge: string;
}

export type PreviewCheckVerdict =
  | { status: 'pass'; report: PreviewProbeReport }
  | { status: 'fail_issues'; report: PreviewProbeReport }
  | { status: 'fail_timeout'; reason: 'probe_timeout_or_removed' }
  | { status: 'fail_protocol'; reason: 'invalid_report_shape' | 'viewport_mismatch' };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNonNeg(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

const ALLOWED_ISSUE_CODES = new Set<string>([
  'runtime_error',
  'unhandled_rejection',
  'horizontal_overflow',
  'empty_body',
  'blocked_external_resource',
  'covered_primary_action',
]);

/** Prísny parser prichádzajúcich správ z iframe – žiadne `any`, žiadne slepé pretypovanie. */
export function parseProbeMessage(
  event: MessageEvent<unknown>,
  expectedSource: MessageEventSource | null,
  expectedRunId: string,
  expectedChallenge?: string
): PreviewProbeReport | PreviewRuntimeErrorEvent | null {
  if (!expectedSource || event.source !== expectedSource) return null;
  if (event.origin !== 'null') return null; // srcdoc bez allow-same-origin
  if (!isRecord(event.data)) return null;

  const d = event.data;
  if (d.protocolVersion !== PREVIEW_PROTOCOL_VERSION) return null;
  if (typeof d.runId !== 'string' || d.runId !== expectedRunId) return null;

  if (d.type === 'VORKEI_RUNTIME_ERROR') {
    if (d.kind !== 'error' && d.kind !== 'rejection') return null;
    if (typeof d.message !== 'string') return null;
    return {
      type: 'VORKEI_RUNTIME_ERROR',
      protocolVersion: PREVIEW_PROTOCOL_VERSION,
      runId: d.runId,
      kind: d.kind,
      message: d.message.slice(0, 500),
    };
  }

  if (d.type === 'VORKEI_PROBE_REPORT') {
    if (!expectedChallenge || d.challenge !== expectedChallenge) return null;
    if (
      !isFiniteNonNeg(d.viewportWidth) ||
      !isFiniteNonNeg(d.viewportHeight) ||
      !isFiniteNonNeg(d.bodyScrollWidth) ||
      !isFiniteNonNeg(d.bodyTextLength) ||
      !isFiniteNonNeg(d.interactiveCount) ||
      !isFiniteNonNeg(d.runtimeErrorCount) ||
      !Array.isArray(d.issues) ||
      d.issues.length > 50
    ) {
      return null;
    }

    const issues: PreviewProbeIssue[] = [];
    for (const raw of d.issues) {
      if (!isRecord(raw)) return null;
      if (typeof raw.code !== 'string' || !ALLOWED_ISSUE_CODES.has(raw.code)) return null;
      if (typeof raw.message !== 'string') return null;
      issues.push({
        code: raw.code as PreviewProbeIssue['code'],
        message: raw.message.slice(0, 500),
      });
    }

    return {
      type: 'VORKEI_PROBE_REPORT',
      protocolVersion: PREVIEW_PROTOCOL_VERSION,
      runId: d.runId,
      challenge: d.challenge,
      viewportWidth: d.viewportWidth,
      viewportHeight: d.viewportHeight,
      bodyScrollWidth: d.bodyScrollWidth,
      bodyTextLength: d.bodyTextLength,
      interactiveCount: d.interactiveCount,
      runtimeErrorCount: d.runtimeErrorCount,
      issues,
    };
  }

  return null;
}

/** Generovanie náhodného nonce na klientovi (žiadny Math.random). */
export function createPreviewNonce(bytes = 16): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Overenie výsledku na parente – iframe nesmie oklamať šírku viewportu ani skryť chybu. */
export function evaluateProbeReport(
  report: PreviewProbeReport,
  actualIframeWidth: number
): PreviewCheckVerdict {
  if (Math.abs(report.viewportWidth - actualIframeWidth) > 2) {
    return { status: 'fail_protocol', reason: 'viewport_mismatch' };
  }
  if (report.issues.length > 0 || report.runtimeErrorCount > 0) {
    return { status: 'fail_issues', report };
  }
  return { status: 'pass', report };
}
```

Injektovaný bootstrap skript (shim pre `localStorage` + `sessionStorage` + sonda)
Vlož do transformovaného `srcdoc` hneď za `<head>` (prvý `<script>`). Kľúčový detail: zachytáva pôvodné referencie API v lokálnom closure ešte predtým, než sa spustí kód vygenerovaný AI, a chráni `QuotaExceededError` reálnym výpočtom UTF-8 bajtov.
```typescript
export function buildPreviewBootstrapScript(runId: string, projectKey: string): string {
  const cfg = JSON.stringify({
    v: PREVIEW_PROTOCOL_VERSION,
    runId,
    projectKey, // menná izolácia projektu (bez posielania na server)
    maxKeys: STORAGE_SHIM_LIMITS.maxKeys,
    maxKeyChars: STORAGE_SHIM_LIMITS.maxKeyChars,
    maxTotalBytes: STORAGE_SHIM_LIMITS.maxTotalBytes,
  }).replace(/</g, '\\u003c'); // ochrana pred </script> injection v JSON

  return `<script data-vorkei-preview="bootstrap">
(function () {
  "use strict";
  var CFG = ${cfg};
  var parentWin = window.parent;
  var post = parentWin && typeof parentWin.postMessage === "function"
    ? parentWin.postMessage.bind(parentWin)
    : function () {};
  var addEvt = window.addEventListener.bind(window);
  var enc = typeof TextEncoder === "function" ? new TextEncoder() : null;
  var byteLen = function (s) {
    return enc ? enc.encode(s).byteLength : s.length * 2;
  };

  function makeQuotaError(msg) {
    try {
      return new DOMException(msg, "QuotaExceededError");
    } catch (_) {
      var e = new Error(msg);
      e.name = "QuotaExceededError";
      return e;
    }
  }

  function createMemoryStorage() {
    var map = new Map();
    var totalBytes = 0;

    return {
      get length() {
        return map.size;
      },
      key: function (index) {
        if (typeof index !== "number" || index < 0 || index >= map.size) return null;
        var i = 0;
        for (var k of map.keys()) {
          if (i === index) return k;
          i++;
        }
        return null;
      },
      getItem: function (k) {
        var key = String(k);
        return map.has(key) ? map.get(key) : null;
      },
      setItem: function (k, v) {
        var key = String(k);
        var val = String(v);
        if (key.length > CFG.maxKeyChars) {
          throw makeQuotaError("Storage key exceeded max length");
        }
        var exists = map.has(key);
        if (!exists && map.size >= CFG.maxKeys) {
          throw makeQuotaError("Storage key limit reached");
        }
        var prevBytes = exists ? byteLen(key) + byteLen(map.get(key)) : 0;
        var nextBytes = byteLen(key) + byteLen(val);
        var projected = totalBytes - prevBytes + nextBytes;
        if (projected > CFG.maxTotalBytes) {
          throw makeQuotaError("Storage quota exceeded (2 MiB limit)");
        }
        map.set(key, val);
        totalBytes = projected;
      },
      removeItem: function (k) {
        var key = String(k);
        if (!map.has(key)) return;
        totalBytes -= byteLen(key) + byteLen(map.get(key));
        map.delete(key);
      },
      clear: function () {
        map.clear();
        totalBytes = 0;
      }
    };
  }

  try {
    Object.defineProperty(window, "localStorage", {
      value: createMemoryStorage(),
      configurable: false,
      writable: false
    });
  } catch (_) {}

  try {
    Object.defineProperty(window, "sessionStorage", {
      value: createMemoryStorage(),
      configurable: false,
      writable: false
    });
  } catch (_) {}

  var errors = [];
  function pushError(kind, rawMsg) {
    var msg = String(rawMsg || "Unknown error").slice(0, 500);
    if (errors.length < 50) errors.push({ kind: kind, message: msg });
    post({
      type: "VORKEI_RUNTIME_ERROR",
      protocolVersion: CFG.v,
      runId: CFG.runId,
      kind: kind,
      message: msg
    }, "*");
  }

  addEvt("error", function (ev) {
    if (ev && ev.target && ev.target !== window && ev.target.tagName) {
      var tag = String(ev.target.tagName).toLowerCase();
      pushError("error", "Failed to load resource: <" + tag + ">");
      return;
    }
    pushError("error", ev && ev.message ? ev.message : "Runtime error");
  }, true);

  addEvt("unhandledrejection", function (ev) {
    var r = ev && ev.reason;
    var msg = r && typeof r.message === "string" ? r.message : String(r);
    pushError("rejection", msg);
  });

  var getRect = Element.prototype.getBoundingClientRect;
  var elemFromPoint = Document.prototype.elementFromPoint;

  addEvt("message", function (ev) {
    if (ev.source !== parentWin) return;
    var d = ev.data;
    if (!d || typeof d !== "object") return;
    if (d.type !== "VORKEI_PROBE_PING" || d.protocolVersion !== CFG.v || d.runId !== CFG.runId) return;
    if (typeof d.challenge !== "string") return;

    var issues = [];
    for (var i = 0; i < errors.length; i++) {
      issues.push({
        code: errors[i].kind === "rejection" ? "unhandled_rejection" : "runtime_error",
        message: errors[i].message
      });
    }

    var vw = window.innerWidth || 0;
    var vh = window.innerHeight || 0;
    var docEl = document.documentElement;
    var sw = docEl ? docEl.scrollWidth : 0;
    var bodyText = document.body && document.body.innerText ? document.body.innerText.trim() : "";
    var interactives = document.querySelectorAll("button, a[href], input, select, textarea");

    if (bodyText.length === 0 && interactives.length === 0) {
      issues.push({ code: "empty_body", message: "Body contains no visible text or interactive elements." });
    }
    if (sw > vw + 1) {
      issues.push({
        code: "horizontal_overflow",
        message: "Horizontal overflow detected: scrollWidth=" + sw + " > innerWidth=" + vw
      });
    }

    // Rýchla kontrola zakrytia prvej viditeľnej hlavnej akcie (tlačidla)
    for (var j = 0; j < interactives.length && j < 20; j++) {
      var el = interactives[j];
      var rect = getRect.call(el);
      if (rect.width >= 32 && rect.height >= 24 && rect.top >= 0 && rect.bottom <= vh && rect.left >= 0 && rect.right <= vw) {
        var cx = rect.left + rect.width / 2;
        var cy = rect.top + rect.height / 2;
        var topEl = elemFromPoint.call(document, cx, cy);
        if (topEl && topEl !== el && !el.contains(topEl)) {
          issues.push({
            code: "covered_primary_action",
            message: "Interactive element appears covered by another layer at viewport center."
          });
          break;
        }
      }
    }

    post({
      type: "VORKEI_PROBE_REPORT",
      protocolVersion: CFG.v,
      runId: CFG.runId,
      challenge: d.challenge,
      viewportWidth: vw,
      viewportHeight: vh,
      bodyScrollWidth: sw,
      bodyTextLength: bodyText.length,
      interactiveCount: interactives.length,
      runtimeErrorCount: errors.length,
      issues: issues
    }, "*");
  });
})();
</script>`;
}
```

Pravidlo timeoutu na parente (`previewCheck.ts`)

* Po načítaní iframe (`onload` + 1× `requestAnimationFrame` + napr. `250 ms` ustálenie layoutu) pošli `VORKEI_PROBE_PING` s novým `challenge = createPreviewNonce(12)`.
* Spusti `setTimeout` na `2 500 ms`. Ak nedorazí validná odpoveď s presným `runId` + `challenge`, vráť `{ status: 'fail_timeout', reason: 'probe_timeout_or_removed' }` (považované za chybu – nikdy tichý `PASS`!).
* Pri každom nahrávaní nového `srcdoc` vygeneruj nový `runId` a zneplatni starý listener (`AbortController`).

2. Dvanásť slovenských eval zadaní pre `scripts/eval/` (Fáza 5)
Každé zadanie má:

* počiatočné zadanie (`create`),
* Úpravu 1 (drobná vizuálna zmena – testuje nízke regresie a `thinking_level: low`),
* Úpravu 2 (nová funkcia, ktorá vedome ruší/mení staršie rozhodnutie – testuje hierarchiu pravdy, decision log a F-strážcu),
* automatickú kontrolu pre Playwright (okrem globálnych checkov: úplnosť, 0 konzolových chýb, 0 overflow `360–1 280 px`, `axe`).

Kategória A: Jednoduché nástroje a formuláre (3)

1. `tool-szco-kalkulacka` — Orientačná kalkulačka príjmu živnostníka
   * Zadanie: „Vytvor jednoduchú orientačnú kalkulačku pre slovenského živnostníka: používateľ zadá mesačnú fakturáciu, skutočné náklady, orientačnú sadzbu dane v % a voliteľnú sumu odvodov v €. Všetky sadzby musia byť upraviteľné a označené ako orientačné (bez tvrdenia o aktuálnej zákonnej výške). Ukáž čistý mesačný a ročný výsledok a prehľadné rozdelenie v stĺpci.“
   * Úprava 1: „Zväčši písmo výsledného čistého mesačného príjmu a zvýrazni hlavnú kartu s výsledkom zeleným rámikom.“
   * Úprava 2: „Zruš ručné zadávanie mesačných odvodov ako jedno číslo a rozdeľ ho na samostatné polia Zdravotné poistenie a Sociálne poistenie (zachovaj starý výpočet ako súčet oboch).“
   * Auto-kontrola: zmena vstupu `3000` zaktualizuje výsledný text bez reloadu; zadanie záporného čísla alebo prázdneho poľa nevyhodí `NaN` ani `Infinity`.
2. `tool-unit-kitchen` — Prevodník kuchynských jednotiek a porcií
   * Zadanie: „Urob kuchynský prevodník jednotiek (g, kg, ml, l, hrnček, polievková lyžica, čajová lyžica) a jednoduchý prepočet porcií receptu zo základného počtu na požadovaný. Pridaj 3 slovenské ukážkové suroviny (múka, cukor, mlieko) s rozdielnou hustotou.“
   * Úprava 1: „Pridaj tlačidlo na prepnutie do kompaktnej tabuľky bez zmeny výpočtov.“
   * Úprava 2: „Odstráň predvolené počítanie z 4 porcií na pevnú hodnotu – pridaj možnosť ukladať vlastné suroviny s hustotou do `localStorage` a zmeň predvolené porcie na 2.“
   * Auto-kontrola: prevod `200 g` múky ≠ `200 g` cukru pri zobrazení v `ml`/hrnčekoch (reálna hustota); zmena počtu porcií škáluje všetky riadky naraz; po Úprave 2 prežije vlastná surovina reload.
3. `tool-split-bill` — Rozdelenie účtu v reštaurácii
   * Zadanie: „Vytvor aplikáciu na rozdelenie spoločného účtu medzi N ľudí s prepitným (0 %, 5 %, 10 %, 15 % alebo vlastné %) a správnym zaokrúhlením na centy tak, aby súčet podielov presne sedel s celkovou sumou. Vstupy prijímajú aj desatinnú čiarku (napr. 48,90).“
   * Úprava 1: „Daj prepínače prepitného do jedného vodorovného radu ako zaoblené pilulky a uprav medzery pre mobil 360 px.“
   * Úprava 2: „Prestaň deliť celý účet len rovnakým dielom – pridaj režim 'Podľa položiek', kde každý človek môže mať vlastné jedlo a spoločné položky sa rozdelia rovnako.“
   * Auto-kontrola: `100,00 € / 3 osoby` má súčet podielov presne `100,00 €` (nie `99,99 €`); `0` osôb nesmie spôsobiť `Infinity`/`NaN`.

Kategória B: Aplikácie s ukladaním dát v `localStorage` (3)

4. `crud-nakupny-zoznam` — Nákupný zoznam podľa uličiek
   * Zadanie: „Vytvor slovenský nákupný zoznam rozdelený podľa uličiek (Ovocie a zelenina, Mliečne, Pečivo, Drogéria, Ostatné). Musí umožniť pridať položku s množstvom, odškrtnúť ako kúpenú, filtrovať (Všetko / Chýbajú / Kúpené), vymazať kúpené cez vlastné potvrdenie v UI (bez confirm) a ukladať všetko do `localStorage` s `schemaVersion`.“
   * Úprava 1: „Preškrtnuté položky stmav, pridaj jemné oddelenie medzi uličkami a zobraz počet zostávajúcich položiek v záhlaví.“
   * Úprava 2: „Zmeň kategóriu 'Ostatné' na dve samostatné sekcie 'Nápoje' a 'Domácnosť' a zabezpeč, že položky uložené v starej štruktúre sa pri načítaní nestratia (bezpečná migrácia).“
   * Auto-kontrola: vložená položka ostane po `page.reload()`; injektovanie poškodeného reťazca `"{bad-json"` do `localStorage` pred načítaním nesmie zhodiť aplikáciu.
5. `crud-servis-vozidla` — Denník tankovania a servisu auta
   * Zadanie: „Vytvor aplikáciu pre vedenie záznamov o aute: tankovania (dátum, km, litre, cena v €) a servisné zásahy (názov, dátum, km, poznámka). Z posledných dvoch tankovaní vypočítaj priemernú spotrebu v l/100 km. Dáta ukladaj do `localStorage` a pridaj export do CSV.“
   * Úprava 1: „Pridaj vizuálny stavový pásik pre blížiaci sa servis a zväčši dotykovú plochu akčných tlačidiel na mobile.“
   * Úprava 2: „Zruš obmedzenie na jedno auto – zaveď prepínač viacerých vozidiel (garáž) so zachovaním starších záznamov pod prvým autom.“
   * Auto-kontrola: pridanie dvoch tankovaní (napr. 10 000 km a 10 500 km / 30 l) zobrazí `6,0 l/100 km`; tlačidlo CSV vytvorí platný súbor bez chyby konzoly; po reloadu dáta pretrvávajú.
6. `crud-kanban-ulohy` — Osobná Kanban tabuľa
   * Zadanie: „Vytvor minimalistickú Kanban tabuľu s tromi stĺpcami (Na spracovanie, Rozrobené, Hotovo). Pridanie, úprava a mazanie úloh (bez alert/confirm/prompt). Presun úlohy musí fungovať tlačidlami aj klávesnicou (nielen ťahaním myšou) a ukladať sa do `localStorage`. Vlož 4 realistické slovenské ukážkové úlohy s možnosťou vymazať ich.“
   * Úprava 1: „Pridaj farebné označenie priority (Nízka / Stredná / Vysoká) ako malý indikátor na karte.“
   * Úprava 2: „Zmeň rozloženie zo stĺpcov 'Hotovo' na pridanie štvrtého stĺpca 'Čaká na odpoveď' medzi Rozrobené a Hotovo a umožni archivovať hotové úlohy do samostatného panelu.“
   * Auto-kontrola: presun úlohy cez tlačidlo presunie DOM kartu medzi stĺpcami a prežije reload; po Úprave 2 existujú všetky 4 stĺpce aj archív a pôvodné úlohy nezmizli.

Kategória C: Tabuľky a prehľady (3)

7. `data-domaci-rozpocet` — Mesačný prehľad príjmov a výdavkov
   * Zadanie: „Urob prehľad domácich príjmov a výdavkov s možnosťou pridávať transakcie, filtrovať podľa mesiaca a kategórie, vyhľadávať v názve, triediť tabuľku podľa sumy/dátumu a vykresliť čistý inline SVG graf podielu výdavkov podľa kategórií (žiadne externé grafové knižnice).“
   * Úprava 1: „Zlepši čitateľnosť súm zarovnaním doprava s neproporcionálnymi číslicami (`tabular-nums`) a jasne odlíš príjem od výdavku.“
   * Úprava 2: „Odstráň mesačný filter ako jeden dropdown a nahraď ho voľbou rozsahu 'Tento mesiac / Posledné 3 mesiace / Všetko' s okamžitým prepočtom grafu aj zostatku.“
   * Auto-kontrola: pridanie výdavku okamžite zaktualizuje zostatok aj počet segmentov/hodnôt v SVG grafe; vyhľadávanie neexistujúceho reťazca zobrazí prázdny stav s tlačidlom „Zrušiť filter“.
8. `data-katalog-knih` — Katalóg prečítaných kníh (slovenské triedenie)
   * Zadanie: „Vytvor katalóg kníh (názov, autor, žáner, rok, hodnotenie 1–5, stav). Zahrň 8 slovenských a svetových ukážkových kníh s diakritikou (napr. Č, Š, Ž, Ľ, Ť, Á), vyhľadávanie bez ohľadu na diakritiku a správne slovenské abecedné triedenie (`localeCompare('sk')`).“
   * Úprava 1: „Nahraď číselné hodnotenie v tabuľke hviezdičkami ako inline SVG s prístupným `aria-label`.“
   * Úprava 2: „Pridaj prepínač pohľadu 'Tabuľka / Karty' a štatistický panel koľko strán používateľ tento rok prečítal (pridaj nepovinné pole Počet strán pri každej knihe).“
   * Auto-kontrola: hľadanie `"cierna"` alebo `"zivot"` nájde záznamy s diakritikou; triedenie zoradí mená s `Č`/`Š`/`Ž` po správnych písmenách; prepnutie na Karty nestratí filter.
9. `data-harmonogram-projektu` — Harmonogram úloh s detekciou kolízií
   * Zadanie: „Vytvor prehľad harmonogramu malého projektu ako časovú os v čistom CSS/SVG (bez externých knižníc): úloha, zodpovedná osoba, začiatok, koniec. Zobraz upozornenie priamo pri riadku, ak tá istá osoba má dve prekrývajúce sa úlohy.“
   * Úprava 1: „Zvýrazni víkendové stĺpce jemným podfarbením a pridaj sticky stĺpec s názvami úloh pre posun na mobile.“
   * Úprava 2: „Zruš kontrolu prekrytia po jednotlivých dňoch ako jednoduchý varovný text a pridaj prepínač 'Týždenný / Mesačný' pohľad s možnosťou vyfiltrovať iba konfliktné riadky.“
   * Auto-kontrola: pridanie dvoch prekrývajúcich sa úloh pre tú istú osobu zobrazí konflikt; prepnutie pohľadu na Mesačný zachová úlohy bez JS chyby.

Kategória D: Náročné a hraničné prípady (3)

10. `hard-hra-pamat` — Pexeso (race condition + klávesnica)
   * Zadanie: „Vytvor hru Pexeso pre 12 kariet (6 párov s vlastnými jednoduchými inline SVG symbolmi), časovačom, počítadlom ťahov, uloženým najlepším výsledkom v `localStorage` a plným ovládaním cez klávesnicu (šipky alebo Tab + Enter). Kým sa dve nezhodné karty otáčajú späť, nesmie ísť otočiť tretia karta.“
   * Úprava 1: „Pridaj plynulú animáciu otočenia karty rešpektujúcu `prefers-reduced-motion: reduce` a výrazné zvýraznenie nájdených párov.“
   * Úprava 2: „Pridaj prepínač obtiažnosti 4×3 / 4×4 (8 párov) pred štartom hry a oddelené ukladanie najlepšieho skóre pre každú obtiažnosť.“
   * Auto-kontrola: rýchle kliknutie na 3 rozdielne karty do 150 ms otočí max 2 karty naraz (bez rozbitia stavu); reštart hry resetuje časovač bez zdvojených `setInterval`; dohratie uloží rekord.
11. `hard-dlhy-text-diakritika` — Analyzátor a editor slovenských textov
   * Zadanie: „Vytvor nástroj pre prácu s dlhým slovenským textom (vlož 2 odseky reálneho ukážkového textu s diakritikou `ľščťžýáíéúäôňďŕ`). Počítaj znaky (UTF-16), UTF-8 bajty, slová, riadky a odhadovaný čas čítania. Pridaj funkcie: odstrániť diakritiku (so zachovaním veľkých a malých písmen) a bezpečné 'Nájsť a nahradiť všetko' (nesmie padnúť na špeciálne regex znaky ako `[`, `(`, `*`, `+`).“
   * Úprava 1: „Daj štatistiky do prehľadnej lišty s indikátorom limitu 8 000 znakov a farebným upozornením nad 90 %.“
   * Úprava 2: „Pridaj kartu 'Porovnanie dvoch textov' (jednoduché riadkové rozdiely) a zruš automatické prepisovanie pôvodného textu pri odstránení diakritiky – namiesto toho ukáž výsledok vedľa s tlačidlom Kopírovať.“
   * Auto-kontrola: text `"ľščť"` má `4` znaky a `8` UTF-8 bajtov; hľadanie `"cena (test) [1]"` nevyhodí `SyntaxError` z `RegExp`; tlačidlo odstránenia diakritiky vráti `"LSCT"` pre `"ĽŠČŤ"`.
12. `hard-chybne-vstupy` — Odolný správca objednávok (XSS & edge-cases)
   * Zadanie: „Vytvor formulár a tabuľku objednávok (zákazník, popis položky, množstvo, jednotková cena v €). Musí bezpečne odmietnuť prázdne polia, len medzery, záporné alebo extrémne čísla, prijať desatinnú čiarku `12,50`, zachovať už vyplnené polia pri chybe a bezpečne zobraziť text `<img src=x onerror=alert(1)>` a `\"'&<>` bez spustenia skriptu.“
   * Úprava 1: „Chybové hlásenia zobraz priamo pod príslušným políčkom s `aria-describedby` a jemným zvýraznením okraja poľa.“
   * Úprava 2: „Zruš fixnú sadzbu 0 € pre zľavu – pridaj nepovinný zľavový kód so zobrazovaným medzisúčtom pred zľavou a po zľave a zachovaj všetky doterajšie validácie.“
   * Auto-kontrola: odoslanie `<img src=x onerror=window.__xss=1>` nechá `window.__xss === undefined` a text sa zobrazí doslovne; `"12,50" * 2 === "25,00 €"`; neplatná cena nevynuluje meno zákazníka.

Základný typ pre dataset (`scripts/eval/types.ts`)
```typescript
export type EvalCategory = 'tool' | 'crud' | 'data' | 'hard';

export interface EvalCase {
  id: string;
  category: EvalCategory;
  title: string;
  createPrompt: string;
  edit1VisualPrompt: string;
  edit2ConflictPrompt: string;
  /** Deterministické kontroly špecifické pre zadanie (spúšťané v Playwrighte). */
  automatedChecks: string[];
}

export interface EvalMetrics {
  runMode: 'fast_24' | 'full_108';
  caseId: string;
  repeatIndex: number; // 0..2
  step: 'create' | 'edit1' | 'edit2';
  complete: boolean;
  zeroConsoleErrors: boolean;
  noOverflow360To1280: boolean;
  axeSeriousOrCritical: number;
  smokeActionPassed: boolean;
  regressionGuardPassed: boolean;
  latencyMs: number;
  tokens: {
    input: number;
    output: number;
    thought: number;
    cached: number;
  };
}
```

Poznámka k férovému meraniu: `pass^3` počítaj iba v režime `full_108` ako podiel zadaní, pri ktorých všetky 3 nezávislé behy prešli všetkými tvrdými kontrolami. Pre offline replay ulož surový výstup modelu do `scripts/eval/fixtures/` (bez osobných údajov a API kľúčov).
