# Passages : régions et goulots — Conception

Date : 2026-11-28. Demande de l'utilisateur après des essais en jeu. La flèche indique d'aller tout droit vers le PNJ, à travers des montagnes infranchissables, au lieu de passer par le goulot qui mène à la zone. Depuis Baie-du-Butin, le vol s'arrête aussi à Sombrecomté au lieu d'aller à Rempart-du-Néant. Ses mots : « construire mon propre système intégré dans mon addon », « seulement les passages pour l'instant, on verra si on évolue plus tard. garde cette possibilité en docs ». Méthode choisie : « Régions et goulots ».

> **[choix Claude]** = ma proposition, pas encore validée explicitement. Le reste vient de l'utilisateur ou du code existant.

## 1. Pourquoi

- **Aujourd'hui, l'addon ne connaît pas le relief.** Il ne connaît que les temps de marche entre environ 100 lieux fixes (maîtres de vol, quais, portails), tirés de `Data/Walks.lua` de Shortest Path Forever (SPF). Pour un point libre (le joueur, une cible), il compte la ligne droite × 1,25, ou une borne basse si elle est plus grande.
- **Conséquence 1 :** la flèche vise toujours la cible, ou le maître de vol de départ, en ligne droite.
- **Conséquence 2 :** le choix du vol se trompe dès que la ligne droite traverse une montagne.
  - Cas reproduit hors jeu : de Baie-du-Butin vers le nord-ouest des Terres foudroyées, à 14 m/s, 6 points de quête sur 20 sont concernés (quêtes 2581, 2585, 2681). On compte 1 980 m de marche depuis Sombrecomté à travers les montagnes. Le vrai chemin, par le défilé de Deuillevent puis le marais des Chagrins, fait environ 2 600 m.
- **SPF en jeu n'est pas voulu.** L'utilisateur veut un système à nous, sans appeler SPF en jeu.

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs**
- Quand le trajet commence à pied, la flèche vise le **prochain goulot** du vrai chemin (col, pont, entrée de zone), puis le suivant, puis la cible. Cela vaut aussi pour la marche vers le maître de vol de départ.
- Les temps de marche depuis ou vers un point libre suivent les goulots. Les choix vol ou marche, du point de départ et du point d'arrivée en profitent, ce qui corrige le cas Sombrecomté.
- Ça marche de n'importe où : après un combat, un détour, une mort.
- La route précalculée (mode quête) profite du même calcul, et les routes sont régénérées.

**Non-objectifs (pour l'instant)**
- Le guidage virage par virage dans une même région (voir §8, évolution possible).
- Dessiner le chemin sur la carte.
- Les grottes et les étages : la région est lue au sol, en 2D.

**Anti-objectifs**
- Appeler SPF en jeu, ou exiger qu'il soit installé.
- Une flèche qui saute d'un goulot à l'autre en boucle, ou qui renvoie en arrière une fois le goulot franchi.
- Un addon qui gonfle (chargement lent, mémoire) : les budgets sont au §5.
- Une valeur par défaut silencieuse : une donnée périmée ou illisible bloque bruyamment, comme les autres sources.

## 3. Approches considérées

1. **Régions et goulots (retenue par l'utilisateur).**
   - Hors jeu, on découpe la carte du terrain de SPF en régions reliées par des goulots.
   - On livre la carte des régions, les goulots et les temps de marche entre goulots.
   - En jeu : région du joueur, région de la cible, plus court chemin sur les goulots.
   - Avantages : marche de partout, et léger.
   - Limite : dans une région très tordue, on reste en ligne droite.
2. **Chemins échantillonnés (écartée).**
   - Des milliers de chemins SPF calculés hors jeu entre nos points de route, dont on garde les points de convergence.
   - Écartée parce qu'on est perdu loin de ces chemins : il faudrait deviner par où repartir.
3. **Goulots posés à la main (écartée).** Il y en a trop, et c'est impossible à maintenir.
4. **Grille complète en jeu, virage par virage (reportée).** Plus précise, mais plus lourde. Elle est gardée en évolution (§8).

## 4. Données (hors jeu, nouveau générateur `tools/gen-passages`)

### Source
- La carte du terrain de SPF, `Nav/Nav{0,1,2991}*.lua`, au commit déjà épinglé `3f7008ec66f5455295283588ddf6de80ff4991a7`, sous GPL-3.0.
  - Elle est téléchargée dans un cache du générateur (environ 29 Mo) et **n'est pas livrée**.
  - Elle est créditée dans NOTICE, à côté de Walks.lua.
- **Format :** `data.packed.grid[k+1]`, en base64 puis zlib, par tuile ADT de 533,33 m découpée en 67 × 67 cases d'environ 7,96 m.
  - Chaque case vaut 0 (bloquée), 1 (sol) ou 2 (eau), avec un masque des pas sortants vers les 8 voisins, qui code les pentes refusées.
  - Le format est documenté en tête de `Nav0.lua` (lignes 7 à 33). Le décodage se fait en Node avec `zlib.inflateSync`.
- **Première tâche du plan : vérifier qu'on sait décoder une tuile.** Si le format ne se lit pas, on s'arrête et on revient vers l'utilisateur.
- **[choix Claude]** Les poids de route (RoadCells/RoadEdges, issus de Polestar) ne sont **pas** utilisés. Les coûts des passages sont des mètres de marche réels sur la grille. On n'ajoute donc aucune nouvelle dépendance à la permission Polestar.
- **[choix Claude]** L'eau est franchissable, avec un coût de nage de 3 comme dans SPF (`swim = 3`), pour qu'un lac ne coupe pas une région en deux.
- **[choix Claude] Étages.** La connectivité utilise aussi les étages supplémentaires de SPF (flux `floor` : ponts, bâtiments, grottes, tunnels) et ses chutes, pas seulement la couche `grid`. Sinon le pont de Thandol, les tunnels des Grumegueules, Forgefer ou les ponts de corde des Pitons-du-Tonnerre couperaient de vrais chemins.
  - La vérification de la première tâche décode une tuile, et contrôle aussi que ces quatre lieux restent reliés.
  - Sur la carte des régions, une case de 32 m qui recouvre plusieurs couches porte la région de la couche au sol. La case d'un tunnel sous une montagne bloquée porte la région du tunnel.
- **[choix Claude] Échelle des coûts.** Les temps de Walks.lua comptent les routes et le hors-piste (×1,5), alors que les mètres de la grille sont bruts. Le générateur mesure donc le rapport entre les mètres Walks.lua et les mètres de la grille, sur toutes les paires de lieux fixes. Il l'applique aux mètres des passages comme facteur daté et sourcé, à la manière de `landmarkDetourFactor`, pour que les deux soient sur la même échelle.
- **[choix Claude] Cohérence avec Walks.lua, vérifiée hors jeu.** Chaque paire de lieux fixes qui a une marche dans Walks.lua doit être reliée par les passages. Sinon, le générateur échoue bruyamment et liste les paires en cause. En jeu, on fait alors confiance aux passages : des régions non reliées coûtent l'infini.

### Découpage
- La connectivité suit les masques de pas, en 8 voisins.
- **[choix Claude] Méthode** de type ligne de partage des eaux sur la distance au bord, comme BWTA/BWEM pour StarCraft :
  - on calcule, pour chaque case, la distance au bord le plus proche ;
  - les germes sont les maxima locaux ;
  - les régions grandissent par distance décroissante ;
  - la frontière entre deux régions est un goulot candidat.
- **Fusion :** deux régions sont fusionnées quand leur frontière n'est pas vraiment plus étroite que les deux régions. Le seuil est mesuré et documenté par le générateur, et le rapport donne les comptes.
- Une région trop petite est rattachée à sa voisine. Le seuil est mesuré.
- **Goulot :** le point de la frontière le plus large, c'est-à-dire la case de la frontière la plus loin du bord. Sa position est en coordonnées du monde, `WorldPos`, comme le reste du code.
- **Points de passage échantillonnés (revue finale) :** au lieu du seul point le plus large, la frontière porte un goulot tous les 256 m au plus : chaque franchissement est à moins de 128 m d'un goulot de la même paire, les plus larges d'abord, parmi les franchissements praticables dans les deux sens (le plus large d'un sens seulement quand la frontière n'en a aucun). L'espacement est le plus petit parmi 128, 192, 256 et 320 m qui tient dans 1,5 Mo, et il est noté dans `source.chokeSpacing`. Pour tenir, le générateur supprime ensuite toute arête a → c qu'un autre goulot b de la même région égale ou bat (d(a, b) + d(b, c) ≤ d(a, c)) : tous les plus courts chemins entre goulots restent identiques.

### Ce qui est livré (`addon/src/data/generated/passages.ts`, daté)
- Par continent, la **carte des régions** à cases de 32 m **[choix Claude]**.
  - Chaque case porte la région la plus présente parmi ses cases fines de sol.
  - « Aucune » est permis : hors carte, ou entièrement bloquée.
  - Les lignes sont encodées en texte compressé par plages (RLE), pas en grands tableaux littéraux, à cause des limites Lua 5.1 : 262 143 constantes par fonction, contrôlées par `test/helpers/luaLimits.ts`.
- La **liste des goulots** : position et les deux régions qu'il relie.
- Les **arêtes entre goulots** d'une même région, avec leurs mètres de marche réels sur la grille fine (Dijkstra hors jeu).
- Pour chaque **lieu fixe** (maître de vol, quai, portail) : sa région, et les mètres de marche réels vers chaque goulot de sa région.
- `source` : commit SPF, `verifiedOn`, `expiresOn`. L'expiration est bruyante, comme `travel.ts`.
- Un rapport `data/passages/report.md` donne, par continent :
  - le nombre de régions et de goulots, la taille livrée et les seuils retenus ;
  - les cas de contrôle du §7, avec leurs mètres.

## 5. En jeu

### Calcul de marche (`addon/src/travel/`, nouveau module de passages, branché dans `graph.ts`)
- `regionAt(pos)` donne la région de la case de 32 m, ou rien.
  - Si la case est « aucune », on cherche la case voisine la plus proche sur 1 case (32 m). Au-delà, on dit rien. **[choix Claude]**
- **Marche entre deux points :**
  - **Même région :** ligne droite × `detourFactor` (1,25), comme aujourd'hui.
  - **Régions différentes et reliées :** plus court chemin sur le graphe des goulots. Les arêtes de départ et d'arrivée sont en ligne droite × 1,25 entre le point et les goulots de sa région.
  - **Régions non reliées :** la marche est impossible, à coût infini.
  - **Poche à sens unique :** une région hors de la plus grande composante fortement connexe des goulots de sa masse de terre (on en sort sans pouvoir y entrer, ou l'inverse), qui est un artefact de la carte de navigation, compte comme « aucune région » pour un point libre. **[choix contrôleur]**
  - **Un des points sans région :** on garde l'estimation d'aujourd'hui (`freeToPlaceYards` / `freeToFreeYards`). On ne perd rien.
- **Entre deux lieux fixes,** on garde les temps de Walks.lua : ce sont déjà de vrais chemins, avec les routes.
- **Coût :**
  - à chaque rafraîchissement (au plus toutes les 2 s en mouvement), un seul Dijkstra part des goulots de la région du joueur vers tout le graphe ;
  - pour chaque lieu fixe proche d'une cible, le Dijkstra est calculé une fois et mis en cache sur le graphe de trajets. Ce graphe est reconstruit, jamais modifié, donc le cache ne se périme pas. **[choix Claude]**
  - On ne lance pas de Dijkstra par cible candidate.
  - Cas rare : quand ni la marche directe ni les 3 lieux les plus proches n'atteignent la cible, même avant le filtre des détours, on essaie la marche de passages depuis chaque lieu fixe atteint du même continent (par exemple Rut'theran sous le portail de Darnassus), avec le même cache par lieu. **[choix contrôleur]**
- **Budgets [choix Claude]**, chacun vérifié par un test :
  - données livrées ≤ 1,5 Mo de source Lua ;
  - un rafraîchissement complet ne dépasse pas le temps actuel de plus de 20 %, mesuré sur le test de performance existant ou un nouveau ;
  - les limites Lua 5.1 sont respectées.
- **Correction Sombrecomté par constante :** abandonnée. Les passages la remplacent pour les points libres qui ont une région. L'estimation actuelle reste comme repli.

### Flèche (`engine.ts` / `retarget`)
- Quand le premier tronçon est une marche, vers la cible ou vers le point de départ d'un vol, de bateau ou de portail, et que le chemin traverse des goulots, la flèche vise le **premier goulot non franchi**.
- **Goulot franchi** quand le joueur est dans la région suivante du chemin, ou à 15 m du goulot. On recalcule alors et on passe au suivant. **[choix Claude]**
- Pas de retour en arrière : un goulot franchi n'est plus visé tant que la cible ne change pas, sauf si le joueur revient dans la région précédente. **[choix Claude]**
- **Distance affichée :** les mètres restants du chemin jusqu'au bout du tronçon, pas jusqu'au goulot. **[choix Claude]**
- **Texte :** inchangé, c'est le libellé de la cible. **[choix Claude]**
- Les épingles de carte restent sur la cible et l'étape suivante.

### Route précalculée
- Le générateur de routes utilise déjà `graph.ts`, donc il profite des passages sans code en plus. Les routes sont régénérées.

## 6. Ce qui reste au constructeur
- Les seuils exacts de fusion et de taille minimale, mesurés et écrits dans le rapport.
- L'encodage exact du texte RLE.
- Le nom et le découpage des fichiers du module de passages, dans le style du code existant.
- Le format de la mise en cache par lieu fixe.

## 7. Tests et documentation
- **Générateur, sur grilles synthétiques :**
  - deux bassins reliés par un col étroit donnent 2 régions et 1 goulot au col ;
  - une plaine avec un rocher donne 1 région ;
  - un mur sans passage donne 2 régions non reliées ;
  - le décodage d'une tuile réelle donne les comptes attendus.
- **Avec les vraies données :**
  - de Baie-du-Butin vers les 20 points des Terres foudroyées, à 14 m/s, le vol choisit Rempart-du-Néant (45) pour tous ;
  - la marche de Sombrecomté vers (−11 161, −2 709) passe par les goulots du défilé de Deuillevent et du marais des Chagrins. Les 2 600 m cités au §1 sont une estimation, pas une valeur à vérifier ;
  - le cas Hyjal reste non relié à pied.
- **Moteur :**
  - la flèche vise le goulot, puis le suivant une fois la région changée ;
  - sans région, on garde le comportement actuel ;
  - avec des données expirées, l'addon refuse bruyamment.
- **README :**
  - Features : la flèche suit les passages (cols, ponts, entrées de zone) ;
  - Requirements : toujours aucun SPF en jeu ;
  - liste de vérification en jeu : une ligne.

## 8. Évolution possible (demandée en docs) : virage par virage
- On livrerait une grille du terrain simplifiée (cases d'environ 16 m, environ 1 Mo par continent, en texte compressé), avec un A* en jeu étalé sur plusieurs images, ou un A* hiérarchique par région en réutilisant les goulots de ce lot.
- La flèche suivrait chaque virage dans une région.
- **Points à surveiller :**
  - la mémoire Lua ;
  - le temps de calcul par image ;
  - les passages étroits qui disparaissent si la case est trop grosse : on garderait les cases des goulots de ce lot pour qu'ils restent ouverts.
- Les régions et goulots de ce lot restent la couche du dessus : ils ne sont pas jetés.
