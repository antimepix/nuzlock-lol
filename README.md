# LoL Nuzlocke Tracker (Style Splinter)

Application locale connectée automatiquement à ton client **League of Legends** via les API officielles locales **LCU** et **Live Client Data** (100 % compatible Vanguard, aucune clé API Riot requise, zéro dépendance npm).

---

## Installation & Lancement (Windows)

1. Installe **Node.js** (version 18 ou plus) depuis [nodejs.org](https://nodejs.org/) si ce n'est pas déjà fait.
2. Télécharge le projet (`Code → Download ZIP` puis dézippe, ou `git clone <url-du-repo>`).
3. Double-clique sur **`Lancer_Nuzlocke.bat`** (ou lance `npm start` dans un terminal).
4. L'interface s'ouvre sur **`http://localhost:3456`** et se connecte automatiquement dès que ton client League of Legends est ouvert.
5. *(Pour choisir ton propre Starter)* : clique sur **⚙ Paramètres** en haut à droite → **Nouvelle Run / Changer de Starter**.

---

## Règles par défaut (toutes personnalisables dans ⚙ Paramètres)

- **Défaite = Champion KO** : le champion joué passe au **Cimetière** avec une cinématique de KO et possibilité de graver une épitaphe.
- **5 % de capture par kill** : chaque kill effectué sur chaque champion ennemi donne un tirage à 5 % (**même sur une défaite**) avec cinématique **Hextech Pokéball**.
- **Champions Shiny ✨ (`< 1 %`)** : tout tirage gagnant sous `1.00%` débloque un cadre Shiny doré spécial.
- **1 vie max (regagnable)** : impossible de cumuler plusieurs vies sur un champion vivant, mais un champion au **Cimetière peut être regagné** sur un kill (5 %) ou un palier 5 victoires.
- **Toutes les 5 victoires** : roulette animée pour débloquer **1 champion aléatoire**.
- **Runes libres** : les runes de l'adversaire sur qui tu as capturé le champion s'affichent sur sa fiche (et sont importables en 1 clic dans LoL), tout en restant 100 % libres.
- **Overlay In-Game en direct** : dès que tu fais un kill en pleine partie, le tirage à 5 % se lance instantanément et affiche une bannière transparente **par-dessus League of Legends** (100 % click-through, compatible Vanguard — pense juste à mettre LoL en **Fenêtré sans bordure**). Une page `/overlay` transparente est aussi disponible pour OBS / 2e écran.
- **Onglet Stats & RNG** : compteur de chance (*Luck Meter*), suivi de ton **Némésis** (champion ennemi le plus tué sans jamais le capturer), tirs *"😱 SI PROCHE !"* et Hall des Shiny.

---

## Notes
- Chaque joueur conserve sa propre progression localement dans `data/nuzlocke-state.json` (ignoré par Git).
- Tous les modes de jeu sont pris en compte par défaut (les remakes `< 4 min` sont ignorés).
