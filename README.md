# LA SICILIA · MALERA POS

POS lokal për Windows x64, me porosi, pagesa CASH, stok, raporte dhe kuponë të brendshëm. Profili i ri hapet me 65 artikuj me çmime të konfirmuara dhe pa ndjekje stoku.

## Instaluesi manual

Hap [versionin më të fundit në GitHub Releases](https://github.com/nisigma1/LA-SICILIA/releases/latest) dhe shkarko skedarin `.exe` nga **Assets**. Depoja është private dhe shkarkimi kërkon qasje në të. Instaluesi është pa nënshkrim Authenticode. Përdor politikat e Windows-it në laptopin e lokalit.

Pas hyrjes, **Printeri** në menunë kryesore hap cilësimet e printerit 80 mm. Te **Mbyll llogarinë**, zgjidh **Me printim** ose **Pa printim** për secilën pagesë. POS-i ruan kuponin e brendshëm në të dyja rastet.

Në hapjen e parë vendosen PIN-et për ndërrimin e paradites dhe të pasdites. Për përditësim manual në një pajisje që e përdor aplikacionin, krijo një kopje rezervë, mbylle POS-in dhe hape instaluesin nga e njëjta llogari Windows. Për rikthim portativ duhen arkivi i enkriptuar dhe çelësi i ruajtur veçmas.

## Kodi dhe provat

Dega e projektit është `codex/la-sicilia`. Aplikacioni përdor Electron, React, TypeScript dhe SQLite me skemën 11. Për zhvillim në Windows x64 përdor versionin e Node nga `.nvmrc`.

```sh
npm ci
npm run ci:la
```

**LA SICILIA Windows CI** verifikon kodin dhe instalimin në Windows me profil sintetik. Rezultatet, provat e riinstalimit dhe SHA-256 i paketës së testuar shfaqen në përmbledhjen dhe logjet e ekzekutimit te **Actions**. Paketa manuale e publikuar dhe SHA-256 i saj shkarkohen nga **Releases**.

Ndërto paketën manuale me `npm run package:win -- --acceptance`. Për provë lokale me profil të përkohshëm përdor `npm run package:win -- --qa`.

## Dokumentacioni

- [Katalogu i LA SICILIA-s](docs/catalog/README.md)
- [Konfigurimi i përditësimeve automatike](docs/LA_SICILIA_UPDATES.md)
- [Automatizimet historike FOX](docs/legacy-workflows/)
