# Përgatitja e FOX për punë

Ky udhëzim përshkruan versionin e korrigjuar në zhvillim. Instaluesi i vjetër QA nuk i përmban korrigjimet pas auditit; personi përgjegjës duhet ta miratojë veçmas versionin për lokal.

Në një fillim të ri ka 21 produkte, prej tyre 20 aktive. Emrat përfshijnë **Ekspreso**, **Makiato e vogël**, **Makiato e madhe** dhe **Kafe Amerikane**; **Espresso pa plum** është joaktive. Çmimet, kostot, sasitë dhe zgjedhjet e stokut nuk janë të dhëna të gatshme të biznesit: vendosen nga pronari. Një përditësim nuk zëvendëson konfigurimin ekzistues me këto vlera fillestare.

1. Hape FOX në pajisjen e lokalit. Kontrollo versionin te **Cilësimet → Gjendja dhe diagnostika**. Instalimi i ri duhet të ketë 27 tavolina, 21 produkte dhe Raporte pa shitje. Nëse shihen shitje të mëparshme, ndalo dorëzimin dhe kërko kontroll; mos i fshi.
2. Te **Stoku → Edito**, kontrollo emrin dhe statusin e secilit produkt. Produktet që nuk do të shiten vendosi **Joaktiv**. Historiku i tyre mbetet i ruajtur.
3. Vendos çmimin real të shitjes. Pranohen pika ose presja për qindarkat. Bosh do të thotë **Pa çmim**; produkti aktiv nuk mund të shitet pa çmim.
4. Vendos çmimin e blerjes kur e di. Lëre bosh kur nuk e di; nuk trajtohet si zero. Kjo nuk pengon shitjen, por kufizon llogaritjen e fitimit. Ndryshimi sot nuk plotëson kostot e shitjeve të kaluara.
5. Te **Mbaj stok?**, zgjidh **Po** ose **Jo** për çdo produkt aktiv. Po zbrit sasinë kur paguhet porosia. Jo lejon shitjen pa numërim stoku. Pa konfiguruar kërkon zgjedhje.
6. Për produktet me Po, numëro sasinë reale dhe përdor **Shto stok**. Për stok të pavendosur ky është stoku fillestar. Për stok ekzistues furnizimi shton sasi; mos e regjistro të njëjtën sasi përsëri. Kontrollo përmbledhjen para konfirmimit.
7. Nëse dëshiron, vendos pragun e stokut të ulët. Ai është opsional. Stoku i panjohur pengon shitjen e produktit të ndjekur; stoku zero kërkon furnizim për ta shitur.
8. Te **Cilësimet → Gati për shitje**, zgjidh mungesat e çmimeve dhe konfigurimit të stokut. Kontrollo që shfaqet **Gati për fillimin e punës**. Shqyrto veçmas kostot e panjohura, pragjet dhe produktet pa stok.
9. Para shitjes së parë, kontrollo që Raportet janë ende pa shitje. Krijo **FOX-PRE-GO-LIVE-data-ora.sqlite**. Prit **Backup u krijua dhe u verifikua**; ruaj edhe skedarin shoqërues në USB ose vend tjetër të sigurt. Shih [Mbrojtja e të dhënave](DATA_PROTECTION.md).
10. Pronari kontrollon konfigurimin dhe plotëson [listën e dorëzimit](GO_LIVE_CHECKLIST.md). Fillo vetëm pasi janë zgjidhur pengesat. Mos bëj shitje prove në gjendjen për klientë.

Nëse përdor printer, ruaje dhe provo një kupon në letër para printimit automatik. Kuponi është jo-fiskal. Kontrollo që testi nuk ka krijuar shitje prove.

Te **Cilësimet → Emri i biznesit**, shkruaj emrin dhe shtyp **Ruaj emrin**. Emri ruhet pas rinisjes dhe përdoret në kuponët e rinj; kuponët e vjetër mbeten të pandryshuar. Për rezervim telefonik, zgjidh tavolinën te **Tavolinat → Rezervo tavolinën** dhe shëno klientin, orën dhe personat. Kur klienti vjen ose anulon, përditëso rezervimin; pagesa bëhet vetëm për porosinë.

Nëse shfaqet **Ruajtja nuk u konfirmua**, FOX kontrollon emrin e ruajtur. Nëse kontrolli nuk kryhet, **Provo përsëri** vetëm e kontrollon gjendjen; nuk e ruan përsëri verbërisht. Për status të paqartë të kuponit ndiq [udhëzimin e kamarierit](OPERATOR_QUICK_GUIDE.md).

Instaluesi QA pa nënshkrim nuk zëvendëson dorëzimin me nënshkrim të besuar Windows. Mos çaktivizo sigurinë e pajisjes për ta hapur.

## Kontrolli financiar i pronarit

Te **Raportet → Shpenzimet**, regjistro qiranë, pagat, energjinë dhe shpenzimet operative. Zgjidh **Nga arka** vetëm kur paratë janë marrë fizikisht nga arka; **Tjetër** ul rezultatin operativ, por jo arkën. **Korrigjo** ruan origjinalin në histori dhe zëvendëson shumën efektive, pa numërim të dyfishtë.

Blerjet e mallit regjistrohen te **Stoku → Shto stok**, jo si shpenzime. Nëse paguan nga arka, shëno **Paguar nga arka** dhe vendos shumën reale të paguar. FOX nuk e hamendëson pagesën nga sasia ose çmimi i blerjes. Furnizimi rrit stokun; kostoja hyn në rezultat vetëm kur malli shitet.

Te **Stoku → Hiq si humbje**, zgjidh produktin, sasinë dhe arsyen e dëmtimit/skadimit. Kjo ul stokun pa krijuar shitje ose dalje parash. Kostoja ruhet në momentin e humbjes; kur nuk dihet, shfaqet si e paplotë.

Te **Raportet → Mbyll arkën → Shto / hiq para**, regjistro para që pronari fut ose merr, me arsyen. Mos fut përsëri shitje, shpenzime ose furnizime: FOX i regjistron automatikisht. Hyrja nuk është shitje; tërheqja nuk është shpenzim.

Në fund të punës, mbyll/anulo të gjitha porositë aktive. Te **Mbyll arkën**, konfirmo paratë fillestare të këtij sesioni dhe vendos shumën që numërove fizikisht. FOX shfaq gjendjen e pritur dhe ruan diferencën: përputhet, mungesë ose tepricë. Sesioni hapet automatikisht nga aktiviteti i parë dhe mund të kalojë mesnatën. Shuma nga mbyllja e fundit është vetëm sugjerim; mos e përdor pa kontrolluar paratë që mbetën. Mbylljet historike nuk ndryshohen. Korrigjimi i parasë regjistrohet me arsye në sesionin aktual.

**Fitimi** = shitje − kosto historike e mallit të shitur − shpenzime të regjistruara − humbje stoku. Vlera negative tregon humbje operative. Kur mungojnë kosto, FOX shfaq **Nuk llogaritet**, bashkë me arsyen. Ky është kontroll operativ, jo fitimi neto ligjor/tatimor. Paratë në arkë janë tjetër gjë: përfshijnë gjendjen fillestare dhe hyrjet/daljet fizike. Filtri i raporteve nuk ndryshon kufijtë e sesionit të arkës.

Historiku i vjetër nuk merr mbyllje ose gjendje fillestare të shpikura. Kontrolli i arkës fillon nga aktiviteti i ri në këtë version. Backup-i i zakonshëm ruan edhe shpenzimet, korrigjimet, humbjet, lëvizjet dhe sesionet e arkës.
