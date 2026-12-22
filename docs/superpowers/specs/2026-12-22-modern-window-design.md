# Fenêtre moderne — Conception courte

Date : 2026-12-22. Demande de l'utilisateur : améliorer l'aspect et l'organisation de l'addon, « hyper stylé », avec un fond « plus moderne ».

> **[choix Claude]** = ma proposition, à valider avec cette spec. Le reste vient de l'utilisateur ou des maquettes qu'il a approuvées.

## 1. Pourquoi
L'étape en cours, l'info la plus utile, est noyée dans la liste. Quatre bandes la précèdent, la liste est coupée (« +7 autres »), et les coins carrés et les traits partout font daté.

## 2. Approches
- **Refonte de l'organisation et du look (retenue).** Plus de travail, mais l'étape en cours passe devant.
- **Look seul.** Plus rapide, mais l'étape en cours reste noyée. Écartée.
- **Fonds :** « Halo » (lueur violette) écarté par l'utilisateur, qui préfère l'uni. « Nuit unie » par défaut, « Couches » en option.

## 3. Fond
- **Style**, nouveau réglage dans Réglages › Affichage, enregistré pour tout le compte et appliqué sans recharger :
  - **Nuit** (par défaut) : anthracite uni, sans lueur ;
  - **Couches** : fond sombre, chaque section posée sur un bloc violet.
- **Opacité :** le réglage existant s'applique aux deux styles.
  - Défaut : 75 % au lieu de 94 %. **[choix Claude]**
  - Valeurs : 45, 60, 75, 85, 100 %. **[choix Claude]**
  - 94 % disparaît : une valeur enregistrée à 94 passe donc à 75, ce qui donne la nouvelle transparence aux installations existantes. **[choix Claude]**
- **Lisibilité :** textes et icônes restent opaques ; les textes reçoivent une ombre portée fine. **[choix Claude]**
- **Forme :** coins arrondis, ombre douce, liseré à peine visible, presque plus de traits. Les textures sont générées par un script de `tools/`, comme la flèche et l'œil.
- La lueur lavande actuelle est supprimée.

## 4. Organisation
- **Complétion**, de haut en bas :
  - **Carte « en cours »** dans les 3 modes : icône, quête, objectif, temps de trajet, barre de progression si l'objectif a un compteur, « Passer », et « Épinglée · × » si la quête est épinglée. Sans cible, elle affiche le message actuel ;
  - **Modes** Proximité / Zone / Journal en sélecteur compact. Le sélecteur de zone reste réservé au mode Zone ;
  - **Liste** par sections, complète et à la molette (plus de « +N autres »). La ligne active est surlignée, chaque ligne réagit au survol, les temps sont alignés à droite, les niveaux discrets ;
  - **Pied** : zone, faites / total, barre, filtres Grises et Élites. Les totaux continent et global passent dans une infobulle. En mode Journal, le pied montre le nombre de quêtes du journal sur son maximum, sans les filtres, qui y sont ignorés. **[choix Claude]**
- **Icônes :** sans case dorée, une teinte par type (jaune pour ! et ?, rouge pour tuer, vert pour ramasser).
- **Accès et Groupe :** même contenu et mêmes clics ; ils prennent le fond, les icônes, le survol et la barre de défilement communs.
- **Réglages, sélecteur de zone, boîte « Passer », bandeau de données :** même fond et mêmes boutons.

## 5. Hors de ce lot
Flèche, bouton d'objet, carte, onglet Quête (désactivé, mais il doit continuer à s'afficher correctement dans les tests), commandes, taille 320 × 480.

## 6. Contraintes
- Frames créées une seule fois, jamais en combat ; `guard` / `reportOnce` ; textes en enUS et frFR.
- Tout tient dans 320 × 480 dans les deux langues, aux deux styles.
- Un style enregistré inconnu revient à Nuit.
- Le README (Features) est mis à jour ; « Latest update » attend la release.
- Coins, ombre, teintes et lisibilité ne se vérifient qu'en jeu : une ligne chacun dans `docs/in-game-checklist.md`.

## 7. Laissé au constructeur
Marges et hauteurs exactes, valeurs de teinte proches des maquettes, icônes précises du client.
