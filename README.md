# LA SICILIA · MALERA POS

POS lokal për Windows x64, me Electron, React, TypeScript dhe SQLite (skema 11). Hapet te Tavolinat pa llogari ose PIN. Aplikacioni ofron porosi, pagesë CASH, stok, raporte dhe kuponë të brendshëm. Kopja portative e enkriptuar rikthehet me arkivin dhe çelësin e ruajtur veçmas.

## Zhvillimi dhe verifikimi

Përdor Windows x64 dhe versionin e Node nga .nvmrc.

    npm ci
    npm run ci:la

CI ndërton edicionin LA SICILIA, kontrollon burimin dhe ekzekuton regresionet e POS-it e provën Electron me profil sintetik. Dega e vetme është codex/la-sicilia. Provat e Electron bashkëngjiten në GitHub Actions.

    npm run package:win -- --qa

Komanda e paketimit krijon një artefakt QA të izoluar. Instalimi dhe ruajtja pas riinstalimit kërkojnë një provë të veçantë në Windows. Smart App Control e refuzoi artefaktin e mëparshëm pa nënshkrim.
Për ciklin e instalimit në një runner të pastër, nis workflow-n nga Actions me opsionin `installer`.

Burimi universal dhe dokumentacioni historik FOX ruhen në projekt. Recetat e vjetra të automatizimit ndodhen te docs/legacy-workflows për referencë.
