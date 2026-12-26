# Taille libre de la fenêtre — Conception courte

Date : 2026-12-26. Demande de l'utilisateur : régler la hauteur sans réduire le texte (« si je veux réduire la hauteur, juste on cache des quêtes »), avec un coin « responsive » : vers le haut, seule la hauteur change ; en diagonale, la largeur et la hauteur changent, en plus petit ou en plus grand.

> **[choix Claude]** = ma proposition. Le reste vient de l'utilisateur.

## 1. Approches
- **Coin libre, largeur et hauteur (retenue).** La mise en page des onglets suit la largeur, les listes suivent la hauteur.
- **Hauteur seule.** Plus simple, mais l'utilisateur veut aussi la diagonale. Écartée.
- **Zoom (l'existant).** Change aussi le texte. Reste seulement dans Réglages › Affichage › Taille.

## 2. Comportement
- Tirer le coin en bas à droite de la fenêtre change sa taille en direct ; le coin haut gauche ne bouge pas ; textes, icônes et hauteur des lignes gardent leur taille.
- Un écart de moins de 8 px sur un axe est ignoré : un geste vertical ne touche pas à la largeur. **[choix Claude]**
- Limites : 260 à 640 de large, 280 à 800 de haut ; 320 × 480 par défaut. **[choix Claude]**
- Moins haut : les listes montrent moins de lignes, le reste défile à la molette. Carte, modes et pied de Complétion restent visibles.
- Moins large : les noms sont coupés plus tôt, les temps, barres et filtres restent alignés à droite.
- La même taille sert aux trois onglets et s'enregistre pour tout le compte, comme le zoom. Une valeur enregistrée hors limites revient au défaut. **[choix Claude]**
- Le zoom garde ses valeurs et gagne 80 %. Le coin des Réglages, qui ne servait qu'au zoom, disparaît. **[choix Claude]**

## 3. Laissé au constructeur
L'onglet Quête (désactivé) suit la largeur ; sa hauteur n'est pas adaptée.
