# Kur FOX nuk hapet ose del gabim i të dhënave

1. Lexo mesazhin dhe mbylle FOX. Mos përsërit një pagesë pa kontrolluar nëse është ruajtur.
2. Mos fshi skedarë të të dhënave, skedarë shoqërues, backup-e ose dosje rikuperimi. Riinstalimi i programit nuk e riparon vetvetiu historikun.
3. Gjej backup-in e fundit të verifikuar në vendin ku e ruajte, ose kopjen në USB. Mbaj së bashku skedarin dhe skedarin shoqërues.
   Kopjet automatike para përditësimit dhe rikthimit janë në dosjen e backup-eve të FOX; nëse nuk i gjen, kërko ndihmë teknike. Ato nuk zëvendësojnë backup-in tënd jashtë laptopit.
4. Kur FOX hapet, përdor **Cilësimet → Të dhënat → Rikthe nga backup**. Kur nuk hapet dhe ofron rikthim, përdor **Zgjidh backup për rikthim**. Kontrollo datën para konfirmimit: aktiviteti pas asaj date nuk përfshihet në backup.
5. Prit verifikimin dhe konfirmo vetëm skedarin e duhur. Gjendja ekzistuese ruhet veçmas gjatë rikuperimit. Nëse backup-i refuzohet, mos e detyro; provo një kopje tjetër të verifikuar.
   Në rikthimin e zakonshëm, përfundo porositë dhe prit të mbarojnë kërkesat aktive të kuponëve. Nëse nuk je i sigurt për datën ose pasojat, zgjidh **Anulo** dhe kërko mbështetje. Mos ndrysho skedarë apo të dhëna me dorë.
6. Pas rihapjes kontrollo shitjet, stokun, porositë, rezervimet dhe arkën. Krijo një backup të ri para rifillimit. Mos përdor rikthimin si provë gjatë shërbimit.
7. Nëse nuk ke backup të vlefshëm, mesazhi përsëritet ose mungon histori që prisje, ndalo regjistrimet dhe kërko mbështetje teknike. Jep versionin, tekstin e mesazhit dhe kohën kur ndodhi. Mos dërgo historikun ose kontaktet e klientëve pa autorizim.

Shih [Mbrojtja e të dhënave](DATA_PROTECTION.md) për krijimin dhe ruajtjen e backup-eve.

## Pastrimi i shitjeve testuese në Dell para hapjes

Përdori këto komanda nga kopja lokale e kodit të LA SICILIA-s në Dell, me Node.js 24 dhe me llogarinë Windows të lokalit. Mbylle POS-in. Vazhdo vetëm kur pronari ka konfirmuar që të gjitha shitjet e mbyllura në raport janë prova.

1. Ekzekuto `node scripts/reset-la-test-sales.mjs --review`. Kontrollo numrin e shitjeve dhe shumën në centë.
2. Ekzekuto `node scripts/reset-la-test-sales.mjs --apply <fingerprint>` me vlerën që dha kontrolli. Kur shitjet e provës janë lidhur me një arkë të mbyllur, komanda ndalet për shqyrtimin e arkës.
3. Hape POS-in dhe verifiko **Raportet → Të gjitha** dhe gjendjen e stokut.

Komanda krijon një kopje të verifikuar të databazës te `%LOCALAPPDATA%\LA SICILIA Backups\Shitje testuese` para ndryshimit. Kopja përmban historikun e provave. Produktet dhe sasitë e stokut verifikohen para ruajtjes së reset-it.
