# LA SICILIA · MALERA POS

POS lokal për Windows x64, me Electron, React, TypeScript dhe SQLite (skema 11). Punonjësi zgjedh turnin dhe hyn me PIN me katër shifra. Në hapjen e parë, vendosen lokalisht PIN-et për paradite dhe masdite. Aplikacioni ofron porosi, pagesë CASH, stok, raporte dhe kuponë të brendshëm. Kopja portative e enkriptuar rikthehet me arkivin dhe çelësin e ruajtur veçmas. Profili i ri hapet me 47 artikuj me çmime të konfirmuara dhe pa ndjekje stoku.

## Zhvillimi dhe verifikimi

Përdor Windows x64 dhe versionin e Node nga .nvmrc.

    npm ci
    npm run ci:la

CI ndërton edicionin LA SICILIA, kontrollon burimin dhe ekzekuton regresionet e POS-it e provën Electron me profil sintetik. Dega e vetme është codex/la-sicilia. Provat e Electron bashkëngjiten në GitHub Actions.

## Instaluesi për provën në lokal

Çdo push në degën e projektit nis testet e kodit dhe provën e instaluesit në të njëjtin ekzekutim. Te **Actions → LA SICILIA Windows CI**, hap ekzekutimin e suksesshëm të commit-it dhe shkarko artefaktin `la-sicilia-windows-x64-installer`. ZIP-i përmban instaluesin, SHA-256 dhe provat e instalimit, hyrjes me PIN, pagesës testuese dhe ruajtjes pas riinstalimit. Ky instalues përdor profilin lokal LA SICILIA të Windows-it dhe është pa nënshkrim Authenticode. Respekto politikat e Windows-it në pajisjen ku do të provohet.

Për paketim lokal në Windows x64:

    npm run package:win -- --acceptance

Për prova të zhvillimit me profil të përkohshëm përdoret `npm run package:win -- --qa`.

Burimi universal dhe dokumentacioni historik FOX ruhen në projekt. Recetat e vjetra të automatizimit ndodhen te docs/legacy-workflows për referencë.
