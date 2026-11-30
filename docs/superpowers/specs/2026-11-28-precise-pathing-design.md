# Chemin précis (virage par virage) — Conception

Date : 2026-11-28. Suite de `2026-11-28-passages-design.md` (§8, « évolution possible »).

**Ce que l'utilisateur a demandé, dans ses mots :**
- « le mode précis de calcul du pathing … éventuellement on permet un switch dans les settings pour switch entre le mode précis consommateur et le mode imprécis léger » ;
- « oui, de partout, je veux contourner les obstacles » ;
- approche : « la 1 [hiérarchique] avec possibilité d'évolution (la numéro 2) » ;
- portée : « Trajets aussi », c'est-à-dire que le mode précis change aussi les choix de trajet ;
- méthode pour les temps : « B ok », les champs de distance précalculés ;
- pierre de foyer : « assure-toi […] que le calcul est fait et que ça m'optimise ma route correctement, en incluant la pierre de foyer ».

> **[choix Claude]** = ma proposition, pas encore validée explicitement. Le reste vient de l'utilisateur ou du code existant.

## 1. Pourquoi

- **Aujourd'hui (mode « léger », les passages) :**
  - la flèche vise le goulot le plus lointain que la ligne droite atteint (`pullIndex`, `engine.ts`) ;
  - entre deux goulots, et dans la région du joueur ou de la cible, elle va tout droit.
- **Les temps de marche entre régions sont déjà justes.** Les arêtes entre goulots (`chokeEdges`) et la marche des lieux fixes vers leurs goulots (`placeChokes`) sont des mètres du navmesh fin à 8 m.
- **Ce qui est approximatif, c'est la marche dans une région** : du joueur à ses goulots, des goulots à la cible, ou dans la même région. Elle compte la ligne droite × `detourFactor` (1,25). Les régions font environ 500 × 500 m en moyenne : 777 régions sur les Royaumes de l'Est, 955 sur Kalimdor.
- **Conséquences :**
  - une falaise, un lac ou un rocher dans la région est traversé, par la flèche comme par le calcul des temps ;
  - le découpage sur-segmente le terrain ouvert, donc la flèche saute des goulots.
- **Pierre de foyer :** elle est dans le calcul, mais depuis l'auberge, la marche vers les maîtres de vol, les quais et la cible compte la ligne droite × 1,25 seule. Le nœud de la pierre n'est pas un lieu fixe et n'a pas de champ de passages (`graph.ts`, `solveFrom` et `bestApproach`).
  - Le cas d'Azshara cité (pierre à Forgefer, quête suivante en Kalimdor) était correct : pas de pierre. Il devient un test de contrôle.

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs**
- Un réglage dans la section Navigation : **Chemin : Léger / Précis**, sur Léger par défaut.
- **En mode précis :**
  - la flèche suit chaque virage du vrai chemin à pied, **de partout** : dans la région du joueur, entre les goulots, et dans la région de la cible ;
  - les **temps de marche** depuis ou vers un point libre (joueur, cible, auberge) comptent la vraie marche dans la région. Les choix vol ou marche, du départ et de l'arrivée en profitent.
- Ça marche après un combat, un détour ou une mort : on recalcule depuis la position du joueur à chaque rafraîchissement.
- La taille livrée, le chargement, la mémoire Lua et le CPU du mode précis sont **mesurés et écrits** dans le rapport et dans le README.
- **Pierre de foyer :** la marche depuis l'auberge suit les passages, comme depuis le joueur. En mode précis, c'est la marche précise.
  - **[choix Claude]** Cette correction vaut pour les deux modes, puisque l'utilisateur l'a demandée sans la lier au mode précis.
- **[choix Claude] Routes précalculées :** le générateur de routes, hors jeu, utilise le calcul précis. Les routes livrées sont les mêmes dans les deux modes, et meilleures pour tous, sans coût en jeu. Proposé à l'utilisateur, pas encore confirmé.

**Non-objectifs (pour l'instant)**
- Dessiner le chemin sur la carte.
- Le vrai plus court chemin de bout en bout, sans passer par les points des goulots : c'est l'approche 2, gardée en évolution (§9).

**Anti-objectifs**
- Le mode léger change en jeu : il reste à zéro octet chargé et zéro ms en plus. Seules exceptions : la correction de la pierre de foyer, et les routes livrées si le choix ci-dessus est confirmé.
- Une image qui saccade : pas de calcul de plus de 16 ms dans une image.
- Une liste de cibles qui change d'ordre toute seule, parce que des calculs se finissent en retard.
- Une flèche qui tremble d'un virage à l'autre, ou qui renvoie en arrière.
- Un repli silencieux : des données manquantes ou illisibles le disent bruyamment.
- Appeler Shortest Path Forever (SPF) en jeu. Ses données ne servent que hors jeu, comme pour les passages.

## 3. Approches considérées

**Structure du chemin**
1. **Hiérarchique (retenue).**
   - Les goulots donnent la suite de régions.
   - Entre deux goulots, on suit des tracés précalculés sur le navmesh fin, avec ses étages.
   - Dans une région, on lit une grille de 16 m.
2. **A* complet sur la grille en jeu, étalé sur plusieurs images (évolution, §9).**
   - Avantage : le vrai plus court chemin.
   - Limites : les étages sont perdus, sauf si on les livre, et il faut environ 0,5 à 1 s par recalcul.
3. **Champs de direction par cible (écartée).** Les données explosent.

**Temps de marche dans une région**
- **A. Recherche sur la grille en jeu par cible, avec cache (écartée).**
  - Arriver dans une zone, c'est 100 à 300 cibles à environ 10-20 ms chacune. Il faudrait étaler ce travail sur plusieurs secondes.
  - Pendant ce temps, l'estimation légère resterait, donc la liste bougerait toute seule.
- **B. Champs de distance précalculés hors jeu (retenue par l'utilisateur).**
  - Une cible ne coûte qu'une lecture par goulot de sa région.
  - Il reste une seule recherche sur la grille par rafraîchissement : celle de la région du joueur.
  - La taille des données est à mesurer.
- **C. Précis seulement du côté du joueur (écartée).** Elle ne corrige qu'un bout sur deux.

## 4. Pierre de foyer

- **En jeu (`graph.ts`) :** à la construction du graphe de trajets, quand la pierre a une position, on calcule une fois `passages.fromPoint(hearth.pos)`, avec les passages du mode courant. Le graphe est reconstruit quand la pierre ou le mode change (`graphKey`), donc ce cache ne se périme pas.
  - **Auberge vers un lieu fixe** (relâchement depuis le nœud de la pierre dans `solveFrom`) : on prend `yardsToPlace(place)` du champ de la pierre. Sans champ, on prend l'estimation par lieux fixes `freeToPlaceYards`, comme pour l'origine, au lieu de la ligne droite seule.
  - **Auberge vers la cible** (`bestApproach`, nœud sans lieu fixe) : on prend `yardsTo(target)` du champ. Sinon, on prend l'estimation actuelle.
  - Les pénalités ne changent pas : `hearthPenaltySec` vaut 300 s en mode quête et `completionHearthPenaltySec` 900 s en mode complétion. Ce sont des choix de conception déjà datés.
- **Générateur de routes :** il passe par le même `graph.ts` (`firstHop`, puis `markTravel` dans `opt/build.ts`), donc il en profite.
- **Tests, avec les vraies données :**
  - pierre à Forgefer prête, joueur au milieu d'Azshara, cible à Thalanaar : pas de pierre ;
  - même cas avec une cible dans Dun Morogh : pierre, puis marche depuis l'auberge de Forgefer ;
  - une auberge derrière un relief : la marche passe par les goulots et coûte plus que la ligne droite × 1,25. Le constructeur choisit le cas dans les données et l'écrit dans le test.

## 5. Données du mode précis (hors jeu, `tools/gen-passages`)

Même source que les passages : le navmesh SPF au commit épinglé `3f7008ec…`, sous GPL-3.0, crédité dans NOTICE. Le même lancement de `gen:passages` émet les passages et les données précises, pour qu'elles ne puissent pas diverger.

### Grille de marche à 16 m
- Elle couvre la même étendue que la carte des régions. Chaque case de 32 m de la carte des régions contient exactement 2 × 2 cases de 16 m, donc la région d'une case de 16 m se lit directement.
- Chaque case porte un masque de 8 pas sortants.
  - Une case est « ouverte » s'il y a du sol ou de l'eau dans ses cases fines de la couche retenue.
  - Le pas vers un voisin est permis si un pas fin relie les deux cases dans le navmesh.
  - Le constructeur mesure les faux raccourcis de cette règle et peut la durcir (§7).
- **Couche :** la même règle que la carte des régions. On prend la couche au sol, sauf pour un tunnel sous un sol bloqué, qui porte la couche du tunnel.
- **Goulots ouverts :** les cases des goulots et de leurs tracés restent ouvertes, pour qu'un passage étroit ne disparaisse pas.
- **Rôle en jeu :** la recherche dans la région du joueur (§6) et le test de vue directe de la flèche.
- **Encodage :** lignes en RLE dans des chaînes, décodées à la demande ligne par ligne, comme `passageRows.ts`.

### Champs de distance (méthode B)
- **Pour chaque goulot, dans chacune des deux régions qu'il borde :** les mètres de marche du goulot vers chaque case de 16 m de la région. Ils sont calculés sur le navmesh fin, avec les pas orientés et les étages, puis lus à la couche retenue de la case.
- **Pour chaque lieu fixe** (maître de vol, quai, portail) : la même chose, du lieu vers chaque case de sa région.
- **Stockage :** on ne garde que l'**excès sur la ligne droite**, c'est-à-dire les mètres de marche moins la distance droite du goulot au centre de la case.
  - Il est arrondi par pas mesurés, par exemple 8 m, et vaut presque partout zéro en terrain ouvert, donc il se compresse en RLE.
  - Une case non atteignable a un code à part.
- **Échelle :** mètres × `walkScale`, comme `chokeEdges` et `placeChokes`.
- **Encodage :** une chaîne par champ, lignes de la région en RLE. Les champs sont décodés à la demande, par champ, avec un cache borné en nombre de champs décodés.

### Tracés entre goulots
- Pour chaque arête entre goulots déjà livrée (environ 17 500), on garde le chemin fin à 8 m du Dijkstra.
- On le simplifie en virages, avec un test de vue directe sur le navmesh fin qui respecte les pas refusés. On ne garde un sommet que si on ne voit pas le suivant. **[choix Claude]**
- **Encodage :** coordonnées au mètre, en texte compact par arête, pas en grands tableaux littéraux, à cause des limites Lua 5.1 (`luaLimits.test.ts`).

### Livraison : un second addon chargé à la demande
- Un dossier `MinMaxQuest_Precise` avec son TOC (`## LoadOnDemand: 1`, `## Dependencies: MinMaxQuest`) et un seul fichier Lua de données, généré depuis TypeScript.
- Le packager BigWigs le livre comme second dossier (`move-folders` dans `.pkgmeta`).
- Pour le développement, la façon de le placer à côté de `MinMaxQuest` (copie ou jonction) est laissée au constructeur, et décrite dans le README développeur.
- **Daté et lié aux passages :** `source` contient le commit SPF, `verifiedOn`, `expiresOn` (même fenêtre que `PASSAGES`), et une empreinte des passages (par exemple le nombre de goulots, d'arêtes, et un hachage).
  - Une empreinte différente de `PASSAGES` est refusée bruyamment : les données ne vont pas ensemble.
  - **[choix Claude]** Une date expirée fait comme `PASSAGES` aujourd'hui : la bannière d'expiration la liste (`expiredRecords`, `core/constants.ts`), mais le mode continue de tourner. Les deux viennent du même commit épinglé : bloquer le mode précis tous les 30 jours sans que rien n'ait changé casserait le mode entre deux versions.
- **Rapport :** `data/passages/report.md` gagne une section « précis » par continent, avec la taille livrée (grille, champs, tracés), le nombre de champs, de sommets et de cases, le pas d'arrondi retenu, et les mesures du §8.
- **Générateur de routes :** en Node, il peut lire les mêmes données depuis le fichier TypeScript, sans passer par l'addon chargé à la demande.

## 6. En jeu

### Réglage
- Une entrée dans `SETTINGS` (`ui/settings.ts`) : type choix, section `navigation`, valeurs `light` et `precise`, plus ses chaînes l10n. Stockage comme les autres réglages de navigation.
- **Passage sur Précis :** on charge l'addon (`C_AddOns.LoadAddOn`, ou `LoadAddOn` selon ce qu'expose le client 1.60.1), on valide les données (forme et empreinte), puis on reconstruit le graphe de trajets et on rafraîchit.
- **Échec au passage sur Précis** (addon absent, désactivé, illisible ou empreinte différente) : message d'erreur dans le chat avec la raison, et le réglage revient visiblement à Léger.
- **Au démarrage**, si le réglage enregistré est Précis, on fait le même chargement. **[choix Claude]** En cas d'échec, on affiche le même message et on tourne en léger pour la session, mais on garde Précis enregistré.
- **Retour à Léger :** on reconstruit le graphe avec les passages légers. La mémoire déjà chargée n'est pas récupérable dans WoW, c'est écrit dans le texte d'aide. **[choix Claude]**

### Calcul (nouveau module dans `addon/src/travel/`, même interface `Passages`)
- Le module précis fournit un objet `Passages` qui a la même interface que `createPassages` : `regionAt`, `fromPoint`, `fromPlace`, et des champs avec `yardsTo`, `yardsToPlace` et `via`.
  - `routing.passagesFor` rend celui du mode courant.
  - `graph.ts`, le moteur et le générateur de routes ne changent pas, à part la pierre de foyer (§4) et le saut de la flèche (ci-dessous).
- **`fromPoint(origin)` :**
  - une recherche sur la grille de 16 m (Dijkstra), depuis `origin`, bornée à la région d'origine ;
  - elle donne les vrais mètres vers chaque goulot de la région, qui servent de germes au Dijkstra des goulots existant à la place de la ligne droite × 1,25 ;
  - elle donne aussi les mètres et le prédécesseur de chaque case de la région ;
  - c'est la seule recherche sur la grille par rafraîchissement.
- **`yardsTo(target)` :**
  - **même région :** les mètres de la case de la cible dans la recherche d'origine, plus la ligne droite dans la case ;
  - **autre région :** le minimum, sur les goulots de la région de la cible, de `dist[goulot] + droite(goulot, cible) + excès[goulot][case de la cible]`, sans recherche.
- **`fromPlace(place)` :** comme aujourd'hui, mais vers une cible de la même région que le lieu, on prend `droite + excès[lieu][case]`.
- **`yardsToPlace(place)` :**
  - **même région :** la recherche d'origine ;
  - **autre région :** comme aujourd'hui, `dist[goulot] + placeChokes`.
- **`via(goal)`, c'est-à-dire le chemin de la flèche :**
  - **premier bout :** les prédécesseurs de la recherche d'origine, jusqu'au premier goulot ;
  - **milieu :** les tracés des arêtes du chemin de goulots ;
  - **dernier bout :** on descend le champ du dernier goulot depuis la case de la cible, de voisin en voisin, vers la plus petite distance, puis on retourne le chemin ;
  - **même région :** les prédécesseurs de la recherche d'origine ;
  - chaque bout fait sur la grille est simplifié par la vue directe sur la grille, puis on calcule `rest`, c'est-à-dire les mètres restants, pour chaque virage.
- **Pas de calcul en retard** : tout se fait dans le rafraîchissement. Il n'y a ni estimation provisoire ni liste qui change d'ordre après coup.
- **Bornes :** la recherche d'origine reste dans une région et s'arrête au-delà d'un plafond de cases visitées, mesuré au §8.
- **Sans région, poche à sens unique, case fermée ou champ sans valeur :** on prend le résultat du mode léger pour ce point. C'est un comportement prévu, pas une valeur par défaut, et un compteur de debug affiché par `/mmq` le compte. **[choix Claude]**
- **Erreur pendant le calcul** (plafond atteint, champ ou tracé illisible) **[choix Claude]** :
  - elle est rapportée une fois par session, avec la raison ;
  - ce rafraîchissement prend le résultat léger ;
  - le module précis rattrape l'erreur lui-même, pour que le `guard("passages")` de `main.ts` ne coupe pas aussi les passages légers.

### Flèche (`engine.ts`)
- **En mode précis, `pullIndex` est remplacé** par un saut par vue directe : la flèche vise le virage le plus lointain visible sur la grille depuis le joueur, sans tolérance de 1,25. Le moteur reçoit cette fonction de saut par ses dépendances. En mode léger, il reçoit `pullIndex`, donc rien ne change. **[choix Claude]**
- **Borne du saut [choix Claude] :** on ne saute qu'entre les virages du premier bout, jusqu'au premier goulot compris, ou jusqu'à la cible dans la même région. Les tracés suivants gèrent déjà la vue sur le navmesh fin avec ses étages. Une vue directe sur la grille 2D pourrait traverser une rivière sous un pont, ou le sol au-dessus d'un tunnel.
- **Virage franchi :** à 15 m, avec la constante existante `CHOKE_ADVANCE_YARDS`, ou dès que le virage d'après est en vue directe. On vérifie la vue au plus une fois par tick, pour le seul virage suivant. **[choix Claude]**
- **Distance affichée :** les mètres restants du chemin, comme aujourd'hui.
- **Texte et épingles de carte :** inchangés.

## 7. Limites connues et risques
- **Le chemin passe par le point de chaque goulot** (l'endroit le plus large). Le saut par vue directe en lisse une partie au départ.
- **Grille 2D :** dans la région du joueur, la grille ne voit qu'une couche. Sous un pont, dans un bâtiment à étages ou dans une grotte au-dessus d'un sol, le premier bout peut viser faux. Si la position tombe sur une case fermée, on prend le mode léger. Les champs, eux, sont calculés sur le navmesh fin.
- **Faux raccourcis de la grille de 16 m :** un mur fin entre deux cases ouvertes peut disparaître. Le constructeur mesure les arêtes de goulots dont les mètres en grille tombent sous les mètres fins et les liste dans le rapport. Au-delà d'un seuil mesuré, il durcit la règle des pas.
- **Arrondi des champs :** il introduit une erreur d'au plus un pas, par exemple 8 m, par bout dans une région. Le pas est choisi par mesure de la taille livrée.
- **Taille des champs inconnue :** c'est le principal risque, mesuré en première tâche (§8).
- Les limites des passages restent : sur-segmentation, poches à sens unique, `detourFactor` 1,25 non validé.

## 8. Budgets (mode précis), chacun vérifié par un test ou une mesure écrite

| Quoi | Plafond | Mesure |
|---|---|---|
| Données de l'addon chargé à la demande | ≤ 4 Mo de source Lua | taille du fichier, test CI |
| Mémoire Lua après chargement et validation | ≤ 15 Mo | `collectgarbage("count")` avant et après, sous wasmoon (test) et en jeu (commande) |
| Chargement au passage sur Précis | ≤ 1 s | horloge autour de `LoadAddOn`, de la validation et de la reconstruction du graphe, en jeu ; temps de parse sous wasmoon en test |
| Surcoût d'un rafraîchissement | ≤ 5 ms en médiane, ≤ 16 ms au pire | test de performance sous wasmoon sur un panel de positions réelles, plus `RefreshProfile` en jeu |
| Mode léger | 0 octet chargé, 0 ms | le TOC principal ne référence pas les données précises (test) ; le test de performance existant ne bouge pas |
| Limites Lua 5.1 | respectées | `luaLimits.test.ts` étendu au fichier précis |

- **Première tâche du plan :**
  - générer la grille, les champs et les tracés, et mesurer la taille selon le pas d'arrondi ;
  - mesurer la mémoire et le temps sous wasmoon, avec la recherche d'origine sur les plus grandes régions.
  - Si un plafond saute, on s'arrête et on revient vers l'utilisateur avec les chiffres, avant d'écrire le code en jeu.
- **Mise à jour 2026-11-30 :** les plafonds de temps en CI sont ceux de la machine de dev, multipliés par le rapport de vitesse du rafraîchissement léger de la machine qui les exécute (jamais en dessous de 1, refusé au-dessus de 4) ; les plafonds de mémoire ne bougent pas.
- **[choix Claude] Qui mesure :**
  - les mesures sous wasmoon bloquent la fusion (tests CI) ;
  - les mesures en jeu sont prises par l'utilisateur à la dernière étape du plan, avec `/mmq`, qui affiche déjà `profile()` (`commands.ts`) et sera étendu à la mémoire et au chargement ;
  - elles sont recopiées dans le rapport et le README avant toute version publiée, et les budgets en jeu bloquent cette version.

## 9. Évolution possible : A* complet (approche 2)
- Si le passage forcé par les points des goulots gêne en jeu, on garde la grille et les champs de ce lot, et on fait un A* sur tout le trajet, étalé sur plusieurs images.
- Les champs servent alors d'heuristique exacte vers les goulots.
- À surveiller : les étages (il faudrait livrer les couches), le CPU par image, la mémoire.

## 10. Ce qui reste au constructeur
- L'encodage exact de la grille, des champs (codes, RLE) et des tracés.
- Le pas d'arrondi des champs, le seuil de simplification et le plafond de cases visitées, tous mesurés.
- La règle exacte des pas de la grille, avec la mesure des faux raccourcis.
- La taille du cache de champs décodés.
- Le nom et le découpage des fichiers du module précis, dans le style du code existant.
- La mise en place du second dossier en développement.
- Le choix du cas « auberge derrière un relief » dans les données.

## 11. Tests et documentation
- **Générateur, sur grilles synthétiques (`gridNav`) :**
  - un tracé autour d'un rocher garde le virage ;
  - une ligne droite libre donne zéro virage intermédiaire ;
  - un col étroit reste ouvert à 16 m ;
  - l'excès d'un champ vaut zéro en terrain ouvert et est positif derrière un mur.
- **Module précis, contre le module léger :**
  - un temps qui contourne un obstacle dans la région est plus grand que la ligne droite × 1,25, et un temps en terrain ouvert est égal ou plus petit ;
  - départ et arrivée dans deux régions donnent la bonne suite de virages et des `rest` décroissants ;
  - la descente du champ arrive bien au goulot ;
  - sans région, on obtient le résultat léger ;
  - empreinte différente : refus bruyant ;
  - date expirée : listée par la bannière.
- **Trajets :** avec les vraies données, un cas où le mode précis change le choix vol ou marche à cause d'un relief dans la région, choisi par le constructeur et écrit dans le test.
- **Moteur :**
  - en mode précis, la flèche passe d'un virage au suivant par la distance ou par la vue directe, sans revenir en arrière ;
  - en mode léger, le comportement est identique et les tests existants ne changent pas.
- **Réglage :**
  - un échec de chargement ramène à Léger avec un message ;
  - le changement de mode reconstruit le graphe.
- **Pierre de foyer :** les cas du §4.
- **README :**
  - Features : le réglage Chemin (Léger / Précis), ce que fait Précis (flèche et temps), et ses coûts mesurés ; la pierre de foyer qui compte la vraie marche depuis l'auberge ;
  - Requirements : le dossier `MinMaxQuest_Precise` est livré avec l'addon, toujours sans SPF en jeu ;
  - liste de vérification en jeu : une ligne pour le mode précis, une pour la pierre de foyer.

## 12. Révision du 2026-11-29 : grille seule (décision du user)

Mesure de la tâche 4 : avec un goulot tous les 256 m (refonte de `feat/passages`), les champs de distance pèsent 147 Mo (budget 4 Mo) ; la grille seule fait 1,6 Mo. Le user a choisi **la grille seule**. Ce qui change par rapport aux §5 et §6 :

- **Supprimé :** les champs de distance (par goulot et par lieu), les boîtes de régions et les tracés entre goulots. `PreciseData` ne garde que `source` et `grids`.
- **Gardé tel quel :** la grille de 16 m, la recherche sur la grille depuis le joueur dans sa région (une par rafraîchissement), la vue directe, le réglage, le chargement à la demande, les erreurs rattrapées, les budgets.
- **`yardsTo(target)` :** même région que le joueur, la recherche d'origine ; autre région, comme le mode léger (`dist[goulot] + droite × 1,25`). Seul ce dernier bout, vers un objectif hors de la région du joueur, reste estimé.
- **`fromPlace(place)` :** comme le mode léger.
- **`yardsToPlace(place)` :** même région, la recherche d'origine ; autre région, comme aujourd'hui (`placeChokes`, déjà mesuré sur le navmesh).
- **`via(goal)` :** premier bout par la grille jusqu'au premier goulot, puis les goulots, puis la cible ; même région, le chemin sur la grille. Quand le joueur entre dans une nouvelle région, le moteur redemande `via` (une recherche sur la grille), ce qui détaille le bout suivant.
- **À corriger dans la génération :** 74 goulots inaccessibles sur la grille, et 52 788 « raccourcis faux » (grille < 0,9 × navmesh fin) à expliquer avant de faire confiance à la grille.

**Révision 2026-11-29 b : rayon autour du joueur (décision du user).** La recherche sur toute la région coûtait environ 3 µs par case sous wasmoon (95 041 cases pour la plus grande région) ; la plafonner faisait retomber en léger 75,7 % du sol. Désormais la recherche s'arrête après `MAX_SEARCH_CELLS` cases (550, environ 210 m autour du joueur : la plus grande valeur où le panneau des villes et celui du journal de quêtes plein tiennent les budgets, mesuré avec `addon/test/preciseLua.test.ts`) sans erreur ni retour au léger. Une case ouverte du domaine de la région que la recherche n'a pas atteinte répond `max(frontière × walkScale, droite × detourFactor)` : jamais moins que la frontière de la marche sur la grille, pour qu'un goulot lointain ne paraisse pas plus proche qu'un goulot précis voisin, ni moins que le prix du mode léger, pour qu'une cible lointaine de la région ne passe pas devant une cible d'une autre région à la même distance ; `pathTo` y répond null (bout léger), sans compter de retour au léger : l'arrêt au rayon est normal. La grille est livrée par morceaux de 64 cases (`chunkCols`), et le jeu ne décode que le morceau lu (`MAX_DECODED_CHUNKS` 256) ; les lignes de régions de PASSAGES ne changent pas.

**Révision 2026-11-30 : la flèche suit la grille sur toute la région (retour en jeu du user).** Le user compare en jeu avec RXP : le mode précis n'a plus les demi-tours de flèche, mais manque de précision. Cause : au-delà du rayon (environ 210 m), `pathTo` répond null et la flèche vise en ligne droite l'objectif ou le premier goulot. Le lissage (viser le point le plus loin en vue sur la grille) existe déjà. Décision : une seconde recherche, partie de la cible de la flèche (l'objectif s'il est dans la région du joueur, sinon le premier goulot de la chaîne), sur le même domaine que la recherche du joueur, avec les pas inversés (on marche de la case voisine vers la case réglée ; le coût d'eau est celui de la case où l'on entre). Elle grandit d'un nombre borné de cases à chaque tick (0,5 s), est gardée tant que la cible ne change pas, et s'arrête à un plafond de cases (mémoire). Dès que la case du joueur y est réglée, les virages de la flèche dans sa région viennent de ce champ (même lissage par vue), à n'importe quelle distance ; avant, rien ne change. Le classement des cibles et les temps gardent la recherche du joueur plafonnée : le budget par rafraîchissement ne bouge pas. Budgets ajoutés : coût d'une pousse par tick (médiane mesurée sous wasmoon) et mémoire Lua totale toujours ≤ 15 Mo, mesurés dans `addon/test/preciseLua.test.ts`. Écartée : une grille de 8 m (environ 9 Mo de données, environ 4 fois le coût), au-delà des budgets sans décision du user. Mise à jour 2026-11-30 : le runner GitHub est environ 1,5 fois plus lent que la machine de dev et dépassait le budget des villes ; `MAX_SEARCH_CELLS` passe de 550 à 350 (environ 170 yd autour du joueur) pour garder de la marge sur ce runner (400 donnait environ 4,9 ms attendus contre un budget de 5 ms), choix du user.
